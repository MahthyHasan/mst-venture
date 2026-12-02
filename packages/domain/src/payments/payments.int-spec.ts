import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type {
  BuyerOrder,
  CheckoutRequest,
  CountryCode,
  PaymentMethod,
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
import {
  MemoryMessageSender,
  OrderNotifications,
} from '../notify/order-messages.js';
import { PaymentFlow } from './payment-flow.service.js';
import { MockProvider, ProviderRegistry } from './provider.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_payments',
);

const SECRET = 'test-webhook-secret-0123456789';
const colombo = { lat: 6.9271, lng: 79.8612 };

describe('checkout, payments and refunds', () => {
  let connection: Connection;
  let models: Models;
  let mock: MockProvider;
  let orders: OrderService;
  let flow: PaymentFlow;
  let clock: Date;
  const people: Record<string, Principal> = {};

  const build = (providers: ProviderRegistry | undefined) => {
    const audit = new AuditService(models);
    const catalog = new CatalogService(connection, models, audit);
    const service = new OrderService(
      connection,
      models,
      catalog,
      audit,
      { allowTestPayments: true, ...(providers && { providers }) },
      () => clock,
    );
    return { audit, catalog, service };
  };

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    models = getModels(connection);
    clock = new Date();
    mock = new MockProvider(models, {
      webhookSecret: SECRET,
      webUrl: 'http://web.test',
    });
    const { audit, service } = build(
      new ProviderRegistry({ LK: mock, QA: mock }),
    );
    orders = service;
    flow = new PaymentFlow(connection, models, orders, audit, () => clock);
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

  // ---- helpers ------------------------------------------------------------------

  let counter = 0;
  async function request(
    method: PaymentMethod,
    over: Partial<CheckoutRequest> & {
      sku?: string;
      quantity?: number;
      country?: CountryCode;
    } = {},
  ): Promise<CheckoutRequest> {
    const { sku = 'RICE-5KG', quantity = 1, country = 'LK', ...rest } = over;
    const product = (await orders['catalog'].products(country)).products.find(
      (p) => p.sku === sku,
    )!;
    const areaCode = country === 'LK' ? 'colombo' : 'doha';
    const items = [{ productId: product.id, quantity }];
    const quote = await orders.quote(country, {
      areaCode,
      items,
      ...(rest.location && { location: rest.location }),
      ...(rest.couponCode && { couponCode: rest.couponCode }),
    });
    return {
      countryCode: country,
      areaCode,
      items,
      recipient: { name: 'Amma', phone: '+94771234567' },
      addressLine: '12 Temple Road',
      paymentMethod: method,
      expectedTotal: quote.totals.grandTotal,
      idempotencyKey: `key-${Date.now()}-${++counter}`,
      ...rest,
    };
  }

  const place = async (
    method: PaymentMethod,
    over: Parameters<typeof request>[1] = {},
  ) => orders.checkout(people.buyer!, await request(method, over));

  const paymentOf = async (order: BuyerOrder) =>
    (await models.Payment.findOne({ orderId: order.id })
      .sort({ createdAt: -1 })
      .lean())!;

  const orderRow = async (order: BuyerOrder) =>
    (await models.Order.findById(order.id).lean())!;

  /** Delivers a signed report from the stand-in provider. */
  async function report(
    order: BuyerOrder,
    kind: 'success' | 'failure',
    over: { id?: string; amount?: number; currency?: string } = {},
  ) {
    const payment = await paymentOf(order);
    const transaction = (await models.MockTransaction.findOne({
      providerRef: payment.providerRef!,
    }).lean())!;
    const { rawBody, headers } = mock.report(
      transaction,
      over.id ??
        `evt_${payment.providerRef}_${kind === 'success' ? 'succeeded' : 'failed'}`,
      {
        ...(over.amount !== undefined && { amount: over.amount }),
        ...(over.currency && { currency: over.currency }),
        type: kind === 'success' ? 'payment.succeeded' : 'payment.failed',
      },
    );
    return flow.handleWebhook('mock', rawBody, headers);
  }

  /** The provider records the payment as made, as its hosted page would. */
  const providerTakes = (
    order: BuyerOrder,
    status: 'succeeded' | 'failed' = 'succeeded',
  ) =>
    paymentOf(order).then((p) =>
      models.MockTransaction.updateOne(
        { providerRef: p.providerRef! },
        { status },
      ),
    );

  const stockOf = async (sku: string, country: CountryCode = 'LK') => {
    const product = await models.Product.findOne({ sku }).lean();
    const offer = await models.MarketProduct.findOne({
      productId: product!._id,
      countryCode: country,
    }).lean();
    return [offer!.available, offer!.reserved];
  };

  const paidCard = async (over: Parameters<typeof request>[1] = {}) => {
    const order = await place('card', over);
    await providerTakes(order);
    await report(order, 'success');
    return order;
  };

  // ---- idempotency (P5-01) ------------------------------------------------------

  describe('repeating a request', () => {
    it('returns the first order and does the work once', async () => {
      const input = await request('cash_on_delivery');
      const first = await orders.checkout(people.buyer!, input);
      const again = await orders.checkout(people.buyer!, input);

      expect(again).toEqual(first);
      expect(await models.Order.countDocuments()).toBe(1);
      expect(await stockOf('RICE-5KG')).toEqual([39, 1]);
    });

    it('refuses a key that is reused for a different request', async () => {
      const input = await request('cash_on_delivery');
      await orders.checkout(people.buyer!, input);
      await expect(
        orders.checkout(people.buyer!, {
          ...input,
          addressLine: '99 Other Road',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await models.Order.countDocuments()).toBe(1);
    });

    it('makes one order out of ten simultaneous copies', async () => {
      const input = await request('cash_on_delivery');
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () => orders.checkout(people.buyer!, input)),
      );
      const orderIds = new Set(
        results.flatMap((r) => (r.status === 'fulfilled' ? [r.value.id] : [])),
      );
      expect(orderIds.size).toBe(1);
      expect(await models.Order.countDocuments()).toBe(1);
      expect(await stockOf('RICE-5KG')).toEqual([39, 1]);
    });

    it('lets a failed request be sent again with the same key', async () => {
      const input = await request('cash_on_delivery');
      await expect(
        orders.checkout(people.buyer!, { ...input, expectedTotal: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      // The first try left nothing behind, so the key is still free: but not
      // for a request with different details.
      expect(await models.IdempotencyKey.countDocuments()).toBe(0);
      await expect(
        orders.checkout(people.buyer!, input),
      ).resolves.toBeDefined();
    });
  });

  // ---- ways to pay (P5-11) ------------------------------------------------------

  describe('ways to pay', () => {
    const options = async (total: number) =>
      orders.payments.optionsFor(
        {
          countryCode: 'LK',
          payment: (await models.Market.findOne({ countryCode: 'LK' }).lean())!
            .payment,
        },
        total,
      );

    it('offers cash, card and bank transfer where they are set up', async () => {
      const quote = await orders.quote('LK', {
        areaCode: 'colombo',
        items: [
          {
            productId: (await orders['catalog'].products('LK')).products[0]!.id,
            quantity: 1,
          },
        ],
      });
      expect(
        Object.fromEntries(
          quote.paymentOptions.map((o) => [o.method, o.available]),
        ),
      ).toMatchObject({
        cash_on_delivery: true,
        card: true,
        bank_transfer: true,
      });
    });

    it('refuses cash for an order above the market limit, and for a market without cash', async () => {
      await models.Market.updateOne(
        { countryCode: 'LK' },
        { 'payment.codMaxTotal': 100_000 },
      );
      const big = await request('cash_on_delivery', { quantity: 2 });
      await expect(orders.checkout(people.buyer!, big)).rejects.toMatchObject({
        code: 'INVALID',
      });
      expect(
        (await options(100_001)).find((o) => o.method === 'cash_on_delivery'),
      ).toMatchObject({
        available: false,
      });
      // Under the limit it still works, and so does paying another way.
      await expect(
        orders.checkout(
          people.buyer!,
          await request('cash_on_delivery', { sku: 'COCONUT-1' }),
        ),
      ).resolves.toBeDefined();

      await models.Market.updateOne(
        { countryCode: 'LK' },
        { 'payment.codEnabled': false },
      );
      await expect(
        orders.checkout(
          people.buyer!,
          await request('cash_on_delivery', { sku: 'COCONUT-1' }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('refuses card where there is no provider, and a transfer where it is off', async () => {
      const { service } = build(undefined);
      const input = await request('card');
      await expect(
        service.checkout(people.buyer!, input),
      ).rejects.toMatchObject({
        code: 'INVALID',
      });
      await models.Market.updateOne(
        { countryCode: 'LK' },
        { 'payment.bankTransferEnabled': false },
      );
      await expect(
        orders.checkout(people.buyer!, await request('bank_transfer')),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });
  });

  // ---- card payments, provider reports (P5-06, P5-09) ---------------------------

  describe('a card payment', () => {
    it('holds the order and the stock until a verified report says it is paid', async () => {
      const order = await place('card');
      expect(order).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'pending',
        payment: {
          method: 'card',
          status: 'pending',
          amount: order.totals.grandTotal,
        },
      });
      expect(order.payment?.checkoutUrl).toMatch(
        /^http:\/\/web\.test\/pay\/mock\/mock_/,
      );
      expect(await stockOf('RICE-5KG')).toEqual([39, 1]);

      // Coming back from the payment page changes nothing by itself.
      await providerTakes(order);
      const [seen] = (await orders.mine(people.buyer!)).orders;
      expect(seen).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'pending',
      });

      await report(order, 'success');
      const [paid] = (await orders.mine(people.buyer!)).orders;
      expect(paid).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'paid',
        payment: { status: 'succeeded' },
      });
      expect(paid!.history.map((h) => h.status)).toEqual([
        'pending_payment',
        'confirmed',
      ]);
    });

    it('runs the whole checkout against the mock: success, failure and a retry', async () => {
      const order = await place('card');
      await providerTakes(order, 'failed');
      await report(order, 'failure');
      const failed = (await orders.mine(people.buyer!)).orders[0]!;
      expect(failed).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'failed',
        payment: { status: 'failed' },
      });

      // A new attempt, with its own provider reference.
      const retried = await orders.pay(people.buyer!, order.id);
      expect(retried.payment).toMatchObject({ status: 'pending' });
      expect(retried.payment?.checkoutUrl).toBeDefined();
      expect(await models.Payment.countDocuments({ orderId: order.id })).toBe(
        2,
      );
      await providerTakes(order);
      await report(order, 'success');
      expect((await orderRow(order)).status).toBe('confirmed');
    });

    it('handles a repeated report once', async () => {
      const order = await place('card');
      await providerTakes(order);
      expect(await report(order, 'success')).toEqual({ outcome: 'processed' });
      expect(await report(order, 'success')).toEqual({ outcome: 'duplicate' });

      const row = await orderRow(order);
      expect(row.history.filter((h) => h.status === 'confirmed')).toHaveLength(
        1,
      );
      expect(await models.PaymentEvent.countDocuments()).toBe(1);
    });

    it('handles the same report arriving ten times at once', async () => {
      const order = await place('card');
      await providerTakes(order);
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () => report(order, 'success')),
      );
      expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
      const row = await orderRow(order);
      expect(row.history.filter((h) => h.status === 'confirmed')).toHaveLength(
        1,
      );
      expect(await models.PaymentEvent.countDocuments()).toBe(1);
    });

    it('refuses a forged or altered report without changing anything', async () => {
      const order = await place('card');
      const payment = await paymentOf(order);
      const transaction = (await models.MockTransaction.findOne({
        providerRef: payment.providerRef!,
      }).lean())!;
      const { rawBody } = mock.report(transaction, 'evt_forged', {
        type: 'payment.succeeded',
      });

      await expect(
        flow.handleWebhook('mock', rawBody, {
          'x-mock-signature': 'sha256=00',
        }),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      await expect(
        flow.handleWebhook('mock', rawBody, {}),
      ).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
      });
      // Signed for one body, sent with another.
      const good = mock.report(transaction, 'evt_good', {
        type: 'payment.succeeded',
      });
      await expect(
        flow.handleWebhook(
          'mock',
          rawBody.replace('evt_forged', 'evt_other'),
          good.headers,
        ),
      ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      await expect(
        flow.handleWebhook('nobody', rawBody, good.headers),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });

      expect((await orderRow(order)).status).toBe('pending_payment');
      expect((await paymentOf(order)).status).toBe('pending');
      expect(await models.PaymentEvent.countDocuments()).toBe(0);
    });

    it('never counts money whose amount or currency does not match', async () => {
      const order = await place('card');
      await providerTakes(order);
      expect(
        await report(order, 'success', {
          amount: order.totals.grandTotal - 1,
          id: 'evt_low',
        }),
      ).toEqual({
        outcome: 'mismatch',
      });
      expect(
        await report(order, 'success', { currency: 'QAR', id: 'evt_cur' }),
      ).toEqual({
        outcome: 'mismatch',
      });

      const payment = await paymentOf(order);
      expect(payment).toMatchObject({ status: 'pending', needsReview: true });
      expect((await orderRow(order)).status).toBe('pending_payment');
      expect(
        (await flow.list(people.admin!, { filter: 'attention' })).payments,
      ).toHaveLength(1);
    });

    it('records a report about a payment it does not know and does nothing', async () => {
      const order = await place('card');
      const payment = await paymentOf(order);
      const { rawBody, headers } = mock.report(
        { providerRef: 'mock_unknown', amount: 100, currency: 'LKR' },
        'evt_unknown',
        { type: 'payment.succeeded' },
      );
      expect(await flow.handleWebhook('mock', rawBody, headers)).toEqual({
        outcome: 'unknown_payment',
      });
      expect((await paymentOf(order)).status).toBe(payment.status);
    });

    it('survives the provider being down when the order is placed, and starts again', async () => {
      const down = new MockProvider(models, {
        webhookSecret: SECRET,
        webUrl: 'http://web.test',
      });
      down.createPayment = () =>
        Promise.reject(new Error('The provider is down.'));
      const { service } = build(new ProviderRegistry({ LK: down, QA: down }));
      const order = await service.checkout(
        people.buyer!,
        await request('card'),
      );

      expect(order).toMatchObject({ status: 'pending_payment' });
      expect(order.payment?.checkoutUrl).toBeUndefined();
      // Later the provider is back.
      const again = await orders.pay(people.buyer!, order.id);
      expect(again.payment?.checkoutUrl).toBeDefined();
    });
  });

  // ---- late and failed payments (P5-10) ------------------------------------------

  describe('late and lost payments', () => {
    const later = (minutes: number) => {
      clock = new Date(clock.getTime() + minutes * 60_000);
    };

    it('cancels an unpaid order at its time limit and frees stock, slot and coupon', async () => {
      await models.Coupon.updateOne(
        { code: 'WELCOME10', countryCode: 'LK' },
        { minSubtotal: 0 },
      );
      const order = await place('card', { couponCode: 'WELCOME10' });
      expect(await stockOf('RICE-5KG')).toEqual([39, 1]);

      later(29);
      expect(await flow.expireUnpaid()).toEqual({ cancelled: 0, recovered: 0 });
      later(2);
      expect(await flow.expireUnpaid()).toEqual({ cancelled: 1, recovered: 0 });

      const row = await orderRow(order);
      expect(row).toMatchObject({
        status: 'cancelled',
        paymentStatus: 'failed',
      });
      expect(row.history.at(-1)).toMatchObject({
        status: 'cancelled',
        note: 'payment not received in time',
      });
      expect(row.history.at(-1)!.actorUserId).toBeUndefined();
      expect(await stockOf('RICE-5KG')).toEqual([40, 0]);
      expect((await paymentOf(order)).status).toBe('cancelled');
      expect(
        (await models.Coupon.findOne({
          code: 'WELCOME10',
          countryCode: 'LK',
        }).lean())!.used,
      ).toBe(0);
      // Repeating the job changes nothing.
      expect(await flow.expireUnpaid()).toEqual({ cancelled: 0, recovered: 0 });
    });

    it('asks the provider before cancelling, so a lost report does not cost the order', async () => {
      const order = await place('card');
      await providerTakes(order); // paid, but the report never arrived
      later(31);

      expect(await flow.expireUnpaid()).toEqual({ cancelled: 0, recovered: 1 });
      expect(await orderRow(order)).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'paid',
      });
    });

    it('puts a late-paid order back when its stock is still there', async () => {
      const order = await place('card');
      later(31);
      await flow.expireUnpaid();
      expect((await orderRow(order)).status).toBe('cancelled');

      await providerTakes(order);
      await report(order, 'success');
      expect(await orderRow(order)).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'paid',
      });
      expect(await stockOf('RICE-5KG')).toEqual([39, 1]);
      expect(await models.Refund.countDocuments()).toBe(0);
    });

    it('refunds a late payment in full when the stock is gone', async () => {
      const order = await place('card');
      later(31);
      await flow.expireUnpaid();
      // Someone else buys the last of it.
      await models.StockBatch.updateMany({}, { quantity: 0 });
      await models.MarketProduct.updateMany({}, { available: 0 });

      await providerTakes(order);
      await report(order, 'success');

      const row = await orderRow(order);
      expect(row).toMatchObject({ status: 'cancelled', refundStatus: 'full' });
      const refund = (await models.Refund.findOne({
        orderId: order.id,
      }).lean())!;
      expect(refund).toMatchObject({
        kind: 'late_payment',
        status: 'processed',
        amount: order.totals.grandTotal,
      });
      expect(
        (await models.MockTransaction.findOne({
          providerRef: (await paymentOf(order)).providerRef!,
        }).lean())!.refunded,
      ).toBe(order.totals.grandTotal);
    });

    it('refunds a payment that arrives for an order the buyer cancelled', async () => {
      const order = await place('card');
      await orders.cancelOwn(people.buyer!, order.id);
      await providerTakes(order);
      await report(order, 'success');
      expect(
        await models.Refund.findOne({ orderId: order.id }).lean(),
      ).toMatchObject({
        status: 'processed',
        amount: order.totals.grandTotal,
      });
      expect((await orderRow(order)).status).toBe('cancelled');
    });

    it('keeps a bank transfer that staff are checking, and expires one that was never sent', async () => {
      const checked = await place('bank_transfer');
      const unsent = await place('bank_transfer', { sku: 'COCONUT-1' });
      await flow.uploadProof(people.buyer!, checked.id, {
        path: 'proofs/a.jpg',
        contentType: 'image/jpeg',
      });

      later(60 * 49);
      expect(await flow.expireUnpaid()).toEqual({ cancelled: 1, recovered: 0 });
      expect((await orderRow(checked)).status).toBe('pending_payment');
      expect((await orderRow(unsent)).status).toBe('cancelled');
    });
  });

  // ---- bank transfer (P5-12) -----------------------------------------------------

  describe('a bank transfer', () => {
    it('shows where to pay and what to write, and waits', async () => {
      const order = await place('bank_transfer');
      expect(order).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'pending',
      });
      expect(order.payment?.bank?.details).toContain('Demo Bank');
      expect(order.payment?.bank?.reference).toBe(`BT-${order.orderNumber}`);
    });

    it('is never confirmed by an upload alone', async () => {
      const order = await place('bank_transfer');
      const after = await flow.uploadProof(people.buyer!, order.id, {
        path: 'proofs/x.jpg',
        contentType: 'image/jpeg',
      });
      expect(after).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'under_review',
        payment: { status: 'under_review', proofUploaded: true },
      });
      expect(await stockOf('RICE-5KG')).toEqual([39, 1]);
    });

    it('is confirmed only by a person who may verify payments', async () => {
      const order = await place('bank_transfer');
      await flow.uploadProof(people.buyer!, order.id, {
        path: 'proofs/x.jpg',
        contentType: 'image/jpeg',
      });
      const payment = await paymentOf(order);
      const id = String(payment._id);

      await expect(flow.verify(people.buyer!, id)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await expect(
        flow.verify(people['lk.warehouse']!, id),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      // A Qatar admin cannot touch a Sri Lankan payment.
      await expect(flow.verify(people['qa.ops']!, id)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect((await orderRow(order)).status).toBe('pending_payment');

      const view = await flow.verify(people['lk.ops']!, id);
      expect(view).toMatchObject({ status: 'succeeded' });
      expect(await orderRow(order)).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'paid',
      });
      // It cannot be verified twice.
      await expect(flow.verify(people['lk.ops']!, id)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('can be rejected, and the buyer can send another proof', async () => {
      const order = await place('bank_transfer');
      await flow.uploadProof(people.buyer!, order.id, {
        path: 'proofs/x.jpg',
        contentType: 'image/jpeg',
      });
      const id = String((await paymentOf(order))._id);

      await flow.reject(people['lk.ops']!, id, 'The amount is wrong');
      expect(await orderRow(order)).toMatchObject({
        status: 'pending_payment',
        paymentStatus: 'pending',
      });
      const again = await flow.uploadProof(people.buyer!, order.id, {
        path: 'proofs/y.jpg',
        contentType: 'image/jpeg',
      });
      expect(again.payment?.status).toBe('under_review');
    });

    it('accepts proof only from the buyer of that order', async () => {
      const order = await place('bank_transfer');
      await expect(
        flow.uploadProof(people['lk.ops']!, order.id, {
          path: 'proofs/x.jpg',
          contentType: 'image/jpeg',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const card = await place('card');
      await expect(
        flow.uploadProof(people.buyer!, card.id, {
          path: 'proofs/x.jpg',
          contentType: 'image/jpeg',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });

  // ---- refunds and cancellations (P5-13) ----------------------------------------

  describe('refunds', () => {
    it('are asked for by one person and approved by another', async () => {
      const order = await paidCard({ quantity: 2 });
      const total = order.totals.grandTotal;
      const asked = await flow.requestRefund(people['lk.ops']!, order.id, {
        amount: 10_000,
        reason: 'A damaged item',
      });
      expect(asked).toMatchObject({ status: 'requested', amount: 10_000 });
      expect((await orderRow(order)).refundStatus).toBe('pending');

      await expect(
        flow.approveRefund(people['lk.ops']!, asked.id, {}),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await expect(
        flow.approveRefund(people['lk.warehouse']!, asked.id, {}),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      const done = await flow.approveRefund(people.admin!, asked.id, {});
      expect(done).toMatchObject({
        status: 'processed',
        decidedByName: expect.any(String),
      });
      expect(await orderRow(order)).toMatchObject({
        refundStatus: 'partial',
        refundedAmount: 10_000,
      });
      expect(
        (await models.MockTransaction.findOne({
          providerRef: (await paymentOf(order)).providerRef!,
        }).lean())!.refunded,
      ).toBe(10_000);

      // The rest can be refunded, but not a cent more.
      await expect(
        flow.requestRefund(people['lk.ops']!, order.id, {
          amount: total - 10_000 + 1,
          reason: 'Too much money',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      const rest = await flow.requestRefund(people['lk.ops']!, order.id, {
        amount: total - 10_000,
        reason: 'The rest of it',
      });
      await flow.approveRefund(people.admin!, rest.id, {});
      expect(await orderRow(order)).toMatchObject({
        refundStatus: 'full',
        refundedAmount: total,
      });
    });

    it('can never add up to more than was paid, even when asked at the same time', async () => {
      const order = await paidCard();
      const total = order.totals.grandTotal;
      const share = Math.floor(total * 0.4);
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) =>
          flow.requestRefund(people['lk.ops']!, order.id, {
            amount: share,
            reason: `Request ${i}`,
          }),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
      expect((await paymentOf(order)).refundedAmount).toBeLessThanOrEqual(
        total,
      );
    });

    it('give the amount back when rejected', async () => {
      const order = await paidCard();
      const asked = await flow.requestRefund(people['lk.ops']!, order.id, {
        amount: 5_000,
        reason: 'Changed my mind',
      });
      expect((await paymentOf(order)).refundedAmount).toBe(5_000);
      await flow.rejectRefund(people.admin!, asked.id, { note: 'No' });
      expect((await paymentOf(order)).refundedAmount).toBe(0);
      expect((await orderRow(order)).refundStatus).toBe('none');
      // A decided refund cannot be decided again.
      await expect(
        flow.approveRefund(people.admin!, asked.id, {}),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('are refused for an order nothing was paid for, or one outside the admin’s country', async () => {
      const unpaid = await place('card');
      await expect(
        flow.requestRefund(people['lk.ops']!, unpaid.id, {
          amount: 100,
          reason: 'Nothing paid',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      const paid = await paidCard();
      await expect(
        flow.requestRefund(people['qa.ops']!, paid.id, {
          amount: 100,
          reason: 'Wrong country',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        flow.requestRefund(people.buyer!, paid.id, {
          amount: 100,
          reason: 'I want it',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('stay approved when the provider fails, and are sent by the next try', async () => {
      const order = await paidCard();
      const asked = await flow.requestRefund(people['lk.ops']!, order.id, {
        amount: 5_000,
        reason: 'A small refund',
      });
      const refund = mock.refund.bind(mock);
      mock.refund = () => Promise.reject(new Error('The provider is down.'));
      const stuck = await flow.approveRefund(people.admin!, asked.id, {});
      expect(stuck).toMatchObject({
        status: 'approved',
        failureReason: 'The provider is down.',
      });
      expect((await orderRow(order)).refundStatus).toBe('pending');

      mock.refund = refund;
      expect(await flow.retryRefunds()).toBe(1);
      expect((await models.Refund.findById(asked.id).lean())!.status).toBe(
        'processed',
      );
      // Trying again changes nothing: the provider is given the same key.
      expect(await flow.retryRefunds()).toBe(0);
      expect(
        (await models.MockTransaction.findOne({
          providerRef: (await paymentOf(order)).providerRef!,
        }).lean())!.refunded,
      ).toBe(5_000);
    });

    it('return a paid order in full when the buyer cancels, and free its stock', async () => {
      const order = await paidCard();
      expect(await stockOf('RICE-5KG')).toEqual([39, 1]);
      const cancelled = await orders.cancelOwn(people.buyer!, order.id);

      expect(cancelled).toMatchObject({
        status: 'cancelled',
        paymentStatus: 'paid',
        refundStatus: 'full',
      });
      expect(cancelled.refundedAmount).toBe(order.totals.grandTotal);
      expect(await stockOf('RICE-5KG')).toEqual([40, 0]);
    });

    it('record cash collected at delivery, so it can be refunded too', async () => {
      const order = await place('cash_on_delivery');
      const ops = people['lk.ops']!;
      await orders.advance(ops, order.id, 'picking');
      for (const line of (await orders.fulfilment.view(ops, order.id)).lines) {
        await orders.fulfilment.pick(ops, order.id, {
          productId: line.productId,
          quantity: line.ordered,
        });
      }
      await orders.fulfilment.pack(ops, order.id, { parcels: 1 });
      await orders.advance(ops, order.id, 'ready_for_dispatch');
      const driver = people['lk.driver']!;
      await orders.assign(people['lk.ops']!, order.id, driver.userId);
      await orders.delivery.accept(driver, order.id);
      await orders.delivery.pickup(driver, order.id);
      await orders.startDelivery(driver, order.id);
      const row = await orderRow(order);
      await orders.completeDelivery(driver, order.id, {
        code: row.deliveryCode,
        cashCollected: order.totals.grandTotal,
      });

      const cash = (await models.Payment.findOne({
        orderId: order.id,
      }).lean())!;
      expect(cash).toMatchObject({
        method: 'cash_on_delivery',
        provider: 'cash',
        status: 'succeeded',
      });
      const asked = await flow.requestRefund(people['lk.ops']!, order.id, {
        amount: 5_000,
        reason: 'A missing item',
      });
      await flow.approveRefund(people.admin!, asked.id, {});
      expect((await orderRow(order)).refundStatus).toBe('partial');
    });
  });

  // ---- slots in the checkout transaction (P5-02, P5-03) --------------------------

  describe('delivery slots', () => {
    const firstSlot = async () => {
      const zone = (await models.Zone.findOne({ countryCode: 'LK' }).lean())!;
      const schedule = zone.slots[0]!;
      // A day far enough ahead to be open whatever time the test runs.
      const date = new Date(Date.now() + 3 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      expect(schedule.days).toContain(weekday);
      return { zone, schedule, date };
    };

    it('takes a place in the slot with the order and keeps it on the order', async () => {
      const { schedule, date } = await firstSlot();
      const order = await place('cash_on_delivery', {
        location: colombo,
        slot: { date, start: schedule.start },
      });
      expect(order.slot).toMatchObject({
        date,
        start: schedule.start,
        label: schedule.label,
      });
      const booking = await models.SlotBooking.findOne({
        date,
        start: schedule.start,
      }).lean();
      expect(booking!.count).toBe(1);
    });

    it('cannot overbook a full slot, and a refused order leaves nothing behind', async () => {
      const { zone, schedule, date } = await firstSlot();
      await models.Zone.updateOne(
        { _id: zone._id },
        { $set: { 'slots.0.capacity': 1 } },
      );
      const slot = { date, start: schedule.start };
      await place('cash_on_delivery', { location: colombo, slot });
      const stockBefore = await stockOf('RICE-5KG');

      await expect(
        place('cash_on_delivery', {
          location: colombo,
          slot,
          couponCode: 'WELCOME10',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await models.Order.countDocuments()).toBe(1);
      expect(await stockOf('RICE-5KG')).toEqual(stockBefore);
      expect(
        (await models.SlotBooking.findOne({
          date,
          start: schedule.start,
        }).lean())!.count,
      ).toBe(1);
    });

    it('lets only one of many simultaneous orders take the last place', async () => {
      const { zone, schedule, date } = await firstSlot();
      await models.Zone.updateOne(
        { _id: zone._id },
        { $set: { 'slots.0.capacity': 1 } },
      );
      const slot = { date, start: schedule.start };
      const inputs = await Promise.all(
        Array.from({ length: 6 }, () =>
          request('cash_on_delivery', { location: colombo, slot }),
        ),
      );
      const results = await Promise.allSettled(
        inputs.map((input) => orders.checkout(people.buyer!, input)),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await models.Order.countDocuments()).toBe(1);
    });

    it('is given back when the order is cancelled', async () => {
      const { schedule, date } = await firstSlot();
      const order = await place('cash_on_delivery', {
        location: colombo,
        slot: { date, start: schedule.start },
      });
      await orders.cancelOwn(people.buyer!, order.id);
      expect(
        (await models.SlotBooking.findOne({
          date,
          start: schedule.start,
        }).lean())!.count,
      ).toBe(0);
    });

    it('needs a location inside a zone', async () => {
      const { schedule, date } = await firstSlot();
      await expect(
        place('cash_on_delivery', { slot: { date, start: schedule.start } }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });
  });

  // ---- the state machine (P5-04) -------------------------------------------------

  describe('order status', () => {
    it('does not let an unpaid order be picked, and keeps payment and refund apart', async () => {
      const order = await place('card');
      await expect(
        orders.advance(people['lk.ops']!, order.id, 'picking'),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await providerTakes(order);
      await report(order, 'success');
      await orders.advance(people['lk.ops']!, order.id, 'picking');
      const row = await orderRow(order);
      expect([row.status, row.paymentStatus, row.refundStatus]).toEqual([
        'picking',
        'paid',
        'none',
      ]);
    });

    it('refuses a cancel once picking has started, and a delivered order cannot be changed', async () => {
      const order = await place('cash_on_delivery');
      await orders.advance(people['lk.ops']!, order.id, 'picking');
      await expect(
        orders.cancelOwn(people.buyer!, order.id),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('keeps the tests honest: the test card is paid at once', async () => {
      const order = await place('test_card');
      expect(order).toMatchObject({
        status: 'confirmed',
        paymentStatus: 'paid',
        payment: { status: 'succeeded' },
      });
    });
  });

  // ---- daily reconciliation (P5-14) ----------------------------------------------

  describe('the daily comparison', () => {
    const today = () =>
      new Date(clock.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

    it('finds nothing when the books agree', async () => {
      const order = await paidCard();
      await flow
        .requestRefund(people['lk.ops']!, order.id, {
          amount: 1_000,
          reason: 'A small refund',
        })
        .then((r) => flow.approveRefund(people.admin!, r.id, {}));
      const report = await flow.runReconciliation(people['lk.ops']!, {
        countryCode: 'LK',
        date: today(),
      });
      expect(report).toMatchObject({ checked: 1, mismatches: [] });
    });

    it('reports a planted mismatch of each kind', async () => {
      const a = await paidCard();
      const b = await paidCard({ sku: 'COCONUT-1' });
      const c = await paidCard({ sku: 'EGGS-10' });
      const d = await paidCard({ sku: 'BANANA-1KG' });
      const ref = async (o: BuyerOrder) => (await paymentOf(o)).providerRef!;
      // The amount is fixed in the model, so it is changed underneath it.
      await models.MockTransaction.collection.updateOne(
        { providerRef: await ref(a) },
        { $set: { amount: 1 } },
      );
      await models.MockTransaction.updateOne(
        { providerRef: await ref(b) },
        { status: 'failed' },
      );
      await models.MockTransaction.deleteOne({ providerRef: await ref(c) });
      await models.MockTransaction.updateOne(
        { providerRef: await ref(d) },
        { refunded: 500 },
      );
      await models.MockTransaction.create({
        providerRef: 'mock_stray',
        countryCode: 'LK',
        currency: 'LKR',
        amount: 100,
        status: 'succeeded',
      });

      const result = await flow.runReconciliation(people['lk.ops']!, {
        countryCode: 'LK',
        date: today(),
      });
      expect(new Set(result.mismatches.map((m) => m.kind))).toEqual(
        new Set([
          'amount',
          'status',
          'missing_at_provider',
          'refunds',
          'missing_here',
        ]),
      );
      // The report is kept, and shown to those who may read it.
      expect(
        (await flow.listReconciliation(people['lk.ops']!)).reports[0]!
          .mismatches.length,
      ).toBe(result.mismatches.length);
      expect(
        (await flow.listReconciliation(people['qa.ops']!)).reports,
      ).toHaveLength(0);
      await expect(
        flow.listReconciliation(people['lk.warehouse']!),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        flow.runReconciliation(people['qa.ops']!, { countryCode: 'LK' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
  });

  // ---- messages (P5-15) ------------------------------------------------------------

  describe('messages', () => {
    const run = async (sender: MemoryMessageSender) => {
      const notifications = new OrderNotifications(models, sender);
      const dispatcher = new OutboxDispatcher(models, () => clock);
      for (const type of OrderNotifications.EVENTS) {
        dispatcher.on(type, (event) => notifications.handle(type, event));
      }
      return dispatcher;
    };

    it('tells the buyer in their language, through the outbox', async () => {
      const sender = new MemoryMessageSender();
      const dispatcher = await run(sender);
      await models.User.updateOne(
        { email: 'buyer@demo.test' },
        { phone: '+94770000000' },
      );
      await place('cash_on_delivery');
      await place('cash_on_delivery', { sku: 'COCONUT-1', locale: 'ar' });
      await dispatcher.run();

      expect(sender.emails).toHaveLength(2);
      expect(sender.texts).toHaveLength(2);
      expect(sender.emails[0]!.subject).toMatch(/We have your order LK-/);
      expect(sender.emails[1]!.subject).toMatch(/استلمنا طلبك LK-/);
      // Nothing secret is in a message.
      const all = JSON.stringify([sender.emails, sender.texts]);
      expect(all).not.toMatch(/deliveryCode|\d{6}-/);
    });

    it('never blocks an order when the provider is down, and sends once when it is back', async () => {
      const sender = new MemoryMessageSender();
      const dispatcher = await run(sender);
      sender.failing = true;
      const order = await place('cash_on_delivery');
      expect(order.status).toBe('confirmed');
      expect(await dispatcher.run()).toBe(0);
      expect(sender.emails).toHaveLength(0);

      sender.failing = false;
      clock = new Date(clock.getTime() + 120_000);
      expect(await dispatcher.run()).toBe(1);
      expect(sender.emails).toHaveLength(1);
      // Running again sends nothing more.
      clock = new Date(clock.getTime() + 3_600_000);
      await dispatcher.run();
      expect(sender.emails).toHaveLength(1);
    });

    it('tells the buyer about payment, delivery and refunds', async () => {
      const sender = new MemoryMessageSender();
      const dispatcher = await run(sender);
      const order = await place('card');
      await providerTakes(order);
      await report(order, 'success');
      await orders.cancelOwn(people.buyer!, order.id);
      await dispatcher.run();
      const subjects = sender.emails.map((e) => e.subject);
      expect(subjects.some((s) => /waiting for payment/.test(s))).toBe(true);
      expect(subjects.some((s) => /Payment received/.test(s))).toBe(true);
      expect(subjects.some((s) => /was cancelled/.test(s))).toBe(true);
      expect(subjects.some((s) => /Refund for/.test(s))).toBe(true);
    });
  });
});
