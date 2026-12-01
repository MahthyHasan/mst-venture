import { Logger } from '@nestjs/common';
import type {
  InvitationMessage,
  Notifier,
  ResetMessage,
  VerificationMessage,
} from '@mst/domain';

export const NOTIFIER = Symbol('NOTIFIER');

/** Hides most of an email address or phone number in logs. */
export function mask(to: ResetMessage['to'] | string): string {
  const value = typeof to === 'string' ? to : (to.email ?? to.phone ?? '');
  return value.length <= 4
    ? '****'
    : `${value.slice(0, 2)}****${value.slice(-2)}`;
}

/**
 * For development only: nothing is sent, the code is written to the server log.
 * It is never used in production.
 */
export class ConsoleNotifier implements Notifier {
  readonly available = true;
  private readonly logger = new Logger('Notifier');

  sendPasswordResetCode(message: ResetMessage): Promise<void> {
    this.logger.warn(
      `DEVELOPMENT ONLY. Password reset code for ${mask(message.to)}: ${message.code}`,
    );
    return Promise.resolve();
  }

  sendVerificationCode(message: VerificationMessage): Promise<void> {
    this.logger.warn(
      `DEVELOPMENT ONLY. Verification code for ${mask(message.to)}: ${message.code}`,
    );
    return Promise.resolve();
  }

  sendInvitation(message: InvitationMessage): Promise<void> {
    // The link carries the token, so only the address is logged here; the
    // development API response returns the token to the inviter instead.
    this.logger.warn(
      `DEVELOPMENT ONLY. Staff invitation for ${mask(message.email)} (no email is sent).`,
    );
    return Promise.resolve();
  }
}

/** Used until an email or SMS provider is set up: sending is refused. */
export class UnavailableNotifier implements Notifier {
  readonly available = false;

  sendPasswordResetCode(): Promise<void> {
    return Promise.reject(new Error('No email or SMS provider is configured.'));
  }

  sendVerificationCode(): Promise<void> {
    return Promise.reject(new Error('No email or SMS provider is configured.'));
  }

  sendInvitation(): Promise<void> {
    return Promise.reject(new Error('No email or SMS provider is configured.'));
  }
}
