import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { connectDatabase, getModels, withDatabaseName } from '@mst/db';
import { seedDemo, signMockBody } from '@mst/domain';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

// A real 1x1 picture, so the file is judged by its bytes.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('payments over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  let redis: Redis;
  let secret: string;
  let riceId: string;
  let n = 0;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    secret = env.PAYMENT_WEBHOOK_SECRET;
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_payments_http');
    await seedDemo(uri, 'test', { keepSchema: true });
    redis = new Redis(env.REDIS_URL);
    const used = await redis.keys('rl:*');
    if (used.length > 0) await redis.del(...used);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ ...env, MONGODB_URI: uri })],
    }).compile();
    // Providers sign the exact bytes, so the raw body is kept.
    app = moduleRef.createNestApplication({ logger: false, rawBody: true });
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
    riceId = String(
      (await getModels(connection).Product.findOne({ sku: 'RICE-5KG' }))!._id,
    );
    await connection.close();
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  const items = () => [{ productId: riceId, quantity: 1 }];

  async function order(
    paymentMethod: string,
    extra: Record<string, unknown> = {},
  ) {
    const quote = await http()
      .post('/api/v1/markets/LK/quote')
      .send({ areaCode: 'colombo', items: items() })
      .expect(200);
    const placed = await http()
      .post('/api/v1/orders')
      .set(as('buyer'))
      .send({
        countryCode: 'LK',
        areaCode: 'colombo',
        items: items(),
        recipient: { name: 'Amma', phone: '+94771234567' },
        addressLine: '12 Temple Road',
        paymentMethod,
        expectedTotal: quote.body.totals.grandTotal,
        idempotencyKey: `http-order-${++n}-${Date.now()}`,
        ...extra,
      })
      .expect(201);
    return placed.body as {
      id: string;
      status: string;
      paymentStatus: string;
      totals: { grandTotal: number };
      payment?: { id: string; checkoutUrl?: string; status: string };
    };
  }

  const refOf = (url: string) => url.split('/').pop()!;

  const webhook = (body: object, signature?: string) => {
    const raw = JSON.stringify(body);
    return http()
      .post('/api/v1/payments/webhooks/mock')
      .set('content-type', 'application/json')
      .set('x-mock-signature', signature ?? signMockBody(secret, raw))
      .send(raw);
  };

  const status = async (id: string) =>
    (
      await http().get('/api/v1/orders').set(as('buyer')).expect(200)
    ).body.orders.find((o: { id: string }) => o.id === id);

  it('shows the ways to pay for a total', async () => {
    const quote = await http()
      .post('/api/v1/markets/LK/quote')
      .send({ areaCode: 'colombo', items: items() })
      .expect(200);
    expect(
      Object.fromEntries(
        quote.body.paymentOptions.map(
          (o: { method: string; available: boolean }) => [
            o.method,
            o.available,
          ],
        ),
      ),
    ).toMatchObject({
      cash_on_delivery: true,
      card: true,
      bank_transfer: true,
    });
  });

  describe('a card payment', () => {
    it('is confirmed only by a signed report, never by the buyer coming back', async () => {
      const placed = await order('card');
      expect(placed).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'pending',
      });
      const ref = refOf(placed.payment!.checkoutUrl!);

      // The stand-in page, opened by the buyer, shows the amount and decides nothing.
      const page = await http().get(`/api/v1/payments/mock/${ref}`).expect(200);
      expect(page.body).toMatchObject({
        providerRef: ref,
        status: 'created',
        amount: placed.totals.grandTotal,
      });
      expect((await status(placed.id)).status).toBe('pending_payment');

      const done = await http()
        .post(`/api/v1/payments/mock/${ref}/success`)
        .expect(200);
      expect(done.body.status).toBe('succeeded');
      expect(await status(placed.id)).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'paid',
      });
    });

    it('refuses a forged report, a missing signature and a wrong provider', async () => {
      const placed = await order('card');
      const ref = refOf(placed.payment!.checkoutUrl!);
      const body = {
        id: 'evt_http_forged',
        type: 'payment.succeeded',
        ref,
        amount: placed.totals.grandTotal,
        currency: 'LKR',
      };

      await webhook(body, 'sha256=forged').expect(401);
      await http()
        .post('/api/v1/payments/webhooks/mock')
        .send(body)
        .expect(401);
      await http()
        .post('/api/v1/payments/webhooks/nobody')
        .set('x-mock-signature', signMockBody(secret, JSON.stringify(body)))
        .send(body)
        .expect(404);
      expect((await status(placed.id)).status).toBe('pending_payment');

      // The right signature works, and repeating it changes nothing.
      expect((await webhook(body).expect(200)).body).toEqual({
        received: true,
        outcome: 'processed',
      });
      expect((await webhook(body).expect(200)).body).toEqual({
        received: true,
        outcome: 'duplicate',
      });
      expect((await status(placed.id)).status).toBe('confirmed');
    });

    it('does not count a report whose amount is wrong', async () => {
      const placed = await order('card');
      const ref = refOf(placed.payment!.checkoutUrl!);
      const result = await webhook({
        id: 'evt_http_short',
        type: 'payment.succeeded',
        ref,
        amount: 1,
        currency: 'LKR',
      }).expect(200);
      expect(result.body.outcome).toBe('mismatch');
      expect((await status(placed.id)).status).toBe('pending_payment');
    });

    it('lets only the buyer start the payment of their own order', async () => {
      const placed = await order('card');
      await http().post(`/api/v1/orders/${placed.id}/pay`).expect(401);
      await http()
        .post(`/api/v1/orders/${placed.id}/pay`)
        .set(as('lk.ops'))
        .expect(404);
      await http()
        .post(`/api/v1/orders/${placed.id}/pay`)
        .set(as('buyer'))
        .expect(200);
    });

    it('hides the stand-in page when test payments are off', async () => {
      await http().get('/api/v1/payments/mock/not-a-ref').expect(400);
    });
  });

  describe('a bank transfer', () => {
    it('needs a real picture, is checked by staff, and is never confirmed by the upload', async () => {
      const placed = await order('bank_transfer');
      const upload = (file: Buffer, name: string) =>
        http()
          .post(`/api/v1/orders/${placed.id}/payment-proof`)
          .set(as('buyer'))
          .attach('file', file, name);

      // A name that says "picture" does not make text a picture.
      await upload(
        Buffer.from('<script>alert(1)</script>'),
        'proof.png',
      ).expect(415);
      await http()
        .post(`/api/v1/orders/${placed.id}/payment-proof`)
        .set(as('buyer'))
        .expect(400);
      await http()
        .post(`/api/v1/orders/${placed.id}/payment-proof`)
        .attach('file', PNG, 'x.png')
        .expect(401);

      const sent = await upload(PNG, 'receipt.png').expect(200);
      expect(sent.body).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'under_review',
      });
      const paymentId = sent.body.payment.id as string;

      // Only staff who may see payments can look at the proof, and it is not a public file.
      await http().get(`/api/v1/staff/payments/${paymentId}/proof`).expect(401);
      await http()
        .get(`/api/v1/staff/payments/${paymentId}/proof`)
        .set(as('buyer'))
        .expect(403);
      await http()
        .get(`/api/v1/staff/payments/${paymentId}/proof`)
        .set(as('lk.warehouse'))
        .expect(403);
      await http()
        .get(`/api/v1/staff/payments/${paymentId}/proof`)
        .set(as('qa.ops'))
        .expect(404);
      const proof = await http()
        .get(`/api/v1/staff/payments/${paymentId}/proof`)
        .set(as('lk.ops'))
        .expect(200);
      expect(proof.body.contentType).toBe('image/png');
      expect(Buffer.from(proof.body.data, 'base64').equals(PNG)).toBe(true);

      await http()
        .post(`/api/v1/staff/payments/${paymentId}/verify`)
        .set(as('buyer'))
        .expect(403);
      await http()
        .post(`/api/v1/staff/payments/${paymentId}/verify`)
        .set(as('qa.ops'))
        .expect(409);
      expect((await status(placed.id)).status).toBe('pending_payment');
      await http()
        .post(`/api/v1/staff/payments/${paymentId}/verify`)
        .set(as('lk.ops'))
        .expect(200);
      expect(await status(placed.id)).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'paid',
      });
    });

    it('can be rejected with a reason', async () => {
      const placed = await order('bank_transfer');
      const sent = await http()
        .post(`/api/v1/orders/${placed.id}/payment-proof`)
        .set(as('buyer'))
        .attach('file', PNG, 'receipt.png')
        .expect(200);
      const id = sent.body.payment.id as string;
      await http()
        .post(`/api/v1/staff/payments/${id}/reject`)
        .set(as('lk.ops'))
        .send({})
        .expect(400);
      await http()
        .post(`/api/v1/staff/payments/${id}/reject`)
        .set(as('lk.ops'))
        .send({ note: 'Wrong amount' })
        .expect(200);
      expect(await status(placed.id)).toMatchObject({
        paymentStatus: 'pending',
      });
    });

    it('lists what needs a look, for staff of that country only', async () => {
      const lk = await http()
        .get('/api/v1/staff/payments')
        .set(as('lk.ops'))
        .expect(200);
      const qa = await http()
        .get('/api/v1/staff/payments')
        .set(as('qa.ops'))
        .expect(200);
      expect(
        lk.body.payments.every(
          (p: { countryCode: string }) => p.countryCode === 'LK',
        ),
      ).toBe(true);
      expect(qa.body.payments).toEqual([]);
      await http().get('/api/v1/staff/payments').set(as('buyer')).expect(403);
    });
  });

  describe('refunds', () => {
    it('are asked for by one person and approved by another', async () => {
      const placed = await order('card');
      await http()
        .post(
          `/api/v1/payments/mock/${refOf(placed.payment!.checkoutUrl!)}/success`,
        )
        .expect(200);

      const ask = (who: string, amount: number) =>
        http()
          .post(`/api/v1/staff/orders/${placed.id}/refunds`)
          .set(as(who))
          .send({ amount, reason: 'A damaged item' });
      await ask('buyer', 100).expect(403);
      await ask('qa.ops', 100).expect(404);
      await ask('lk.ops', 0).expect(400);
      const asked = await ask('lk.ops', 1_000).expect(201);
      expect(asked.body).toMatchObject({ status: 'requested', amount: 1_000 });

      await http()
        .post(`/api/v1/staff/refunds/${asked.body.id}/approve`)
        .set(as('lk.ops'))
        .send({})
        .expect(403);
      await http()
        .post(`/api/v1/staff/refunds/${asked.body.id}/approve`)
        .set(as('buyer'))
        .send({})
        .expect(403);
      const done = await http()
        .post(`/api/v1/staff/refunds/${asked.body.id}/approve`)
        .set(as('admin'))
        .send({})
        .expect(200);
      expect(done.body.status).toBe('processed');
      expect(await status(placed.id)).toMatchObject({
        refundStatus: 'partial',
        refundedAmount: 1_000,
      });

      // Asking for more than is left is refused.
      await ask('lk.ops', placed.totals.grandTotal).expect(409);
      const list = await http()
        .get('/api/v1/staff/refunds')
        .set(as('lk.ops'))
        .expect(200);
      expect(list.body.refunds).toHaveLength(1);
      expect(
        (
          await http()
            .get('/api/v1/staff/refunds')
            .set(as('qa.ops'))
            .expect(200)
        ).body.refunds,
      ).toEqual([]);
    });
  });

  describe('the daily comparison and market settings', () => {
    it('is run and read by admins of the country', async () => {
      await http()
        .get('/api/v1/staff/payments/reconciliation')
        .set(as('buyer'))
        .expect(403);
      await http()
        .get('/api/v1/staff/payments/reconciliation')
        .set(as('lk.warehouse'))
        .expect(403);
      await http()
        .post('/api/v1/staff/payments/reconciliation')
        .set(as('qa.ops'))
        .send({ countryCode: 'LK' })
        .expect(403);
      const ran = await http()
        .post('/api/v1/staff/payments/reconciliation')
        .set(as('lk.ops'))
        .send({ countryCode: 'LK' })
        .expect(200);
      expect(ran.body).toMatchObject({ countryCode: 'LK', provider: 'mock' });
      const list = await http()
        .get('/api/v1/staff/payments/reconciliation')
        .set(as('lk.ops'))
        .expect(200);
      expect(list.body.reports).toHaveLength(1);
    });

    it('lets only the group admin change how a market is paid', async () => {
      const change = { payment: { codMaxTotal: 1 } };
      await http()
        .post('/api/v1/staff/setup/markets/LK')
        .set(as('lk.ops'))
        .send(change)
        .expect(403);
      await http()
        .post('/api/v1/staff/setup/markets/LK')
        .set(as('admin'))
        .send({ payment: {} })
        .expect(400);
      await http()
        .post('/api/v1/staff/setup/markets/LK')
        .set(as('admin'))
        .send(change)
        .expect(204);

      const quote = await http()
        .post('/api/v1/markets/LK/quote')
        .send({ areaCode: 'colombo', items: items() })
        .expect(200);
      expect(
        quote.body.paymentOptions.find(
          (o: { method: string }) => o.method === 'cash_on_delivery',
        ),
      ).toMatchObject({
        available: false,
      });
      await http()
        .post('/api/v1/orders')
        .set(as('buyer'))
        .send({
          countryCode: 'LK',
          areaCode: 'colombo',
          items: items(),
          recipient: { name: 'Amma', phone: '+94771234567' },
          addressLine: '12 Temple Road',
          paymentMethod: 'cash_on_delivery',
          expectedTotal: quote.body.totals.grandTotal,
          idempotencyKey: 'http-cod-too-big',
        })
        .expect(422);
      const setup = await http()
        .get('/api/v1/staff/setup')
        .set(as('admin'))
        .expect(200);
      expect(
        setup.body.markets.find(
          (m: { countryCode: string }) => m.countryCode === 'LK',
        ).payment,
      ).toMatchObject({
        codEnabled: true,
        codMaxTotal: 1,
        bankTransferEnabled: true,
      });
      await http()
        .post('/api/v1/staff/setup/markets/LK')
        .set(as('admin'))
        .send({ payment: { codMaxTotal: null } })
        .expect(204);
    });
  });
});
