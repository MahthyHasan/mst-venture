import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import {
  emailSchema,
  phoneSchema,
  type ResetPasswordRequest,
  type VerifyResetCodeRequest,
} from '@mst/contracts';
import { SEED_ORGANIZATION, type Models } from '@mst/db';
import { DomainError } from '../errors.js';
import type { AuditService } from '../audit/audit.service.js';
import { hashPassword } from '../identity/passwords.js';
import type { SessionService } from '../identity/session.service.js';

export interface ResetMessage {
  to: { email?: string; phone?: string };
  code: string;
}

/** Sends a code to a customer. Email or SMS in production. */
export interface Notifier {
  /** False when nothing can be sent, such as before a provider is set up. */
  readonly available: boolean;
  sendPasswordResetCode(message: ResetMessage): Promise<void>;
}

export const CODE_MINUTES = 10;
export const TOKEN_MINUTES = 15;
export const MAX_CODE_ATTEMPTS_PER_REQUEST = 5;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

const wrongCode = () =>
  new DomainError('INVALID', 'The code is not correct or has expired.');

type ResetModels = Pick<Models, 'User' | 'PasswordReset' | 'Organization'>;

export class PasswordResetService {
  constructor(
    private readonly models: ResetModels,
    private readonly sessions: SessionService,
    private readonly notifier: Notifier,
    private readonly options: { exposeDevCodes: boolean },
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Sends a code. The answer is the same whether or not the account exists,
   * so it cannot be used to find out who has one.
   */
  async request(identifier: string): Promise<{ sent: true; devCode?: string }> {
    // Refused for everyone alike when nothing can be delivered.
    if (!this.notifier.available) {
      throw new DomainError(
        'UNAVAILABLE',
        'Password reset is not available yet. Please contact us.',
      );
    }
    const found = await this.findUser(identifier);
    if (!found || found.user.status !== 'active') return { sent: true };

    const now = this.now();
    // A new request replaces any code that is still open.
    await this.models.PasswordReset.updateMany(
      { userId: found.user._id, usedAt: null },
      { $set: { usedAt: now } },
    );
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.models.PasswordReset.create({
      userId: found.user._id,
      codeHash: this.codeHash(String(found.user._id), code),
      expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000),
      attempts: 0,
    });
    await this.notifier.sendPasswordResetCode({ to: found.to, code });

    return this.options.exposeDevCodes
      ? { sent: true, devCode: code }
      : { sent: true };
  }

  /** Checks the code and gives a one-time token for choosing a new password. */
  async verify(input: VerifyResetCodeRequest): Promise<{ resetToken: string }> {
    const found = await this.findUser(input.identifier);
    if (!found) throw wrongCode();
    const now = this.now();

    const request = await this.models.PasswordReset.findOne({
      userId: found.user._id,
      usedAt: null,
      expiresAt: { $gt: now },
    })
      .sort({ createdAt: -1 })
      .select('+codeHash');
    if (!request || request.attempts >= MAX_CODE_ATTEMPTS_PER_REQUEST) {
      throw wrongCode();
    }

    const expected = Buffer.from(request.codeHash);
    const given = Buffer.from(
      this.codeHash(String(found.user._id), input.code),
    );
    const matches =
      expected.length === given.length && timingSafeEqual(expected, given);
    if (!matches) {
      await this.models.PasswordReset.updateOne(
        { _id: request._id },
        { $inc: { attempts: 1 } },
      );
      throw wrongCode();
    }

    const resetToken = randomBytes(32).toString('base64url');
    // Succeeds once: two people cannot both use the same code.
    const claimed = await this.models.PasswordReset.updateOne(
      { _id: request._id, usedAt: null },
      {
        $set: {
          usedAt: now,
          resetTokenHash: sha256(resetToken),
          resetTokenExpiresAt: new Date(now.getTime() + TOKEN_MINUTES * 60_000),
        },
      },
    );
    if (claimed.modifiedCount !== 1) throw wrongCode();
    return { resetToken };
  }

  /** Sets the new password and signs the account out everywhere. */
  async reset(input: ResetPasswordRequest): Promise<void> {
    const now = this.now();
    const request = await this.models.PasswordReset.findOneAndUpdate(
      {
        resetTokenHash: sha256(input.resetToken),
        resetTokenExpiresAt: { $gt: now },
        consumedAt: null,
      },
      { $set: { consumedAt: now } },
      { returnDocument: 'after' },
    );
    if (!request) {
      throw new DomainError(
        'INVALID',
        'This link has expired. Request a new code.',
      );
    }

    const user = await this.models.User.findOneAndUpdate(
      { _id: request.userId, status: 'active' },
      { $set: { passwordHash: await hashPassword(input.newPassword) } },
    );
    if (!user)
      throw new DomainError('INVALID', 'This account cannot be reset.');

    // A reset is often because someone else had the password.
    await this.sessions.revokeAll(String(user._id), 'account');
    await this.audit?.record({
      organizationId: String(user.organizationId),
      actorUserId: String(user._id),
      action: 'auth.password_reset',
      targetType: 'user',
      targetId: String(user._id),
      summary: 'Password reset with an emailed or texted code',
    });
  }

  private codeHash(userId: string, code: string) {
    return sha256(`${userId}:${code}`);
  }

  private async findUser(identifier: string) {
    const organization = await this.models.Organization.findOne({
      slug: SEED_ORGANIZATION.slug,
    })
      .select('_id')
      .lean();
    if (!organization) return undefined;

    const email = identifier.includes('@')
      ? emailSchema.safeParse(identifier)
      : undefined;
    const phone = email ? undefined : phoneSchema.safeParse(identifier);
    const filter = email?.success
      ? { email: email.data }
      : phone?.success
        ? { phone: phone.data }
        : undefined;
    if (!filter) return undefined;

    const user = await this.models.User.findOne({
      organizationId: organization._id,
      ...filter,
    });
    if (!user) return undefined;
    return {
      user,
      to: email?.success ? { email: email.data } : { phone: phone!.data! },
    };
  }
}
