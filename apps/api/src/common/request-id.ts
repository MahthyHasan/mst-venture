import { randomUUID } from 'node:crypto';

export const REQUEST_ID_HEADER = 'x-request-id';

const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** Keeps a well-formed incoming ID; otherwise creates a new one. */
export function resolveRequestId(
  header: string | string[] | undefined,
): string {
  return typeof header === 'string' && SAFE_ID.test(header)
    ? header
    : randomUUID();
}
