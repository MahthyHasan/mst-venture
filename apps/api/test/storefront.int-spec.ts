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

describe('discount codes and saved carts over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  let redis: Redis;
  let riceId: string;
  let datesId: string;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_storefront_http');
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

    for (const who of ['admin', 'lk.ops', 'qa.ops', 'lk.warehouse', 'buyer']) {
      const response = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: `${who}@demo.test`, password: 'demo-password-123' })
        .expect(200);
      tokens[who] = response.body.tokens.accessToken;
    }
    const connection = await connectDatabase(uri);
    const models = getModels(connection);
    riceId = String((await models.Product.findOne({ sku: 'RICE-5KG' }))!._id);
    datesId = String((await models.Product.findOne({ sku: 'DATES-1KG' }))!._id);
    await connection.close();
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  describe('discount codes', () => {
    it('is managed by admins of the country, and nobody else', async () => {
      const body = {
        countryCode: 'LK',
        code: 'SAVE5',
        kind: 'percent',
        value: 500,
      };
      await http().post('/api/v1/staff/coupons').send(body).expect(401);
      await http()
        .post('/api/v1/staff/coupons')
        .set(as('buyer'))
        .send(body)
        .expect(403);
      await http()
        .post('/api/v1/staff/coupons')
        .set(as('lk.warehouse'))
        .send(body)
        .expect(403);
      // A Qatar admin cannot add a Sri Lankan code.
      await http()
        .post('/api/v1/staff/coupons')
        .set(as('qa.ops'))
        .send(body)
        .expect(403);

      const created = await http()
        .post('/api/v1/staff/coupons')
        .set(as('lk.ops'))
        .send(body)
        .expect(201);
      expect(created.body).toMatchObject({
        code: 'SAVE5',
        currency: 'LKR',
        used: 0,
        isActive: true,
      });
      await http()
        .post('/api/v1/staff/coupons')
        .set(as('lk.ops'))
        .send(body)
        .expect(409);
    });

    it('refuses nonsense: more than 100%, a highest discount on a fixed code', async () => {
      await http()
        .post('/api/v1/staff/coupons')
        .set(as('lk.ops'))
        .send({
          countryCode: 'LK',
          code: 'TOOMUCH',
          kind: 'percent',
          value: 10_001,
        })
        .expect(400);
      await http()
        .post('/api/v1/staff/coupons')
        .set(as('lk.ops'))
        .send({
          countryCode: 'LK',
          code: 'ODD',
          kind: 'fixed',
          value: 100,
          maxDiscount: 50,
        })
        .expect(400);
    });

    it("is seen only inside the admin's country", async () => {
      const lk = await http()
        .get('/api/v1/staff/coupons')
        .set(as('lk.ops'))
        .expect(200);
      const qa = await http()
        .get('/api/v1/staff/coupons')
        .set(as('qa.ops'))
        .expect(200);
      expect(
        lk.body.coupons.every(
          (c: { countryCode: string }) => c.countryCode === 'LK',
        ),
      ).toBe(true);
      expect(
        qa.body.coupons.every(
          (c: { countryCode: string }) => c.countryCode === 'QA',
        ),
      ).toBe(true);
      await http().get('/api/v1/staff/coupons').set(as('buyer')).expect(403);
    });

    it('changes the quote for anyone, and the order for the buyer', async () => {
      const items = [{ productId: riceId, quantity: 2 }];
      const plain = await http()
        .post('/api/v1/markets/LK/quote')
        .send({ areaCode: 'colombo', items })
        .expect(200);
      const quote = await http()
        .post('/api/v1/markets/LK/quote')
        .send({ areaCode: 'colombo', items, couponCode: 'save5' })
        .expect(200);
      expect(quote.body.totals.discount).toBe(
        Math.floor((plain.body.totals.subtotal * 500 * 2 + 10_000) / 20_000),
      );

      const order = await http()
        .post('/api/v1/orders')
        .set(as('buyer'))
        .send({
          countryCode: 'LK',
          areaCode: 'colombo',
          items,
          couponCode: 'SAVE5',
          recipient: { name: 'Amma', phone: '+94771234567' },
          addressLine: '12 Temple Road',
          paymentMethod: 'cash_on_delivery',
          expectedTotal: quote.body.totals.grandTotal,
          idempotencyKey: 'storefront-order-1',
        })
        .expect(201);
      expect(order.body.couponCode).toBe('SAVE5');
      expect(order.body.totals.discount).toBe(quote.body.totals.discount);

      const mine = await http()
        .get('/api/v1/staff/coupons')
        .set(as('lk.ops'))
        .expect(200);
      expect(
        mine.body.coupons.find((c: { code: string }) => c.code === 'SAVE5')
          .used,
      ).toBe(1);
    });

    it('refuses a code from the other country, and one that was paused', async () => {
      const items = [{ productId: datesId, quantity: 1 }];
      await http()
        .post('/api/v1/markets/QA/quote')
        .send({ areaCode: 'doha', items, couponCode: 'SAVE5' })
        .expect(422);

      const list = await http()
        .get('/api/v1/staff/coupons')
        .set(as('lk.ops'))
        .expect(200);
      const id = list.body.coupons.find(
        (c: { code: string }) => c.code === 'SAVE5',
      ).id;
      await http()
        .post(`/api/v1/staff/coupons/${id}`)
        .set(as('qa.ops'))
        .send({ isActive: false })
        .expect(404);
      await http()
        .post(`/api/v1/staff/coupons/${id}`)
        .set(as('lk.ops'))
        .send({ isActive: false })
        .expect(200);
      await http()
        .post('/api/v1/markets/LK/quote')
        .send({
          areaCode: 'colombo',
          items: [{ productId: riceId, quantity: 1 }],
          couponCode: 'SAVE5',
        })
        .expect(422);
    });
  });

  describe('the saved cart', () => {
    it('needs sign-in and belongs to one customer', async () => {
      await http().get('/api/v1/cart/LK').expect(401);
      await http()
        .post('/api/v1/cart/LK')
        .set(as('buyer'))
        .send({ items: [{ productId: riceId, quantity: 2 }] })
        .expect(200);
      const mine = await http()
        .get('/api/v1/cart/LK')
        .set(as('buyer'))
        .expect(200);
      expect(mine.body.items).toEqual([{ productId: riceId, quantity: 2 }]);
      const theirs = await http()
        .get('/api/v1/cart/LK')
        .set(as('lk.ops'))
        .expect(200);
      expect(theirs.body.items).toEqual([]);
    });

    it('keeps each market apart', async () => {
      await http()
        .post('/api/v1/cart/LK')
        .set(as('buyer'))
        .send({ items: [{ productId: datesId, quantity: 1 }] })
        .expect(422);
      const qa = await http()
        .get('/api/v1/cart/QA')
        .set(as('buyer'))
        .expect(200);
      expect(qa.body.items).toEqual([]);
    });

    it('merges a guest cart and drops what the market does not sell', async () => {
      const merged = await http()
        .post('/api/v1/cart/LK/merge')
        .set(as('buyer'))
        .send({
          items: [
            { productId: riceId, quantity: 3 },
            { productId: datesId, quantity: 1 },
          ],
        })
        .expect(200);
      expect(merged.body.items).toEqual([{ productId: riceId, quantity: 5 }]);
    });

    it('corrects the cart for a destination', async () => {
      const connection = await connectDatabase(uri);
      await getModels(connection).MarketProduct.updateOne(
        { countryCode: 'LK', productId: riceId },
        { available: 2 },
      );
      await connection.close();

      const review = await http()
        .post('/api/v1/cart/LK/review')
        .set(as('buyer'))
        .send({ areaCode: 'colombo' })
        .expect(200);
      expect(review.body.changed).toBe(true);
      expect(review.body.items[0]).toMatchObject({
        status: 'reduced',
        quantity: 2,
        wanted: 5,
      });
      await http()
        .post('/api/v1/cart/LK/review')
        .set(as('buyer'))
        .send({ areaCode: 'doha' })
        .expect(422);
    });

    it('refuses a malformed cart', async () => {
      await http()
        .post('/api/v1/cart/LK')
        .set(as('buyer'))
        .send({ items: [{ productId: riceId, quantity: 100 }] })
        .expect(400);
      await http()
        .post('/api/v1/cart/XX')
        .set(as('buyer'))
        .send({ items: [] })
        .expect(400);
    });
  });
});
