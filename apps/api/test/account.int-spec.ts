import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { connectDatabase, withDatabaseName } from '@mst/db';
import { seedDemo } from '@mst/domain';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

const PASSWORD = 'demo-password-123';

const address = (areaCode: string, line = '12 Temple Road') => ({
  label: 'Home',
  recipientName: 'Amma Perera',
  recipientPhone: '+94771234567',
  countryCode: 'LK',
  areaCode,
  line,
  coordinates: { lat: 6.9271, lng: 79.8612 },
  isDefault: true,
});

describe('addresses, contact messages and password reset over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  let redis: Redis;
  let area: string;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  const signIn = (identifier: string, password = PASSWORD) =>
    http().post('/api/v1/auth/login').send({ identifier, password });

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_account');
    await seedDemo(uri, 'test', { keepSchema: true });
    redis = new Redis(env.REDIS_URL);
    // Earlier runs may have used up the attempts in this local Redis.
    const used = await redis.keys('rl:*');
    if (used.length > 0) await redis.del(...used);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ ...env, MONGODB_URI: uri })],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();

    for (const who of ['buyer', 'admin', 'lk.ops']) {
      const response = await signIn(`${who}@demo.test`).expect(200);
      tokens[who] = response.body.tokens.accessToken;
    }
    // A second customer, to prove people cannot reach each other's addresses.
    const other = await http()
      .post('/api/v1/auth/register')
      .send({
        name: 'Other Buyer',
        email: 'other@example.com',
        password: 'another-long-password',
      })
      .expect(201);
    tokens.other = other.body.tokens.accessToken;

    const areas = await http().get('/api/v1/markets/LK/areas').expect(200);
    area = areas.body.areas[0].code;
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  describe('saved addresses', () => {
    let id: string;

    it('requires a signed-in customer', async () => {
      await http().get('/api/v1/addresses').expect(401);
      await http().post('/api/v1/addresses').send(address(area)).expect(401);
    });

    it('saves, lists, edits and removes an address', async () => {
      const created = await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send(address(area))
        .expect(201);
      id = created.body.id;
      expect(created.body).toMatchObject({
        line: '12 Temple Road',
        isDefault: true,
        countryCode: 'LK',
      });
      expect(created.body.areaName).toBeTruthy();

      const listed = await http()
        .get('/api/v1/addresses')
        .set(as('buyer'))
        .expect(200);
      expect(listed.body.addresses).toHaveLength(1);

      const edited = await http()
        .post(`/api/v1/addresses/${id}`)
        .set(as('buyer'))
        .send(address(area, '99 New Lane'))
        .expect(200);
      expect(edited.body.line).toBe('99 New Lane');
    });

    it('never shows or changes another customer’s address', async () => {
      const theirs = await http()
        .get('/api/v1/addresses')
        .set(as('other'))
        .expect(200);
      expect(theirs.body.addresses).toEqual([]);

      await http()
        .post(`/api/v1/addresses/${id}`)
        .set(as('other'))
        .send(address(area, 'Stolen Street'))
        .expect(404);
      await http()
        .delete(`/api/v1/addresses/${id}`)
        .set(as('other'))
        .expect(404);

      const mine = await http()
        .get('/api/v1/addresses')
        .set(as('buyer'))
        .expect(200);
      expect(mine.body.addresses[0].line).toBe('99 New Lane');
    });

    it('rejects an area from another country and unknown fields', async () => {
      await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send({
          ...address(area),
          countryCode: 'QA',
          zone: '56',
          building: '12',
          coordinates: { lat: 25.2854, lng: 51.531 },
        })
        // A well-formed Qatar address, but the area belongs to Sri Lanka.
        .expect(422);
      await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send({ ...address(area), countryCode: 'QA' })
        // A Sri Lankan pin on a Qatar address, and no Qatar zone or building.
        .expect(400);
      await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send({ ...address(area), userId: 'a'.repeat(24) })
        .expect(400);
    });

    it('keeps one default address', async () => {
      await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send(address(area, 'Second Street'))
        .expect(201);
      const listed = await http()
        .get('/api/v1/addresses')
        .set(as('buyer'))
        .expect(200);
      const defaults = listed.body.addresses.filter(
        (a: { isDefault: boolean }) => a.isDefault,
      );
      expect(defaults).toHaveLength(1);
      expect(defaults[0].line).toBe('Second Street');
    });

    it('removes an address', async () => {
      await http()
        .delete(`/api/v1/addresses/${id}`)
        .set(as('buyer'))
        .expect(204);
      const listed = await http()
        .get('/api/v1/addresses')
        .set(as('buyer'))
        .expect(200);
      expect(listed.body.addresses).toHaveLength(1);
    });
  });

  describe('contact messages', () => {
    const message = {
      name: 'Visitor',
      email: 'visitor@example.com',
      message: 'Do you deliver to Kandy on Sundays?',
    };

    it('takes a message without signing in, and checks it', async () => {
      await http().post('/api/v1/contact').send(message).expect(201);
      await http()
        .post('/api/v1/contact')
        .send({ ...message, message: 'short' })
        .expect(400);
      await http()
        .post('/api/v1/contact')
        .send({ ...message, email: 'not-an-email' })
        .expect(400);
    });

    it('lets only the group admin read messages', async () => {
      await http().get('/api/v1/staff/messages').expect(401);
      await http().get('/api/v1/staff/messages').set(as('buyer')).expect(403);
      await http().get('/api/v1/staff/messages').set(as('lk.ops')).expect(403);

      const read = await http()
        .get('/api/v1/staff/messages')
        .set(as('admin'))
        .expect(200);
      expect(read.body.messages[0]).toMatchObject({
        name: 'Visitor',
        email: 'visitor@example.com',
      });
    });

    it('limits how many messages one address can send', async () => {
      const key = await redis.keys('rl:contact-ip*');
      if (key.length > 0) await redis.del(...key);
      let last = 0;
      for (let i = 0; i < 7; i++) {
        last = (await http().post('/api/v1/contact').send(message)).status;
      }
      expect(last).toBe(429);
      const used = await redis.keys('rl:contact-ip*');
      if (used.length > 0) await redis.del(...used);
    });
  });

  describe('password reset', () => {
    const email = 'other@example.com';
    const next = 'a-brand-new-password';

    const forgot = (identifier = email) =>
      http().post('/api/v1/auth/password/forgot').send({ identifier });

    it('answers the same for an account that does not exist', async () => {
      const known = await forgot().expect(202);
      const unknown = await forgot('nobody@example.com').expect(202);
      expect(known.body.sent).toBe(true);
      expect(unknown.body.sent).toBe(true);
      // Only a real account gets a code, and only outside production.
      expect(known.body.devCode).toMatch(/^\d{6}$/);
      expect(unknown.body.devCode).toBeUndefined();
    });

    it('refuses a wrong code and a reused token', async () => {
      const { body } = await forgot().expect(202);
      await http()
        .post('/api/v1/auth/password/verify')
        .send({ identifier: email, code: '000000' })
        .expect(422);

      const verified = await http()
        .post('/api/v1/auth/password/verify')
        .send({ identifier: email, code: body.devCode })
        .expect(200);
      const resetToken = verified.body.resetToken as string;

      await http()
        .post('/api/v1/auth/password/reset')
        .send({ resetToken, newPassword: 'short' })
        .expect(400);
      await http()
        .post('/api/v1/auth/password/reset')
        .send({ resetToken, newPassword: next })
        .expect(204);
      // The token works once.
      await http()
        .post('/api/v1/auth/password/reset')
        .send({ resetToken, newPassword: 'yet-another-password' })
        .expect(422);
    });

    it('signs the person out everywhere and accepts the new password', async () => {
      await http().get('/api/v1/auth/me').set(as('other')).expect(401);
      await signIn(email, 'another-long-password').expect(401);
      await signIn(email, next).expect(200);
    });

    it('does not accept a code for another account', async () => {
      const { body } = await forgot().expect(202);
      await http()
        .post('/api/v1/auth/password/verify')
        .send({ identifier: 'buyer@demo.test', code: body.devCode })
        .expect(422);
    });
  });
});
