import { fileURLToPath } from 'node:url';
import { config, database, up } from 'migrate-mongo';
import { databaseNameFrom } from './uri.js';

// Resolves to packages/db/migrations from both src/ and dist/.
const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));

/** Applies pending migrations and returns the names of the ones that ran. */
export async function migrateDatabase(uri: string): Promise<string[]> {
  config.set({
    mongodb: { url: uri, databaseName: databaseNameFrom(uri) },
    migrationsDir,
    migrationFileExtension: '.js',
    changelogCollectionName: 'changelog',
    // Stops two processes from migrating at the same time.
    lockCollectionName: 'changelog_lock',
    lockTtl: 60,
  });

  const { db, client } = await database.connect();
  try {
    return await up(db, client);
  } finally {
    await client.close();
  }
}
