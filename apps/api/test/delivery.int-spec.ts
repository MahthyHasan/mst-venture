import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { connectDatabase, getModels, withDatabaseName } from '@mst/db';
import { seedDemo } from '@mst/domain';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

/** The first bytes of a JPEG: enough for the server to recognise one. */
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff,
  0xd9,
]);

describe('delivery over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  let redis: Redis;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  let n = 0;

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_delivery_http');
    await seedDemo(uri, 'test', { keepSchema: true });
    redis = new Redis(env.REDIS_URL);
    const used = await redis.keys('rl:*');
    if (used.length > 0) await redis.del(...used);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ ...env, MONGODB_URI: uri })],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false, rawBody: true });
    configureApp(app);
    await app.init();

    for (const who of [
      'admin',
      'lk.ops',
      'qa.ops',
      'lk.warehouse',
      'buyer',
      'lk.driver',
      'lk.driver2',
      'qa.driver',
    ]) {
      const response = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: `${who}@demo.test`, password: 'demo-password-123' })
        .expect(200);
      tokens[who] = response.body.tokens.accessToken;
      ids[who] = response.body.user.id;
    }
    const connection = await connectDatabase(uri);
    const models = getModels(connection);
    for (const sku of ['RICE-5KG', 'EGGS-10']) {
      ids[sku] = String((await models.Product.findOne({ sku }))!._id);
    }
    await connection.close();
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  /** A cash order, picked and packed, waiting for dispatch. */
  async function ready(items: [string, number][] = [['RICE-5KG', 1]]) {
    const lines = items.map(([sku, quantity]) => ({
      productId: ids[sku],
      quantity,
    }));
    const quote = await http()
      .post('/api/v1/markets/LK/quote')
      .send({ areaCode: 'colombo', items: lines })
      .expect(200);
    const placed = await http()
      .post('/api/v1/orders')
      .set(as('buyer'))
      .send({
        countryCode: 'LK',
        areaCode: 'colombo',
        items: lines,
        recipient: { name: 'Amma Perera', phone: '+94771234567' },
        addressLine: '12 Temple Road',
        paymentMethod: 'cash_on_delivery',
        expectedTotal: quote.body.totals.grandTotal,
        idempotencyKey: `del-http-${++n}-${Date.now()}`,
      })
      .expect(201);
    const order = placed.body as {
      id: string;
      deliveryCode: string;
      orderNumber: string;
      totals: { grandTotal: number };
    };
    const staff = (path: string, body: object = {}) =>
      http().post(`/api/v1/staff/${path}`).set(as('lk.ops')).send(body);
    await staff(`orders/${order.id}/advance`, { to: 'picking' }).expect(200);
    for (const [sku, quantity] of items) {
      await staff(`fulfilment/${order.id}/pick`, {
        code: sku,
        quantity,
      }).expect(200);
    }
    await staff(`fulfilment/${order.id}/pack`, { parcels: 1 }).expect(200);
    await staff(`orders/${order.id}/advance`, {
      to: 'ready_for_dispatch',
    }).expect(200);
    return order;
  }

  const driverPost = (who: string, path: string, body: object = {}) =>
    http().post(`/api/v1/driver/${path}`).set(as(who)).send(body);
  const here = (offset = 0) => ({
    lat: 6.93,
    lng: 79.86,
    recordedAt: new Date(Date.now() + offset).toISOString(),
  });

  it('takes a delivery from dispatch to the door, the cash and the count', async () => {
    const order = await ready();

    // The dispatch board lists it and the drivers who are there.
    const board = await http()
      .get('/api/v1/staff/delivery/board')
      .set(as('lk.ops'))
      .expect(200);
    expect(board.body.orders.map((o: { id: string }) => o.id)).toContain(
      order.id,
    );
    const kasun = board.body.drivers.find(
      (d: { userId: string }) => d.userId === ids['lk.driver'],
    );
    expect(kasun).toMatchObject({ assignable: true, onShift: true });
    const dilani = board.body.drivers.find(
      (d: { userId: string }) => d.userId === ids['lk.driver2'],
    );
    expect(dilani).toMatchObject({ assignable: false, onShift: false });

    // A driver who is not on a shift cannot be given the job.
    await http()
      .post(`/api/v1/staff/orders/${order.id}/assign`)
      .set(as('lk.ops'))
      .send({ driverId: ids['lk.driver2'] })
      .expect(409);
    // Nor can a Qatar driver, nor can Qatar staff try.
    await http()
      .post(`/api/v1/staff/orders/${order.id}/assign`)
      .set(as('lk.ops'))
      .send({ driverId: ids['qa.driver'] })
      .expect(422);
    await http()
      .post(`/api/v1/staff/orders/${order.id}/assign`)
      .set(as('qa.ops'))
      .send({ driverId: ids['lk.driver'] })
      .expect(404);
    await http()
      .post(`/api/v1/staff/orders/${order.id}/assign`)
      .set(as('lk.ops'))
      .send({ driverId: ids['lk.driver'] })
      .expect(200);

    // Only the driver sees it, and the steps go in order.
    const mine = await http()
      .get('/api/v1/driver/jobs')
      .set(as('lk.driver'))
      .expect(200);
    expect(mine.body.orders.map((o: { id: string }) => o.id)).toEqual([
      order.id,
    ]);
    expect(JSON.stringify(mine.body)).not.toContain(order.deliveryCode);
    const theirs = await http()
      .get('/api/v1/driver/jobs')
      .set(as('qa.driver'))
      .expect(200);
    expect(theirs.body.orders).toEqual([]);
    await driverPost('lk.driver', `jobs/${order.id}/start`).expect(409);
    await driverPost('lk.driver', `jobs/${order.id}/pickup`).expect(409);
    await driverPost('lk.driver', `jobs/${order.id}/accept`).expect(200);
    await driverPost('lk.driver', `jobs/${order.id}/pickup`).expect(200);
    await driverPost('lk.driver', `jobs/${order.id}/start`).expect(200);

    // Location needs the driver's agreement first.
    const points = { points: [here(-1000)] };
    await driverPost('lk.driver', `jobs/${order.id}/location`, points).expect(
      403,
    );
    await driverPost('lk.driver', 'consent', { location: true }).expect(200);
    const sent = await driverPost(
      'lk.driver',
      `jobs/${order.id}/location`,
      points,
    ).expect(200);
    expect(sent.body).toEqual({ stored: 1, keepSharing: true });

    // The buyer shares a link; anyone with it sees the delivery and nothing else.
    const link = await http()
      .post(`/api/v1/orders/${order.id}/tracking-link`)
      .set(as('buyer'))
      .expect(200);
    await http()
      .post(`/api/v1/orders/${order.id}/tracking-link`)
      .set(as('lk.ops'))
      .expect(404);
    const token = (link.body.url as string).split('/track/')[1]!;
    const seen = await http().get(`/api/v1/track/${token}`).expect(200);
    expect(seen.body).toMatchObject({
      status: 'on_the_way',
      recipientFirstName: 'Amma',
      driver: { firstName: 'Kasun' },
      location: { lat: 6.93, lng: 79.86 },
    });
    for (const secret of [
      order.deliveryCode,
      '+94771234567',
      'Temple Road',
      'cash_on_delivery',
      order.id,
    ]) {
      expect(JSON.stringify(seen.body)).not.toContain(secret);
    }
    await http()
      .get(`/api/v1/track/${token.slice(0, -2)}xx`)
      .expect(404);
    await http().get('/api/v1/track/garbage').expect(404);

    // A photo is judged by its bytes, not its name; sending it twice keeps one.
    const photoPath = `/api/v1/driver/jobs/${order.id}/photo/photo-door-0001`;
    await http()
      .post(photoPath)
      .set(as('lk.driver'))
      .attach('file', Buffer.from('not a picture'), 'door.jpg')
      .expect(415);
    const first = await http()
      .post(photoPath)
      .set(as('lk.driver'))
      .attach('file', JPEG, 'door.jpg')
      .expect(200);
    expect(first.body).toEqual({
      photoId: 'photo-door-0001',
      duplicate: false,
    });
    const second = await http()
      .post(photoPath)
      .set(as('lk.driver'))
      .attach('file', JPEG, 'door.jpg')
      .expect(200);
    expect(second.body.duplicate).toBe(true);
    await http()
      .post(`/api/v1/driver/jobs/${order.id}/photo/photo-door-0009`)
      .set(as('qa.driver'))
      .attach('file', JPEG, 'door.jpg')
      .expect(404);

    // Finishing goes through the saved-actions door, and doing it again changes nothing.
    const actions = {
      actions: [
        {
          clientId: 'http-complete-001',
          type: 'complete',
          orderId: order.id,
          code: order.deliveryCode,
          cashCollected: order.totals.grandTotal,
          photoId: 'photo-door-0001',
        },
      ],
    };
    const done = await driverPost('lk.driver', 'sync', actions).expect(200);
    expect(done.body.results[0].outcome).toBe('applied');
    const again = await driverPost('lk.driver', 'sync', actions).expect(200);
    expect(again.body.results[0].outcome).toBe('duplicate');
    await driverPost('lk.driver', `jobs/${order.id}/complete`, {
      code: order.deliveryCode,
      cashCollected: order.totals.grandTotal,
    }).expect(409);

    // Sharing stops once the delivery is over, and the link no longer shows a place.
    const stop = await driverPost('lk.driver', `jobs/${order.id}/location`, {
      points: [here(-500)],
    }).expect(200);
    expect(stop.body).toEqual({ stored: 0, keepSharing: false });
    const final = await http().get(`/api/v1/track/${token}`).expect(200);
    expect(final.body.status).toBe('delivered');
    expect(final.body.location).toBeUndefined();

    // The photo is for people who dispatch only.
    const photo = await http()
      .get(`/api/v1/staff/delivery/${order.id}/photo`)
      .set(as('lk.ops'))
      .expect(200);
    expect(photo.body.contentType).toBe('image/jpeg');
    await http()
      .get(`/api/v1/staff/delivery/${order.id}/photo`)
      .set(as('lk.warehouse'))
      .expect(403);
    await http()
      .get(`/api/v1/staff/delivery/${order.id}/photo`)
      .set(as('qa.ops'))
      .expect(404);

    // The cash: with the driver, handed over, then counted.
    const due = await http()
      .get('/api/v1/driver/cash')
      .set(as('lk.driver'))
      .expect(200);
    expect(due.body.total).toBe(order.totals.grandTotal);
    const me = await http()
      .get('/api/v1/driver/me')
      .set(as('lk.driver'))
      .expect(200);
    expect(me.body.cashOwed.amount).toBe(order.totals.grandTotal);
    await driverPost('lk.driver', 'cash/handover', {
      declaredAmount: order.totals.grandTotal - 100,
    }).expect(422);
    const handover = await driverPost('lk.driver', 'cash/handover', {
      declaredAmount: order.totals.grandTotal,
    }).expect(201);
    expect(handover.body.status).toBe('submitted');
    await driverPost('lk.driver', 'cash/handover', {
      declaredAmount: 0,
    }).expect(409);

    const report = await http()
      .get('/api/v1/staff/delivery/cash')
      .set(as('lk.warehouse'))
      .expect(200);
    expect(report.body.handovers[0].id).toBe(handover.body.id);
    await http()
      .post(`/api/v1/staff/delivery/cash/${handover.body.id}/receive`)
      .set(as('lk.driver'))
      .send({ receivedAmount: order.totals.grandTotal })
      .expect(403);
    await http()
      .post(`/api/v1/staff/delivery/cash/${handover.body.id}/receive`)
      .set(as('qa.ops'))
      .send({ receivedAmount: order.totals.grandTotal })
      .expect(404);
    const counted = await http()
      .post(`/api/v1/staff/delivery/cash/${handover.body.id}/receive`)
      .set(as('lk.warehouse'))
      .send({ receivedAmount: order.totals.grandTotal })
      .expect(200);
    expect(counted.body).toMatchObject({ status: 'reconciled', difference: 0 });
  });

  it('brings a failed delivery back and checks it into stock', async () => {
    const order = await ready([['EGGS-10', 2]]);
    await http()
      .post(`/api/v1/staff/orders/${order.id}/assign`)
      .set(as('lk.ops'))
      .send({ driverId: ids['lk.driver'] })
      .expect(200);
    await driverPost('lk.driver', `jobs/${order.id}/accept`).expect(200);
    await driverPost('lk.driver', `jobs/${order.id}/pickup`).expect(200);
    await driverPost('lk.driver', `jobs/${order.id}/start`).expect(200);
    await driverPost('lk.driver', `jobs/${order.id}/fail`, {
      code: 'no_one_home',
      reason: 'Nobody came to the door',
    }).expect(200);

    // Dispatch decides; the warehouse and drivers cannot.
    await http()
      .post(`/api/v1/staff/delivery/${order.id}/return`)
      .set(as('lk.warehouse'))
      .send({})
      .expect(403);
    const returned = await http()
      .post(`/api/v1/staff/delivery/${order.id}/return`)
      .set(as('lk.ops'))
      .send({ note: 'Third time' })
      .expect(200);
    expect(returned.body.status).toBe('returned');

    const waiting = await http()
      .get('/api/v1/staff/delivery/returns')
      .set(as('lk.warehouse'))
      .expect(200);
    const parcel = waiting.body.returns.find(
      (r: { orderId: string }) => r.orderId === order.id,
    );
    expect(parcel.lines[0]).toMatchObject({ quantity: 2 });
    await http()
      .get('/api/v1/staff/delivery/returns')
      .set(as('lk.driver'))
      .expect(403);
    const productId = parcel.lines[0].productId as string;
    await http()
      .post(`/api/v1/staff/delivery/${order.id}/inspect`)
      .set(as('lk.warehouse'))
      .send({ lines: [{ productId, resellable: 1, discarded: 0 }] })
      .expect(422);
    await http()
      .post(`/api/v1/staff/delivery/${order.id}/inspect`)
      .set(as('lk.warehouse'))
      .send({
        lines: [{ productId, resellable: 1, discarded: 1, note: 'Cracked' }],
      })
      .expect(200);
    await http()
      .post(`/api/v1/staff/delivery/${order.id}/inspect`)
      .set(as('lk.warehouse'))
      .send({
        lines: [{ productId, resellable: 2, discarded: 0 }],
      })
      .expect(409);
  });

  it('plans shifts and vehicles for one country only', async () => {
    const vehicle = await http()
      .post('/api/v1/staff/delivery/vehicles')
      .set(as('lk.ops'))
      .send({ countryCode: 'LK', plate: 'WP NEW-0001', kind: 'van' })
      .expect(201);
    await http()
      .post('/api/v1/staff/delivery/vehicles')
      .set(as('lk.ops'))
      .send({ countryCode: 'LK', plate: 'wp new-0001', kind: 'van' })
      .expect(409);
    await http()
      .post('/api/v1/staff/delivery/vehicles')
      .set(as('lk.ops'))
      .send({ countryCode: 'QA', plate: 'NOT MINE', kind: 'van' })
      .expect(403);
    await http()
      .post(`/api/v1/staff/delivery/vehicles/${vehicle.body.id}`)
      .set(as('qa.ops'))
      .send({ status: 'retired' })
      .expect(404);
    await http()
      .post(`/api/v1/staff/delivery/drivers/${ids['lk.driver2']}/profile`)
      .set(as('lk.ops'))
      .send({
        countryCode: 'LK',
        phone: '+94771110002',
        vehicleId: vehicle.body.id,
      })
      .expect(200);
    const start = new Date(Date.now() - 600_000).toISOString();
    const end = new Date(Date.now() + 8 * 3600_000).toISOString();
    const shift = await http()
      .post('/api/v1/staff/delivery/shifts')
      .set(as('lk.ops'))
      .send({
        driverUserId: ids['lk.driver2'],
        countryCode: 'LK',
        startsAt: start,
        endsAt: end,
      })
      .expect(201);
    await http()
      .post('/api/v1/staff/delivery/shifts')
      .set(as('lk.ops'))
      .send({
        driverUserId: ids['lk.driver2'],
        countryCode: 'LK',
        startsAt: start,
        endsAt: new Date(Date.now() + 9 * 3600_000).toISOString(),
      })
      .expect(409);
    await http()
      .post('/api/v1/staff/delivery/shifts')
      .set(as('lk.ops'))
      .send({
        driverUserId: ids['lk.driver2'],
        countryCode: 'LK',
        startsAt: end,
        endsAt: start,
      })
      .expect(400);

    // The driver starts it, becomes available, and a manager can end it.
    const started = await driverPost('lk.driver2', 'shift/start').expect(200);
    expect(started.body.shift.id).toBe(shift.body.id);
    const board = await http()
      .get('/api/v1/staff/delivery/board')
      .set(as('lk.ops'))
      .expect(200);
    expect(
      board.body.drivers.find(
        (d: { userId: string }) => d.userId === ids['lk.driver2'],
      ).assignable,
    ).toBe(true);
    await http()
      .post(`/api/v1/staff/delivery/shifts/${shift.body.id}/end`)
      .set(as('lk.ops'))
      .expect(200);
    const after = await http()
      .get('/api/v1/staff/drivers')
      .set(as('lk.ops'))
      .expect(200);
    expect(
      after.body.drivers.some(
        (d: { id: string }) => d.id === ids['lk.driver2'],
      ),
    ).toBe(false);
    // A driver on a break is not offered either.
    await driverPost('lk.driver', 'availability', {
      available: false,
      reason: 'Lunch',
    }).expect(200);
    const during = await http()
      .get('/api/v1/staff/drivers')
      .set(as('lk.ops'))
      .expect(200);
    expect(during.body.drivers).toEqual([]);
    await driverPost('lk.driver', 'availability', { available: true }).expect(
      200,
    );
  });

  it('answers push key and subscription requests for drivers only', async () => {
    await http().get('/api/v1/driver/push-key').set(as('buyer')).expect(403);
    const key = await http()
      .get('/api/v1/driver/push-key')
      .set(as('lk.driver'))
      .expect(200);
    // Without keys in the environment, there is none: alerts go by SMS.
    expect(key.body).toEqual({});
    await driverPost('lk.driver', 'push', {
      endpoint: 'https://push.example.test/abc',
      keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) },
    }).expect(204);
    await driverPost('buyer', 'push', {
      endpoint: 'https://push.example.test/def',
      keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(16) },
    }).expect(403);
  });
});
