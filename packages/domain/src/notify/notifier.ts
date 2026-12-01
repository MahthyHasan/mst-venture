export interface ResetMessage {
  to: { email?: string; phone?: string };
  code: string;
}

export interface VerificationMessage {
  channel: 'email' | 'phone';
  /** The email address or phone number the code is for. */
  to: string;
  code: string;
}

export interface InvitationMessage {
  email: string;
  name: string;
  /** Goes in the link. Never logged. */
  token: string;
  invitedBy: string;
  expiresAt: Date;
}

/** Sends messages to people. Email and SMS providers implement this. */
export interface Notifier {
  /** False when nothing can be sent, such as before a provider is set up. */
  readonly available: boolean;
  sendPasswordResetCode(message: ResetMessage): Promise<void>;
  sendVerificationCode(message: VerificationMessage): Promise<void>;
  sendInvitation(message: InvitationMessage): Promise<void>;
}

/**
 * A local stand-in that keeps what it was asked to send, for tests and for
 * development without a provider. Nothing leaves the process.
 */
export class MemoryNotifier implements Notifier {
  readonly available = true;
  readonly resets: ResetMessage[] = [];
  readonly verifications: VerificationMessage[] = [];
  readonly invitations: InvitationMessage[] = [];

  sendPasswordResetCode(message: ResetMessage): Promise<void> {
    this.resets.push(message);
    return Promise.resolve();
  }

  sendVerificationCode(message: VerificationMessage): Promise<void> {
    this.verifications.push(message);
    return Promise.resolve();
  }

  sendInvitation(message: InvitationMessage): Promise<void> {
    this.invitations.push(message);
    return Promise.resolve();
  }
}
