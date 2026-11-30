import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export class EnvValidationError extends Error {
  override readonly name = 'EnvValidationError';
}

/** Walks up from `start` to the folder that holds pnpm-workspace.yaml. */
export function findWorkspaceRoot(start = process.cwd()): string | undefined {
  let current = start;
  for (;;) {
    if (existsSync(join(current, 'pnpm-workspace.yaml'))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * Loads the root `.env` file when there is one. Variables that are already set
 * win, so values provided by the hosting platform are never overwritten.
 */
export function loadRootEnv(start = process.cwd()): void {
  const root = findWorkspaceRoot(start);
  if (!root) return;
  const file = join(root, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

/**
 * Validates environment variables. The error names each bad variable but never
 * prints its value, because values can be secrets.
 */
export function parseEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: Record<string, string | undefined> = process.env,
): z.output<Schema> {
  // An empty value such as `REDIS_URL=` counts as missing.
  const values = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== ''),
  );
  const result = schema.safeParse(values);
  if (result.success) return result.data;

  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join('.');
    const reason = values[name] === undefined ? 'is missing' : issue.message;
    return `  - ${name}: ${reason}`;
  });
  throw new EnvValidationError(
    [
      'Invalid environment configuration:',
      ...problems,
      'See .env.example for the expected variables.',
    ].join('\n'),
  );
}
