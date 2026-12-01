import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import {
  connectDatabase,
  getModels,
  resetDatabase,
  withDatabaseName,
  type Models,
} from '@mst/db';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from './auth.service.js';
import {
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
  SessionService,
} from './session.service.js';
import { AccessTokens } from './tokens.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_domain',
);

const DAY = 24 * 60 * 60 * 1000;
const person = {
  name: 'Nimal',
  email: 'nimal@example.com',
  phone: '+94771234567',
  password: 'a-long-password',
};

describe('accounts and sessions', () => {
  let connection: Connection;
  let models: Models;
  let sessions: SessionService;
  let auth: AuthService;
  let clock: Date;

  const advance = (milliseconds: number) => {
    clock = new Date(clock.getTime() + milliseconds);
  };

  beforeAll(async () => {
    await resetDatabase(uri, 'test', { keepSchema: true });
    connection = await connectDatabase(uri);
    models = getModels(connection);
    sessions = new SessionService(
      models,
      new AccessTokens('test-secret-test-secret-test-secret'),
      () => clock,
    );
    auth = new AuthService(models, sessions);
  });

  beforeEach(async () => {
    // A real, current time: the database also expires old sessions.
    clock = new Date();
    await models.User.deleteMany({});
    await models.Session.deleteMany({});
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  describe('registration and login', () => {
    it('never stores or returns the password', async () => {
      const result = await auth.register(person);
      const stored = await connection.collection('users').findOne({});

      expect(JSON.stringify(stored)).not.toContain(person.password);
      expect(JSON.stringify(result)).not.toContain('argon2');
      expect(
        (await models.User.findOne().orFail()).passwordHash,
      ).toBeUndefined();
    });

    it('signs in by email or phone', async () => {
      await auth.register(person);

      for (const identifier of ['NIMAL@example.com', '+94 77 123 4567']) {
        const result = await auth.login({
          identifier,
          password: person.password,
        });
        expect(result.user.name).toBe('Nimal');
      }
    });

    it('gives the same answer for every failed login', async () => {
      await auth.register(person);
      const attempts = [
        { identifier: person.email, password: 'wrong-password' },
        { identifier: 'nobody@example.com', password: person.password },
        { identifier: 'not a phone', password: person.password },
      ];
      await models.User.create({
        organizationId: (await models.Organization.findOne().orFail())._id,
        name: 'Blocked',
        email: 'blocked@example.com',
        passwordHash: (
          await models.User.findOne().select('+passwordHash').orFail()
        ).passwordHash,
        status: 'suspended',
      });
      attempts.push({
        identifier: 'blocked@example.com',
        password: person.password,
      });

      const messages = await Promise.all(
        attempts.map((attempt) =>
          auth.login(attempt).catch((error: Error) => error.message),
        ),
      );

      expect(new Set(messages).size).toBe(1);
    });

    it.each(['email', 'phone'] as const)(
      'refuses a duplicate %s',
      async (field) => {
        await auth.register(person);

        await expect(
          auth.register({
            name: 'Other',
            [field]: person[field],
            password: 'another-password',
          }),
        ).rejects.toMatchObject({ code: 'CONFLICT' });
      },
    );

    it('creates one account from simultaneous registrations', async () => {
      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () => auth.register(person)),
      );

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await models.User.countDocuments()).toBe(1);
    });

    it('allows many accounts without a phone number', async () => {
      await auth.register({
        name: 'A',
        email: 'a@example.com',
        password: person.password,
      });
      await auth.register({
        name: 'B',
        email: 'b@example.com',
        password: person.password,
      });

      expect(await models.User.countDocuments()).toBe(2);
    });
  });

  describe('sessions', () => {
    const signIn = async () => (await auth.register(person)).tokens;

    it('stores only token hashes', async () => {
      const tokens = await signIn();
      const stored = JSON.stringify(
        await connection.collection('sessions').findOne({}),
      );

      expect(stored).not.toContain(tokens.refreshToken.split('.')[1]);
      expect(stored).not.toContain(tokens.accessToken);
    });

    it('rotates the refresh token', async () => {
      const first = await signIn();
      const second = await sessions.refresh(first.refreshToken);

      expect(second.refreshToken).not.toBe(first.refreshToken);
      await expect(
        sessions.authenticate(second.accessToken),
      ).resolves.toBeDefined();
      await expect(
        sessions.refresh(second.refreshToken),
      ).resolves.toBeDefined();
    });

    it('revokes the session when an old token is reused', async () => {
      const first = await signIn();
      const second = await sessions.refresh(first.refreshToken);

      await expect(sessions.refresh(first.refreshToken)).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      });
      await expect(sessions.refresh(second.refreshToken)).rejects.toThrow();
      await expect(sessions.authenticate(second.accessToken)).rejects.toThrow();
      const stored = await models.Session.findOne().orFail();
      expect(stored.revokedReason).toBe('reuse');
    });

    it('ignores a guessed token for a real session', async () => {
      const tokens = await signIn();
      const [sessionId] = tokens.refreshToken.split('.');

      await expect(
        sessions.refresh(`${sessionId}.${'x'.repeat(43)}`),
      ).rejects.toThrow();
      await expect(
        sessions.refresh(tokens.refreshToken),
      ).resolves.toBeDefined();
    });

    it('lets at most one of two simultaneous refreshes succeed', async () => {
      const tokens = await signIn();
      const results = await Promise.allSettled([
        sessions.refresh(tokens.refreshToken),
        sessions.refresh(tokens.refreshToken),
      ]);

      expect(
        results.filter((r) => r.status === 'fulfilled').length,
      ).toBeLessThanOrEqual(1);
      expect((await models.Session.findOne().orFail()).revokedReason).toBe(
        'reuse',
      );
    });

    it('ends after 30 days without use', async () => {
      const tokens = await signIn();
      advance(SESSION_IDLE_MS + 1000);

      await expect(sessions.refresh(tokens.refreshToken)).rejects.toThrow();
    });

    it('ends after 90 days even when used', async () => {
      let tokens = await signIn();
      const limit = clock.getTime() + SESSION_MAX_MS;

      for (let day = 25; day <= 75; day += 25) {
        advance(25 * DAY);
        tokens = await sessions.refresh(tokens.refreshToken);
      }
      expect(Date.parse(tokens.refreshTokenExpiresAt)).toBe(limit);
      advance(16 * DAY);

      await expect(sessions.refresh(tokens.refreshToken)).rejects.toThrow();
    });

    it('stops access at once when the account is suspended', async () => {
      const tokens = await signIn();
      await models.User.updateOne({}, { status: 'suspended' });

      await expect(sessions.authenticate(tokens.accessToken)).rejects.toThrow();
      await expect(sessions.refresh(tokens.refreshToken)).rejects.toThrow();
    });

    it('lists and revokes only your own sessions', async () => {
      const mine = await signIn();
      const other = await auth.register({
        name: 'Other',
        email: 'other@example.com',
        password: 'another-password',
      });
      const me = await sessions.authenticate(mine.accessToken);
      const them = await sessions.authenticate(other.tokens.accessToken);

      const list = await sessions.list(me);
      expect(list.sessions).toHaveLength(1);
      expect(list.sessions[0]?.current).toBe(true);

      await expect(
        sessions.revokeOwn(me, them.sessionId),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        sessions.authenticate(other.tokens.accessToken),
      ).resolves.toBeDefined();
    });

    it('signs out every session', async () => {
      const first = await signIn();
      const second = await auth.login({
        identifier: person.email,
        password: person.password,
      });
      const me = await sessions.authenticate(first.accessToken);

      expect(await sessions.revokeAll(me.userId, 'logout')).toBe(2);
      await expect(
        sessions.authenticate(second.tokens.accessToken),
      ).rejects.toThrow();
    });
  });
});
