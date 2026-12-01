import { fileURLToPath } from 'node:url';
import { config, database, up } from 'migrate-mongo';
import type { Db } from 'mongodb';
import { databaseNameFrom } from './uri.js';

// Resolves to packages/db/migrations from both src/ and dist/.
const migrationsDir = fileURLToPath(new URL('../migrations', import.meta.url));

const LOCK_COLLECTION = 'migration_lock';
// A lock left by a crashed process disappears after this long.
const LOCK_SECONDS = 120;
const DUPLICATE_KEY = 11000;

/**
 * Stops two processes from migrating at the same time. migrate-mongo has its
 * own lock, but it starts index work it never waits for, which fails when the
 * connection closes; this one waits for everything it starts.
 */
async function acquireLock(db: Db): Promise<() => Promise<void>> {
  const locks = db.collection<{ _id: string; createdAt: Date }>(
    LOCK_COLLECTION,
  );
  await locks.createIndex(
    { createdAt: 1 },
    { expireAfterSeconds: LOCK_SECONDS },
  );
  try {
    await locks.insertOne({ _id: 'migrate', createdAt: new Date() });
  } catch (error) {
    if ((error as { code?: number }).code === DUPLICATE_KEY) {
      throw new Error('Could not migrate: another migration is running.');
    }
    throw error;
  }
  return async () => {
    await locks.deleteOne({ _id: 'migrate' });
  };
}

/**
 * Applies pending migrations and returns the names of the ones that ran.
 * `lock: false` is for a database that was just erased and has no other users.
 */
export async function migrateDatabase(
  uri: string,
  options: { lock?: boolean } = {},
): Promise<string[]> {
  const lock = options.lock ?? true;
  config.set({
    mongodb: { url: uri, databaseName: databaseNameFrom(uri) },
    migrationsDir,
    migrationFileExtension: '.js',
    changelogCollectionName: 'changelog',
    // The library's own lock is off; see acquireLock.
    lockCollectionName: 'changelog_lock',
    lockTtl: 0,
  });

  const { db, client } = await database.connect();
  try {
    const release = lock ? await acquireLock(db) : undefined;
    try {
      return await up(db, client);
    } finally {
      await release?.();
    }
  } finally {
    await client.close();
  }
}
