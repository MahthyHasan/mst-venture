import { z } from 'zod';

const nodeEnv = z
  .enum(['development', 'test', 'production'])
  .default('development');

const logLevel = z
  .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
  .default('info');

const mongoUri = z
  .string()
  .regex(
    /^mongodb(\+srv)?:\/\//,
    'must start with mongodb:// or mongodb+srv://',
  );

const redisUrl = z
  .string()
  .regex(/^rediss?:\/\//, 'must start with redis:// or rediss://');

export const dbEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  MONGODB_URI: mongoUri,
});

export const workerEnvSchema = z.object({
  NODE_ENV: nodeEnv,
  LOG_LEVEL: logLevel,
  MONGODB_URI: mongoUri,
  REDIS_URL: redisUrl,
});

export const apiEnvSchema = workerEnvSchema.extend({
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
});

export type DbEnv = z.output<typeof dbEnvSchema>;
export type WorkerEnv = z.output<typeof workerEnvSchema>;
export type ApiEnv = z.output<typeof apiEnvSchema>;
