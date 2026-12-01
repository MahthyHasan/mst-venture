import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { connectDatabase, withDatabaseName } from '@mst/db';
import { codeAt, seedDemo, stepOf } from '@mst/domain';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

const PASSWORD = 'demo-password-123';

describe('two-step sign-in, staff team, setup and verification over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  let redis: Redis;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const login = (identifier: string, extra: object = {}) =>
    http()
      .post('/api/v1/auth/login')
      .send({ identifier, password: PASSWORD, ...extra });

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, {
      ...process.env,
      LOG_LEVEL: 'silent',
      ADMIN_MFA_REQUIRED: 'true',
    });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_staff_http');
    await seedDemo(uri, 'test', { keepSchema: true });
    redis = new Redis(env.REDIS_URL);
    const used = await redis.keys('rl:*');
    if (used.length > 0) await redis.del(...used);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ ...env, MONGODB_URI: uri })],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();

    for (const who of ['admin', 'lk.ops', 'qa.ops', 'lk.driver', 'buyer']) {
      const response = await login(`${who}@demo.test`).expect(200);
      tokens[who] = response.body.tokens.accessToken;
    }
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  /** Sets up two-step sign-in as an authenticator app would. */
  async function enrol(who: string) {
    const setup = await http()
      .post('/api/v1/auth/mfa/setup')
      .set(as(who))
      .expect(200);
    const secret = setup.body.secret as string;
    const code = codeAt(secret, stepOf(new Date()));
    const enabled = await http()
      .post('/api/v1/auth/mfa/enable')
      .set(as(who))
      .send({ code })
      .expect(200);
    return {
      secret,
      usedStep: stepOf(new Date()),
      recoveryCodes: enabled.body.recoveryCodes as string[],
    };
  }

  describe('admins must set up two-step sign-in', () => {
    it('keeps their session but refuses staff routes until they do', async () => {
      const me = await http()
        .get('/api/v1/auth/me')
        .set(as('lk.ops'))
        .expect(200);
      expect(me.body.mfaSetupRequired).toBe(true);

      await http().get('/api/v1/staff/orders').set(as('lk.ops')).expect(403);
      await http().get('/api/v1/staff/team').set(as('lk.ops')).expect(403);
      await http().get('/api/v1/staff/setup').set(as('admin')).expect(403);
    });

    it('does not hold back ordinary staff or customers', async () => {
      await http().get('/api/v1/driver/jobs').set(as('lk.driver')).expect(200);
      const me = await http()
        .get('/api/v1/auth/me')
        .set(as('buyer'))
        .expect(200);
      expect(me.body.mfaSetupRequired).toBeUndefined();
    });

    it('gives access after setup, and asks for the code at the next sign-in', async () => {
      const { recoveryCodes } = await enrol('lk.ops');
      expect(recoveryCodes).toHaveLength(8);
      await http().get('/api/v1/staff/orders').set(as('lk.ops')).expect(200);

      const asked = await login('lk.ops@demo.test').expect(401);
      expect(asked.body.error.code).toBe('MFA_REQUIRED');
      const wrong = await login('lk.ops@demo.test', {
        mfaCode: '000000',
      }).expect(401);
      expect(wrong.body.error.code).toBe('UNAUTHORIZED');

      // A recovery code works once.
      await login('lk.ops@demo.test', { mfaCode: recoveryCodes[0] }).expect(
        200,
      );
      await login('lk.ops@demo.test', { mfaCode: recoveryCodes[0] }).expect(
        401,
      );
    });

    it('does not let an admin turn it off', async () => {
      const response = await http()
        .post('/api/v1/auth/mfa/disable')
        .set(as('lk.ops'))
        .send({ password: PASSWORD, code: '000000' });
      expect(response.status).toBe(403);
    });

    it('never returns the secret again after setup', async () => {
      const me = await http()
        .get('/api/v1/auth/me')
        .set(as('lk.ops'))
        .expect(200);
      expect(JSON.stringify(me.body)).not.toMatch(/secret|recovery/i);
    });
  });

  describe('staff team', () => {
    beforeAll(async () => {
      await enrol('admin');
      await enrol('qa.ops');
    });

    const invite = (who: string, body: object) =>
      http().post('/api/v1/staff/team/invitations').set(as(who)).send(body);

    it('invites, accepts once, and signs the new person in', async () => {
      const sent = await invite('lk.ops', {
        name: 'New Picker',
        email: 'picker@example.com',
        role: 'warehouse_staff',
        countryCode: 'LK',
      }).expect(201);
      const token = sent.body.devToken as string;
      expect(sent.body.invitation.status).toBe('pending');

      await http()
        .post('/api/v1/auth/invitations/accept')
        .send({ token, password: 'a-long-password-1' })
        .expect(204);
      await http()
        .post('/api/v1/auth/invitations/accept')
        .send({ token, password: 'a-long-password-2' })
        .expect(422);

      const signedIn = await http()
        .post('/api/v1/auth/login')
        .send({
          identifier: 'picker@example.com',
          password: 'a-long-password-1',
        })
        .expect(200);
      expect(signedIn.body.user.roles).toEqual([
        { role: 'warehouse_staff', countryCode: 'LK' },
      ]);
    });

    it('refuses a country admin who tries to go beyond their limits', async () => {
      await invite('lk.ops', {
        name: 'X',
        email: 'x@example.com',
        role: 'warehouse_staff',
        countryCode: 'QA',
      }).expect(403);
      await invite('lk.ops', {
        name: 'X',
        email: 'x@example.com',
        role: 'country_admin',
        countryCode: 'LK',
      }).expect(403);
      await invite('lk.ops', {
        name: 'X',
        email: 'x@example.com',
        role: 'warehouse_staff',
        countryCode: 'LK',
        status: 'active',
      }).expect(400);
    });

    it('suspends a person at once, and only within the admin’s country', async () => {
      const team = await http()
        .get('/api/v1/staff/team')
        .set(as('lk.ops'))
        .expect(200);
      const driver = team.body.members.find(
        (m: { email?: string }) => m.email === 'lk.driver@demo.test',
      );

      await http()
        .post(`/api/v1/staff/team/members/${driver.id}/suspend`)
        .set(as('qa.ops'))
        .expect(404);
      await http().get('/api/v1/driver/jobs').set(as('lk.driver')).expect(200);

      await http()
        .post(`/api/v1/staff/team/members/${driver.id}/suspend`)
        .set(as('lk.ops'))
        .expect(200);
      await http().get('/api/v1/driver/jobs').set(as('lk.driver')).expect(401);
      await login('lk.driver@demo.test').expect(401);

      await http()
        .post(`/api/v1/staff/team/members/${driver.id}/activate`)
        .set(as('lk.ops'))
        .expect(200);
      await login('lk.driver@demo.test').expect(200);
    });

    it('keeps the team list to the admin’s own country', async () => {
      const lk = await http()
        .get('/api/v1/staff/team')
        .set(as('lk.ops'))
        .expect(200);
      expect(JSON.stringify(lk.body)).not.toContain('qa.ops@demo.test');
      const group = await http()
        .get('/api/v1/staff/team')
        .set(as('admin'))
        .expect(200);
      expect(JSON.stringify(group.body)).toContain('qa.ops@demo.test');
    });

    it('is closed to customers, drivers and signed-out visitors', async () => {
      // The driver was signed out when suspended, so sign in again.
      const again = await login('lk.driver@demo.test').expect(200);
      tokens['lk.driver'] = again.body.tokens.accessToken;
      for (const who of ['buyer', 'lk.driver']) {
        await http().get('/api/v1/staff/team').set(as(who)).expect(403);
      }
      await http().get('/api/v1/staff/team').expect(401);
    });
  });

  describe('setup', () => {
    it('shows a country admin only their own country', async () => {
      const lk = await http()
        .get('/api/v1/staff/setup')
        .set(as('lk.ops'))
        .expect(200);
      expect(
        lk.body.markets.map((m: { countryCode: string }) => m.countryCode),
      ).toEqual(['LK']);
      expect(lk.body.branches.length).toBeGreaterThan(0);
    });

    it('lets only the group admin close a market', async () => {
      await http()
        .post('/api/v1/staff/setup/markets/LK')
        .set(as('lk.ops'))
        .send({ isEnabled: false })
        .expect(403);
      await http()
        .post('/api/v1/staff/setup/markets/QA')
        .set(as('admin'))
        .send({ isEnabled: false })
        .expect(204);
      // A closed market is not open to shoppers.
      await http().get('/api/v1/markets/QA/products').expect(404);
      await http()
        .post('/api/v1/staff/setup/markets/QA')
        .set(as('admin'))
        .send({ isEnabled: true })
        .expect(204);
      await http().get('/api/v1/markets/QA/products').expect(200);
    });

    it('adds a branch and refuses the other country', async () => {
      await http()
        .post('/api/v1/staff/setup/branches')
        .set(as('lk.ops'))
        .send({ countryCode: 'LK', code: 'galle-main', name: 'Galle branch' })
        .expect(201);
      await http()
        .post('/api/v1/staff/setup/branches')
        .set(as('lk.ops'))
        .send({ countryCode: 'QA', code: 'x-main', name: 'Not allowed' })
        .expect(403);
      await http()
        .post('/api/v1/staff/setup/branches')
        .set(as('lk.ops'))
        .send({ countryCode: 'LK', code: 'galle-main', name: 'Duplicate' })
        .expect(409);
    });

    it('records setup changes in the activity log', async () => {
      const log = await http()
        .get('/api/v1/staff/audit')
        .set(as('admin'))
        .expect(200);
      const actions = log.body.entries.map((e: { action: string }) => e.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'market.updated',
          'branch.created',
          'staff.invited',
          'staff.suspended',
          'auth.mfa_enabled',
        ]),
      );
    });
  });

  describe('verifying an email address', () => {
    it('sends a code, refuses a wrong one, and confirms the right one', async () => {
      const sent = await http()
        .post('/api/v1/account/verify/send')
        .set(as('buyer'))
        .send({ channel: 'email' })
        .expect(200);
      expect(sent.body.devCode).toMatch(/^\d{6}$/);

      const wrong = sent.body.devCode === '000000' ? '000001' : '000000';
      await http()
        .post('/api/v1/account/verify/confirm')
        .set(as('buyer'))
        .send({ channel: 'email', code: wrong })
        .expect(422);
      await http()
        .post('/api/v1/account/verify/confirm')
        .set(as('buyer'))
        .send({ channel: 'email', code: sent.body.devCode })
        .expect(204);
      await http()
        .post('/api/v1/account/verify/confirm')
        .set(as('buyer'))
        .send({ channel: 'email', code: sent.body.devCode })
        .expect(422);

      const me = await http()
        .get('/api/v1/auth/me')
        .set(as('buyer'))
        .expect(200);
      expect(me.body.emailVerified).toBe(true);
    });

    it('needs sign-in', async () => {
      await http()
        .post('/api/v1/account/verify/send')
        .send({ channel: 'email' })
        .expect(401);
    });
  });
});
