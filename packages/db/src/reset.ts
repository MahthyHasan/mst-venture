import { connectDatabase } from './connection.js';
import { migrateDatabase } from './migrate.js';
import { seedDatabase } from './seed.js';
import { assertResettable } from './uri.js';

export interface ResetOptions {
  /**
   * For tests that start from a clean slate many times: bring the existing
   * collections up to date and empty them, instead of erasing the whole
   * database and building it again. The result is the same data, much sooner.
   */
  keepSchema?: boolean;
}

/** Erases a local project database, then rebuilds and seeds it. */
export async function resetDatabase(
  uri: string,
  nodeEnv: string,
  options: ResetOptions = {},
): Promise<void> {
  assertResettable(uri, nodeEnv);

  const connection = await connectDatabase(uri);
  try {
    if (options.keepSchema) {
      // Applies any new migration, then empties every collection except the
      // record of which migrations ran.
      await migrateDatabase(uri, { lock: false });
      const collections = await connection.db!.listCollections().toArray();
      for (const { name } of collections) {
        if (name.startsWith('system.') || name === 'changelog') continue;
        await connection.collection(name).deleteMany({});
      }
    } else {
      await connection.dropDatabase();
      // Just erased, so nobody else can be migrating: no lock needed.
      await migrateDatabase(uri, { lock: false });
    }
    await seedDatabase(connection);
  } finally {
    await connection.close();
  }
}
