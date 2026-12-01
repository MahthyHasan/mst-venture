import type { MessageSender } from '@mst/domain';
import { Logger } from '@nestjs/common';

/** Hides most of an email address or phone number in logs. */
const mask = (to: string) =>
  to.length <= 4 ? '****' : `${to.slice(0, 2)}****${to.slice(-2)}`;

/**
 * For development: nothing is sent. Only the recipient (masked) and the
 * subject are written to the log, never the text of the message.
 */
export class ConsoleMessageSender implements MessageSender {
  private readonly logger = new Logger('Messages');

  sendEmail(to: string, subject: string): Promise<void> {
    this.logger.log(`DEVELOPMENT ONLY. Email to ${mask(to)}: ${subject}`);
    return Promise.resolve();
  }

  sendSms(to: string): Promise<void> {
    this.logger.log(`DEVELOPMENT ONLY. SMS to ${mask(to)}.`);
    return Promise.resolve();
  }
}
