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

export const apiEnvSchema = workerEnvSchema
  .extend({
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    /**
     * Set to true only behind a trusted load balancer, so the real caller
     * address is read from it. Otherwise callers could fake their address.
     */
    TRUST_PROXY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** File storage for product photos: Amazon S3, or a local stand-in. */
    S3_BUCKET: z.string().min(1),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_ENDPOINT: z.url().optional(),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    /** Signs access tokens. */
    JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
    /** Encrypts two-step sign-in secrets stored in the database. */
    MFA_ENCRYPTION_KEY: z
      .string()
      .min(32, 'must be at least 32 characters')
      .default('dev-only-mfa-key-not-for-production-0000'),
    /**
     * Group and country admins must set up two-step sign-in before they can
     * work. On by default in production; off locally so demos stay quick.
     */
    ADMIN_MFA_REQUIRED: z.enum(['true', 'false']).optional(),
  })
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' || !env.JWT_SECRET.startsWith('dev-only'),
    {
      path: ['JWT_SECRET'],
      message: 'the development example cannot be used in production',
    },
  )
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' ||
      !env.MFA_ENCRYPTION_KEY.startsWith('dev-only'),
    {
      path: ['MFA_ENCRYPTION_KEY'],
      message: 'the development default cannot be used in production',
    },
  )
  .transform((env) => ({
    ...env,
    ADMIN_MFA_REQUIRED:
      env.ADMIN_MFA_REQUIRED === undefined
        ? env.NODE_ENV === 'production'
        : env.ADMIN_MFA_REQUIRED === 'true',
  }));

export type DbEnv = z.output<typeof dbEnvSchema>;
export type WorkerEnv = z.output<typeof workerEnvSchema>;
export type ApiEnv = z.output<typeof apiEnvSchema>;
