import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type {
  ConfirmVerificationRequest,
  SendVerificationRequest,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import type { Notifier } from '../notify/notifier.js';
import type { Principal } from './session.service.js';

export const VERIFICATION_MINUTES = 10;
export const MAX_VERIFICATION_ATTEMPTS = 5;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

const wrongCode = () =>
  new DomainError('INVALID', 'The code is not correct or has expired.');

/**
 * Confirms that a person owns the email address or phone number on their
 * account. Codes are hashed, expire, work once, and allow a few tries.
 */
export class VerificationService {
  constructor(
    private readonly models: Pick<Models, 'User' | 'VerificationCode'>,
    private readonly notifier: Notifier,
    private readonly options: { exposeDevCodes: boolean },
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async send(
    principal: Principal,
    input: SendVerificationRequest,
  ): Promise<{ sent: true; devCode?: string }> {
    if (!this.notifier.available) {
      throw new DomainError(
        'UNAVAILABLE',
        'Verification is not available yet. Please try again later.',
      );
    }
    const user = await this.models.User.findById(principal.userId).lean();
    if (!user) throw new DomainError('NOT_FOUND', 'Account not found.');
    const target = input.channel === 'email' ? user.email : user.phone;
    if (!target) {
      throw new DomainError(
        'INVALID',
        `This account has no ${input.channel === 'email' ? 'email address' : 'phone number'}.`,
      );
    }
    const verifiedAt =
      input.channel === 'email' ? user.emailVerifiedAt : user.phoneVerifiedAt;
    if (verifiedAt) {
      throw new DomainError('CONFLICT', 'This is already verified.');
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const now = this.now();
    // A new code replaces any earlier one for the same address.
    await this.models.VerificationCode.updateMany(
      { userId: user._id, channel: input.channel, usedAt: null },
      { $set: { usedAt: now } },
    );
    await this.models.VerificationCode.create({
      userId: user._id,
      channel: input.channel,
      target,
      codeHash: sha256(
        `${String(user._id)}:${input.channel}:${target}:${code}`,
      ),
      expiresAt: new Date(now.getTime() + VERIFICATION_MINUTES * 60_000),
    });
    await this.notifier.sendVerificationCode({
      channel: input.channel,
      to: target,
      code,
    });
    return this.options.exposeDevCodes
      ? { sent: true, devCode: code }
      : { sent: true };
  }

  async confirm(
    principal: Principal,
    input: ConfirmVerificationRequest,
  ): Promise<void> {
    const user = await this.models.User.findById(principal.userId).lean();
    if (!user) throw new DomainError('NOT_FOUND', 'Account not found.');
    const target = input.channel === 'email' ? user.email : user.phone;
    if (!target) throw wrongCode();

    const now = this.now();
    // Counts the try first, so guessing cannot outrun the limit.
    const pending = await this.models.VerificationCode.findOneAndUpdate(
      {
        userId: user._id,
        channel: input.channel,
        // A code only counts for the address it was sent to.
        target,
        usedAt: null,
        expiresAt: { $gt: now },
        attempts: { $lt: MAX_VERIFICATION_ATTEMPTS },
      },
      { $inc: { attempts: 1 } },
      { sort: { createdAt: -1 }, returnDocument: 'after' },
    ).select('+codeHash');
    if (!pending) throw wrongCode();

    const expected = Buffer.from(
      sha256(`${String(user._id)}:${input.channel}:${target}:${input.code}`),
    );
    const given = Buffer.from(pending.codeHash);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      throw wrongCode();
    }

    // Succeeds once, even for two simultaneous correct answers.
    const used = await this.models.VerificationCode.updateOne(
      { _id: pending._id, usedAt: null },
      { $set: { usedAt: now } },
    );
    if (used.modifiedCount !== 1) throw wrongCode();

    await this.models.User.updateOne(
      { _id: user._id },
      {
        $set:
          input.channel === 'email'
            ? { emailVerifiedAt: now }
            : { phoneVerifiedAt: now },
      },
    );
    await this.audit?.record({
      organizationId: principal.organizationId,
      actorUserId: principal.userId,
      action: `auth.${input.channel}_verified`,
      targetType: 'user',
      targetId: principal.userId,
      summary:
        input.channel === 'email'
          ? 'Email address verified'
          : 'Phone number verified',
    });
  }
}
