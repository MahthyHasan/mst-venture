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

describe('fulfilment over HTTP', () => {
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
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_fulfilment_http');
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
    for (const sku of ['RICE-5KG', 'EGGS-10', 'MILK-1L']) {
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

  async function order(items: [string, number][]) {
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
        recipient: { name: 'Amma', phone: '+94771234567' },
        addressLine: '12 Temple Road',
        paymentMethod: 'cash_on_delivery',
        expectedTotal: quote.body.totals.grandTotal,
        idempotencyKey: `ful-http-${++n}-${Date.now()}`,
      })
      .expect(201);
    return placed.body as { id: string; totals: { grandTotal: number } };
  }

  const fulfil = (id: string, path = '') =>
    `/api/v1/staff/fulfilment/${id}${path}`;

  it('is only for staff of the order’s country, and a buyer cannot claim', async () => {
    const placed = await order([['RICE-5KG', 1]]);
    await http().get('/api/v1/staff/fulfilment').expect(401);
    await http().get('/api/v1/staff/fulfilment').set(as('buyer')).expect(403);
    await http()
      .get('/api/v1/staff/fulfilment')
      .set(as('lk.driver'))
      .expect(403);
    await http().post(fulfil(placed.id, '/claim')).set(as('buyer')).expect(403);
    await http()
      .post(fulfil(placed.id, '/claim'))
      .set(as('qa.ops'))
      .expect(404);

    const queue = await http()
      .get('/api/v1/staff/fulfilment')
      .set(as('lk.warehouse'))
      .expect(200);
    expect(
      queue.body.orders.map((o: { orderId: string }) => o.orderId),
    ).toContain(placed.id);
    expect(queue.body.pickers).toEqual([]);
    const manager = await http()
      .get('/api/v1/staff/fulfilment')
      .set(as('lk.ops'))
      .expect(200);
    expect(manager.body.pickers.length).toBeGreaterThan(0);
    const qa = await http()
      .get('/api/v1/staff/fulfilment')
      .set(as('qa.ops'))
      .expect(200);
    expect(qa.body.orders).toEqual([]);
  });

  it('lets one person take an order, and others only look', async () => {
    const placed = await order([['RICE-5KG', 1]]);
    await http()
      .post(fulfil(placed.id, '/claim'))
      .set(as('lk.warehouse'))
      .expect(200);
    await http()
      .post(fulfil(placed.id, '/claim'))
      .set(as('lk.ops'))
      .expect(409);
    await http()
      .post(fulfil(placed.id, '/assign'))
      .set(as('lk.warehouse'))
      .send({ userId: ids['lk.ops'] })
      .expect(403);
    const given = await http()
      .post(fulfil(placed.id, '/assign'))
      .set(as('lk.ops'))
      .send({ userId: ids['lk.ops'] })
      .expect(200);
    expect(given.body.pickerId).toBe(ids['lk.ops']);
    // The warehouse member no longer picks it.
    await http()
      .post(fulfil(placed.id, '/pick'))
      .set(as('lk.warehouse'))
      .send({ code: 'RICE-5KG' })
      .expect(403);
    await http()
      .post(fulfil(placed.id, '/pick'))
      .set(as('lk.ops'))
      .send({ code: 'RICE-5KG' })
      .expect(200);
  });

  it('goes from picking through a shortage and a replacement to a printed label', async () => {
    const placed = await order([
      ['RICE-5KG', 2],
      ['EGGS-10', 1],
    ]);
    const send = (path: string, who: string, body: object = {}) =>
      http().post(fulfil(placed.id, path)).set(as(who)).send(body);
    await send('/claim', 'lk.warehouse').expect(200);

    // Wrong items, bad numbers and bad shapes are refused.
    await send('/pick', 'lk.warehouse', { code: 'MILK-1L' }).expect(422);
    await send('/pick', 'lk.warehouse', {
      code: 'RICE-5KG',
      quantity: 5,
    }).expect(422);
    await send('/pick', 'lk.warehouse', {
      code: 'RICE-5KG',
      productId: ids['RICE-5KG'],
    }).expect(400);
    await send('/pick', 'lk.warehouse', {}).expect(400);
    await send('/pack', 'lk.warehouse', { parcels: 1 }).expect(409);

    await send('/pick', 'lk.warehouse', { code: 'EGGS-10' }).expect(200);
    await send('/pick', 'lk.warehouse', { code: 'RICE-5KG' }).expect(200);
    await send('/short', 'lk.warehouse', {
      productId: ids['RICE-5KG'],
      pickedQuantity: 1,
      reason: 'Out of stock',
    }).expect(200);
    const offered = await send('/substitute', 'lk.warehouse', {
      productId: ids['RICE-5KG'],
      substituteProductId: ids['MILK-1L'],
      quantity: 1,
    }).expect(200);
    expect(offered.body.canPack).toBe(false);

    // The buyer sees the offer and answers; nobody else can.
    const seen = await http()
      .get('/api/v1/orders')
      .set(as('buyer'))
      .expect(200);
    const mine = seen.body.orders.find(
      (o: { id: string }) => o.id === placed.id,
    );
    expect(mine.substitutions).toHaveLength(1);
    const answer = (who: string, verb: string) =>
      http()
        .post(
          `/api/v1/orders/${placed.id}/substitutions/${ids['RICE-5KG']}/${verb}`,
        )
        .set(as(who));
    await answer('lk.ops', 'approve').expect(404);
    await http()
      .post(
        `/api/v1/orders/${placed.id}/substitutions/${ids['RICE-5KG']}/approve`,
      )
      .expect(401);
    await answer('buyer', 'approve').expect(200);
    await answer('buyer', 'reject').expect(409);

    await send('/pick', 'lk.warehouse', { code: 'MILK-1L' }).expect(200);
    const packed = await send('/pack', 'lk.warehouse', { parcels: 2 }).expect(
      200,
    );
    expect(packed.body).toMatchObject({ status: 'packed', parcels: 2 });
    const label = await http()
      .get(fulfil(placed.id, '/label'))
      .set(as('lk.warehouse'))
      .expect(200);
    expect(label.body.parcels).toHaveLength(2);
    await http().get(fulfil(placed.id, '/label')).set(as('qa.ops')).expect(404);

    const done = (
      await http().get('/api/v1/orders').set(as('buyer')).expect(200)
    ).body.orders.find((o: { id: string }) => o.id === placed.id);
    expect(done.status).toBe('packed');
    // One rice short, replaced by milk at a lower price: the cash due went down.
    expect(done.totals.grandTotal).toBeLessThan(placed.totals.grandTotal);
  });

  it('keeps the old "mark as packed" shortcut closed', async () => {
    const placed = await order([['RICE-5KG', 1]]);
    await http()
      .post(`/api/v1/staff/orders/${placed.id}/advance`)
      .set(as('lk.warehouse'))
      .send({ to: 'picking' })
      .expect(200);
    await http()
      .post(`/api/v1/staff/orders/${placed.id}/advance`)
      .set(as('lk.warehouse'))
      .send({ to: 'packed' })
      .expect(409);
  });
});
