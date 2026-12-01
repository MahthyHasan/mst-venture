import { connectDatabase } from './connection.js';
import { migrateDatabase } from './migrate.js';
import { seedDatabase } from './seed.js';
import { assertResettable } from './uri.js';

/** Erases a local project database, then rebuilds and seeds it. */
export async function resetDatabase(
  uri: string,
  nodeEnv: string,
): Promise<void> {
  assertResettable(uri, nodeEnv);

  const connection = await connectDatabase(uri);
  try {
    await connection.dropDatabase();
    // Just erased, so nobody else can be migrating: no lock needed.
    await migrateDatabase(uri, { lock: false });
    await seedDatabase(connection);
  } finally {
    await connection.close();
  }
}
