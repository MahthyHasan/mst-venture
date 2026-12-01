import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type { AddressInput } from '@mst/contracts';
import {
  connectDatabase,
  getModels,
  withDatabaseName,
  type Models,
} from '@mst/db';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../audit/audit.service.js';
import { seedDemo, DEMO_PASSWORD } from '../demo/seed-demo.js';
import { AuthService } from '../identity/auth.service.js';
import {
  SessionService,
  toRoles,
  type Principal,
} from '../identity/session.service.js';
import { AccessTokens } from '../identity/tokens.js';
import { AddressService } from './address.service.js';
import { ContactService } from './contact.service.js';
import {
  MAX_CODE_ATTEMPTS_PER_REQUEST,
  PasswordResetService,
  type Notifier,
  type ResetMessage,
} from './password-reset.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_account',
);

const home: AddressInput = {
  label: 'Home',
  recipientName: 'Amma',
  recipientPhone: '+94771234567',
  countryCode: 'LK',
  areaCode: 'colombo',
  line: '12 Temple Road',
  coordinates: { lat: 6.9271, lng: 79.8612 },
  isDefault: false,
};

describe('customer account features', () => {
  let connection: Connection;
  let models: Models;
  let clock: Date;
  const people: Record<string, Principal> = {};

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    models = getModels(connection);
    clock = new Date();
    for (const user of await models.User.find().lean()) {
      people[user.email!.split('@')[0]!] = {
        userId: user._id.toString(),
        sessionId: '0'.repeat(24),
        organizationId: user.organizationId.toString(),
        roles: toRoles(user.roles),
      };
    }
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  describe('saved addresses', () => {
    let addresses: AddressService;
    beforeEach(() => {
      addresses = new AddressService(connection, models);
    });

    it('makes the first address the default and keeps one default', async () => {
      const first = await addresses.create(people.buyer!, home);
      const second = await addresses.create(people.buyer!, {
        ...home,
        label: 'Office',
        isDefault: true,
      });

      const list = (await addresses.list(people.buyer!)).addresses;

      expect(first.isDefault).toBe(true);
      expect(second.isDefault).toBe(true);
      expect(list.filter((a) => a.isDefault)).toHaveLength(1);
      expect(list[0]?.id).toBe(second.id);
      expect(list[0]?.areaName).toBe('Colombo');
    });

    it('keeps a Qatar national address and the location of every address', async () => {
      const saved = await addresses.create(people.buyer!, {
        ...home,
        countryCode: 'QA',
        areaCode: 'doha',
        line: 'Building 12, Street 345, Zone 56',
        zone: '56',
        street: '345',
        building: '12',
        unit: '4B',
        coordinates: { lat: 25.2854, lng: 51.531 },
      });
      const lk = await addresses.create(people.buyer!, {
        ...home,
        label: 'Office',
        postalCode: '00700',
      });

      expect(saved).toMatchObject({
        zone: '56',
        street: '345',
        building: '12',
        unit: '4B',
        coordinates: { lat: 25.2854, lng: 51.531 },
      });
      expect(lk.postalCode).toBe('00700');
      const list = (await addresses.list(people.buyer!)).addresses;
      expect(list.every((a) => a.coordinates !== undefined)).toBe(true);
    });

    it('lets the next address take over when the default is removed', async () => {
      const first = await addresses.create(people.buyer!, home);
      const second = await addresses.create(people.buyer!, {
        ...home,
        label: 'Other',
      });

      await addresses.remove(people.buyer!, first.id);

      const [only] = (await addresses.list(people.buyer!)).addresses;
      expect(only).toMatchObject({ id: second.id, isDefault: true });
    });

    it('keeps each customer to their own addresses', async () => {
      const mine = await addresses.create(people.buyer!, home);
      const other = people['lk.ops']!;

      expect((await addresses.list(other)).addresses).toEqual([]);
      await expect(
        addresses.update(other, mine.id, { ...home, line: 'Stolen street' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(addresses.remove(other, mine.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      expect((await addresses.list(people.buyer!)).addresses[0]?.line).toBe(
        home.line,
      );
    });

    it('refuses an area that is not served, and too many addresses', async () => {
      await expect(
        addresses.create(people.buyer!, { ...home, areaCode: 'doha' }),
      ).rejects.toMatchObject({ code: 'INVALID' });

      for (let i = 0; i < 10; i++) await addresses.create(people.buyer!, home);
      await expect(addresses.create(people.buyer!, home)).rejects.toMatchObject(
        { code: 'CONFLICT' },
      );
    });
  });

  describe('contact form', () => {
    it('stores messages that only the group admin can read', async () => {
      const contact = new ContactService(models);
      await contact.create({
        name: 'Nimal',
        email: 'nimal@example.com',
        message: 'Do you deliver to Galle?',
      });

      const { messages } = await contact.list(people.admin!);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({ email: 'nimal@example.com' });
      for (const who of ['lk.ops', 'buyer', 'lk.driver']) {
        await expect(contact.list(people[who]!)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
      }
    });
  });

  describe('password reset', () => {
    let sent: ResetMessage[];
    let sessions: SessionService;
    let auth: AuthService;
    const notifier = (available = true): Notifier => ({
      available,
      sendPasswordResetCode: async (message) => {
        sent.push(message);
      },
      sendVerificationCode: async () => undefined,
      sendInvitation: async () => undefined,
    });
    const service = (
      options = { exposeDevCodes: true },
      mail: Notifier = notifier(),
    ) =>
      new PasswordResetService(
        models,
        sessions,
        mail,
        options,
        new AuditService(models),
        () => clock,
      );

    beforeEach(() => {
      sent = [];
      sessions = new SessionService(
        models,
        new AccessTokens('test-secret-test-secret-test-secret'),
        () => clock,
      );
      auth = new AuthService(models, sessions);
    });

    it('goes from code to new password and signs out every session', async () => {
      const old = await auth.login({
        identifier: 'buyer@demo.test',
        password: DEMO_PASSWORD,
      });
      const resets = service();

      const { devCode } = await resets.request('buyer@demo.test');
      const { resetToken } = await resets.verify({
        identifier: 'buyer@demo.test',
        code: devCode!,
      });
      await resets.reset({ resetToken, newPassword: 'a-brand-new-password' });

      expect(sent).toEqual([
        { to: { email: 'buyer@demo.test' }, code: devCode },
      ]);
      await expect(
        sessions.authenticate(old.tokens.accessToken),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      await expect(
        auth.login({
          identifier: 'buyer@demo.test',
          password: DEMO_PASSWORD,
        }),
      ).rejects.toThrow();
      await expect(
        auth.login({
          identifier: 'buyer@demo.test',
          password: 'a-brand-new-password',
        }),
      ).resolves.toBeDefined();
      expect(
        (await new AuditService(models).list(people.admin!)).entries.map(
          (e) => e.action,
        ),
      ).toContain('auth.password_reset');
    });

    it('never stores the code, and a token works once', async () => {
      const resets = service();
      const { devCode } = await resets.request('buyer@demo.test');
      const stored = JSON.stringify(
        await connection.collection('passwordResets').find().toArray(),
      );
      const { resetToken } = await resets.verify({
        identifier: 'buyer@demo.test',
        code: devCode!,
      });
      await resets.reset({ resetToken, newPassword: 'a-brand-new-password' });

      expect(stored).not.toContain(`"${devCode}"`);
      await expect(
        resets.reset({ resetToken, newPassword: 'another-new-password' }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('answers the same for an unknown or suspended account', async () => {
      await models.User.updateOne(
        { email: 'lk.driver@demo.test' },
        { status: 'suspended' },
      );
      const resets = service();

      const unknown = await resets.request('nobody@example.com');
      const suspended = await resets.request('lk.driver@demo.test');
      const garbage = await resets.request('not an account');

      expect(unknown).toEqual({ sent: true });
      expect(suspended).toEqual({ sent: true });
      expect(garbage).toEqual({ sent: true });
      expect(sent).toEqual([]);
    });

    it('refuses a wrong code and locks after too many tries', async () => {
      const resets = service();
      const { devCode } = await resets.request('buyer@demo.test');
      const wrong = devCode === '000000' ? '000001' : '000000';

      for (let i = 0; i < MAX_CODE_ATTEMPTS_PER_REQUEST; i++) {
        await expect(
          resets.verify({ identifier: 'buyer@demo.test', code: wrong }),
        ).rejects.toMatchObject({ code: 'INVALID' });
      }

      await expect(
        resets.verify({ identifier: 'buyer@demo.test', code: devCode! }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('refuses an expired code and replaces an old code with a new one', async () => {
      const resets = service();
      const first = await resets.request('buyer@demo.test');
      const second = await resets.request('buyer@demo.test');

      if (first.devCode !== second.devCode) {
        await expect(
          resets.verify({
            identifier: 'buyer@demo.test',
            code: first.devCode!,
          }),
        ).rejects.toMatchObject({ code: 'INVALID' });
      }
      clock = new Date(clock.getTime() + 11 * 60_000);
      await expect(
        resets.verify({ identifier: 'buyer@demo.test', code: second.devCode! }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('works by phone number', async () => {
      const resets = service();
      await auth.register({
        name: 'Phone person',
        phone: '+94771112222',
        password: 'a-long-password',
      });

      await resets.request('+94 77 111 2222');

      expect(sent[0]?.to).toEqual({ phone: '+94771112222' });
    });

    it('is refused for everyone when nothing can be sent', async () => {
      const resets = service({ exposeDevCodes: false }, notifier(false));

      await expect(resets.request('buyer@demo.test')).rejects.toMatchObject({
        code: 'UNAVAILABLE',
      });
      await expect(resets.request('nobody@example.com')).rejects.toMatchObject({
        code: 'UNAVAILABLE',
      });
    });

    it('does not reveal the code in production mode', async () => {
      const resets = service({ exposeDevCodes: false });

      const result = await resets.request('buyer@demo.test');

      expect(result).toEqual({ sent: true });
      expect(sent).toHaveLength(1);
    });
  });
});
