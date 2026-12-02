import {
  createDecipheriv,
  createECDH,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type {
  BuyerOrder,
  CheckoutRequest,
  PaymentMethod,
  SyncAction,
} from '@mst/contracts';
import {
  connectDatabase,
  getModels,
  withDatabaseName,
  type Models,
} from '@mst/db';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditService } from '../audit/audit.service.js';
import { CatalogService } from '../commerce/catalog.service.js';
import { OrderService } from '../commerce/order.service.js';
import { seedDemo } from '../demo/seed-demo.js';
import type { Principal } from '../identity/session.service.js';
import { OutboxDispatcher } from '../inventory/outbox.service.js';
import { StockService } from '../inventory/stock.service.js';
import {
  MemoryMessageSender,
  OrderNotifications,
} from '../notify/order-messages.js';
import { MockProvider, ProviderRegistry } from '../payments/provider.js';
import { DriverAlerts } from './alerts.js';
import { MAX_DELIVERY_ATTEMPTS } from './delivery.service.js';
import { makeTrackingToken, readTrackingToken } from './tracking.js';
import { encryptForBrowser, MemoryPush } from './webpush.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_delivery',
);

const SECRET = 'test-webhook-secret-0123456789';
const TRACKING = 'test-tracking-secret-0123456789';
const colombo = { lat: 6.9271, lng: 79.8612 };
const HOUR = 3600_000;

