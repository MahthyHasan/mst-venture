import { createHash, randomBytes } from 'node:crypto';
import type {
  MfaDisableRequest,
  MfaEnableResult,
  MfaSetupResult,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import { verifyPassword } from './passwords.js';
import { requiresMfa } from './permissions.js';
import { toRoles, type Principal } from './session.service.js';
import {
  decryptSecret,
  encryptSecret,
  generateSecret,
  matchStep,
  otpauthUri,
} from './totp.js';

export const RECOVERY_CODE_COUNT = 8;
const ISSUER = 'MST Venture';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

const wrongCode = () =>
  new DomainError('UNAUTHENTICATED', 'The code is not correct.');

/**
 * Two-step sign-in with an authenticator app. Secrets are stored encrypted,
 * a code works once, and recovery codes cover a lost phone.
 */
export class MfaService {
  constructor(
    private readonly models: Pick<Models, 'User'>,
    private readonly options: {
      /** Encrypts secrets in the database. */
      encryptionKey: string;
      /** When true, group and country admins cannot turn it off. */
      requiredForAdmins: boolean;
    },
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Starts setup: a new secret that works only after its first code. */
  async begin(principal: Principal): Promise<MfaSetupResult> {
    const user = await this.models.User.findById(principal.userId);
    if (!user) throw new DomainError('NOT_FOUND', 'Account not found.');
    if (user.mfaEnabled) {
      throw new DomainError(
        'CONFLICT',
        'Two-step sign-in is already on. Turn it off first to set it up again.',
      );
    }
    const secret = generateSecret();
    await this.models.User.updateOne(
      { _id: user._id },
      {
        $set: {
          mfaPendingSecretEnc: encryptSecret(
            secret,
            this.options.encryptionKey,
          ),
        },
      },
    );
    return {
      secret,
      otpauthUri: otpauthUri(
        secret,
        user.email ?? user.phone ?? user.name,
        ISSUER,
      ),
    };
  }

  /** Turns it on after the first correct code. Returns the recovery codes. */
  async enable(principal: Principal, code: string): Promise<MfaEnableResult> {
    const user = await this.models.User.findById(principal.userId).select(
      '+mfaPendingSecretEnc',
    );
    if (!user?.mfaPendingSecretEnc) {
      throw new DomainError('INVALID', 'Start the setup first.');
    }
    const secret = decryptSecret(
      user.mfaPendingSecretEnc,
      this.options.encryptionKey,
    );
    const step = matchStep(secret, code, this.now());
    if (step === undefined) throw wrongCode();

    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
      randomBytes(5).toString('hex'),
    );
    const turnedOn = await this.models.User.updateOne(
      { _id: user._id, mfaEnabled: { $ne: true } },
      {
        $set: {
          mfaEnabled: true,
          mfaSecretEnc: user.mfaPendingSecretEnc,
          mfaLastStep: step,
          mfaRecoveryHashes: recoveryCodes.map(sha256),
        },
        $unset: { mfaPendingSecretEnc: '' },
      },
    );
    if (turnedOn.modifiedCount !== 1) {
      throw new DomainError('CONFLICT', 'Two-step sign-in is already on.');
    }
    await this.audit?.record({
      organizationId: principal.organizationId,
      actorUserId: principal.userId,
      action: 'auth.mfa_enabled',
      targetType: 'user',
      targetId: principal.userId,
      summary: 'Two-step sign-in turned on',
    });
    return { recoveryCodes };
  }

  /** Turns it off. Needs the password and a code. */
  async disable(principal: Principal, input: MfaDisableRequest): Promise<void> {
    const user = await this.models.User.findById(principal.userId).select(
      '+passwordHash',
    );
    if (!user) throw new DomainError('NOT_FOUND', 'Account not found.');
    if (this.options.requiredForAdmins && requiresMfa(toRoles(user.roles))) {
      throw new DomainError(
        'FORBIDDEN',
        'Your role must keep two-step sign-in on.',
      );
    }
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      throw new DomainError('UNAUTHENTICATED', 'The password is not correct.');
    }
    if (!(await this.check(String(user._id), input.code))) throw wrongCode();

    await this.models.User.updateOne(
      { _id: user._id },
      {
        $unset: {
          mfaEnabled: '',
          mfaSecretEnc: '',
          mfaPendingSecretEnc: '',
          mfaRecoveryHashes: '',
          mfaLastStep: '',
        },
      },
    );
    await this.audit?.record({
      organizationId: principal.organizationId,
      actorUserId: principal.userId,
      action: 'auth.mfa_disabled',
      targetType: 'user',
      targetId: principal.userId,
      summary: 'Two-step sign-in turned off',
    });
  }

  /**
   * Checks a sign-in code: a 6-digit code from the app (each step works once)
   * or a recovery code (each works once). Returns whether it was accepted.
   */
  async check(userId: string, code: string): Promise<boolean> {
    const user = await this.models.User.findById(userId).select(
      '+mfaSecretEnc +mfaLastStep +mfaRecoveryHashes',
    );
    if (!user?.mfaEnabled || !user.mfaSecretEnc) return false;

    if (/^\d{6}$/.test(code)) {
      const secret = decryptSecret(
        user.mfaSecretEnc,
        this.options.encryptionKey,
      );
      const step = matchStep(secret, code, this.now(), user.mfaLastStep ?? -1);
      if (step === undefined) return false;
      // Only one of two simultaneous uses of the same code can win.
      const claimed = await this.models.User.updateOne(
        {
          _id: user._id,
          $or: [{ mfaLastStep: { $lt: step } }, { mfaLastStep: null }],
        },
        { $set: { mfaLastStep: step } },
      );
      return claimed.modifiedCount === 1;
    }

    const hash = sha256(code.toLowerCase());
    const used = await this.models.User.updateOne(
      { _id: user._id, mfaRecoveryHashes: hash },
      { $pull: { mfaRecoveryHashes: hash } },
    );
    return used.modifiedCount === 1;
  }
}
