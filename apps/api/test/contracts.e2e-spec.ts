import { createApiClient } from '@mst/contracts';
import type { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApp } from '../src/app.setup.js';
import { HealthController } from '../src/health/health.controller.js';
import { HEALTH_CHECKS, HealthService } from '../src/health/health.service.js';
import { MarketsController } from '../src/markets/markets.controller.js';
import { MarketsService } from '../src/markets/markets.service.js';
import { OpenApiController } from '../src/openapi/openapi.controller.js';

const stored = {
  _id: 'internal-id',
  organizationId: 'internal-organization',
  countryCode: 'QA',
  name: 'Qatar',
  currency: 'QAR',
  currencyExponent: 2,
  timeZone: 'Asia/Qatar',
  isEnabled: false,
};

const marketModel = {
  find: () => ({ sort: () => ({ lean: async () => [stored] }) }),
};

describe('API contracts (e2e)', () => {
  let app: INestApplication<App>;
  let baseUrl: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController, MarketsController, OpenApiController],
      providers: [
        HealthService,
        MarketsService,
        { provide: HEALTH_CHECKS, useValue: [] },
        { provide: getModelToken('Market'), useValue: marketModel },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers every contract route through the typed client', async () => {
    const client = createApiClient({ baseUrl });

    await expect(client.healthLive()).resolves.toEqual({ status: 'ok' });
    await expect(client.health()).resolves.toMatchObject({ status: 'ok' });
    await expect(client.markets()).resolves.toMatchObject({
      markets: [{ countryCode: 'QA' }],
    });
  });

  it('does not publish internal fields', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/markets')
      .expect(200);

    expect(response.text).not.toContain('internal');
  });

  it('serves the OpenAPI document', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/openapi.json')
      .expect(200);

    expect(response.body.paths).toHaveProperty(['/api/v1/markets']);
  });
});
