import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { connectDatabase } from './connection.js';
import { migrateDatabase } from './migrate.js';
import { resetDatabase } from './reset.js';
import { seedDatabase } from './seed.js';

async function main(command: string | undefined): Promise<void> {
  loadRootEnv();
  const env = parseEnv(dbEnvSchema);

  switch (command) {
    case 'migrate': {
      const applied = await migrateDatabase(env.MONGODB_URI);
      console.log(
        `Migrations applied: ${applied.join(', ') || 'none pending'}`,
      );
      break;
    }
    case 'seed': {
      const connection = await connectDatabase(env.MONGODB_URI);
      try {
        await seedDatabase(connection);
      } finally {
        await connection.close();
      }
      console.log('Seed data is in place.');
      break;
    }
    case 'reset':
      await resetDatabase(env.MONGODB_URI, env.NODE_ENV);
      console.log('Database erased, migrated and seeded.');
      break;
    default:
      throw new Error('Usage: node dist/cli.js <migrate|seed|reset>');
  }
}

try {
  await main(process.argv[2]);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
