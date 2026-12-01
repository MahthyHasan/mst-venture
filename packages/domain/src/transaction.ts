import type { ClientSession, Connection } from 'mongoose';

/**
 * Runs `work` in one transaction, retrying temporary conflicts. `work` may run
 * more than once, so it must create its documents inside the callback.
 *
 * The driver's session is used directly because `connection.transaction()`
 * rewrites documents after a rollback, which strict schemas reject.
 */
export async function inTransaction<Result>(
  connection: Connection,
  work: (session: ClientSession) => Promise<Result>,
): Promise<Result> {
  const session = await connection.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}
