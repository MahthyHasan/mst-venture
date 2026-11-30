import { Body, Controller, Get, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoggerModule } from 'nestjs-pino';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { z } from 'zod';
import { configureApp } from '../src/app.setup.js';
import { loggerOptions } from '../src/common/logger.js';
import { HealthController } from '../src/health/health.controller.js';
import { HEALTH_CHECKS, HealthService } from '../src/health/health.service.js';

const schema = z.strictObject({ quantity: z.number().int().positive() });

@Controller('sample')
class SampleController {
  @Post()
  create(@Body({ schema }) body: z.infer<typeof schema>) {
    return body;
  }

  @Get('crash')
  crash(): never {
    throw new Error('password=hunter2');
  }
}

// Stands in for the database and Redis so these tests need no services.
const redis = { up: true };

describe('API basics (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [LoggerModule.forRoot(loggerOptions('silent'))],
      controllers: [HealthController, SampleController],
      providers: [
        HealthService,
        {
          provide: HEALTH_CHECKS,
          useValue: [
            { name: 'database', check: async () => {} },
            {
              name: 'redis',
              check: async () => {
                if (!redis.up) throw new Error('connect ECONNREFUSED');
              },
            },
          ],
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('reports healthy dependencies under /api/v1', async () => {
    redis.up = true;
    const response = await http().get('/api/v1/health').expect(200);

    expect(response.body).toEqual({
      status: 'ok',
      checks: { database: { status: 'up' }, redis: { status: 'up' } },
    });
  });

  it('answers 503 when a dependency is down, without internal details', async () => {
    redis.up = false;
    const response = await http().get('/api/v1/health').expect(503);

    expect(response.body.checks.redis).toEqual({ status: 'down' });
    expect(response.text).not.toContain('ECONNREFUSED');
  });

  it('stays live while a dependency is down', async () => {
    redis.up = false;
    await http().get('/api/v1/health/live').expect(200, { status: 'ok' });
  });

  it('echoes a request ID and puts it in errors', async () => {
    const response = await http()
      .get('/api/v1/missing')
      .set('x-request-id', 'trace-42')
      .expect(404);

    expect(response.headers['x-request-id']).toBe('trace-42');
    expect(response.body.error).toMatchObject({
      code: 'NOT_FOUND',
      requestId: 'trace-42',
    });
  });

  it('accepts a valid body', async () => {
    await http()
      .post('/api/v1/sample')
      .send({ quantity: 2 })
      .expect(201, { quantity: 2 });
  });

  it('lists what is wrong with an invalid body', async () => {
    const response = await http()
      .post('/api/v1/sample')
      .send({ quantity: -1 })
      .expect(400);

    expect(response.body.error.code).toBe('VALIDATION_FAILED');
    expect(response.body.error.details[0]).toContain('quantity');
  });

  it('uses the same error shape for broken JSON', async () => {
    const response = await http()
      .post('/api/v1/sample')
      .set('content-type', 'application/json')
      .send('{"quantity":')
      .expect(400);

    expect(response.body.error.code).toBe('BAD_REQUEST');
  });

  it('hides the cause of unexpected errors', async () => {
    const response = await http().get('/api/v1/sample/crash').expect(500);

    expect(response.body.error.message).toBe('Something went wrong.');
    expect(response.text).not.toContain('hunter2');
  });
});
