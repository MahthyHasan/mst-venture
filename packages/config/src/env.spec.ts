import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from './env.js';
import { apiEnvSchema } from './schemas.js';

const valid = {
  MONGODB_URI: 'mongodb://localhost:27027/mstventure',
  REDIS_URL: 'redis://localhost:6390',
  JWT_SECRET: 'test-secret-test-secret-test-secret',
  S3_BUCKET: 'photos',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
};

describe('parseEnv', () => {
  it('applies defaults to a valid configuration', () => {
    expect(parseEnv(apiEnvSchema, valid)).toMatchObject({
      NODE_ENV: 'development',
      API_PORT: 4000,
    });
  });

  it('names every missing variable', () => {
    expect(() => parseEnv(apiEnvSchema, {})).toThrow(EnvValidationError);
    expect(() => parseEnv(apiEnvSchema, {})).toThrow(
      /MONGODB_URI: is missing[\s\S]*REDIS_URL: is missing/,
    );
  });

  it('treats an empty value as missing', () => {
    expect(() => parseEnv(apiEnvSchema, { ...valid, REDIS_URL: '' })).toThrow(
      /REDIS_URL: is missing/,
    );
  });

  it('refuses the example token secret in production', () => {
    const example = { ...valid, JWT_SECRET: `dev-only-${'x'.repeat(40)}` };

    expect(() => parseEnv(apiEnvSchema, example)).not.toThrow();
    expect(() =>
      parseEnv(apiEnvSchema, { ...example, NODE_ENV: 'production' }),
    ).toThrow(/JWT_SECRET: the development example/);
  });

  it('refuses the development two-step key in production', () => {
    const production = {
      ...valid,
      NODE_ENV: 'production',
      JWT_SECRET: 'x'.repeat(40),
      TRACKING_SECRET: 't'.repeat(40),
    };
    expect(() => parseEnv(apiEnvSchema, production)).toThrow(
      /MFA_ENCRYPTION_KEY/,
    );
    expect(() =>
      parseEnv(apiEnvSchema, {
        ...production,
        MFA_ENCRYPTION_KEY: 'k'.repeat(40),
      }),
    ).not.toThrow();
  });

  it('requires admin two-step sign-in in production unless set otherwise', () => {
    const base = { ...valid, JWT_SECRET: 'x'.repeat(40) };
    const key = {
      MFA_ENCRYPTION_KEY: 'k'.repeat(40),
      TRACKING_SECRET: 't'.repeat(40),
    };
    expect(parseEnv(apiEnvSchema, base).ADMIN_MFA_REQUIRED).toBe(false);
    expect(
      parseEnv(apiEnvSchema, { ...base, ...key, NODE_ENV: 'production' })
        .ADMIN_MFA_REQUIRED,
    ).toBe(true);
    expect(
      parseEnv(apiEnvSchema, { ...base, ADMIN_MFA_REQUIRED: 'true' })
        .ADMIN_MFA_REQUIRED,
    ).toBe(true);
  });

  it('explains a bad value without printing it', () => {
    let message = '';
    try {
      parseEnv(apiEnvSchema, {
        ...valid,
        MONGODB_URI: 'postgres://user:hunter2@host/db',
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('MONGODB_URI: must start with mongodb://');
    expect(message).not.toContain('hunter2');
  });
});
