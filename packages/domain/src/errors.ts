export type DomainErrorCode =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'INVALID'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'UNAVAILABLE'
  /** Sign-in needs a code from the authenticator app. */
  | 'MFA_REQUIRED';

/** A business rule refused the request. The message is safe to show. */
export class DomainError extends Error {
  override readonly name = 'DomainError';

  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
  }
}
