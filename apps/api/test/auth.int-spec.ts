import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import {
  apiRoutes,
  createApiClient,
  type RouteContract,
  type TokenPair,
} from '@mst/contracts';
import { connectDatabase, resetDatabase, withDatabaseName } from '@mst/db';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

const person = {
  name: 'Fathima',
  email: 'fathima@example.com',
  password: 'a-long-password',
};

describe('authentication over HTTP', () => {
  let app: INestApplication<App>;
  let baseUrl: string;
  let uri: string;
  let tokens: TokenPair | undefined;

  const client = () =>
    createApiClient({ baseUrl, getAccessToken: () => tokens?.accessToken });
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_auth');
    await resetDatabase(uri, 'test', { keepSchema: true });
    // Earlier runs may have used up the attempts in this local Redis.
    const redis = new Redis(env.REDIS_URL);
    const used = await redis.keys('rl:*');
    if (used.length > 0) await redis.del(...used);
    redis.disconnect();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ ...env, MONGODB_URI: uri })],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    await app?.close();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  const routes: [string, RouteContract][] = Object.entries(apiRoutes);

  it.each(routes)(
    '%s exists and enforces its declared access',
    async (_name, route) => {
      const path = `/api/v1${route.path
        .replace('{id}', 'a'.repeat(24))
        .replace('{country}', 'LK')}`;
      const response = await http()[route.method](path);

      if (route.access === 'bearer') {
        expect(response.status).toBe(401);
      } else {
        // A closed market answers 404, so only sign-in refusals matter here.
        expect(response.status).not.toBe(401);
        expect(response.text).not.toContain('Cannot ');
      }
    },
  );

  it('registers, signs in and reads the account', async () => {
    const registered = await client().register(person);
    expect(registered.user).toMatchObject({ email: person.email });

    const signedIn = await client().login({
      identifier: person.email,
      password: person.password,
    });
    tokens = signedIn.tokens;

    await expect(client().me()).resolves.toEqual(registered.user);
    await expect(client().sessions()).resolves.toMatchObject({
      sessions: [{}, {}],
    });
  });

  it('answers 409 for a duplicate and 401 for a wrong password', async () => {
    await expect(client().register(person)).rejects.toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    await expect(
      client().login({ identifier: person.email, password: 'wrong-password' }),
    ).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
  });

  it('never echoes a password in a validation error', async () => {
    const response = await http()
      .post('/api/v1/auth/register')
      .send({ ...person, password: 'hunter2' })
      .expect(400);

    expect(response.text).not.toContain('hunter2');
  });

  it('refuses extra fields and query-style login values', async () => {
    await http()
      .post('/api/v1/auth/register')
      .send({ ...person, email: 'x@example.com', status: 'active' })
      .expect(400);
    await http()
      .post('/api/v1/auth/login')
      .send({ identifier: { $ne: null }, password: person.password })
      .expect(400);
  });

  it('tells caches not to store tokens', async () => {
    const response = await http()
      .post('/api/v1/auth/login')
      .send({ identifier: person.email, password: person.password })
      .expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('refreshes, then rejects the replaced token', async () => {
    const old = tokens!.refreshToken;
    tokens = await client().refresh(old);
    await expect(client().me()).resolves.toBeDefined();

    await expect(client().refresh(old)).rejects.toMatchObject({ status: 401 });
    await expect(client().me()).rejects.toMatchObject({ status: 401 });
  });

  it('signs out immediately', async () => {
    tokens = (
      await client().login({
        identifier: person.email,
        password: person.password,
      })
    ).tokens;

    await client().logout();

    await expect(client().me()).rejects.toMatchObject({ status: 401 });
  });

  it('blocks repeated wrong passwords for one account', async () => {
    const attempt = (password: string, identifier = 'guess-me@example.com') =>
      http().post('/api/v1/auth/login').send({ identifier, password });

    for (let i = 0; i < 8; i++) await attempt('wrong-password').expect(401);
    const blocked = await attempt('wrong-password').expect(429);

    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
    // While blocked, even a correct password gets no answer about it.
    await attempt(person.password, 'guess-me@example.com').expect(429);
    // Other accounts are not affected.
    await attempt(person.password, person.email).expect(200);
  });
});
