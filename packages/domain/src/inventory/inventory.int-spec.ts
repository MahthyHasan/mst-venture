import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type { CheckoutRequest, CountryCode } from '@mst/contracts';
import {
  connectDatabase,
  DEFAULT_BATCH,
  getModels,
  withDatabaseName,
  type Models,
} from '@mst/db';
import type { Connection, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../audit/audit.service.js';
import { CatalogService } from '../commerce/catalog.service.js';
import { OrderService } from '../commerce/order.service.js';
import { seedDemo } from '../demo/seed-demo.js';
import { toRoles, type Principal } from '../identity/session.service.js';
import { inTransaction } from '../transaction.js';
import { AdjustmentService } from './adjustment.service.js';
import {
  AlertService,
  InventoryJobs,
  InventoryService,
  OutboxAdminService,
} from './alert.service.js';
import {
  addEvent,
  backoffSeconds,
  MAX_ATTEMPTS,
  OutboxDispatcher,
} from './outbox.service.js';
import { ProcurementService } from './procurement.service.js';
import { StockService } from './stock.service.js';
import { TransferService } from './transfer.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_inventory',
);

const DAY = 86_400_000;

describe('stock, batches, holds, outbox, adjustments, transfers, purchasing and alerts', () => {
  let connection: Connection;
  let models: Models;
  let clock: Date;
  let audit: AuditService;
  let stock: StockService;
  let catalog: CatalogService;
  let orders: OrderService;
  let adjustments: AdjustmentService;
  let transfers: TransferService;
  let procurement: ProcurementService;
  let alerts: AlertService;
  let inventory: InventoryService;
  const people: Record<string, Principal> = {};

  // Ids used by most tests.
  let lkWarehouse: Types.ObjectId;
  let lkOrg: Types.ObjectId;
  let rice: Types.ObjectId;
  let riceOffer: Types.ObjectId;

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    models = getModels(connection);
    clock = new Date('2026-12-01T10:00:00Z');
    audit = new AuditService(models);
    stock = new StockService(connection, models, () => clock);
    catalog = new CatalogService(connection, models, audit);
    orders = new OrderService(
      connection,
      models,
      catalog,
      audit,
      { allowTestPayments: true },
      () => clock,
    );
    adjustments = new AdjustmentService(connection, models, audit, () => clock);
    transfers = new TransferService(connection, models, audit, () => clock);
    procurement = new ProcurementService(
      connection,
      models,
      audit,
      () => clock,
    );
    alerts = new AlertService(connection, models, () => clock);
    inventory = new InventoryService(connection, models, () => clock);

    for (const user of await models.User.find().lean()) {
      people[user.email!.split('@')[0]!] = {
        userId: user._id.toString(),
        sessionId: '0'.repeat(24),
        organizationId: user.organizationId.toString(),
        roles: toRoles(user.roles),
      };
    }
    // A warehouse worker of Sri Lanka, who can ask for changes but not approve them.
    const staff = await models.User.create({
      organizationId: people.admin!.organizationId,
      name: 'Nuwan Picker',
      email: 'nuwan@demo.test',
      passwordHash: '$argon2id$placeholder',
      roles: [{ role: 'warehouse_staff', countryCode: 'LK' }],
    });
    people.nuwan = {
      userId: staff._id.toString(),
      sessionId: '0'.repeat(24),
      organizationId: people.admin!.organizationId,
      roles: toRoles(staff.roles),
    };

    const warehouse = (await models.Warehouse.findOne({ countryCode: 'LK' }))!;
    lkWarehouse = warehouse._id;
    lkOrg = warehouse.organizationId;
    rice = (await models.Product.findOne({ sku: 'RICE-5KG' }))!._id;
    riceOffer = (await models.MarketProduct.findOne({
      productId: rice,
      countryCode: 'LK',
    }))!._id;
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  // ---- helpers

  const meta = (kind: 'receipt' | 'adjustment' = 'receipt') => ({
    organizationId: lkOrg,
    countryCode: 'LK' as CountryCode,
    kind,
    reason: 'test',
    actorUserId: people.admin!.userId,
  });

  /** Puts stock in a batch of the Sri Lankan warehouse, as one transaction. */
  const receive = (
    quantity: number,
    batchNumber: string,
    expiresAt?: Date,
    productId: Types.ObjectId = rice,
  ) =>
    inTransaction(connection, (session) =>
      stock.receive(
        session,
        {
          warehouseId: lkWarehouse,
          productId,
          quantity,
          batchNumber,
          expiresAt,
        },
        meta(),
      ),
    );

  const batch = (batchNumber: string, productId: Types.ObjectId = rice) =>
    models.StockBatch.findOne({
      warehouseId: lkWarehouse,
      productId,
      batchNumber,
    }).lean();

  const offer = () => models.MarketProduct.findById(riceOffer).lean();

  const reserve = (
    quantity: number,
    extra: { expiresAt?: Date; orderId?: Types.ObjectId } = {},
  ) =>
    inTransaction(connection, (session) =>
      stock.reserve(session, {
        organizationId: lkOrg,
        countryCode: 'LK',
        warehouseId: lkWarehouse,
        lines: [
          {
            productId: String(rice),
            marketProductId: String(riceOffer),
            quantity,
            name: 'Samba rice',
          },
        ],
        ...extra,
      }),
    );

  const books = async () => (await stock.reconcile()).mismatches;

  /** Empties the demonstration stock of rice, so a test starts from a known state. */
  const clearRice = async () => {
    await models.StockBatch.deleteMany({ productId: rice, countryCode: 'LK' });
    await models.StockMovement.deleteMany({
      productId: rice,
      countryCode: 'LK',
    });
    await models.MarketProduct.updateOne(
      { _id: riceOffer },
      { available: 0, reserved: 0 },
    );
  };

  describe('the ledger', () => {
    it('keeps the demonstration stock in batches that match the books', async () => {
      expect(await books()).toEqual([]);
      const first = await batch(DEFAULT_BATCH);
      expect(first).toMatchObject({ quantity: 40, reserved: 0 });
    });

    it('writes a movement, the batch and the market totals together', async () => {
      await receive(25, 'B-100', new Date(clock.getTime() + 30 * DAY));

      expect(await batch('B-100')).toMatchObject({ quantity: 25 });
      expect(await offer()).toMatchObject({ available: 65 });
      const moves = await models.StockMovement.find({
        batchId: (await batch('B-100'))!._id,
      }).lean();
      expect(moves).toHaveLength(1);
      expect(moves[0]).toMatchObject({
        kind: 'receipt',
        availableChange: 25,
        warehouseId: lkWarehouse,
      });
      expect(await books()).toEqual([]);
    });

    it('leaves nothing behind when a change fails halfway', async () => {
      await expect(
        inTransaction(connection, async (session) => {
          await stock.receive(
            session,
            {
              warehouseId: lkWarehouse,
              productId: rice,
              quantity: 10,
              batchNumber: 'B-LOST',
            },
            meta(),
          );
          throw new Error('something went wrong after the stock was added');
        }),
      ).rejects.toThrow();

      expect(await batch('B-LOST')).toBeNull();
      expect(await offer()).toMatchObject({ available: 40 });
      expect(
        await models.StockMovement.countDocuments({ reason: 'test' }),
      ).toBe(0);
    });

    it('never goes below zero', async () => {
      await expect(
        inTransaction(connection, async (session) => {
          const current = (await batch(DEFAULT_BATCH))!;
          await stock.move(
            session,
            current,
            { available: -41, reserved: 0 },
            meta(),
          );
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await batch(DEFAULT_BATCH)).toMatchObject({ quantity: 40 });
      // The database itself refuses a negative count as well.
      await expect(
        connection
          .collection('stockBatches')
          .updateOne(
            { _id: (await batch(DEFAULT_BATCH))!._id },
            { $set: { quantity: -1 } },
          ),
      ).rejects.toThrow();
    });

    it('refuses a batch number that is already used with another expiry date', async () => {
      await receive(5, 'B-1', new Date(clock.getTime() + 10 * DAY));
      await expect(
        receive(5, 'B-1', new Date(clock.getTime() + 20 * DAY)),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      // The same expiry adds to the batch.
      await receive(5, 'B-1', new Date(clock.getTime() + 10 * DAY));
      expect(await batch('B-1')).toMatchObject({ quantity: 10 });
    });

    it('notices when the books do not balance', async () => {
      await models.StockBatch.updateOne(
        {
          warehouseId: lkWarehouse,
          productId: rice,
          batchNumber: DEFAULT_BATCH,
        },
        { quantity: 41 },
      );
      const found = await books();
      expect(found.length).toBeGreaterThan(0);
      expect(found[0]).toMatchObject({
        kind: 'batch',
        expected: { available: 40 },
        actual: { available: 41 },
      });
    });
  });

  describe('batches, expiry and first-expiry-first-out', () => {
    it('takes the batch that expires first, and stock that never expires last', async () => {
      await clearRice();
      await receive(10, 'NEVER');
      await receive(10, 'LATE', new Date(clock.getTime() + 20 * DAY));
      await receive(10, 'SOON', new Date(clock.getTime() + 5 * DAY));

      const holdId = await reserve(25);

      const hold = (await models.StockHold.findById(holdId).lean())!;
      const taken = await Promise.all(
        hold.lines[0]!.allocations.map(async (a) => ({
          batch: (await models.StockBatch.findById(a.batchId).lean())!
            .batchNumber,
          quantity: a.quantity,
        })),
      );
      expect(taken).toEqual([
        { batch: 'SOON', quantity: 10 },
        { batch: 'LATE', quantity: 10 },
        { batch: 'NEVER', quantity: 5 },
      ]);
      expect(await books()).toEqual([]);
    });

    it('never sells an expired batch', async () => {
      await clearRice();
      await receive(10, 'OLD', new Date(clock.getTime() - DAY));
      await receive(3, 'FRESH', new Date(clock.getTime() + 30 * DAY));

      // The totals still show 13 until the expired stock is written off,
      // but only 3 can be reserved.
      expect(await offer()).toMatchObject({ available: 13 });
      await expect(reserve(4)).rejects.toMatchObject({ code: 'CONFLICT' });
      await reserve(3);
      expect(await batch('OLD')).toMatchObject({ quantity: 10 });
    });

    it('takes expired stock out of sale, once, and records it', async () => {
      await clearRice();
      await receive(10, 'OLD', new Date(clock.getTime() + DAY));
      await receive(5, 'FRESH', new Date(clock.getTime() + 30 * DAY));

      expect(await stock.writeOffExpired()).toBe(0);
      clock = new Date(clock.getTime() + 2 * DAY);
      expect(await stock.writeOffExpired()).toBe(1);
      expect(await stock.writeOffExpired()).toBe(0);

      expect(await batch('OLD')).toMatchObject({ quantity: 0 });
      expect(await offer()).toMatchObject({ available: 5 });
      const moves = await models.StockMovement.find({ kind: 'expiry' }).lean();
      expect(moves).toHaveLength(1);
      expect(moves[0]).toMatchObject({ availableChange: -10 });
      expect(await books()).toEqual([]);
    });

    it('holds on to what is reserved when a batch expires', async () => {
      await clearRice();
      await receive(10, 'SOON', new Date(clock.getTime() + DAY));
      const holdId = await reserve(4);
      clock = new Date(clock.getTime() + 2 * DAY);

      await stock.writeOffExpired();
      expect(await batch('SOON')).toMatchObject({ quantity: 0, reserved: 4 });
      await inTransaction(connection, (session) =>
        stock.consume(session, holdId, { reason: 'delivered' }),
      );
      expect(await batch('SOON')).toMatchObject({ quantity: 0, reserved: 0 });
      expect(await books()).toEqual([]);
    });
  });

  describe('reservations', () => {
    it('reserves, releases and consumes, each only once', async () => {
      const holdId = await reserve(5);
      expect(await offer()).toMatchObject({ available: 35, reserved: 5 });

      const release = () =>
        inTransaction(connection, (session) =>
          stock.release(session, holdId, { reason: 'cancelled' }),
        );
      expect(await release()).toBe(true);
      expect(await release()).toBe(false);
      expect(await offer()).toMatchObject({ available: 40, reserved: 0 });

      const second = await reserve(5);
      const consume = () =>
        inTransaction(connection, (session) =>
          stock.consume(session, second, { reason: 'delivered' }),
        );
      expect(await consume()).toBe(true);
      expect(await consume()).toBe(false);
      expect(await offer()).toMatchObject({ available: 35, reserved: 0 });
      expect(await books()).toEqual([]);
    });

    it('gives one reservation to 100 simultaneous requests for the last unit', async () => {
      await clearRice();
      await receive(1, 'LAST');

      const results = await Promise.allSettled(
        Array.from({ length: 100 }, () => reserve(1)),
      );

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await batch('LAST')).toMatchObject({ quantity: 0, reserved: 1 });
      expect(await offer()).toMatchObject({ available: 0, reserved: 1 });
      expect(await books()).toEqual([]);
    });

    it('releases reservations that ran out, exactly once, even from two workers', async () => {
      const holdId = await reserve(6, {
        expiresAt: new Date(clock.getTime() + 60_000),
      });
      const keeps = await reserve(2);
      expect(await stock.expireHolds()).toBe(0);

      clock = new Date(clock.getTime() + 2 * 60_000);
      const counts = await Promise.all([
        stock.expireHolds(),
        stock.expireHolds(),
      ]);

      expect(counts.reduce((a, b) => a + b, 0)).toBe(1);
      expect(await stock.expireHolds()).toBe(0);
      expect(await models.StockHold.findById(holdId)).toMatchObject({
        status: 'expired',
      });
      expect(await models.StockHold.findById(keeps)).toMatchObject({
        status: 'active',
      });
      expect(await offer()).toMatchObject({ available: 38, reserved: 2 });
      expect(
        await models.OutboxEvent.countDocuments({ type: 'stock.hold_expired' }),
      ).toBe(1);
      expect(await books()).toEqual([]);
    });
  });

  describe('orders use the ledger', () => {
    const order = async () => {
      const { products } = await catalog.products('LK');
      const product = products.find((p) => p.sku === 'RICE-5KG')!;
      const quote = await catalog.quote('LK', {
        areaCode: 'colombo',
        items: [{ productId: product.id, quantity: 3 }],
      });
      const request: CheckoutRequest = {
        countryCode: 'LK',
        areaCode: 'colombo',
        items: [{ productId: product.id, quantity: 3 }],
        recipient: { name: 'Amma', phone: '+94771234567' },
        addressLine: '12 Temple Road',
        paymentMethod: 'cash_on_delivery',
        expectedTotal: quote.totals.grandTotal,
        idempotencyKey: `key-${Math.random()}`,
      };
      return orders.checkout(people.buyer!, request);
    };

    it('takes the stock from a batch and keeps a hold for the order', async () => {
      const placed = await order();
      const stored = (await models.Order.findById(placed.id).lean())!;

      expect(stored.stockHoldId).toBeDefined();
      expect(stored.warehouseId?.toString()).toBe(String(lkWarehouse));
      expect(await batch(DEFAULT_BATCH)).toMatchObject({
        quantity: 37,
        reserved: 3,
      });
      expect(await models.StockHold.findById(stored.stockHoldId)).toMatchObject(
        {
          status: 'active',
        },
      );
      expect(await books()).toEqual([]);
    });

    it('releases the hold when the order is cancelled', async () => {
      const placed = await order();
      await orders.cancelOwn(people.buyer!, placed.id);

      expect(await batch(DEFAULT_BATCH)).toMatchObject({
        quantity: 40,
        reserved: 0,
      });
      expect(
        await models.StockHold.findOne({ orderId: placed.id }),
      ).toMatchObject({ status: 'released' });
      expect(await books()).toEqual([]);
    });

    it('writes the order-placed event with the order, in one transaction', async () => {
      const placed = await order();
      const events = await models.OutboxEvent.find({
        type: 'order.placed',
      }).lean();
      expect(events).toHaveLength(1);
      expect(events[0]?.payload).toMatchObject({ orderId: placed.id });
    });
  });

  describe('the outbox', () => {
    const add = (type = 'test.event') =>
      inTransaction(connection, (session) =>
        addEvent(models, session, {
          organizationId: String(lkOrg),
          type,
          payload: { n: 1 },
          now: clock,
        }),
      );

    it('writes an event only if the change that wrote it succeeds', async () => {
      await expect(
        inTransaction(connection, async (session) => {
          await addEvent(models, session, {
            organizationId: String(lkOrg),
            type: 'test.lost',
            payload: {},
            now: clock,
          });
          throw new Error('rolled back');
        }),
      ).rejects.toThrow();
      expect(
        await models.OutboxEvent.countDocuments({ type: 'test.lost' }),
      ).toBe(0);
    });

    it('hands each event to its handler once, even with two workers', async () => {
      for (let i = 0; i < 6; i++) await add();
      const seen: string[] = [];
      const make = () =>
        new OutboxDispatcher(models, () => clock).on(
          'test.event',
          async (e) => {
            seen.push(e.id);
          },
        );

      const [a, b] = await Promise.all([make().run(), make().run()]);

      expect(a + b).toBe(6);
      expect(new Set(seen).size).toBe(6);
      expect(seen).toHaveLength(6);
      expect(
        await models.OutboxEvent.countDocuments({ status: 'done' }),
      ).toBeGreaterThanOrEqual(6);
    });

    it('tries again later after a failure, then sets the event aside', async () => {
      await add('test.fail');
      let calls = 0;
      const dispatcher = new OutboxDispatcher(models, () => clock).on(
        'test.fail',
        async () => {
          calls += 1;
          throw new Error('provider is down');
        },
      );

      expect(await dispatcher.run()).toBe(0);
      const first = (await models.OutboxEvent.findOne({
        type: 'test.fail',
      }).lean())!;
      expect(first).toMatchObject({
        status: 'pending',
        attempts: 1,
        lastError: 'provider is down',
      });
      // Not tried again before its time.
      expect(await dispatcher.run()).toBe(0);
      expect(calls).toBe(1);

      for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
        clock = new Date(
          clock.getTime() + backoffSeconds(attempt) * 1000 + 1000,
        );
        await dispatcher.run();
      }
      expect(calls).toBe(MAX_ATTEMPTS);
      expect(
        await models.OutboxEvent.findOne({ type: 'test.fail' }),
      ).toMatchObject({ status: 'failed', attempts: MAX_ATTEMPTS });
    });

    it('gives an event to another worker when the first one died', async () => {
      await add('test.slow');
      // A worker takes the event and then disappears.
      const died = new OutboxDispatcher(models, () => clock).on(
        'test.slow',
        () => new Promise(() => undefined),
      );
      void died.run();
      await new Promise((r) => setTimeout(r, 300));
      expect(
        await models.OutboxEvent.findOne({ type: 'test.slow' }),
      ).toMatchObject({
        status: 'processing',
      });

      let handled = 0;
      const next = new OutboxDispatcher(models, () => clock).on(
        'test.slow',
        async () => {
          handled += 1;
        },
      );
      // While the lease holds, nobody else takes it.
      expect(await next.run()).toBe(0);
      clock = new Date(clock.getTime() + 2 * 60_000);
      expect(await next.run()).toBe(1);
      expect(handled).toBe(1);
    });

    it('never keeps a payload in the failure note, and lets an admin retry', async () => {
      await add('test.fail');
      const dispatcher = new OutboxDispatcher(models, () => clock).on(
        'test.fail',
        async () => {
          throw new Error('boom');
        },
      );
      for (let i = 0; i < MAX_ATTEMPTS; i++) {
        await dispatcher.run();
        clock = new Date(clock.getTime() + 4000 * 1000);
      }
      const admin = new OutboxAdminService(models);
      const failed = await admin.list(people.admin!, 'failed');
      expect(failed.events).toHaveLength(1);
      expect(JSON.stringify(failed)).not.toContain('"n"');

      await admin.retry(people.admin!, failed.events[0]!.id);
      expect(
        await models.OutboxEvent.findOne({ type: 'test.fail' }),
      ).toMatchObject({ status: 'pending', attempts: 0 });
      await expect(
        admin.retry(people.admin!, failed.events[0]!.id),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(admin.list(people.buyer!, 'failed')).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('shows a country admin only their own country’s events', async () => {
      await models.OutboxEvent.create({
        organizationId: lkOrg,
        countryCode: 'QA',
        type: 'qa.thing',
        payload: {},
        status: 'failed',
        attempts: 6,
        nextAttemptAt: clock,
      });
      await models.OutboxEvent.create({
        organizationId: lkOrg,
        countryCode: 'LK',
        type: 'lk.thing',
        payload: {},
        status: 'failed',
        attempts: 6,
        nextAttemptAt: clock,
      });
      const admin = new OutboxAdminService(models);
      expect(
        (await admin.list(people['lk.ops']!, 'failed')).events.map(
          (e) => e.type,
        ),
      ).toEqual(['lk.thing']);
      expect((await admin.list(people.admin!, 'failed')).events).toHaveLength(
        2,
      );
    });

    it('runs the scheduled jobs', async () => {
      const holdId = await reserve(2, {
        expiresAt: new Date(clock.getTime() + 1000),
      });
      await add();
      clock = new Date(clock.getTime() + 60_000);
      const jobs = new InventoryJobs(
        stock,
        alerts,
        new OutboxDispatcher(models, () => clock),
      );
      const minute = await jobs.everyMinute();
      expect(minute.holds).toBe(1);
      expect(minute.events).toBeGreaterThanOrEqual(1);
      expect(await models.StockHold.findById(holdId)).toMatchObject({
        status: 'expired',
      });
      await expect(jobs.everyFiveMinutes()).resolves.toBeDefined();
    });
  });

  describe('adjustments', () => {
    const ask = (change: number, extra: object = {}) =>
      adjustments.request(people.nuwan!, {
        warehouseId: String(lkWarehouse),
        productId: String(rice),
        quantityChange: change,
        reason: 'Counted on the shelf',
        ...extra,
      });

    it('changes nothing until someone approves', async () => {
      const request = await ask(-3);
      expect(request).toMatchObject({ status: 'pending', quantityChange: -3 });
      expect(await offer()).toMatchObject({ available: 40 });
      expect(await batch(DEFAULT_BATCH)).toMatchObject({ quantity: 40 });

      const decided = await adjustments.decide(people.admin!, request.id, true);
      expect(decided.status).toBe('approved');
      expect(await offer()).toMatchObject({ available: 37 });
      expect(await batch(DEFAULT_BATCH)).toMatchObject({ quantity: 37 });
      expect(await books()).toEqual([]);
    });

    it('leaves the stock alone when a request is rejected', async () => {
      const request = await ask(-3);
      await adjustments.decide(people.admin!, request.id, false, {
        note: 'Recount first',
      });
      expect(await offer()).toMatchObject({ available: 40 });
      const [shown] = (await adjustments.list(people.admin!)).adjustments;
      expect(shown).toMatchObject({
        status: 'rejected',
        decisionNote: 'Recount first',
      });
    });

    it('opens a new batch with an expiry date for stock that was found', async () => {
      const request = await ask(6, {
        batchNumber: 'FOUND-1',
        expiresOn: '2027-03-31',
      });
      await adjustments.decide(people.admin!, request.id, true);
      expect(await batch('FOUND-1')).toMatchObject({ quantity: 6 });
      expect((await batch('FOUND-1'))!.expiresAt?.toISOString()).toBe(
        '2027-03-31T23:59:59.999Z',
      );
    });

    it('needs someone else to decide, and only once', async () => {
      const own = await adjustments.request(people['lk.ops']!, {
        warehouseId: String(lkWarehouse),
        productId: String(rice),
        quantityChange: -1,
        reason: 'Dropped a bag',
      });
      await expect(
        adjustments.decide(people['lk.ops']!, own.id, true),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      const decided = await adjustments.decide(people.admin!, own.id, true);
      expect(decided.status).toBe('approved');
      await expect(
        adjustments.decide(people.admin!, own.id, true),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await batch(DEFAULT_BATCH)).toMatchObject({ quantity: 39 });
    });

    it('stays open when the stock can no longer cover the loss', async () => {
      const request = await ask(-30);
      await reserve(20);
      await expect(
        adjustments.decide(people.admin!, request.id, true),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(
        (await adjustments.list(people.admin!)).adjustments[0]?.status,
      ).toBe('pending');
    });

    it('lets warehouse staff ask but never decide, and keeps each country apart', async () => {
      const request = await ask(-1);
      await expect(
        adjustments.decide(people.nuwan!, request.id, true),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        adjustments.decide(people['qa.ops']!, request.id, true),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect((await adjustments.list(people['qa.ops']!)).adjustments).toEqual(
        [],
      );
      for (const who of ['buyer', 'lk.driver']) {
        await expect(
          adjustments.request(people[who]!, {
            warehouseId: String(lkWarehouse),
            productId: String(rice),
            quantityChange: 1,
            reason: 'Nope nope',
          }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
    });

    it('refuses a warehouse of another country, and records decisions', async () => {
      const qaWarehouse = (await models.Warehouse.findOne({
        countryCode: 'QA',
      }))!;
      await expect(
        adjustments.request(people.nuwan!, {
          warehouseId: String(qaWarehouse._id),
          productId: String(rice),
          quantityChange: 1,
          reason: 'Wrong country',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });

      const request = await ask(-2);
      await adjustments.decide(people.admin!, request.id, true);
      const actions = (await audit.list(people.admin!)).entries.map(
        (e) => e.action,
      );
      expect(actions).toEqual(
        expect.arrayContaining([
          'stock.adjustment_requested',
          'stock.adjustment_approved',
        ]),
      );
    });
  });

  describe('transfers', () => {
    let second: Types.ObjectId;

    beforeEach(async () => {
      const [created] = await models.Warehouse.create([
        {
          organizationId: lkOrg,
          countryCode: 'LK',
          code: 'kandy-warehouse',
          name: 'Kandy warehouse',
          isEnabled: true,
        },
      ]);
      second = created!._id;
    });

    const send = (quantity: number, extra: object = {}) =>
      transfers.create(people.nuwan!, {
        fromWarehouseId: String(lkWarehouse),
        toWarehouseId: String(second),
        lines: [{ productId: String(rice), quantity }],
        ...extra,
      });

    it('takes stock out of sale on the way, and brings the same batches', async () => {
      await clearRice();
      await receive(10, 'SOON', new Date(clock.getTime() + 5 * DAY));
      await receive(10, 'LATE', new Date(clock.getTime() + 30 * DAY));

      const sent = await send(12);
      expect(sent).toMatchObject({
        status: 'in_transit',
        fromName: 'Colombo warehouse',
        toName: 'Kandy warehouse',
      });
      expect(sent.number).toMatch(/^TR-LK-2026-\d{5}$/);

      // In transit: gone from the first warehouse, not yet in the second, not for sale.
      expect(await batch('SOON')).toMatchObject({ quantity: 0 });
      expect(await batch('LATE')).toMatchObject({ quantity: 8 });
      expect(await offer()).toMatchObject({ available: 8 });
      expect(
        await models.StockBatch.countDocuments({ warehouseId: second }),
      ).toBe(0);

      const received = await transfers.receive(people.nuwan!, sent.id);
      expect(received.status).toBe('received');
      const arrived = await models.StockBatch.find({
        warehouseId: second,
        productId: rice,
      }).lean();
      expect(
        arrived
          .map((b) => [b.batchNumber, b.quantity])
          .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ).toEqual([
        ['LATE', 2],
        ['SOON', 10],
      ]);
      expect(
        arrived.find((b) => b.batchNumber === 'SOON')!.expiresAt?.getTime(),
      ).toBe(clock.getTime() + 5 * DAY);
      expect(await offer()).toMatchObject({ available: 20 });
      expect(await books()).toEqual([]);
    });

    it('can be sent back, and only finished once', async () => {
      const sent = await send(5);
      expect(await batch(DEFAULT_BATCH)).toMatchObject({ quantity: 35 });

      const back = await transfers.cancel(people.nuwan!, sent.id);
      expect(back.status).toBe('cancelled');
      expect(await batch(DEFAULT_BATCH)).toMatchObject({ quantity: 40 });
      await expect(
        transfers.receive(people.nuwan!, sent.id),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        transfers.cancel(people.nuwan!, sent.id),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await books()).toEqual([]);
    });

    it('lets only one of two simultaneous receipts bring the stock in', async () => {
      const sent = await send(5);
      const results = await Promise.allSettled([
        transfers.receive(people.nuwan!, sent.id),
        transfers.receive(people['lk.ops']!, sent.id),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        await models.StockBatch.findOne({
          warehouseId: second,
          productId: rice,
        }),
      ).toMatchObject({
        quantity: 5,
      });
    });

    it('sends nothing if any line cannot be covered, and never an expired batch', async () => {
      await expect(send(41)).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await batch(DEFAULT_BATCH)).toMatchObject({ quantity: 40 });
      expect(await models.StockTransfer.countDocuments()).toBe(0);

      await clearRice();
      await receive(10, 'OLD', new Date(clock.getTime() - DAY));
      await expect(send(1)).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('does not send reserved stock', async () => {
      await reserve(35);
      await expect(send(6)).rejects.toMatchObject({ code: 'CONFLICT' });
      await send(5);
    });

    it('moves only within one country and between different warehouses', async () => {
      const qaWarehouse = (await models.Warehouse.findOne({
        countryCode: 'QA',
      }))!;
      await expect(
        transfers.create(people.admin!, {
          fromWarehouseId: String(lkWarehouse),
          toWarehouseId: String(qaWarehouse._id),
          lines: [{ productId: String(rice), quantity: 1 }],
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        transfers.create(people.nuwan!, {
          fromWarehouseId: String(lkWarehouse),
          toWarehouseId: String(lkWarehouse),
          lines: [{ productId: String(rice), quantity: 1 }],
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      // Qatar staff cannot touch Sri Lankan warehouses.
      await expect(
        transfers.create(people['qa.ops']!, {
          fromWarehouseId: String(lkWarehouse),
          toWarehouseId: String(second),
          lines: [{ productId: String(rice), quantity: 1 }],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('is closed to customers and drivers, and listed per country', async () => {
      await send(1);
      for (const who of ['buyer', 'lk.driver']) {
        await expect(transfers.list(people[who]!)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
      }
      expect((await transfers.list(people['lk.ops']!)).transfers).toHaveLength(
        1,
      );
      expect((await transfers.list(people['qa.ops']!)).transfers).toEqual([]);
    });
  });

  describe('purchasing', () => {
    let supplierId: string;

    beforeEach(async () => {
      supplierId = (
        await procurement.createSupplier(people['lk.ops']!, {
          countryCode: 'LK',
          code: 'ceylon-mills',
          name: 'Ceylon Mills',
        })
      ).id;
    });

    const write = (quantity = 100, extra: object = {}) =>
      procurement.createOrder(people['lk.ops']!, {
        supplierId,
        warehouseId: String(lkWarehouse),
        lines: [{ productId: String(rice), quantity, unitCost: 140_000 }],
        ...extra,
      });

    it('manages suppliers within a country', async () => {
      await expect(
        procurement.createSupplier(people['lk.ops']!, {
          countryCode: 'LK',
          code: 'ceylon-mills',
          name: 'Duplicate',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        procurement.createSupplier(people['lk.ops']!, {
          countryCode: 'QA',
          code: 'x-supplier',
          name: 'Other country',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      const updated = await procurement.updateSupplier(
        people['lk.ops']!,
        supplierId,
        {
          email: 'sales@ceylonmills.test',
          isActive: false,
        },
      );
      expect(updated).toMatchObject({
        email: 'sales@ceylonmills.test',
        isActive: false,
      });
      await expect(write()).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(
        (await procurement.listSuppliers(people['qa.ops']!)).suppliers,
      ).toEqual([]);
    });

    it('creates, approves and cancels orders, with someone else approving', async () => {
      const draft = await write();
      expect(draft).toMatchObject({
        status: 'draft',
        currency: 'LKR',
        supplierName: 'Ceylon Mills',
        total: 14_000_000,
      });
      expect(draft.number).toMatch(/^PO-LK-2026-\d{5}$/);

      await expect(
        procurement.approve(people['lk.ops']!, draft.id),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      const approved = await procurement.approve(people.admin!, draft.id);
      expect(approved).toMatchObject({
        status: 'approved',
        approvedByName: 'Group Admin',
      });
      await expect(
        procurement.approve(people.admin!, draft.id),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
      });

      const cancelled = await procurement.cancel(people['lk.ops']!, draft.id);
      expect(cancelled.status).toBe('cancelled');
      await expect(
        procurement.cancel(people['lk.ops']!, draft.id),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('takes only accepted units into stock, in the named batch', async () => {
      const order = await procurement.approve(
        people.admin!,
        (await write(100)).id,
      );
      const receipt = await procurement.receive(people.nuwan!, order.id, {
        lines: [
          {
            productId: String(rice),
            accepted: 60,
            rejected: 10,
            batchNumber: 'MILL-0412',
            expiresOn: '2027-06-30',
            rejectReason: 'Torn bags',
          },
        ],
      });

      expect(receipt.number).toMatch(/^GR-LK-2026-\d{5}$/);
      expect(receipt.lines[0]).toMatchObject({
        accepted: 60,
        rejected: 10,
        rejectReason: 'Torn bags',
      });
      expect(await batch('MILL-0412')).toMatchObject({ quantity: 60 });
      expect(await offer()).toMatchObject({ available: 100 });
      const after = (await procurement.listOrders(people.admin!)).orders[0]!;
      expect(after).toMatchObject({ status: 'partially_received' });
      expect(after.lines[0]).toMatchObject({ received: 60, rejected: 10 });
      expect(await books()).toEqual([]);
    });

    it('closes the order when everything has arrived, and refuses more than is outstanding', async () => {
      const order = await procurement.approve(
        people.admin!,
        (await write(100)).id,
      );
      const line = (accepted: number, rejected = 0) => ({
        lines: [
          {
            productId: String(rice),
            accepted,
            rejected,
            batchNumber: 'MILL-1',
            ...(rejected > 0 && { rejectReason: 'Damaged' }),
          },
        ],
      });
      await procurement.receive(people.nuwan!, order.id, line(70, 5));
      // 30 are still outstanding; 31 cannot arrive.
      await expect(
        procurement.receive(people.nuwan!, order.id, line(31)),
      ).rejects.toMatchObject({
        code: 'INVALID',
      });
      await expect(
        procurement.receive(people.nuwan!, order.id, line(25, 6)),
      ).rejects.toMatchObject({
        code: 'INVALID',
      });
      await procurement.receive(people.nuwan!, order.id, line(30));

      expect(
        (await procurement.listOrders(people.admin!)).orders[0]!.status,
      ).toBe('received');
      expect(await batch('MILL-1')).toMatchObject({ quantity: 100 });
      await expect(
        procurement.receive(people.nuwan!, order.id, line(1)),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(
        (await procurement.listReceipts(people.admin!, order.id)).length,
      ).toBe(2);
    });

    it('refuses goods for an order that is not approved, and a cancel after arrival', async () => {
      const draft = await write();
      await expect(
        procurement.receive(people.nuwan!, draft.id, {
          lines: [
            {
              productId: String(rice),
              accepted: 5,
              rejected: 0,
              batchNumber: 'X-1',
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      const approved = await procurement.approve(people.admin!, draft.id);
      await procurement.receive(people.nuwan!, approved.id, {
        lines: [
          {
            productId: String(rice),
            accepted: 5,
            rejected: 0,
            batchNumber: 'X-1',
          },
        ],
      });
      await expect(
        procurement.cancel(people['lk.ops']!, approved.id),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('checks the lines of a receipt', async () => {
      const order = await procurement.approve(
        people.admin!,
        (await write()).id,
      );
      const other = (await models.Product.findOne({ sku: 'MILK-1L' }))!;
      await expect(
        procurement.receive(people.nuwan!, order.id, {
          lines: [
            {
              productId: String(other._id),
              accepted: 1,
              rejected: 0,
              batchNumber: 'X-2',
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        procurement.receive(people.nuwan!, order.id, {
          lines: [
            {
              productId: String(rice),
              accepted: 1,
              rejected: 0,
              batchNumber: 'X-3',
              expiresOn: '2020-01-01',
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      // Nothing was changed by the refused attempts.
      expect(await models.GoodsReceipt.countDocuments()).toBe(0);
      expect(await batch('X-3')).toBeNull();
    });

    it('gives each country its own orders, and closes them to customers', async () => {
      const draft = await write();
      expect((await procurement.listOrders(people['qa.ops']!)).orders).toEqual(
        [],
      );
      await expect(
        procurement.approve(people['qa.ops']!, draft.id),
      ).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      for (const who of ['buyer', 'lk.driver']) {
        await expect(
          procurement.listOrders(people[who]!),
        ).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
      }
      // Warehouse staff receive goods but cannot write or approve orders.
      await expect(
        procurement.createOrder(people.nuwan!, {
          supplierId,
          warehouseId: String(lkWarehouse),
          lines: [{ productId: String(rice), quantity: 1, unitCost: 100 }],
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        procurement.approve(people.nuwan!, draft.id),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('refuses a warehouse of another country', async () => {
      const qaWarehouse = (await models.Warehouse.findOne({
        countryCode: 'QA',
      }))!;
      await expect(
        write(10, { warehouseId: String(qaWarehouse._id) }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('alerts', () => {
    it('opens an alert for low stock once, and again only after it cleared', async () => {
      await catalog.updateStock(people.admin!, String(riceOffer), {
        stockChange: -36,
        reason: 'recount',
      });
      expect(await offer()).toMatchObject({ available: 4 });

      expect(await alerts.evaluate()).toMatchObject({
        opened: expect.any(Number),
      });
      const again = await alerts.evaluate();
      expect(again.opened).toBe(0);
      const low = (await alerts.list(people['lk.ops']!)).alerts.filter(
        (a) => a.kind === 'low_stock' && a.sku === 'RICE-5KG',
      );
      expect(low).toHaveLength(1);
      expect(low[0]).toMatchObject({ quantity: 4, countryCode: 'LK' });
      expect(
        await models.OutboxEvent.countDocuments({ type: 'stock.alert_opened' }),
      ).toBeGreaterThan(0);

      // Restocked: the alert closes.
      await receive(50, 'REFILL');
      const cleared = await alerts.evaluate();
      expect(cleared.resolved).toBeGreaterThan(0);
      expect(
        (await alerts.list(people['lk.ops']!)).alerts.filter(
          (a) => a.sku === 'RICE-5KG',
        ),
      ).toEqual([]);

      // Running low again raises a new one.
      await catalog.updateStock(people.admin!, String(riceOffer), {
        stockChange: -50,
        reason: 'recount',
      });
      await alerts.evaluate();
      expect(
        (await alerts.list(people['lk.ops']!)).alerts.filter(
          (a) => a.kind === 'low_stock' && a.sku === 'RICE-5KG',
        ),
      ).toHaveLength(1);
      expect(
        await models.StockAlert.countDocuments({
          kind: 'low_stock',
          productId: rice,
        }),
      ).toBe(2);
    });

    it('uses the level set for the offer', async () => {
      await alerts.evaluate();
      expect(
        (await alerts.list(people.admin!)).alerts.some(
          (a) => a.sku === 'RICE-5KG',
        ),
      ).toBe(false);
      await catalog.updateStock(people.admin!, String(riceOffer), {
        lowStockLevel: 40,
      });
      await alerts.evaluate();
      expect(
        (await alerts.list(people.admin!)).alerts.some(
          (a) => a.sku === 'RICE-5KG',
        ),
      ).toBe(true);
    });

    it('opens an alert for a batch near its expiry date, once, and closes it when sold or expired', async () => {
      await clearRice();
      await receive(20, 'CLOSE', new Date(clock.getTime() + 3 * DAY));
      await receive(20, 'FAR', new Date(clock.getTime() + 60 * DAY));

      await alerts.evaluate();
      await alerts.evaluate();
      const expiring = (await alerts.list(people.admin!)).alerts.filter(
        (a) => a.kind === 'near_expiry',
      );
      expect(expiring).toHaveLength(1);
      expect(expiring[0]).toMatchObject({ batchNumber: 'CLOSE', quantity: 20 });

      clock = new Date(clock.getTime() + 4 * DAY);
      await stock.writeOffExpired();
      await alerts.evaluate();
      expect(
        (await alerts.list(people.admin!)).alerts.filter(
          (a) => a.kind === 'near_expiry',
        ),
      ).toEqual([]);
    });

    it('shows each country only its own alerts', async () => {
      await catalog.updateStock(people.admin!, String(riceOffer), {
        lowStockLevel: 100,
      });
      await alerts.evaluate();
      expect(
        (await alerts.list(people['lk.ops']!)).alerts.length,
      ).toBeGreaterThan(0);
      expect(
        (await alerts.list(people['qa.ops']!)).alerts.every(
          (a) => a.countryCode === 'QA',
        ),
      ).toBe(true);
      await expect(alerts.list(people.buyer!)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });
  });

  describe('stock by warehouse', () => {
    it('lists batches of the warehouses a person can see, with expiry shown', async () => {
      await receive(5, 'EXPIRED', new Date(clock.getTime() - DAY));
      const lk = await inventory.stockByWarehouse(people['lk.ops']!);
      expect(lk.batches.every((b) => b.countryCode === 'LK')).toBe(true);
      expect(lk.batches.find((b) => b.batchNumber === 'EXPIRED')).toMatchObject(
        {
          expired: true,
          quantity: 5,
          warehouseName: 'Colombo warehouse',
        },
      );
      const qa = await inventory.stockByWarehouse(people['qa.ops']!);
      expect(qa.batches.every((b) => b.countryCode === 'QA')).toBe(true);
      await expect(
        inventory.stockByWarehouse(people.buyer!),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('lets a group admin check that the books balance', async () => {
      expect(await inventory.reconcile(people.admin!)).toMatchObject({
        mismatches: [],
      });
      await models.StockBatch.updateOne(
        { warehouseId: lkWarehouse, productId: rice },
        { quantity: 99 },
      );
      expect(
        (await inventory.reconcile(people.admin!)).mismatches.length,
      ).toBeGreaterThan(0);
      await expect(inventory.reconcile(people.buyer!)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });
  });
});