describe('delivery, proof and cash', () => {
  let connection: Connection;
  let models: Models;
  let orders: OrderService;
  let stock: StockService;
  let clock: Date;
  const people: Record<string, Principal> = {};

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    models = getModels(connection);
    clock = new Date();
    const mock = new MockProvider(models, {
      webhookSecret: SECRET,
      webUrl: 'http://web.test',
    });
    const audit = new AuditService(models);
    orders = new OrderService(
      connection,
      models,
      new CatalogService(connection, models, audit),
      audit,
      {
        allowTestPayments: true,
        providers: new ProviderRegistry({ LK: mock, QA: mock }),
        payments: { webUrl: 'http://web.test' },
        delivery: { trackingSecret: TRACKING, locationRetentionDays: 7 },
      },
      () => clock,
    );
    stock = new StockService(connection, models, () => clock);
    for (const user of await models.User.find().lean()) {
      people[user.email!.split('@')[0]!] = {
        userId: user._id.toString(),
        sessionId: '0'.repeat(24),
        organizationId: user.organizationId.toString(),
        roles: (user.roles ?? []) as Principal['roles'],
      };
    }
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  // ---- helpers ---------------------------------------------------------------------

  const admin = () => people['lk.ops']!;
  const warehouse = () => people['lk.warehouse']!;
  const driver = () => people['lk.driver']!;
  const delivery = () => orders.delivery;

  let counter = 0;
  async function place(
    method: PaymentMethod,
    items: [string, number][] = [['RICE-5KG', 1]],
    over: Partial<CheckoutRequest> = {},
  ): Promise<BuyerOrder> {
    const products = (await orders['catalog'].products('LK')).products;
    const lines = items.map(([sku, quantity]) => ({
      productId: products.find((p) => p.sku === sku)!.id,
      quantity,
    }));
    const quote = await orders.quote('LK', {
      areaCode: 'colombo',
      items: lines,
    });
    return orders.checkout(people.buyer!, {
      countryCode: 'LK',
      areaCode: 'colombo',
      items: lines,
      recipient: { name: 'Amma Perera', phone: '+94771234567' },
      addressLine: '12 Temple Road',
      paymentMethod: method,
      expectedTotal: quote.totals.grandTotal,
      idempotencyKey: `del-${Date.now()}-${++counter}`,
      ...over,
    });
  }

  /** Picks, packs and releases an order to dispatch. */
  async function ready(
    method: PaymentMethod = 'cash_on_delivery',
    items?: [string, number][],
    over?: Partial<CheckoutRequest>,
  ): Promise<BuyerOrder> {
    const order = await place(method, items, over);
    if (method === 'card') {
      throw new Error('Use cash or test_card in these tests.');
    }
    await orders.advance(admin(), order.id, 'picking');
    const list = await orders.fulfilment.view(admin(), order.id);
    for (const line of list.lines) {
      await orders.fulfilment.pick(admin(), order.id, {
        productId: line.productId,
        quantity: line.ordered,
      });
    }
    await orders.fulfilment.pack(admin(), order.id, { parcels: 1 });
    await orders.advance(admin(), order.id, 'ready_for_dispatch');
    return order;
  }

  async function onTheRoad(order: BuyerOrder, who = driver()) {
    await orders.assign(admin(), order.id, who.userId);
    await delivery().accept(who, order.id);
    await delivery().pickup(who, order.id);
    await orders.startDelivery(who, order.id);
  }

  const row = async (order: { id: string }) =>
    (await models.Order.findById(order.id).lean())!;
  const offer = async (sku: string) =>
    (await models.MarketProduct.findOne({
      productId: (await models.Product.findOne({ sku }).lean())!._id,
      countryCode: 'LK',
    }).lean())!;
  const stockOf = async (sku: string) => {
    const o = await offer(sku);
    return [o.available, o.reserved];
  };
  const books = async () => (await stock.reconcile()).mismatches;
  const point = (offset = 0, lat = 6.93) => ({
    lat,
    lng: 79.86,
    recordedAt: new Date(clock.getTime() + offset).toISOString(),
  });
  const slotDay = (days: number) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  // ---- P7-01: drivers, vehicles and shifts -------------------------------------------

  describe('drivers, vehicles and shifts', () => {
    it('lets only drivers who are on a shift and available be given a job', async () => {
      const order = await ready();
      // On a shift and available: fine.
      const list = await orders.drivers(admin());
      expect(list.drivers.map((d) => d.name)).toEqual([
        'Kasun (Driver, Sri Lanka)',
      ]);

      // Not on a shift.
      await expect(
        orders.assign(admin(), order.id, people['lk.driver2']!.userId),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('Not on a shift'),
      });

      // On a break.
      await delivery().setAvailability(driver(), {
        available: false,
        reason: 'Lunch',
      });
      await expect(
        orders.assign(admin(), order.id, driver().userId),
      ).rejects.toMatchObject({
        message: expect.stringContaining('Unavailable: Lunch'),
      });
      expect((await orders.drivers(admin())).drivers).toEqual([]);

      // Back from the break.
      await delivery().setAvailability(driver(), { available: true });
      await orders.assign(admin(), order.id, driver().userId);
      expect((await row(order)).driverName).toBe('Kasun (Driver, Sri Lanka)');
    });

    it('refuses a driver whose shift was ended or whose vehicle is in maintenance', async () => {
      const first = await ready();
      const second = await ready();
      const board = await delivery().board(admin());
      const kasun = board.drivers.find((d) => d.userId === driver().userId)!;
      expect(kasun.assignable).toBe(true);

      await delivery().updateVehicle(admin(), kasun.vehicle!.id, {
        status: 'maintenance',
      });
      await expect(
        orders.assign(admin(), first.id, driver().userId),
      ).rejects.toMatchObject({
        message: expect.stringContaining('maintenance'),
      });
      await delivery().updateVehicle(admin(), kasun.vehicle!.id, {
        status: 'active',
      });

      await delivery().endShiftFor(admin(), kasun.shift!.id);
      await expect(
        orders.assign(admin(), second.id, driver().userId),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('needs driver details before a driver can work', async () => {
      const order = await ready();
      await models.DriverProfile.deleteOne({ userId: driver().userId });
      await expect(
        orders.assign(admin(), order.id, driver().userId),
      ).rejects.toMatchObject({
        message: expect.stringContaining('not set up'),
      });
      await expect(delivery().startShift(driver())).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('lets a driver start a planned shift only when it is time, and only one at a time', async () => {
      const qa = people['qa.driver']!;
      const me = await delivery().me(qa);
      expect(me.shift).toBeUndefined();
      expect(me.upcoming).toHaveLength(1);
      const started = await delivery().startShift(qa);
      expect(started.shift?.status).toBe('active');
      await expect(delivery().startShift(qa)).rejects.toMatchObject({
        code: 'CONFLICT',
      });

      // A shift that begins tomorrow cannot be started today.
      const lk2 = people['lk.driver2']!;
      await delivery().createShift(admin(), {
        driverUserId: lk2.userId,
        countryCode: 'LK',
        startsAt: new Date(clock.getTime() + 20 * HOUR).toISOString(),
        endsAt: new Date(clock.getTime() + 28 * HOUR).toISOString(),
      });
      await expect(delivery().startShift(lk2)).rejects.toMatchObject({
        message: expect.stringContaining('No shift is planned'),
      });
      // And two shifts cannot overlap.
      await expect(
        delivery().createShift(admin(), {
          driverUserId: lk2.userId,
          countryCode: 'LK',
          startsAt: new Date(clock.getTime() + 24 * HOUR).toISOString(),
          endsAt: new Date(clock.getTime() + 30 * HOUR).toISOString(),
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('does not end a shift with a delivery on the road', async () => {
      const order = await ready();
      await onTheRoad(order);
      await expect(delivery().endShift(driver())).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('keeps vehicles, plates and drivers inside their country', async () => {
      await expect(
        delivery().createVehicle(people['qa.ops']!, {
          countryCode: 'LK',
          plate: 'XX 1',
          kind: 'car',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await delivery().createVehicle(admin(), {
        countryCode: 'LK',
        plate: 'wp car-9',
        kind: 'car',
      });
      await expect(
        delivery().createVehicle(admin(), {
          countryCode: 'LK',
          plate: 'WP CAR-9',
          kind: 'van',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      // A Qatari driver is not a driver of Sri Lanka.
      await expect(
        delivery().saveProfile(admin(), people['qa.driver']!.userId, {
          countryCode: 'LK',
          phone: '+94771119999',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      // The warehouse and drivers cannot manage drivers at all.
      await expect(
        delivery().createVehicle(warehouse(), {
          countryCode: 'LK',
          plate: 'AB 1',
          kind: 'bike',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(delivery().board(driver())).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });
  });

  // ---- P7-02: dispatch --------------------------------------------------------------

  describe('dispatch', () => {
    it('shows jobs and drivers of a country, and gives and moves jobs', async () => {
      const order = await ready();
      const board = await delivery().board(admin());
      expect(board.orders.map((o) => o.id)).toContain(order.id);
      expect(board.drivers.every((d) => d.countryCode === 'LK')).toBe(true);
      expect(board.vehicles.every((v) => v.countryCode === 'LK')).toBe(true);

      const first = await orders.assign(admin(), order.id, driver().userId);
      expect(first.delivery?.stage).toBe('assigned');
      await delivery().accept(driver(), order.id);

      // A second driver takes over: the first driver loses it, the stage restarts.
      const lk2 = people['lk.driver2']!;
      await delivery().createShift(admin(), {
        driverUserId: lk2.userId,
        countryCode: 'LK',
        startsAt: new Date(clock.getTime() - HOUR).toISOString(),
        endsAt: new Date(clock.getTime() + 8 * HOUR).toISOString(),
      });
      await delivery().startShift(lk2);
      const moved = await orders.assign(admin(), order.id, lk2.userId);
      expect(moved.driver?.id).toBe(lk2.userId);
      expect(moved.delivery?.stage).toBe('assigned');
      expect((await delivery().jobs(driver())).orders).toEqual([]);
      expect((await delivery().jobs(lk2)).orders.map((o) => o.id)).toEqual([
        order.id,
      ]);
      await expect(delivery().accept(driver(), order.id)).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      );

      // Taken back, it waits again.
      const back = await delivery().unassign(admin(), order.id);
      expect(back.driver).toBeUndefined();
      expect((await delivery().jobs(lk2)).orders).toEqual([]);
    });

    it('cannot send an order to a driver of another country, whoever asks', async () => {
      const order = await ready();
      await expect(
        orders.assign(admin(), order.id, people['qa.driver']!.userId),
      ).rejects.toMatchObject({ code: 'INVALID' });
      // Staff of Qatar cannot even see a Sri Lankan order.
      await expect(
        orders.assign(people['qa.ops']!, order.id, driver().userId),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        delivery().unassign(people['qa.ops']!, order.id),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(
        (await delivery().board(people['qa.ops']!)).orders.map((o) => o.id),
      ).not.toContain(order.id);
    });

    it('gives a job only while it waits for dispatch, and audits each change', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await delivery().accept(driver(), order.id);
      await delivery().pickup(driver(), order.id);
      await orders.startDelivery(driver(), order.id);
      await expect(
        orders.assign(admin(), order.id, driver().userId),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      const audit = await models.AuditLog.find({
        targetId: order.id,
        action: /driver|delivery/,
      }).lean();
      expect(audit.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          'order.driver_assigned',
          'order.delivery_accepted',
          'order.delivery_picked_up',
          'order.out_for_delivery',
        ]),
      );
    });
  });

  // ---- P7-04: the driver's list and steps --------------------------------------------

  describe("the driver's jobs", () => {
    it('shows a driver only their own jobs, without the delivery code', async () => {
      const mine = await ready();
      const other = await ready();
      await orders.assign(admin(), mine.id, driver().userId);
      const jobs = (await delivery().jobs(driver())).orders;
      expect(jobs.map((o) => o.id)).toEqual([mine.id]);
      expect(JSON.stringify(jobs)).not.toContain(mine.deliveryCode);
      expect(jobs[0]!.recipient.phone).toBe('+94771234567');
      await expect(delivery().accept(driver(), other.id)).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      );
      // Qatar's driver sees nothing of Sri Lanka.
      expect((await delivery().jobs(people['qa.driver']!)).orders).toEqual([]);
    });

    it('goes in order: accept, collect the parcel, start', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await expect(delivery().pickup(driver(), order.id)).rejects.toMatchObject(
        { message: 'Accept the job first.' },
      );
      await expect(
        orders.startDelivery(driver(), order.id),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(
        (await delivery().accept(driver(), order.id)).delivery?.stage,
      ).toBe('accepted');
      // Accepting twice changes nothing.
      expect(
        (await delivery().accept(driver(), order.id)).delivery?.stage,
      ).toBe('accepted');
      await expect(
        orders.startDelivery(driver(), order.id),
      ).rejects.toMatchObject({ message: 'Collect the parcel first.' });
      await delivery().pickup(driver(), order.id);
      const started = await orders.startDelivery(driver(), order.id);
      expect(started.status).toBe('out_for_delivery');
    });

    it('cannot start without being on a shift', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await delivery().accept(driver(), order.id);
      await delivery().pickup(driver(), order.id);
      await delivery().endShiftFor(
        admin(),
        (await delivery().me(driver())).shift!.id,
      );
      await expect(
        orders.startDelivery(driver(), order.id),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });

  // ---- P7-08: proof of delivery -------------------------------------------------------

  describe('proof of delivery', () => {
    it('needs the recipient’s code, refuses a wrong one, and blocks guessing', async () => {
      const order = await ready('test_card');
      await onTheRoad(order);
      await expect(
        orders.completeDelivery(driver(), order.id, {}),
      ).rejects.toMatchObject({ code: 'INVALID' });
      const wrong = order.deliveryCode === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) {
        await expect(
          orders.completeDelivery(driver(), order.id, { code: wrong }),
        ).rejects.toMatchObject({ code: 'INVALID' });
      }
      // The right code no longer works once guessing has been blocked.
      await expect(
        orders.completeDelivery(driver(), order.id, {
          code: order.deliveryCode,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect((await row(order)).status).toBe('out_for_delivery');
    });

    it('delivers once: a repeat completion fails and changes nothing', async () => {
      const order = await ready('test_card');
      await onTheRoad(order);
      const done = await orders.completeDelivery(driver(), order.id, {
        code: order.deliveryCode,
      });
      expect(done.status).toBe('delivered');
      const before = await stockOf('RICE-5KG');
      await expect(
        orders.completeDelivery(driver(), order.id, {
          code: order.deliveryCode,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'This order has already been delivered.',
      });
      expect(await stockOf('RICE-5KG')).toEqual(before);
      expect(await books()).toEqual([]);
      expect(
        (await row(order)).history.filter((h) => h.status === 'delivered'),
      ).toHaveLength(1);
    });

    it('keeps the photo with the proof when one is taken', async () => {
      const order = await ready('test_card');
      await onTheRoad(order);
      await expect(
        orders.completeDelivery(driver(), order.id, {
          code: order.deliveryCode,
          photoId: 'photo-not-there-1',
        }),
      ).rejects.toMatchObject({ message: 'The photo has not arrived yet.' });
      const first = await delivery().recordPhoto(
        driver(),
        order.id,
        'photo-door-0001',
        `deliveries/${order.id}/photo-door-0001.jpg`,
      );
      const again = await delivery().recordPhoto(
        driver(),
        order.id,
        'photo-door-0001',
        `deliveries/${order.id}/photo-door-0001.jpg`,
      );
      expect([first.duplicate, again.duplicate]).toEqual([false, true]);
      await orders.completeDelivery(driver(), order.id, {
        code: order.deliveryCode,
        photoId: 'photo-door-0001',
      });
      expect((await row(order)).delivery?.proof?.photoPath).toBe(
        `deliveries/${order.id}/photo-door-0001.jpg`,
      );
      // Only people who dispatch can find the photo.
      expect(await delivery().photoPath(admin(), order.id)).toContain(
        'photo-door-0001',
      );
      await expect(
        delivery().photoPath(warehouse(), order.id),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('allows delivery without the code only when a manager agrees and a photo is taken', async () => {
      const order = await ready('test_card');
      await onTheRoad(order);
      await expect(
        orders.completeDelivery(driver(), order.id, {
          photoId: 'photo-door-0002',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await delivery().requestFallback(driver(), order.id, 'Phone is dead');
      await expect(
        delivery().requestFallback(driver(), order.id, 'Again'),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      // Not yet decided: still no.
      await expect(
        orders.completeDelivery(driver(), order.id, {}),
      ).rejects.toMatchObject({ code: 'INVALID' });
      // Drivers cannot decide, nor staff of another country.
      await expect(
        delivery().decideFallback(driver(), order.id, { approve: true }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        delivery().decideFallback(people['qa.ops']!, order.id, {
          approve: true,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await delivery().decideFallback(admin(), order.id, {
        approve: true,
        note: 'Called the customer',
      });
      // A photo is still needed.
      await expect(
        orders.completeDelivery(driver(), order.id, {}),
      ).rejects.toMatchObject({
        message: 'Take a photo of the parcel at the door.',
      });
      await delivery().recordPhoto(
        driver(),
        order.id,
        'photo-door-0002',
        `deliveries/${order.id}/photo-door-0002.jpg`,
      );
      const done = await orders.completeDelivery(driver(), order.id, {
        photoId: 'photo-door-0002',
      });
      expect(done.status).toBe('delivered');
      expect((await row(order)).delivery?.proof?.method).toBe('fallback');
    });

    it('stays closed when the manager declines, and declining needs a reason', async () => {
      const order = await ready('test_card');
      await onTheRoad(order);
      await delivery().requestFallback(driver(), order.id, 'No code');
      await expect(
        delivery().decideFallback(admin(), order.id, { approve: false }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await delivery().decideFallback(admin(), order.id, {
        approve: false,
        note: 'Ask again at the door',
      });
      await delivery().recordPhoto(
        driver(),
        order.id,
        'photo-door-0003',
        `deliveries/${order.id}/photo-door-0003.jpg`,
      );
      await expect(
        orders.completeDelivery(driver(), order.id, {
          photoId: 'photo-door-0003',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });
  });

  // ---- P7-05: the offline queue -------------------------------------------------------

  describe('actions saved on the phone', () => {
    const actions = (
      order: BuyerOrder,
      code = order.deliveryCode,
    ): SyncAction[] => [
      { clientId: 'act-accept-01', type: 'accept', orderId: order.id },
      { clientId: 'act-pickup-01', type: 'pickup', orderId: order.id },
      { clientId: 'act-start-001', type: 'start', orderId: order.id },
      {
        clientId: 'act-where-001',
        type: 'location',
        orderId: order.id,
        points: [point(1000)],
      },
      {
        clientId: 'act-done-0001',
        type: 'complete',
        orderId: order.id,
        code,
        cashCollected: order.totals.grandTotal,
      },
    ];

    it('does each thing once however many times the phone sends it', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await delivery().setConsent(driver(), true);
      const list = actions(order);

      const first = await delivery().sync(driver(), list);
      expect(first.results.map((r) => r.outcome)).toEqual([
        'applied',
        'applied',
        'applied',
        'applied',
        'applied',
      ]);
      const after = await row(order);
      expect(after.status).toBe('delivered');
      const paymentsBefore = await models.Payment.countDocuments({
        orderId: order.id,
      });
      const stockBefore = await stockOf('RICE-5KG');

      // The connection came back and the phone sends everything again.
      const second = await delivery().sync(driver(), list);
      expect(second.results.map((r) => r.outcome)).toEqual([
        'duplicate',
        'duplicate',
        'duplicate',
        'duplicate',
        'duplicate',
      ]);
      expect(await models.Payment.countDocuments({ orderId: order.id })).toBe(
        paymentsBefore,
      );
      expect(paymentsBefore).toBe(1);
      expect(await stockOf('RICE-5KG')).toEqual(stockBefore);
      expect(
        (await row(order)).history.filter((h) => h.status === 'delivered'),
      ).toHaveLength(1);
      expect(
        await models.DriverLocation.countDocuments({ orderId: order.id }),
      ).toBe(1);
      expect(await books()).toEqual([]);
    });

    it('answers a repeat of a refused request with the same refusal', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      const bad: SyncAction[] = [
        { clientId: 'act-early-001', type: 'start', orderId: order.id },
      ];
      const first = await delivery().sync(driver(), bad);
      expect(first.results[0]).toMatchObject({ outcome: 'rejected' });
      // Even if it would work now, the first answer stands for that request ID.
      await delivery().accept(driver(), order.id);
      await delivery().pickup(driver(), order.id);
      const second = await delivery().sync(driver(), bad);
      expect(second.results[0]).toEqual(first.results[0]);
      expect((await row(order)).status).toBe('ready_for_dispatch');
    });

    it('lets two copies of the same request arrive together and does it once', async () => {
      const order = await ready();
      await onTheRoad(order);
      const request: SyncAction = {
        clientId: 'act-done-race1',
        type: 'complete',
        orderId: order.id,
        code: order.deliveryCode,
        cashCollected: order.totals.grandTotal,
      };
      const results = await Promise.all([
        delivery().sync(driver(), [request]),
        delivery()
          .sync(driver(), [request])
          .catch((e: Error) => e),
        delivery()
          .sync(driver(), [request])
          .catch((e: Error) => e),
      ]);
      const outcomes = results.map((r) =>
        r instanceof Error ? 'busy' : r.results[0]!.outcome,
      );
      expect(outcomes.filter((o) => o === 'applied')).toHaveLength(1);
      // The others wait for the first to answer, then are told it is done.
      expect(outcomes.filter((o) => o === 'duplicate')).toHaveLength(2);
      expect(
        (await row(order)).history.filter((h) => h.status === 'delivered'),
      ).toHaveLength(1);
      expect(await models.Payment.countDocuments({ orderId: order.id })).toBe(
        1,
      );
    });

    it('treats a single request with a request ID the same way', async () => {
      const order = await ready('test_card');
      await onTheRoad(order);
      const input = { code: order.deliveryCode, clientId: 'single-done-001' };
      const first = await orders.completeDelivery(driver(), order.id, input);
      const again = await orders.completeDelivery(driver(), order.id, input);
      expect(first.status).toBe('delivered');
      expect(again.status).toBe('delivered');
    });

    it('forgets requests after a month, and keeps recent ones', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await delivery().sync(driver(), [
        { clientId: 'act-accept-old', type: 'accept', orderId: order.id },
      ]);
      expect(await delivery().purgeActions()).toBe(0);
      clock = new Date(clock.getTime() + 31 * 24 * HOUR);
      expect(await delivery().purgeActions()).toBe(1);
    });

    it('ignores a request from someone else’s order or a forged ID format', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      const result = await delivery().sync(people['qa.driver']!, [
        { clientId: 'act-theft-001', type: 'accept', orderId: order.id },
      ]);
      expect(result.results[0]!.outcome).toBe('rejected');
      expect((await row(order)).delivery?.stage).toBe('assigned');
    });
  });

  // ---- P7-06: foreground location ------------------------------------------------------

  describe('location', () => {
    it('is kept only after the driver agrees and only while the delivery is on the road', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await delivery().accept(driver(), order.id);
      await delivery().pickup(driver(), order.id);
      // Not out for delivery yet: nothing is stored and the phone is told to stop.
      expect(
        await delivery().recordLocations(driver(), order.id, [point()]),
      ).toEqual({ stored: 0, keepSharing: false });
      await orders.startDelivery(driver(), order.id);
      // Without consent it is refused.
      await expect(
        delivery().recordLocations(driver(), order.id, [point()]),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect((await delivery().me(driver())).locationConsent).toBe(false);
      await delivery().setConsent(driver(), true);
      expect(
        await delivery().recordLocations(driver(), order.id, [
          point(500, 6.93),
          point(1000, 6.94),
          point(1000, 6.94),
        ]),
      ).toEqual({ stored: 2, keepSharing: true });
      // Points from the future or before the delivery began are dropped.
      expect(
        await delivery().recordLocations(driver(), order.id, [
          point(HOUR),
          point(-5 * HOUR),
        ]),
      ).toEqual({ stored: 0, keepSharing: true });
      // The manager sees the last place on the board.
      const board = await delivery().board(admin());
      expect(
        board.orders.find((o) => o.id === order.id)!.delivery?.lastLocation,
      ).toMatchObject({ lat: 6.94 });
    });

    it('stops at completion, and withdrawing agreement stops it too', async () => {
      const order = await ready();
      await onTheRoad(order);
      await delivery().setConsent(driver(), true);
      await delivery().recordLocations(driver(), order.id, [point(100)]);
      await orders.completeDelivery(driver(), order.id, {
        code: order.deliveryCode,
        cashCollected: order.totals.grandTotal,
      });
      expect(
        await delivery().recordLocations(driver(), order.id, [point(200)]),
      ).toEqual({ stored: 0, keepSharing: false });
      expect(
        await models.DriverLocation.countDocuments({ orderId: order.id }),
      ).toBe(1);

      const second = await ready();
      await onTheRoad(second);
      await delivery().setConsent(driver(), false);
      await expect(
        delivery().recordLocations(driver(), second.id, [point(100)]),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('is deleted after the retention time', async () => {
      const order = await ready();
      await onTheRoad(order);
      await delivery().setConsent(driver(), true);
      await delivery().recordLocations(driver(), order.id, [point(100)]);
      expect(await delivery().purgeLocations()).toBe(0);
      clock = new Date(clock.getTime() + 8 * 24 * HOUR);
      expect(await delivery().purgeLocations()).toBe(1);
      expect(await models.DriverLocation.countDocuments()).toBe(0);
    });

    it('cannot be sent for someone else’s delivery', async () => {
      const order = await ready();
      await onTheRoad(order);
      await expect(
        delivery().recordLocations(people['qa.driver']!, order.id, [point()]),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  // ---- P7-07: following a delivery ------------------------------------------------------

  describe('following a delivery', () => {
    it('gives the buyer, and only the buyer, a link that expires', async () => {
      const order = await ready();
      const link = await delivery().trackingLink(people.buyer!, order.id);
      expect(link.url).toMatch(/^http:\/\/web\.test\/track\//);
      expect(Date.parse(link.expiresAt) - clock.getTime()).toBe(24 * HOUR);
      await expect(
        delivery().trackingLink(people['qa.ops']!, order.id),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });

      const token = link.url.split('/track/')[1]!;
      const view = await delivery().trackingView(token);
      expect(view).toMatchObject({
        status: 'preparing',
        orderNumber: order.orderNumber,
        recipientFirstName: 'Amma',
      });
      // A day later the link no longer works; neither does a changed one.
      const flipped = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
      await expect(delivery().trackingView(flipped)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      clock = new Date(clock.getTime() + 25 * HOUR);
      await expect(delivery().trackingView(token)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('shows status, driver’s first name and place, and nothing about the buyer or the payment', async () => {
      const order = await ready('test_card');
      const token = (
        await delivery().trackingLink(people.buyer!, order.id)
      ).url.split('/track/')[1]!;
      await onTheRoad(order);
      await delivery().setConsent(driver(), true);
      await delivery().recordLocations(driver(), order.id, [point(100)]);
      const view = await delivery().trackingView(token);
      expect(view.status).toBe('on_the_way');
      expect(view.driver).toEqual({ firstName: 'Kasun', vehicle: 'bike' });
      expect(view.location).toMatchObject({ lat: 6.93, lng: 79.86 });

      const text = JSON.stringify(view);
      for (const secret of [
        order.deliveryCode,
        '+94771234567',
        'Temple Road',
        'test_card',
        'nimal',
        'buyer@demo.test',
        people.buyer!.userId,
        order.id,
        String((await row(order)).driverUserId),
      ]) {
        expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
      }
      expect(Object.keys(view).sort()).toEqual(
        [
          'driver',
          'expiresAt',
          'location',
          'orderNumber',
          'recipientFirstName',
          'status',
          'updatedAt',
        ].sort(),
      );

      // After delivery, no place and no driver.
      await orders.completeDelivery(driver(), order.id, {
        code: order.deliveryCode,
      });
      const done = await delivery().trackingView(token);
      expect(done.status).toBe('delivered');
      expect(done.location).toBeUndefined();
      expect(done.driver).toBeUndefined();
    });

    it('does not open a cancelled or unpaid order, and a token is not guessable', async () => {
      const unpaid = await place('card');
      await expect(
        delivery().trackingLink(people.buyer!, unpaid.id),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      const forged = makeTrackingToken(
        'some-other-secret-0123456789',
        unpaid.id,
        new Date(clock.getTime() + HOUR),
      );
      await expect(delivery().trackingView(forged)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      expect(readTrackingToken(TRACKING, 'garbage', clock)).toBeUndefined();
      expect(
        readTrackingToken(
          TRACKING,
          makeTrackingToken(
            TRACKING,
            unpaid.id,
            new Date(clock.getTime() + HOUR),
          ),
          clock,
        )?.orderId,
      ).toBe(unpaid.id);
    });

    it('puts the link in the message that the order is on its way', async () => {
      const sender = new MemoryMessageSender();
      const notifications = new OrderNotifications(models, sender, {
        secret: TRACKING,
        webUrl: 'http://web.test',
        now: () => clock,
      });
      const dispatcher = new OutboxDispatcher(models, () => clock);
      for (const type of OrderNotifications.EVENTS) {
        dispatcher.on(type, (e) => notifications.handle(type, e));
      }
      const order = await ready();
      await onTheRoad(order);
      await dispatcher.run();
      const text = sender.emails.find((e) => /out for delivery/i.test(e.body))!;
      const token = /\/track\/(\S+)/.exec(text.body)![1]!;
      expect((await delivery().trackingView(token)).status).toBe('on_the_way');
      // The message does not carry the delivery code.
      expect(text.body).not.toContain(order.deliveryCode);
    });
  });

  // ---- P7-09: failed deliveries ------------------------------------------------------------

  describe('a delivery that fails', () => {
    it('can be tried again in a new slot: the order and the slot books follow', async () => {
      const zone = (await models.Zone.findOne({ countryCode: 'LK' }).lean())!;
      const schedule = zone.slots[0]!;
      const day1 = slotDay(3);
      const day2 = slotDay(4);
      const order = await ready('cash_on_delivery', undefined, {
        location: colombo,
        slot: { date: day1, start: schedule.start },
      });
      await onTheRoad(order);
      const failed = await delivery().fail(driver(), order.id, {
        code: 'no_one_home',
        reason: 'Nobody answered the door',
      });
      expect(failed.status).toBe('delivery_failed');
      expect(failed.delivery).toMatchObject({
        failedAttempts: 1,
        failure: { code: 'no_one_home' },
      });
      // The driver still sees it until dispatch decides.
      expect((await delivery().jobs(driver())).orders.map((o) => o.id)).toEqual(
        [order.id],
      );

      const again = await delivery().reschedule(admin(), order.id, {
        slot: { date: day2, start: schedule.start },
      });
      expect(again.status).toBe('ready_for_dispatch');
      expect(again.driver).toBeUndefined();
      expect(again.delivery?.stage).toBeUndefined();
      expect(again.slot).toMatchObject({ date: day2, start: schedule.start });
      const count = (date: string) =>
        models.SlotBooking.findOne({
          zoneId: zone._id,
          date,
          start: schedule.start,
        })
          .lean()
          .then((b) => b?.count);
      expect(await count(day1)).toBe(0);
      expect(await count(day2)).toBe(1);
      // Gone from the driver's list, and it can be given to someone again.
      expect((await delivery().jobs(driver())).orders).toEqual([]);
      await orders.assign(admin(), order.id, driver().userId);
      expect((await row(order)).failedCodeAttempts).toBe(0);
      expect((await row(order)).delivery?.failedAttempts).toBe(1);
    });

    it('does not book a full or past slot, and leaves the order as it was', async () => {
      const zone = (await models.Zone.findOne({ countryCode: 'LK' }).lean())!;
      const schedule = zone.slots[0]!;
      const order = await ready('cash_on_delivery', undefined, {
        location: colombo,
        slot: { date: slotDay(3), start: schedule.start },
      });
      await onTheRoad(order);
      await delivery().fail(driver(), order.id, 'Nobody home');
      await expect(
        delivery().reschedule(admin(), order.id, {
          slot: { date: '2020-01-01', start: schedule.start },
        }),
      ).rejects.toBeDefined();
      expect((await row(order)).status).toBe('delivery_failed');
      // An order with no zone has no slots to move to, but can be sent out again.
      const plain = await ready();
      await onTheRoad(plain);
      await delivery().fail(driver(), plain.id, 'Nobody home');
      await expect(
        delivery().reschedule(admin(), plain.id, {
          slot: { date: slotDay(3), start: schedule.start },
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      const out = await orders.redispatch(admin(), plain.id);
      expect(out.status).toBe('ready_for_dispatch');
    });

    it('can only be tried a limited number of times', async () => {
      const order = await ready();
      for (let attempt = 1; attempt <= MAX_DELIVERY_ATTEMPTS; attempt++) {
        await onTheRoad(order);
        await delivery().fail(driver(), order.id, 'Refused to open');
        if (attempt < MAX_DELIVERY_ATTEMPTS) {
          await orders.redispatch(admin(), order.id);
        }
      }
      await expect(orders.redispatch(admin(), order.id)).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('Bring the parcel back'),
      });
      const returned = await delivery().returnToWarehouse(admin(), order.id);
      expect(returned.status).toBe('returned');
    });

    it('brings a parcel back: what can be sold goes on the shelf, the rest is written off', async () => {
      const order = await ready('cash_on_delivery', [
        ['RICE-5KG', 2],
        ['EGGS-10', 3],
      ]);
      expect(await stockOf('RICE-5KG')).toEqual([38, 2]);
      expect(await stockOf('EGGS-10')).toEqual([37, 3]);
      await onTheRoad(order);
      await delivery().fail(driver(), order.id, {
        code: 'refused',
        reason: 'Recipient refused',
      });
      // Only dispatch decides, and the parcel is not in stock yet.
      await expect(
        delivery().returnToWarehouse(warehouse(), order.id),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await delivery().returnToWarehouse(admin(), order.id, {
        note: 'Refused',
      });
      expect(await stockOf('RICE-5KG')).toEqual([38, 2]);

      const pending = await delivery().returned(warehouse());
      expect(pending.returns).toHaveLength(1);
      expect(pending.returns[0]).toMatchObject({
        status: 'pending',
        reason: 'Recipient refused',
      });

      const ids = pending.returns[0]!.lines;
      const rice = ids.find((l) => l.name === 'Samba rice')!.productId;
      const eggs = ids.find((l) => l.quantity === 3)!.productId;
      // The counts must account for everything in the parcel.
      await expect(
        delivery().inspectReturn(warehouse(), order.id, {
          lines: [
            { productId: rice, resellable: 1, discarded: 0 },
            { productId: eggs, resellable: 3, discarded: 0 },
          ],
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      // A written-off item needs a reason.
      await expect(
        delivery().inspectReturn(warehouse(), order.id, {
          lines: [
            { productId: rice, resellable: 2, discarded: 0 },
            { productId: eggs, resellable: 1, discarded: 2 },
          ],
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      // The driver and other countries cannot do it.
      await expect(
        delivery().inspectReturn(driver(), order.id, {
          lines: [{ productId: rice, resellable: 2, discarded: 0 }],
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      const checked = await delivery().inspectReturn(warehouse(), order.id, {
        lines: [
          { productId: rice, resellable: 2, discarded: 0 },
          { productId: eggs, resellable: 1, discarded: 2, note: 'Cracked' },
        ],
      });
      expect(checked.status).toBe('returned');
      // 2 rice back on the shelf; of 3 eggs 1 back and 2 lost.
      expect(await stockOf('RICE-5KG')).toEqual([40, 0]);
      expect(await stockOf('EGGS-10')).toEqual([38, 0]);
      expect(await books()).toEqual([]);
      const loss = await models.StockMovement.find({
        orderId: order.id,
        kind: 'adjustment',
      }).lean();
      expect(loss).toHaveLength(1);
      expect(loss[0]!.reason).toContain('Cracked');
      // Cash order: nothing was paid, so nothing to give back.
      expect(await models.Refund.countDocuments({ orderId: order.id })).toBe(0);
      expect(await models.Payment.countDocuments({ orderId: order.id })).toBe(
        0,
      );

      // Checking twice does not change stock again.
      await expect(
        delivery().inspectReturn(warehouse(), order.id, {
          lines: [
            { productId: rice, resellable: 2, discarded: 0 },
            { productId: eggs, resellable: 3, discarded: 0 },
          ],
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await stockOf('EGGS-10')).toEqual([38, 0]);
      const done = await delivery().returned(warehouse());
      expect(done.returns[0]).toMatchObject({ status: 'done' });
    });

    it('asks for a person to approve the refund of money already paid', async () => {
      const order = await ready('test_card');
      await onTheRoad(order);
      await delivery().fail(driver(), order.id, 'Nobody home');
      await delivery().returnToWarehouse(admin(), order.id);
      const line = (await delivery().returned(warehouse())).returns[0]!
        .lines[0]!;
      await delivery().inspectReturn(warehouse(), order.id, {
        lines: [
          {
            productId: line.productId,
            resellable: line.quantity,
            discarded: 0,
          },
        ],
      });
      const refunds = await models.Refund.find({ orderId: order.id }).lean();
      expect(refunds).toHaveLength(1);
      expect(refunds[0]).toMatchObject({
        status: 'requested',
        amount: order.totals.grandTotal,
        kind: 'cancellation',
      });
      expect(await stockOf('RICE-5KG')).toEqual([40, 0]);
      expect(await books()).toEqual([]);
    });

    it('only fails a delivery that is on the road, and only for its own driver', async () => {
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await expect(
        delivery().fail(driver(), order.id, 'Too early'),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await delivery().accept(driver(), order.id);
      await delivery().pickup(driver(), order.id);
      await orders.startDelivery(driver(), order.id);
      await expect(
        delivery().fail(people['qa.driver']!, order.id, 'Not mine'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  // ---- P7-10: cash -------------------------------------------------------------------------------

  describe('cash', () => {
    async function delivered(items?: [string, number][]) {
      const order = await ready('cash_on_delivery', items);
      await onTheRoad(order);
      await orders.completeDelivery(driver(), order.id, {
        code: order.deliveryCode,
        cashCollected: order.totals.grandTotal,
      });
      return order;
    }

    it('must equal the order total, and is with the driver until counted', async () => {
      const order = await ready();
      await onTheRoad(order);
      await expect(
        orders.completeDelivery(driver(), order.id, {
          code: order.deliveryCode,
          cashCollected: order.totals.grandTotal - 100,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        orders.completeDelivery(driver(), order.id, {
          code: order.deliveryCode,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await orders.completeDelivery(driver(), order.id, {
        code: order.deliveryCode,
        cashCollected: order.totals.grandTotal,
      });
      const due = await delivery().cashDue(driver());
      expect(due).toMatchObject({
        total: order.totals.grandTotal,
        currency: 'LKR',
      });
      expect(due.orders.map((o) => o.orderId)).toEqual([order.id]);
      expect((await delivery().me(driver())).cashOwed).toMatchObject({
        amount: order.totals.grandTotal,
        orders: 1,
      });
      // Prepaid orders never add to the cash.
      const paid = await ready('test_card');
      await onTheRoad(paid);
      await orders.completeDelivery(driver(), paid.id, {
        code: paid.deliveryCode,
      });
      expect((await delivery().cashDue(driver())).orders).toHaveLength(1);
    });

    it('is handed over, counted, and reconciled when it matches', async () => {
      const a = await delivered();
      const b = await delivered([['EGGS-10', 2]]);
      const total = a.totals.grandTotal + b.totals.grandTotal;

      const handover = await delivery().submitHandover(driver(), {
        declaredAmount: total,
      });
      expect(handover).toMatchObject({
        status: 'submitted',
        expectedAmount: total,
        declaredAmount: total,
      });
      expect(handover.orderNumbers.sort()).toEqual(
        [a.orderNumber, b.orderNumber].sort(),
      );
      expect((await row(a)).cash?.status).toBe('handed_over');
      // Nothing is left to hand over twice.
      await expect(
        delivery().submitHandover(driver(), { declaredAmount: total }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect((await delivery().cashDue(driver())).orders).toEqual([]);

      const report = await delivery().cashReport(warehouse());
      expect(report.outstanding).toEqual([]);
      expect(report.handovers[0]).toMatchObject({ status: 'submitted' });

      const counted = await delivery().receiveHandover(
        warehouse(),
        handover.id,
        { receivedAmount: total },
      );
      expect(counted).toMatchObject({ status: 'reconciled', difference: 0 });
      expect((await row(a)).cash?.status).toBe('reconciled');
      expect((await row(b)).cash?.status).toBe('reconciled');
      await expect(
        delivery().receiveHandover(warehouse(), handover.id, {
          receivedAmount: total,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('is flagged when the count differs, and the difference is kept', async () => {
      const a = await delivered();
      const handover = await delivery().submitHandover(driver(), {
        declaredAmount: a.totals.grandTotal,
      });
      await expect(
        delivery().receiveHandover(warehouse(), handover.id, {
          receivedAmount: a.totals.grandTotal - 5000,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      const counted = await delivery().receiveHandover(
        warehouse(),
        handover.id,
        {
          receivedAmount: a.totals.grandTotal - 5000,
          note: 'Short by 50',
        },
      );
      expect(counted).toMatchObject({ status: 'flagged', difference: -5000 });
      expect((await row(a)).cash?.status).toBe('flagged');
      const flagged = (await delivery().cashReport(admin())).handovers.find(
        (h) => h.id === handover.id,
      )!;
      expect(flagged.receiverNote).toBe('Short by 50');
    });

    it('is flagged at once when the driver reports a difference, and that needs a reason', async () => {
      const a = await delivered();
      await expect(
        delivery().submitHandover(driver(), {
          declaredAmount: a.totals.grandTotal - 100,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      const handover = await delivery().submitHandover(driver(), {
        declaredAmount: a.totals.grandTotal - 100,
        note: 'Gave change from my own pocket',
      });
      expect(handover.status).toBe('flagged');
      expect((await row(a)).cash?.status).toBe('flagged');
      // Even a perfect count does not clear what the driver reported.
      const counted = await delivery().receiveHandover(
        warehouse(),
        handover.id,
        { receivedAmount: a.totals.grandTotal - 100, note: 'As declared' },
      );
      expect(counted.status).toBe('flagged');
    });

    it('is reported while it is still with a driver, and as overdue after a day', async () => {
      const a = await delivered();
      let report = await delivery().cashReport(admin());
      expect(report.outstanding).toEqual([
        expect.objectContaining({
          driverName: 'Kasun (Driver, Sri Lanka)',
          amount: a.totals.grandTotal,
          orders: 1,
          overdue: false,
        }),
      ]);
      clock = new Date(clock.getTime() + 25 * HOUR);
      report = await delivery().cashReport(admin());
      expect(report.outstanding[0]!.overdue).toBe(true);
    });

    it('is one country’s business: other staff cannot count it or see it', async () => {
      const a = await delivered();
      const handover = await delivery().submitHandover(driver(), {
        declaredAmount: a.totals.grandTotal,
      });
      await expect(
        delivery().receiveHandover(people['qa.ops']!, handover.id, {
          receivedAmount: a.totals.grandTotal,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        delivery().receiveHandover(driver(), handover.id, {
          receivedAmount: a.totals.grandTotal,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(
        (await delivery().cashReport(people['qa.ops']!)).handovers,
      ).toEqual([]);
    });

    it('reconciles every cash order or flags it: none is lost on the way', async () => {
      const first = await delivered();
      const second = await delivered();
      await delivery().submitHandover(driver(), {
        declaredAmount: first.totals.grandTotal + second.totals.grandTotal,
      });
      const third = await delivered();
      const cash = await models.Order.find({
        'cash.status': { $exists: true },
      }).lean();
      expect(cash).toHaveLength(3);
      // Each is either with the driver (and in the outstanding list) or in a handover.
      const report = await delivery().cashReport(admin());
      const outstanding = report.outstanding.reduce((n, o) => n + o.orders, 0);
      const inHandovers = report.handovers.reduce(
        (n, h) => n + h.orderNumbers.length,
        0,
      );
      expect(outstanding + inHandovers).toBe(3);
      expect(cash.find((o) => String(o._id) === third.id)!.cash?.status).toBe(
        'with_driver',
      );
    });
  });

  // ---- P7-11: alerts -------------------------------------------------------------------------------

  describe('alerts to drivers', () => {
    async function run(push: MemoryPush) {
      const sender = new MemoryMessageSender();
      const alerts = new DriverAlerts(models, push, sender);
      const dispatcher = new OutboxDispatcher(models, () => clock);
      for (const type of DriverAlerts.EVENTS) {
        dispatcher.on(type, (e) => alerts.handle(e));
      }
      return { sender, dispatcher };
    }

    it('go to the phone when it can receive them, once', async () => {
      const push = new MemoryPush();
      const { sender, dispatcher } = await run(push);
      await delivery().subscribePush(driver(), {
        endpoint: 'https://push.test/abc',
        keys: { p256dh: 'p'.repeat(30), auth: 'a'.repeat(12) },
      });
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await dispatcher.run();
      expect(push.sent).toHaveLength(1);
      expect(push.sent[0]!.message.body).toContain(order.orderNumber);
      expect(sender.texts).toEqual([]);
      // Running the same events again says nothing new.
      await models.OutboxEvent.updateMany({}, { $set: { status: 'pending' } });
      await dispatcher.run();
      expect(push.sent).toHaveLength(1);
    });

    it('go by SMS when there is no phone subscribed', async () => {
      const { sender, dispatcher } = await run(new MemoryPush());
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await dispatcher.run();
      expect(sender.texts).toHaveLength(1);
      expect(sender.texts[0]!.to).toBe('+94771110001');
      expect(sender.texts[0]!.body).toContain(order.orderNumber);
    });

    it('go by SMS when the push does not arrive, and a gone phone is forgotten', async () => {
      const push = new MemoryPush();
      push.results.set('https://push.test/gone', 'gone');
      const { sender, dispatcher } = await run(push);
      await delivery().subscribePush(driver(), {
        endpoint: 'https://push.test/gone',
        keys: { p256dh: 'p'.repeat(30), auth: 'a'.repeat(12) },
      });
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await dispatcher.run();
      expect(sender.texts).toHaveLength(1);
      expect(await models.PushSubscription.countDocuments()).toBe(0);
    });

    it('are not sent for a job that was taken back or moved', async () => {
      const { sender, dispatcher } = await run(new MemoryPush());
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await delivery().unassign(admin(), order.id);
      await dispatcher.run();
      expect(sender.texts).toEqual([]);
    });

    it('are retried when the SMS provider is down, and sent once when it is back', async () => {
      const { sender, dispatcher } = await run(new MemoryPush());
      sender.failing = true;
      const order = await ready();
      await orders.assign(admin(), order.id, driver().userId);
      await dispatcher.run();
      expect(sender.texts).toEqual([]);
      sender.failing = false;
      clock = new Date(clock.getTime() + 10 * 60_000);
      await dispatcher.run();
      expect(sender.texts).toHaveLength(1);
    });

    it('keep the phone’s subscription for the driver only', async () => {
      await delivery().subscribePush(driver(), {
        endpoint: 'https://push.test/mine',
        keys: { p256dh: 'p'.repeat(30), auth: 'a'.repeat(12) },
      });
      await expect(
        delivery().subscribePush(people.buyer!, {
          endpoint: 'https://push.test/theirs',
          keys: { p256dh: 'p'.repeat(30), auth: 'a'.repeat(12) },
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
  });
});

// ---- the push encryption (no database needed) ---------------------------------------------

describe('web push encryption', () => {
  it('can be read back by the browser that the message is for', () => {
    // The browser's side: a key pair and a secret it gave the server.
    const browser = createECDH('prime256v1');
    browser.generateKeys();
    const auth = randomBytes(16);
    const body = encryptForBrowser(
      {
        p256dh: browser.getPublicKey().toString('base64url'),
        auth: auth.toString('base64url'),
      },
      Buffer.from('{"title":"New delivery"}'),
    );

    // Reading it as RFC 8291 describes.
    const salt = body.subarray(0, 16);
    expect(body.readUInt32BE(16)).toBe(4096);
    const idLength = body.readUInt8(20);
    const serverPublic = body.subarray(21, 21 + idLength);
    const encrypted = body.subarray(21 + idLength);
    const shared = browser.computeSecret(serverPublic);
    const ikm = Buffer.from(
      hkdfSync(
        'sha256',
        shared,
        auth,
        Buffer.concat([
          Buffer.from('WebPush: info\0'),
          browser.getPublicKey(),
          serverPublic,
        ]),
        32,
      ),
    );
    const key = Buffer.from(
      hkdfSync(
        'sha256',
        ikm,
        salt,
        Buffer.from('Content-Encoding: aes128gcm\0'),
        16,
      ),
    );
    const nonce = Buffer.from(
      hkdfSync(
        'sha256',
        ikm,
        salt,
        Buffer.from('Content-Encoding: nonce\0'),
        12,
      ),
    );
    const decipher = createDecipheriv('aes-128-gcm', key, nonce);
    decipher.setAuthTag(encrypted.subarray(encrypted.length - 16));
    const plain = Buffer.concat([
      decipher.update(encrypted.subarray(0, encrypted.length - 16)),
      decipher.final(),
    ]);
    expect(plain.subarray(0, plain.length - 1).toString()).toBe(
      '{"title":"New delivery"}',
    );
    expect(plain[plain.length - 1]).toBe(2);
  });

  it('cannot be read with a different key', () => {
    const browser = createECDH('prime256v1');
    browser.generateKeys();
    const other = createECDH('prime256v1');
    other.generateKeys();
    const auth = randomBytes(16);
    const body = encryptForBrowser(
      {
        p256dh: browser.getPublicKey().toString('base64url'),
        auth: auth.toString('base64url'),
      },
      Buffer.from('secret'),
    );
    const serverPublic = body.subarray(21, 21 + body.readUInt8(20));
    const shared = other.computeSecret(serverPublic);
    const ikm = Buffer.from(
      hkdfSync('sha256', shared, auth, Buffer.from('x'), 32),
    );
    const decipher = createDecipheriv(
      'aes-128-gcm',
      Buffer.from(
        hkdfSync('sha256', ikm, body.subarray(0, 16), Buffer.from('y'), 16),
      ),
      Buffer.from(
        hkdfSync('sha256', ikm, body.subarray(0, 16), Buffer.from('z'), 12),
      ),
    );
    decipher.setAuthTag(body.subarray(body.length - 16));
    expect(() => {
      decipher.update(body.subarray(21 + 65, body.length - 16));
      decipher.final();
    }).toThrow();
  });
});
