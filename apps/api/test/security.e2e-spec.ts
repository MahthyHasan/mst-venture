import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { configureApp } from '../src/app.setup.js';
import {
  MemoryStore,
  RateLimit,
  RateLimitGuard,
  RateLimiter,
} from '../src/security/rate-limit.js';

@Controller('sample')
class SampleController {
  @Post('ip')
  @RateLimit({ name: 'ip', limit: 3, windowSeconds: 60 })
  byAddress() {
    return { ok: true };
  }

  @Post('account')
  @RateLimit({ name: 'account', limit: 2, windowSeconds: 60, by: 'identifier' })
  byAccount(@Body() _body: unknown) {
    return { ok: true };
  }
}

describe('rate limits and security headers (e2e)', () => {
  let app: INestApplication<App>;
  let clock: number;

  beforeEach(async () => {
    clock = 1_000_000;
    const moduleRef = await Test.createTestingModule({
      controllers: [SampleController],
      providers: [
        {
          provide: RateLimiter,
          useValue: new RateLimiter(new MemoryStore(() => clock)),
        },
        { provide: APP_GUARD, useClass: RateLimitGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  it('blocks the call after the limit and says when to retry', async () => {
    for (let i = 0; i < 3; i++)
      await http().post('/api/v1/sample/ip').expect(201);

    const blocked = await http().post('/api/v1/sample/ip').expect(429);

    expect(blocked.headers['retry-after']).toBe('60');
    expect(blocked.body.error).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  });

  it('starts counting again after the window', async () => {
    for (let i = 0; i < 4; i++) await http().post('/api/v1/sample/ip');
    clock += 61_000;

    await http().post('/api/v1/sample/ip').expect(201);
  });

  it('limits one account without blocking others', async () => {
    const attempt = (identifier: string) =>
      http().post('/api/v1/sample/account').send({ identifier });
    await attempt('Nimal@Example.com').expect(201);
    await attempt(' nimal@example.com ').expect(201);

    await attempt('NIMAL@example.com').expect(429);
    await attempt('someone.else@example.com').expect(201);
  });

  it('does not limit a call that names no account', async () => {
    for (let i = 0; i < 5; i++) {
      await http().post('/api/v1/sample/account').send({}).expect(201);
    }
  });

  it('sets browser protection headers and hides the framework', async () => {
    const response = await http().post('/api/v1/sample/ip').expect(201);

    expect(response.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
    });
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['strict-transport-security']).toBeUndefined();
  });
});
