import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, seedDemo } from './seed-demo.js';

try {
  loadRootEnv();
  const env = parseEnv(dbEnvSchema);
  await seedDemo(env.MONGODB_URI, env.NODE_ENV);
  console.log('Demo data is ready. Accounts (local demonstration only):');
  for (const account of DEMO_ACCOUNTS) console.log(`  ${account.email}`);
  console.log(`  Password for all: ${DEMO_PASSWORD}`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
