import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import {
  connectDatabase,
  getModels,
  withDatabaseName,
  type Models,
} from '@mst/db';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../audit/audit.service.js';
import { DEMO_PASSWORD, seedDemo } from '../demo/seed-demo.js';
import { MemoryNotifier } from '../notify/notifier.js';
import { SetupService } from '../setup/setup.service.js';
import { StaffService } from '../staff/staff.service.js';
import { AuthService } from './auth.service.js';
import { MfaService, RECOVERY_CODE_COUNT } from './mfa.service.js';
import { SessionService, toRoles, type Principal } from './session.service.js';
import { AccessTokens } from './tokens.js';
import { codeAt, decryptSecret, stepOf } from './totp.js';
import { VerificationService } from './verification.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_staff',
);

const KEY = 'test-mfa-key-test-mfa-key-test-mfa-key';

describe('staff access, two-step sign-in, verification and setup', () => {
  let connection: Connection;
  let models: Models;
  let clock: Date;
  let notifier: MemoryNotifier;
  let audit: AuditService;
  let sessions: SessionService;
  let auth: AuthService;
  let mfa: MfaService;
  let staff: StaffService;
  let setup: SetupService;
  let verification: VerificationService;
  const people: Record<string, Principal> = {};

  const actions = async () =>
    (await audit.list(people.admin!)).entries.map((e) => e.action);

  /** The code an authenticator app would show right now. */
  const currentCode = async (userId: string) => {
    const user = await models.User.findById(userId).select(
      '+mfaSecretEnc +mfaPendingSecretEnc',
    );
    const secret = decryptSecret(
      (user!.mfaSecretEnc ?? user!.mfaPendingSecretEnc)!,
      KEY,
    );
    return codeAt(secret, stepOf(clock));
  };

  const build = (requireAdminMfa: boolean) => {
    sessions = new SessionService(
      models,
      new AccessTokens('test-secret-test-secret-test-secret'),
      () => clock,
      { requireAdminMfa },
    );
    mfa = new MfaService(
      models,
      { encryptionKey: KEY, requiredForAdmins: requireAdminMfa },
      audit,
      () => clock,
    );
    auth = new AuthService(models, sessions, audit, mfa, { requireAdminMfa });
  };

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    models = getModels(connection);
    clock = new Date();
    notifier = new MemoryNotifier();
    audit = new AuditService(models);
    for (const user of await models.User.find().lean()) {
      people[user.email!.split('@')[0]!] = {
        userId: user._id.toString(),
        sessionId: '0'.repeat(24),
        organizationId: user.organizationId.toString(),
        roles: toRoles(user.roles),
      };
    }
    build(false);
    staff = new StaffService(
      connection,
      models,
      sessions,
      notifier,
      { exposeDevTokens: true },
      audit,
      () => clock,
    );
    setup = new SetupService(connection, models, audit);
    verification = new VerificationService(
      models,
      notifier,
      { exposeDevCodes: true },
      audit,
      () => clock,
    );
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  describe('two-step sign-in', () => {
    const enrol = async (who: string) => {
      await mfa.begin(people[who]!);
      const code = await currentCode(people[who]!.userId);
      return mfa.enable(people[who]!, code);
    };

    it('turns on with a correct first code and gives recovery codes', async () => {
      const { secret, otpauthUri } = await mfa.begin(people['lk.ops']!);
      expect(otpauthUri).toContain('otpauth://totp/');
      expect(otpauthUri).toContain(secret);

      await expect(
        mfa.enable(people['lk.ops']!, '000000'),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      const { recoveryCodes } = await mfa.enable(
        people['lk.ops']!,
        await currentCode(people['lk.ops']!.userId),
      );

      expect(recoveryCodes).toHaveLength(RECOVERY_CODE_COUNT);
      expect(await actions()).toContain('auth.mfa_enabled');
    });

    it('stores the secret encrypted and the recovery codes hashed', async () => {
      const { secret } = await mfa.begin(people['lk.ops']!);
      const { recoveryCodes } = await mfa.enable(
        people['lk.ops']!,
        await currentCode(people['lk.ops']!.userId),
      );

      const stored = JSON.stringify(
        await connection.collection('users').find().toArray(),
      );
      expect(stored).not.toContain(secret);
      for (const code of recoveryCodes) expect(stored).not.toContain(code);
    });

    it('asks for the code at sign-in, refuses a wrong one, accepts the right one', async () => {
      await enrol('lk.ops');
      const login = { identifier: 'lk.ops@demo.test', password: DEMO_PASSWORD };

      await expect(auth.login(login)).rejects.toMatchObject({
        code: 'MFA_REQUIRED',
      });
      await expect(
        auth.login({ ...login, mfaCode: '123456' }),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      // Next step, because the first code was used while turning it on.
      clock = new Date(clock.getTime() + 30_000);
      const result = await auth.login({
        ...login,
        mfaCode: await currentCode(people['lk.ops']!.userId),
      });
      expect(result.user.mfaEnabled).toBe(true);
    });

    it('does not ask a wrong password for the code', async () => {
      await enrol('lk.ops');
      await expect(
        auth.login({
          identifier: 'lk.ops@demo.test',
          password: 'wrong-password',
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    });

    it('accepts each code only once', async () => {
      await enrol('lk.ops');
      clock = new Date(clock.getTime() + 30_000);
      const code = await currentCode(people['lk.ops']!.userId);

      expect(await mfa.check(people['lk.ops']!.userId, code)).toBe(true);
      expect(await mfa.check(people['lk.ops']!.userId, code)).toBe(false);
    });

    it('lets only one of two simultaneous uses of a code win', async () => {
      await enrol('lk.ops');
      clock = new Date(clock.getTime() + 30_000);
      const code = await currentCode(people['lk.ops']!.userId);

      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          mfa.check(people['lk.ops']!.userId, code),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('accepts each recovery code once', async () => {
      const { recoveryCodes } = await enrol('lk.ops');
      const [first, second] = recoveryCodes;

      expect(await mfa.check(people['lk.ops']!.userId, first!)).toBe(true);
      expect(await mfa.check(people['lk.ops']!.userId, first!)).toBe(false);
      expect(await mfa.check(people['lk.ops']!.userId, second!)).toBe(true);
      expect(await mfa.check(people['lk.ops']!.userId, 'abcdef0123')).toBe(
        false,
      );
    });

    it('turns off only with the password and a code', async () => {
      const { recoveryCodes } = await enrol('lk.ops');

      await expect(
        mfa.disable(people['lk.ops']!, {
          password: 'wrong-password',
          code: recoveryCodes[0]!,
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      await mfa.disable(people['lk.ops']!, {
        password: DEMO_PASSWORD,
        code: recoveryCodes[0]!,
      });

      await expect(
        auth.login({ identifier: 'lk.ops@demo.test', password: DEMO_PASSWORD }),
      ).resolves.toBeDefined();
      expect(await actions()).toContain('auth.mfa_disabled');
    });

    it('holds back the roles of an admin who has not set it up', async () => {
      build(true);
      const login = await auth.login({
        identifier: 'lk.ops@demo.test',
        password: DEMO_PASSWORD,
      });
      // lk.ops is a country admin in the demonstration data.
      expect(login.user.mfaSetupRequired).toBe(true);

      const principal = await sessions.authenticate(login.tokens.accessToken);
      expect(principal.roles).toEqual([]);
      expect(principal.mfaSetupRequired).toBe(true);
      await expect(staff.team(principal)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });

      // After setting it up, the roles are back.
      await mfa.begin(principal);
      await mfa.enable(principal, await currentCode(principal.userId));
      const again = await sessions.authenticate(login.tokens.accessToken);
      expect(again.roles.length).toBeGreaterThan(0);
    });

    it('does not let a required admin turn it off', async () => {
      build(true);
      await mfa.begin(people['lk.ops']!);
      const { recoveryCodes } = await mfa.enable(
        people['lk.ops']!,
        await currentCode(people['lk.ops']!.userId),
      );
      await expect(
        mfa.disable(people['lk.ops']!, {
          password: DEMO_PASSWORD,
          code: recoveryCodes[0]!,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('does not hold back customers or other staff', async () => {
      build(true);
      const buyer = await auth.login({
        identifier: 'buyer@demo.test',
        password: DEMO_PASSWORD,
      });
      expect(buyer.user.mfaSetupRequired).toBeUndefined();
      const driver = await sessions.authenticate(
        (
          await auth.login({
            identifier: 'lk.driver@demo.test',
            password: DEMO_PASSWORD,
          })
        ).tokens.accessToken,
      );
      expect(driver.roles).toEqual([{ role: 'driver', countryCode: 'LK' }]);
    });
  });

  describe('confirming an email address or phone number', () => {
    const send = () => verification.send(people.buyer!, { channel: 'email' });

    it('confirms with the right code, once', async () => {
      const { devCode } = await send();
      expect(notifier.verifications).toEqual([
        { channel: 'email', to: 'buyer@demo.test', code: devCode },
      ]);

      await verification.confirm(people.buyer!, {
        channel: 'email',
        code: devCode!,
      });

      const user = await models.User.findById(people.buyer!.userId).lean();
      expect(user?.emailVerifiedAt).toBeDefined();
      await expect(
        verification.confirm(people.buyer!, {
          channel: 'email',
          code: devCode!,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(send()).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('refuses a wrong code and an expired code', async () => {
      const { devCode } = await send();
      const wrong = devCode === '000000' ? '000001' : '000000';
      await expect(
        verification.confirm(people.buyer!, { channel: 'email', code: wrong }),
      ).rejects.toMatchObject({ code: 'INVALID' });

      clock = new Date(clock.getTime() + 11 * 60_000);
      await expect(
        verification.confirm(people.buyer!, {
          channel: 'email',
          code: devCode!,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('stops after five tries, even for the right code', async () => {
      const { devCode } = await send();
      const wrong = devCode === '000000' ? '000001' : '000000';
      for (let i = 0; i < 5; i++) {
        await expect(
          verification.confirm(people.buyer!, {
            channel: 'email',
            code: wrong,
          }),
        ).rejects.toMatchObject({ code: 'INVALID' });
      }
      await expect(
        verification.confirm(people.buyer!, {
          channel: 'email',
          code: devCode!,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('replaces an earlier code when a new one is sent', async () => {
      const first = (await send()).devCode!;
      const second = (await send()).devCode!;
      if (first !== second) {
        await expect(
          verification.confirm(people.buyer!, {
            channel: 'email',
            code: first,
          }),
        ).rejects.toMatchObject({ code: 'INVALID' });
      }
      await verification.confirm(people.buyer!, {
        channel: 'email',
        code: second,
      });
    });

    it('does not accept a code after the address changed', async () => {
      const { devCode } = await send();
      await models.User.updateOne(
        { _id: people.buyer!.userId },
        { email: 'changed@demo.test' },
      );
      await expect(
        verification.confirm(people.buyer!, {
          channel: 'email',
          code: devCode!,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('never stores the code', async () => {
      const { devCode } = await send();
      const stored = JSON.stringify(
        await connection.collection('verificationCodes').find().toArray(),
      );
      expect(stored).not.toContain(`"${devCode}"`);
    });

    it('refuses when nothing can be sent, and for a missing phone number', async () => {
      const closed = new VerificationService(
        models,
        {
          available: false,
          sendPasswordResetCode: async () => undefined,
          sendVerificationCode: async () => undefined,
          sendInvitation: async () => undefined,
        },
        { exposeDevCodes: false },
      );
      await expect(
        closed.send(people.buyer!, { channel: 'email' }),
      ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
      await expect(
        verification.send(people.buyer!, { channel: 'phone' }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('does not reveal the code outside development', async () => {
      const quiet = new VerificationService(models, notifier, {
        exposeDevCodes: false,
      });
      expect(await quiet.send(people.buyer!, { channel: 'email' })).toEqual({
        sent: true,
      });
    });
  });

  describe('staff team', () => {
    const invite = (who: string, extra = {}) =>
      staff.invite(people[who]!, {
        name: 'New Picker',
        email: 'picker@example.com',
        role: 'warehouse_staff',
        countryCode: 'LK',
        ...extra,
      });

    it('goes from invitation to a working account, once', async () => {
      const { devToken, invitation } = await invite('lk.ops');
      expect(invitation.status).toBe('pending');
      expect(notifier.invitations).toHaveLength(1);
      expect(notifier.invitations[0]).toMatchObject({
        email: 'picker@example.com',
      });

      await staff.accept({ token: devToken!, password: 'a-long-password-1' });

      const login = await auth.login({
        identifier: 'picker@example.com',
        password: 'a-long-password-1',
      });
      expect(login.user.roles).toEqual([
        { role: 'warehouse_staff', countryCode: 'LK' },
      ]);
      expect(login.user.emailVerified).toBe(true);
      await expect(
        staff.accept({ token: devToken!, password: 'another-password-2' }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      expect(await actions()).toEqual(
        expect.arrayContaining(['staff.invited', 'staff.joined']),
      );
    });

    it('never stores the invitation token', async () => {
      const { devToken } = await invite('lk.ops');
      const stored = JSON.stringify(
        await connection.collection('invitations').find().toArray(),
      );
      expect(stored).not.toContain(devToken!);
    });

    it('refuses an expired, withdrawn or replaced invitation', async () => {
      const first = await invite('lk.ops');
      const second = await invite('lk.ops');
      // Sending again replaces the first link.
      await expect(
        staff.accept({ token: first.devToken!, password: 'a-long-password-1' }),
      ).rejects.toMatchObject({ code: 'INVALID' });

      clock = new Date(clock.getTime() + 8 * 86_400_000);
      await expect(
        staff.accept({
          token: second.devToken!,
          password: 'a-long-password-1',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });

      clock = new Date();
      const third = await invite('lk.ops');
      await staff.revokeInvitation(people['lk.ops']!, third.invitation.id);
      await expect(
        staff.accept({ token: third.devToken!, password: 'a-long-password-1' }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('makes one account when the link is used twice at once', async () => {
      const { devToken } = await invite('lk.ops');
      const results = await Promise.allSettled([
        staff.accept({ token: devToken!, password: 'a-long-password-1' }),
        staff.accept({ token: devToken!, password: 'a-long-password-2' }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        await models.User.countDocuments({ email: 'picker@example.com' }),
      ).toBe(1);
    });

    it('refuses an email address that already has an account', async () => {
      await expect(
        invite('lk.ops', { email: 'buyer@demo.test' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('lets a country admin invite only ordinary roles in their own country', async () => {
      await expect(
        invite('lk.ops', { countryCode: 'QA' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      for (const role of ['country_admin', 'super_admin'] as const) {
        await expect(
          invite('lk.ops', {
            role,
            countryCode: role === 'super_admin' ? undefined : 'LK',
          }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
      await expect(
        invite('lk.ops', { countryCode: undefined }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('lets the group admin invite admins, and only it a group admin', async () => {
      await expect(
        invite('admin', { role: 'country_admin', countryCode: 'QA' }),
      ).resolves.toBeDefined();
      await expect(
        invite('admin', {
          email: 'boss@example.com',
          role: 'super_admin',
          countryCode: undefined,
        }),
      ).resolves.toBeDefined();
      await expect(
        invite('admin', { email: 'bad@example.com', role: 'super_admin' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('is closed to customers, drivers and ordinary staff', async () => {
      for (const who of ['buyer', 'lk.driver']) {
        await expect(staff.team(people[who]!)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
        await expect(invite(who)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
    });

    it('shows a country admin only their own country’s people', async () => {
      const lk = await staff.team(people['lk.ops']!);
      const names = lk.members.map((m) => m.name);
      expect(lk.members.length).toBeGreaterThan(0);
      for (const member of lk.members) {
        expect(member.roles.every((r) => r.countryCode === 'LK')).toBe(true);
      }
      expect(names).not.toContain(
        (await models.User.findById(people['qa.ops']!.userId).lean())!.name,
      );
      const group = await staff.team(people.admin!);
      expect(group.members.length).toBeGreaterThan(lk.members.length);
    });

    it('signs out and refuses a suspended person at once', async () => {
      const login = await auth.login({
        identifier: 'lk.driver@demo.test',
        password: DEMO_PASSWORD,
      });
      await sessions.authenticate(login.tokens.accessToken);

      await staff.suspend(people['lk.ops']!, people['lk.driver']!.userId);

      await expect(
        sessions.authenticate(login.tokens.accessToken),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      await expect(
        auth.login({
          identifier: 'lk.driver@demo.test',
          password: DEMO_PASSWORD,
        }),
      ).rejects.toThrow();
      await expect(
        sessions.refresh(login.tokens.refreshToken),
      ).rejects.toThrow();

      await staff.activate(people['lk.ops']!, people['lk.driver']!.userId);
      await expect(
        auth.login({
          identifier: 'lk.driver@demo.test',
          password: DEMO_PASSWORD,
        }),
      ).resolves.toBeDefined();
      expect(await actions()).toEqual(
        expect.arrayContaining(['staff.suspended', 'staff.activated']),
      );
    });

    it('does not let anyone suspend themselves or reach the other country', async () => {
      await expect(
        staff.suspend(people['lk.ops']!, people['lk.ops']!.userId),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        staff.suspend(people['lk.ops']!, people['qa.driver']!.userId),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        staff.suspend(people['lk.ops']!, people.admin!.userId),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        staff.suspend(people['lk.ops']!, people.buyer!.userId),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('changes roles within the limits, and records before and after', async () => {
      await staff.setRoles(people['lk.ops']!, people['lk.driver']!.userId, [
        { role: 'delivery_manager', countryCode: 'LK' },
      ]);
      const changed = (await audit.list(people.admin!)).entries.find(
        (e) => e.action === 'staff.roles_changed',
      );
      expect(changed?.before).toBeDefined();
      expect(changed?.after).toBeDefined();

      await expect(
        staff.setRoles(people['lk.ops']!, people['lk.driver']!.userId, [
          { role: 'country_admin', countryCode: 'LK' },
        ]),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        staff.setRoles(people['lk.ops']!, people['lk.driver']!.userId, [
          { role: 'driver', countryCode: 'QA' },
        ]),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        staff.setRoles(people['lk.ops']!, people['lk.ops']!.userId, [
          { role: 'driver', countryCode: 'LK' },
        ]),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
  });

  describe('markets, branches and warehouses', () => {
    it('lets only the group admin open or close a market, and records it', async () => {
      await expect(
        setup.updateMarket(people['lk.ops']!, 'LK', { isEnabled: false }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await setup.updateMarket(people.admin!, 'QA', { isEnabled: false });
      const market = await models.Market.findOne({ countryCode: 'QA' }).lean();
      expect(market?.isEnabled).toBe(false);
      const entry = (await audit.list(people.admin!)).entries.find(
        (e) => e.action === 'market.updated',
      );
      expect(entry).toMatchObject({
        countryCode: 'QA',
        before: { isEnabled: true },
        after: { isEnabled: false },
      });
    });

    it('shows each country admin only their own country', async () => {
      const lk = await setup.overview(people['lk.ops']!);
      expect(lk.markets.map((m) => m.countryCode)).toEqual(['LK']);
      expect(lk.branches.every((b) => b.countryCode === 'LK')).toBe(true);
      expect(lk.warehouses.every((w) => w.countryCode === 'LK')).toBe(true);
      const group = await setup.overview(people.admin!);
      expect(group.markets).toHaveLength(2);
    });

    it('is closed to customers, drivers and ordinary staff', async () => {
      for (const who of ['buyer', 'lk.driver']) {
        await expect(setup.overview(people[who]!)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
      }
    });

    it('adds a branch and a warehouse in the admin’s own country', async () => {
      const branch = await setup.createBranch(people['lk.ops']!, {
        countryCode: 'LK',
        code: 'kandy-main',
        name: 'Kandy branch',
        isEnabled: true,
      });
      const warehouse = await setup.createWarehouse(people['lk.ops']!, {
        countryCode: 'LK',
        code: 'kandy-warehouse',
        name: 'Kandy warehouse',
        isEnabled: true,
        branchId: branch.id,
      });

      expect(warehouse.branchId).toBe(branch.id);
      expect(await actions()).toEqual(
        expect.arrayContaining(['branch.created', 'warehouse.created']),
      );
    });

    it('refuses the other country, duplicates and a branch from elsewhere', async () => {
      await expect(
        setup.createBranch(people['lk.ops']!, {
          countryCode: 'QA',
          code: 'x-main',
          name: 'Not allowed',
          isEnabled: true,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        setup.createBranch(people['lk.ops']!, {
          countryCode: 'LK',
          code: 'colombo-main',
          name: 'Duplicate',
          isEnabled: true,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      const qaBranch = await setup.createBranch(people['qa.ops']!, {
        countryCode: 'QA',
        code: 'lusail-main',
        name: 'Lusail branch',
        isEnabled: true,
      });
      await expect(
        setup.createWarehouse(people['lk.ops']!, {
          countryCode: 'LK',
          code: 'wrong-link',
          name: 'Wrong link',
          isEnabled: true,
          branchId: qaBranch.id,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('can use the same code in each country', async () => {
      for (const [who, country] of [
        ['lk.ops', 'LK'],
        ['qa.ops', 'QA'],
      ] as const) {
        await expect(
          setup.createBranch(people[who]!, {
            countryCode: country,
            code: 'central',
            name: 'Central',
            isEnabled: true,
          }),
        ).resolves.toBeDefined();
      }
    });

    it('does not let one country change the other’s locations', async () => {
      const qa = (await setup.overview(people['qa.ops']!)).branches[0]!;
      await expect(
        setup.updateBranch(people['lk.ops']!, qa.id, { name: 'Hijacked' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const unchanged = await models.Branch.findById(qa.id).lean();
      expect(unchanged?.name).toBe(qa.name);
    });

    it('changes a location and records before and after', async () => {
      const branch = (await setup.overview(people['lk.ops']!)).branches[0]!;
      await setup.updateBranch(people['lk.ops']!, branch.id, {
        name: 'Colombo flagship',
        isEnabled: false,
      });

      const stored = await models.Branch.findById(branch.id).lean();
      expect(stored).toMatchObject({
        name: 'Colombo flagship',
        isEnabled: false,
      });
      const entry = (await audit.list(people.admin!)).entries.find(
        (e) => e.action === 'branch.updated',
      );
      expect(entry?.before).toMatchObject({ name: branch.name });
      expect(entry?.after).toMatchObject({ name: 'Colombo flagship' });
    });

    it('renames the organization, for the group admin only', async () => {
      await expect(
        setup.updateOrganization(people['lk.ops']!, { name: 'Hijacked' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await setup.updateOrganization(people.admin!, {
        name: 'MST Venture Group',
      });
      expect((await setup.overview(people.admin!)).organization.name).toBe(
        'MST Venture Group',
      );
      expect(await actions()).toContain('organization.updated');
    });
  });
});
