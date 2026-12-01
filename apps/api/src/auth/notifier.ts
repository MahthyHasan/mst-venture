import { Logger } from '@nestjs/common';
import type { Notifier, ResetMessage } from '@mst/domain';

export const NOTIFIER = Symbol('NOTIFIER');

/** Hides most of an email address or phone number in logs. */
export function mask(to: ResetMessage['to']): string {
  const value = to.email ?? to.phone ?? '';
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
}

/** Used until an email or SMS provider is set up: password reset is refused. */
export class UnavailableNotifier implements Notifier {
  readonly available = false;

  sendPasswordResetCode(): Promise<void> {
    return Promise.reject(new Error('No email or SMS provider is configured.'));
  }
}
