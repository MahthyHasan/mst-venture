import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

describe('health with real services', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(env)],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('reports the database and Redis as up', async () => {
    await vi.waitFor(
      async () => {
        const response = await request(app.getHttpServer()).get(
          '/api/v1/health',
        );
        expect(response.body).toEqual({
          status: 'ok',
          checks: { database: { status: 'up' }, redis: { status: 'up' } },
        });
      },
      { timeout: 10_000 },
    );
  });
});
