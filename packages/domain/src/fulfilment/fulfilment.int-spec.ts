import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type {
  BuyerOrder,
  CheckoutRequest,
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
import { StockService } from '../inventory/stock.service.js';
import {
  MemoryMessageSender,
  OrderNotifications,
} from '../notify/order-messages.js';
import { PaymentFlow } from '../payments/payment-flow.service.js';
import { MockProvider, ProviderRegistry } from '../payments/provider.js';
import { SUBSTITUTION_WINDOW_MINUTES } from './fulfilment.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_fulfilment',
);

const SECRET = 'test-webhook-secret-0123456789';
const colombo = { lat: 6.9271, lng: 79.8612 };

describe('from a paid order to a packed parcel', () => {
  let connection: Connection;
  let models: Models;
  let orders: OrderService;
  let flow: PaymentFlow;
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
      },
      () => clock,
    );
    flow = new PaymentFlow(connection, models, orders, audit, () => clock);
    stock = new StockService(connection, models, () => clock);
    for (const user of await models.User.find().lean()) {
      people[user.email!.split('@')[0]!] = {
        userId: user._id.toString(),
        sessionId: '0'.repeat(24),
        organizationId: user.organizationId.toString(),
        roles: (user.roles ?? []) as Principal['roles'],
      };
    }
    await models.Product.updateOne(
      { sku: 'RICE-5KG' },
      { barcode: '4790001234567' },
    );
    await models.Product.updateOne(
      { sku: 'BANANA-1KG' },
      { isVariableWeight: true, unitWeightGrams: 1000 },
    );
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  // ---- helpers ---------------------------------------------------------------------

  const staff = () => people['lk.warehouse']!;
  const admin = () => people['lk.ops']!;
  const fulfilment = () => orders.fulfilment;

  let counter = 0;
  async function place(
    method: PaymentMethod,
    items: [string, number][],
    over: Partial<CheckoutRequest> = {},
  ): Promise<BuyerOrder> {
    const catalog = orders['catalog'];
    const products = (await catalog.products('LK')).products;
    const lines = items.map(([sku, quantity]) => ({
      productId: products.find((p) => p.sku === sku)!.id,
      quantity,
    }));
    const quote = await orders.quote('LK', {
      areaCode: 'colombo',
      items: lines,
      ...(over.couponCode && { couponCode: over.couponCode }),
    });
    return orders.checkout(people.buyer!, {
      countryCode: 'LK',
      areaCode: 'colombo',
      items: lines,
      recipient: { name: 'Amma', phone: '+94771234567' },
      addressLine: '12 Temple Road',
      paymentMethod: method,
      expectedTotal: quote.totals.grandTotal,
      idempotencyKey: `ful-${Date.now()}-${++counter}`,
      ...over,
    });
  }

  /** Pays a card order the way a provider's report would. */
  async function pay(order: BuyerOrder) {
    const mock = orders.payments.providers.byName('mock') as MockProvider;
    const payment = (await models.Payment.findOne({
      orderId: order.id,
    }).lean())!;
    await models.MockTransaction.updateOne(
      { providerRef: payment.providerRef! },
      { status: 'succeeded' },
    );
    const tx = (await models.MockTransaction.findOne({
      providerRef: payment.providerRef!,
    }).lean())!;
    const { rawBody, headers } = mock.report(
      tx,
      `evt_${payment.providerRef}_ok`,
      {
        type: 'payment.succeeded',
      },
    );
    await flow.handleWebhook('mock', rawBody, headers);
  }

  const row = async (order: BuyerOrder) =>
    (await models.Order.findById(order.id).lean())!;
  const idOf = async (sku: string) =>
    String((await models.Product.findOne({ sku }).lean())!._id);
  const offer = async (sku: string) =>
    (await models.MarketProduct.findOne({
      productId: await idOf(sku),
      countryCode: 'LK',
    }).lean())!;
  const stockOf = async (sku: string) => {
    const o = await offer(sku);
    return [o.available, o.reserved];
  };
  const books = async () => (await stock.reconcile()).mismatches;

  // ---- the queue and taking an order (P6-01) ---------------------------------------------

  describe('the queue', () => {
    it('lists orders by delivery slot, with those without a slot last, inside the staff member’s country', async () => {
      const zone = (await models.Zone.findOne({ countryCode: 'LK' }).lean())!;
      const day = (n: number) =>
        new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
      const slot = (n: number, i: number) => ({
        date: day(n),
        start: zone.slots[i]!.start,
      });
      const later = await place('cash_on_delivery', [['RICE-5KG', 1]], {
        location: colombo,
        slot: slot(4, 0),
      });
      const none = await place('cash_on_delivery', [['EGGS-10', 1]]);
      const sooner = await place('cash_on_delivery', [['MILK-1L', 1]], {
        location: colombo,
        slot: slot(3, 1),
      });

      const queue = await fulfilment().queue(staff());
      expect(queue.orders.map((o) => o.orderId)).toEqual([
        sooner.id,
        later.id,
        none.id,
      ]);
      expect(queue.orders[0]).toMatchObject({
        status: 'confirmed',
        itemCount: 1,
      });
      expect(queue.orders[0]!.slot).toBeDefined();
      // Qatar's staff see none of it; people who cannot assign get no list of pickers.
      expect((await fulfilment().queue(people['qa.ops']!)).orders).toEqual([]);
      expect(queue.pickers).toEqual([]);
      expect(
        (await fulfilment().queue(admin())).pickers.length,
      ).toBeGreaterThan(0);
      await expect(fulfilment().queue(people.buyer!)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('leaves out orders still waiting for payment', async () => {
      await place('card', [['RICE-5KG', 1]]);
      expect((await fulfilment().queue(staff())).orders).toEqual([]);
      await expect(
        fulfilment().claim(
          staff(),
          (await models.Order.findOne().lean())!._id.toString(),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });

  describe('taking an order', () => {
    it('moves it to picking and shows where to find each item, earliest expiry first', async () => {
      const rice = await offer('RICE-5KG');
      await models.StockBatch.create({
        organizationId: rice.organizationId,
        countryCode: 'LK',
        productId: rice.productId,
        warehouseId: (await models.StockBatch.findOne({
          productId: rice.productId,
        }).lean())!.warehouseId,
        batchNumber: 'SOON',
        quantity: 5,
        reserved: 0,
        receivedAt: new Date(),
        expiresAt: new Date(Date.now() + 5 * 86_400_000),
      });
      await models.MarketProduct.updateOne(
        { _id: rice._id },
        { $inc: { available: 5 } },
      );
      await models.StockMovement.create({
        organizationId: rice.organizationId,
        countryCode: 'LK',
        productId: rice.productId,
        warehouseId: (await models.StockBatch.findOne({
          batchNumber: 'SOON',
        }).lean())!.warehouseId,
        batchId: (await models.StockBatch.findOne({
          batchNumber: 'SOON',
        }).lean())!._id,
        kind: 'receipt',
        availableChange: 5,
        reservedChange: 0,
        reason: 'test',
      });
      const order = await place('cash_on_delivery', [['RICE-5KG', 2]]);

      const list = await fulfilment().claim(staff(), order.id);
      expect(list).toMatchObject({
        status: 'picking',
        orderNumber: order.orderNumber,
        pickerId: staff().userId,
      });
      // The batch that expires first is picked first.
      expect(list.lines[0]!.batches[0]).toMatchObject({
        batchNumber: 'SOON',
        quantity: 2,
      });
      expect((await row(order)).status).toBe('picking');
    });

    it('can be done by one person only, even when many try at once', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 1]]);
      const people2 = [
        staff(),
        admin(),
        people['lk.ops']!,
        staff(),
        admin(),
        staff(),
      ];
      const results = await Promise.allSettled(
        people2.map((who) => fulfilment().claim(who, order.id)),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await models.PickList.countDocuments({ orderId: order.id })).toBe(
        1,
      );
      await expect(fulfilment().claim(admin(), order.id)).rejects.toMatchObject(
        { code: 'CONFLICT' },
      );
    });

    it('keeps others out of an order someone else is picking, except those who may assign', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 1]]);
      await fulfilment().claim(staff(), order.id);
      const other = people['lk.ops']!;
      // A manager may work on it; a buyer and the other country may not see it.
      await expect(
        fulfilment().view(people.buyer!, order.id),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        fulfilment().view(people['qa.ops']!, order.id),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        fulfilment().pick(people['qa.ops']!, order.id, {
          code: 'RICE-5KG',
          quantity: 1,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        fulfilment().pick(other, order.id, { code: 'RICE-5KG', quantity: 1 }),
      ).resolves.toBeDefined();
    });

    it('can be given to someone by a manager, and only to someone in that country', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 1]]);
      await expect(
        fulfilment().claim(staff(), order.id, people['qa.ops']!.userId),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        fulfilment().assign(admin(), order.id, people['qa.driver']!.userId),
      ).rejects.toMatchObject({ code: 'INVALID' });

      const list = await fulfilment().assign(admin(), order.id, staff().userId);
      expect(list.pickerId).toBe(staff().userId);
      const again = await fulfilment().assign(
        admin(),
        order.id,
        admin().userId,
      );
      expect(again.pickerId).toBe(admin().userId);
      await expect(
        fulfilment().assign(staff(), order.id, staff().userId),
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('is how picking starts for the older "start picking" action too', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 1]]);
      await orders.advance(staff(), order.id, 'picking');
      expect(await models.PickList.countDocuments({ orderId: order.id })).toBe(
        1,
      );
      await expect(
        orders.advance(staff(), order.id, 'packed'),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });

  // ---- picking (P6-02) --------------------------------------------------------------------------

  describe('picking', () => {
    it('finds items by barcode, SKU or by hand, and rejects what is not on the order', async () => {
      const order = await place('cash_on_delivery', [
        ['RICE-5KG', 3],
        ['EGGS-10', 1],
      ]);
      await fulfilment().claim(staff(), order.id);

      await expect(
        fulfilment().pick(staff(), order.id, {
          code: '9999999999999',
          quantity: 1,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        fulfilment().pick(staff(), order.id, { code: 'MILK-1L', quantity: 1 }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        fulfilment().pick(staff(), order.id, {
          productId: await idOf('MILK-1L'),
          quantity: 1,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });

      await fulfilment().pick(staff(), order.id, {
        code: '4790001234567',
        quantity: 1,
      });
      await fulfilment().pick(staff(), order.id, {
        code: 'rice-5kg',
        quantity: 1,
      });
      const list = await fulfilment().pick(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        quantity: 1,
      });
      expect(list.lines.find((l) => l.sku === 'RICE-5KG')).toMatchObject({
        picked: 3,
        resolved: true,
      });
      expect(list.lines.find((l) => l.sku === 'EGGS-10')).toMatchObject({
        picked: 0,
        resolved: false,
      });
      expect(list.canPack).toBe(false);
    });

    it('never lets more be picked than was ordered', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 2]]);
      await fulfilment().claim(staff(), order.id);
      await expect(
        fulfilment().pick(staff(), order.id, { code: 'RICE-5KG', quantity: 3 }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await fulfilment().pick(staff(), order.id, {
        code: 'RICE-5KG',
        quantity: 2,
      });
      await expect(
        fulfilment().pick(staff(), order.id, { code: 'RICE-5KG', quantity: 1 }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('counts two scans at the same moment once each, never past the order', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 2]]);
      await fulfilment().claim(staff(), order.id);
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () =>
          fulfilment().pick(staff(), order.id, {
            code: 'RICE-5KG',
            quantity: 1,
          }),
        ),
      );
      expect(
        results.filter((r) => r.status === 'fulfilled').length,
      ).toBeLessThanOrEqual(2);
      const list = await fulfilment().view(staff(), order.id);
      expect(list.lines[0]!.picked).toBeLessThanOrEqual(2);
    });
  });

  // ---- packing (P6-03) ------------------------------------------------------------------------------

  describe('packing', () => {
    it('is possible only when every line is resolved', async () => {
      const order = await place('cash_on_delivery', [
        ['RICE-5KG', 1],
        ['EGGS-10', 1],
      ]);
      await fulfilment().claim(staff(), order.id);
      await expect(
        fulfilment().pack(staff(), order.id, { parcels: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await fulfilment().pick(staff(), order.id, {
        code: 'RICE-5KG',
        quantity: 1,
      });
      await expect(
        fulfilment().pack(staff(), order.id, { parcels: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await fulfilment().pick(staff(), order.id, {
        code: 'EGGS-10',
        quantity: 1,
      });

      const packed = await fulfilment().pack(staff(), order.id, { parcels: 2 });
      expect(packed).toMatchObject({ status: 'packed', parcels: 2 });
      const stored = await row(order);
      expect(stored).toMatchObject({ status: 'packed', parcels: 2 });
      // Nothing changed in the money when everything was found.
      expect(stored.totals!.grandTotal).toBe(order.totals.grandTotal);
      expect(stored.originalTotals?.grandTotal).toBeUndefined();
      await expect(
        fulfilment().pack(staff(), order.id, { parcels: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('gives labels for each parcel only after packing', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 1]], {
        location: colombo,
      });
      await fulfilment().claim(staff(), order.id);
      await expect(fulfilment().label(staff(), order.id)).rejects.toMatchObject(
        { code: 'CONFLICT' },
      );
      await fulfilment().pick(staff(), order.id, {
        code: 'RICE-5KG',
        quantity: 1,
      });
      await fulfilment().pack(staff(), order.id, { parcels: 3 });
      const label = await fulfilment().label(staff(), order.id);
      expect(label.parcels.map((p) => p.code)).toEqual([
        `${order.orderNumber}-P1`,
        `${order.orderNumber}-P2`,
        `${order.orderNumber}-P3`,
      ]);
      expect(label).toMatchObject({
        recipient: { name: 'Amma' },
        areaName: 'Colombo',
      });
    });

    it('refuses to pack nothing, and an order that was not taken', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 1]]);
      await expect(
        fulfilment().pack(staff(), order.id, { parcels: 1 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await fulfilment().claim(staff(), order.id);
      await fulfilment().reportShort(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        pickedQuantity: 0,
        reason: 'None on the shelf',
      });
      await expect(
        fulfilment().pack(staff(), order.id, { parcels: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });

  // ---- shortages: stock and money (P6-04, P6-06) -----------------------------------------------------

  describe('items that cannot be found', () => {
    it('are taken out of stock as a recorded loss, and cannot be un-reported', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 3]]);
      expect(await stockOf('RICE-5KG')).toEqual([37, 3]);
      await fulfilment().claim(staff(), order.id);
      await fulfilment().pick(staff(), order.id, {
        code: 'RICE-5KG',
        quantity: 1,
      });
      const list = await fulfilment().reportShort(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        pickedQuantity: 1,
        reason: 'Damaged bags',
      });
      expect(list.lines[0]).toMatchObject({
        picked: 1,
        short: 2,
        resolved: true,
      });

      // Two reserved units were written off; the books still balance.
      expect(await stockOf('RICE-5KG')).toEqual([37, 1]);
      const movement = await models.StockMovement.findOne({
        orderId: order.id,
        kind: 'adjustment',
      }).lean();
      expect(movement).toMatchObject({
        reservedChange: -2,
        availableChange: 0,
      });
      expect(movement!.reason).toContain('Damaged bags');
      expect(await books()).toEqual([]);

      await expect(
        fulfilment().reportShort(staff(), order.id, {
          productId: await idOf('RICE-5KG'),
          pickedQuantity: 2,
          reason: 'Found them',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        fulfilment().reportShort(staff(), order.id, {
          productId: await idOf('RICE-5KG'),
          pickedQuantity: 3,
          reason: 'Not short',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('reduce the total for cash on delivery, so the driver must collect the new amount', async () => {
      const order = await place('cash_on_delivery', [
        ['RICE-5KG', 2],
        ['EGGS-10', 1],
      ]);
      await fulfilment().claim(staff(), order.id);
      await fulfilment().pick(staff(), order.id, {
        code: 'RICE-5KG',
        quantity: 1,
      });
      await fulfilment().reportShort(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        pickedQuantity: 1,
        reason: 'Ran out',
      });
      await fulfilment().pick(staff(), order.id, {
        code: 'EGGS-10',
        quantity: 1,
      });
      await fulfilment().pack(staff(), order.id, { parcels: 1 });

      const stored = await row(order);
      expect(stored.totals!.grandTotal).toBe(order.totals.grandTotal - 165_000);
      expect(stored.originalTotals!.grandTotal).toBe(order.totals.grandTotal);
      expect(stored.lines.map((l) => [l.sku, l.quantity])).toEqual([
        ['RICE-5KG', 1],
        ['EGGS-10', 1],
      ]);
      // No money had been paid, so there is nothing to refund.
      expect(await models.Refund.countDocuments()).toBe(0);

      await orders.advance(admin(), order.id, 'ready_for_dispatch');
      await orders.assign(admin(), order.id, people['lk.driver']!.userId);
      await orders.delivery.accept(people['lk.driver']!, order.id);
      await orders.delivery.pickup(people['lk.driver']!, order.id);
      await orders.startDelivery(people['lk.driver']!, order.id);
      const code = stored.deliveryCode;
      await expect(
        orders.completeDelivery(people['lk.driver']!, order.id, {
          code,
          cashCollected: order.totals.grandTotal,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await orders.completeDelivery(people['lk.driver']!, order.id, {
        code,
        cashCollected: stored.totals!.grandTotal,
      });
      expect(await books()).toEqual([]);
      expect(await stockOf('RICE-5KG')).toEqual([38, 0]);
    });

    it('send back what was paid beyond the new total, through the provider, once', async () => {
      const order = await place('card', [
        ['RICE-5KG', 2],
        ['EGGS-10', 1],
      ]);
      await pay(order);
      await fulfilment().claim(staff(), order.id);
      await fulfilment().pick(staff(), order.id, {
        code: 'EGGS-10',
        quantity: 1,
      });
      await fulfilment().reportShort(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        pickedQuantity: 0,
        reason: 'Sold out in store',
      });
      await fulfilment().pack(staff(), order.id, { parcels: 1 });

      const stored = await row(order);
      const refundDue = 2 * 165_000;
      expect(stored.totals!.grandTotal).toBe(
        order.totals.grandTotal - refundDue,
      );
      expect(stored).toMatchObject({
        paymentStatus: 'paid',
        refundStatus: 'partial',
        refundedAmount: refundDue,
      });
      const refund = (await models.Refund.findOne({
        orderId: order.id,
      }).lean())!;
      expect(refund).toMatchObject({
        kind: 'adjustment',
        status: 'processed',
        amount: refundDue,
      });
      const payment = (await models.Payment.findOne({
        orderId: order.id,
      }).lean())!;
      expect(
        (await models.MockTransaction.findOne({
          providerRef: payment.providerRef!,
        }).lean())!.refunded,
      ).toBe(refundDue);
      // What the buyer keeps paid equals the order's total.
      expect(payment.amount - payment.refundedAmount).toBe(
        stored.totals!.grandTotal,
      );
    });

    it('keep a percentage discount code working on what is left', async () => {
      await models.Coupon.updateOne(
        { code: 'WELCOME10', countryCode: 'LK' },
        { minSubtotal: 0, maxDiscount: undefined },
      );
      const order = await place('card', [['RICE-5KG', 2]], {
        couponCode: 'WELCOME10',
      });
      expect(order.totals.discount).toBe(33_000);
      await pay(order);
      await fulfilment().claim(staff(), order.id);
      await fulfilment().pick(staff(), order.id, {
        code: 'RICE-5KG',
        quantity: 1,
      });
      await fulfilment().reportShort(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        pickedQuantity: 1,
        reason: 'One bag torn',
      });
      await fulfilment().pack(staff(), order.id, { parcels: 1 });

      const stored = await row(order);
      expect(stored.totals).toMatchObject({
        subtotal: 165_000,
        discount: 16_500,
      });
      const payment = (await models.Payment.findOne({
        orderId: order.id,
      }).lean())!;
      expect(payment.amount - payment.refundedAmount).toBe(
        stored.totals!.grandTotal,
      );
    });

    it('leave a bank-transfer payment to be refunded by a person, who approves', async () => {
      const order = await place('bank_transfer', [
        ['RICE-5KG', 1],
        ['EGGS-10', 1],
      ]);
      await flow.uploadProof(people.buyer!, order.id, {
        path: 'proofs/x.jpg',
        contentType: 'image/jpeg',
      });
      await flow.verify(
        admin(),
        String(
          (await models.Payment.findOne({ orderId: order.id }).lean())!._id,
        ),
      );
      await fulfilment().claim(staff(), order.id);
      await fulfilment().pick(staff(), order.id, {
        code: 'EGGS-10',
        quantity: 1,
      });
      await fulfilment().reportShort(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        pickedQuantity: 0,
        reason: 'Sold out',
      });
      await fulfilment().pack(staff(), order.id, { parcels: 1 });

      const refund = (await models.Refund.findOne({
        orderId: order.id,
      }).lean())!;
      expect(refund).toMatchObject({
        kind: 'adjustment',
        status: 'requested',
        amount: 165_000,
      });
      await expect(
        flow.approveRefund(staff(), String(refund._id), {}),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await flow.approveRefund(admin(), String(refund._id), {});
      expect((await models.Refund.findById(refund._id).lean())!.status).toBe(
        'processed',
      );
    });
  });

  // ---- substitutions (P6-04) -------------------------------------------------------------------------------

  describe('replacements', () => {
    async function shortRice(method: PaymentMethod = 'cash_on_delivery') {
      const order = await place(method, [
        ['RICE-5KG', 2],
        ['EGGS-10', 1],
      ]);
      if (method === 'card') await pay(order);
      await fulfilment().claim(staff(), order.id);
      await fulfilment().pick(staff(), order.id, {
        code: 'EGGS-10',
        quantity: 1,
      });
      await fulfilment().pick(staff(), order.id, {
        code: 'RICE-5KG',
        quantity: 1,
      });
      await fulfilment().reportShort(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        pickedQuantity: 1,
        reason: 'No more bags',
      });
      return order;
    }
    const offerMilk = async (order: BuyerOrder) =>
      fulfilment().propose(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        substituteProductId: await idOf('MILK-1L'),
        quantity: 1,
      });

    it('can only be offered for items that are short', async () => {
      const order = await place('cash_on_delivery', [['RICE-5KG', 1]]);
      await fulfilment().claim(staff(), order.id);
      await expect(offerMilk(order)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
    });

    it('wait for the buyer, who is told, and block packing until answered', async () => {
      const sender = new MemoryMessageSender();
      const notifications = new OrderNotifications(models, sender);
      const dispatcher = new OutboxDispatcher(models, () => clock);
      for (const type of OrderNotifications.EVENTS)
        dispatcher.on(type, (e) => notifications.handle(type, e));

      const order = await shortRice();
      const list = await offerMilk(order);
      expect(
        list.lines.find((l) => l.sku === 'RICE-5KG')!.substitution,
      ).toMatchObject({ status: 'proposed', sku: 'MILK-1L' });
      expect(list.canPack).toBe(false);
      await expect(
        fulfilment().pack(staff(), order.id, { parcels: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      // Nothing is held for the replacement until the buyer agrees.
      expect(await stockOf('MILK-1L')).toEqual([40, 0]);

      const seen = (await orders.mine(people.buyer!)).orders.find(
        (o) => o.id === order.id,
      )!;
      expect(seen.substitutions).toHaveLength(1);
      expect(seen.substitutions[0]).toMatchObject({
        originalName: 'Samba rice',
        unitsShort: 1,
        status: 'proposed',
      });
      await dispatcher.run();
      expect(sender.emails.some((e) => /replacement/i.test(e.subject))).toBe(
        true,
      );
    });

    it('are charged at the original’s price when they cost more, and at their own when they cost less', async () => {
      const order = await shortRice();
      const list = await fulfilment().propose(staff(), order.id, {
        productId: await idOf('RICE-5KG'),
        substituteProductId: await idOf('COCONUT-1'),
        quantity: 1,
      });
      // The coconut is cheaper than the rice, so its own price applies...
      expect(list.lines[0]!.substitution!.unitPrice).toBe(14_000);
      await models.MarketProduct.updateOne(
        { productId: await idOf('MILK-1L'), countryCode: 'LK' },
        { price: 999_999 },
      );
      await orders.answerSubstitution(
        people.buyer!,
        order.id,
        await idOf('RICE-5KG'),
        false,
      );
      const again = await offerMilk(order);
      // ...while the dear milk is capped at the rice's price.
      expect(again.lines[0]!.substitution!.unitPrice).toBe(165_000);
    });

    it('once accepted, set stock aside, are picked by scan, and replace the missing item in the parcel', async () => {
      const order = await shortRice();
      await offerMilk(order);
      await orders.answerSubstitution(
        people.buyer!,
        order.id,
        await idOf('RICE-5KG'),
        true,
      );
      expect(await stockOf('MILK-1L')).toEqual([39, 1]);

      // It cannot be packed until the replacement is picked, and only the agreed one is accepted.
      await expect(
        fulfilment().pack(staff(), order.id, { parcels: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        fulfilment().pick(staff(), order.id, { code: 'MILK-1L', quantity: 2 }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await fulfilment().pick(staff(), order.id, {
        code: 'MILK-1L',
        quantity: 1,
      });
      await fulfilment().pack(staff(), order.id, { parcels: 1 });

      const stored = await row(order);
      expect(stored.lines.map((l) => [l.sku, l.quantity, l.unitPrice])).toEqual(
        [
          // A replacement sits next to the item it replaces.
          ['RICE-5KG', 1, 165_000],
          ['MILK-1L', 1, 52_000],
          ['EGGS-10', 1, 55_000],
        ],
      );
      expect(stored.totals!.subtotal).toBe(165_000 + 55_000 + 52_000);
      // The cash due is what is in the parcel, and the books balance throughout.
      expect(stored.totals!.grandTotal).toBe(
        order.totals.grandTotal - 165_000 + 52_000,
      );
      expect(await books()).toEqual([]);

      // Delivery uses up the replacement's stock too.
      await orders.advance(admin(), order.id, 'ready_for_dispatch');
      await orders.assign(admin(), order.id, people['lk.driver']!.userId);
      await orders.delivery.accept(people['lk.driver']!, order.id);
      await orders.delivery.pickup(people['lk.driver']!, order.id);
      await orders.startDelivery(people['lk.driver']!, order.id);
      await orders.completeDelivery(people['lk.driver']!, order.id, {
        code: stored.deliveryCode,
        cashCollected: stored.totals!.grandTotal,
      });
      expect(await stockOf('MILK-1L')).toEqual([39, 0]);
      expect(await books()).toEqual([]);
    });

    it('turned down leave the item short, and the buyer is refunded for it', async () => {
      const order = await shortRice('card');
      await offerMilk(order);
      const answered = await orders.answerSubstitution(
        people.buyer!,
        order.id,
        await idOf('RICE-5KG'),
        false,
      );
      expect(answered.substitutions[0]!.status).toBe('rejected');
      expect(await stockOf('MILK-1L')).toEqual([40, 0]);
      await expect(
        orders.answerSubstitution(
          people.buyer!,
          order.id,
          await idOf('RICE-5KG'),
          true,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      await fulfilment().pack(staff(), order.id, { parcels: 1 });
      const payment = (await models.Payment.findOne({
        orderId: order.id,
      }).lean())!;
      expect(payment.refundedAmount).toBe(165_000);
      expect((await row(order)).totals!.grandTotal).toBe(
        order.totals.grandTotal - 165_000,
      );
    });

    it('left unanswered are given up on after the time limit, once', async () => {
      const order = await shortRice();
      await offerMilk(order);
      clock = new Date(
        clock.getTime() + (SUBSTITUTION_WINDOW_MINUTES - 1) * 60_000,
      );
      expect(await fulfilment().expireSubstitutions()).toBe(0);
      clock = new Date(clock.getTime() + 2 * 60_000);
      expect(await fulfilment().expireSubstitutions()).toBe(1);
      expect(await fulfilment().expireSubstitutions()).toBe(0);

      const list = await fulfilment().view(staff(), order.id);
      expect(list.lines[0]!.substitution!.status).toBe('expired');
      // A late answer is refused, and the order can now be packed without it.
      await expect(
        orders.answerSubstitution(
          people.buyer!,
          order.id,
          await idOf('RICE-5KG'),
          true,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await stockOf('MILK-1L')).toEqual([40, 0]);
      await fulfilment().pack(staff(), order.id, { parcels: 1 });
      expect((await row(order)).totals!.grandTotal).toBe(
        order.totals.grandTotal - 165_000,
      );
    });

    it('cannot be answered after the time limit even before the job has run', async () => {
      const order = await shortRice();
      await offerMilk(order);
      clock = new Date(
        clock.getTime() + (SUBSTITUTION_WINDOW_MINUTES + 1) * 60_000,
      );
      await expect(
        orders.answerSubstitution(
          people.buyer!,
          order.id,
          await idOf('RICE-5KG'),
          true,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await stockOf('MILK-1L')).toEqual([40, 0]);
    });

    it('are the buyer’s to answer, once, and are withdrawn if they sell out meanwhile', async () => {
      const order = await shortRice();
      await offerMilk(order);
      const productId = await idOf('RICE-5KG');
      await expect(
        orders.answerSubstitution(people['lk.ops']!, order.id, productId, true),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        orders.answerSubstitution(
          people.buyer!,
          order.id,
          await idOf('EGGS-10'),
          true,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });

      await models.StockBatch.updateMany(
        { productId: await idOf('MILK-1L') },
        { quantity: 0 },
      );
      await models.MarketProduct.updateOne(
        { productId: await idOf('MILK-1L'), countryCode: 'LK' },
        { available: 0 },
      );
      await expect(
        orders.answerSubstitution(people.buyer!, order.id, productId, true),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(
        (await fulfilment().view(staff(), order.id)).lines[0]!.substitution!
          .status,
      ).toBe('rejected');
      await fulfilment().pack(staff(), order.id, { parcels: 1 });
    });
  });

  // ---- goods sold by weight (P6-05) ----------------------------------------------------------------------------

  describe('goods sold by weight', () => {
    async function weighed(method: PaymentMethod, grams: number) {
      const order = await place(method, [['BANANA-1KG', 2]]);
      if (method === 'card') await pay(order);
      await fulfilment().claim(staff(), order.id);
      await fulfilment().pick(staff(), order.id, {
        code: 'BANANA-1KG',
        quantity: 2,
      });
      return { order, grams };
    }

    it('cannot be packed before it is weighed, and an impossible weight is refused', async () => {
      const order = await place('cash_on_delivery', [['BANANA-1KG', 2]]);
      await fulfilment().claim(staff(), order.id);
      const productId = await idOf('BANANA-1KG');
      await expect(
        fulfilment().measure(staff(), order.id, { productId, grams: 2000 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await fulfilment().pick(staff(), order.id, {
        code: 'BANANA-1KG',
        quantity: 2,
      });
      await expect(
        fulfilment().pack(staff(), order.id, { parcels: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        fulfilment().measure(staff(), order.id, { productId, grams: 20 }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        fulfilment().measure(staff(), order.id, { productId, grams: 9000 }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      const list = await fulfilment().measure(staff(), order.id, {
        productId,
        grams: 2000,
      });
      expect(list.lines[0]).toMatchObject({
        expectedGrams: 2000,
        measuredGrams: 2000,
        resolved: true,
      });
      await expect(
        fulfilment().measure(staff(), order.id, {
          productId: await idOf('RICE-5KG'),
          grams: 1000,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('charges less for a lighter weight, and refunds a card payment the difference', async () => {
      const { order } = await weighed('card', 0);
      await fulfilment().measure(staff(), order.id, {
        productId: await idOf('BANANA-1KG'),
        grams: 1880,
      });
      await fulfilment().pack(staff(), order.id, { parcels: 1 });

      const stored = await row(order);
      // 1,880 g of 30,000 per 1,000 g.
      expect(stored.lines[0]).toMatchObject({
        quantity: 2,
        unitPrice: 30_000,
        lineTotal: 56_400,
      });
      expect(stored.totals!.subtotal).toBe(56_400);
      const payment = (await models.Payment.findOne({
        orderId: order.id,
      }).lean())!;
      expect(payment.refundedAmount).toBe(60_000 - 56_400);
      expect(payment.amount - payment.refundedAmount).toBe(
        stored.totals!.grandTotal,
      );
    });

    it('does not charge a card payment more for a heavier weight', async () => {
      const { order } = await weighed('card', 0);
      await fulfilment().measure(staff(), order.id, {
        productId: await idOf('BANANA-1KG'),
        grams: 2300,
      });
      await fulfilment().pack(staff(), order.id, { parcels: 1 });
      const stored = await row(order);
      expect(stored.totals!.grandTotal).toBe(order.totals.grandTotal);
      expect(await models.Refund.countDocuments({ orderId: order.id })).toBe(0);
    });

    it('charges cash on delivery for what was weighed, up or down', async () => {
      const heavy = await place('cash_on_delivery', [['BANANA-1KG', 2]]);
      await fulfilment().claim(staff(), heavy.id);
      await fulfilment().pick(staff(), heavy.id, {
        code: 'BANANA-1KG',
        quantity: 2,
      });
      await fulfilment().measure(staff(), heavy.id, {
        productId: await idOf('BANANA-1KG'),
        grams: 2300,
      });
      await fulfilment().pack(staff(), heavy.id, { parcels: 1 });
      expect((await row(heavy)).totals!.grandTotal).toBe(
        heavy.totals.grandTotal + (69_000 - 60_000),
      );
    });
  });

  // ---- the whole road (P6-06) ------------------------------------------------------------------------------------

  describe('an order with a shortage, a replacement and a weight', () => {
    it('reaches ready for dispatch with the right stock and money, and delivers', async () => {
      const order = await place('card', [
        ['RICE-5KG', 2],
        ['EGGS-10', 2],
        ['BANANA-1KG', 1],
      ]);
      await pay(order);
      const originalPaid = order.totals.grandTotal;
      const id = order.id;

      await fulfilment().claim(staff(), id);
      await fulfilment().pick(staff(), id, { code: 'RICE-5KG', quantity: 2 });
      // One carton of eggs is missing; the buyer accepts milk instead.
      await fulfilment().pick(staff(), id, { code: 'EGGS-10', quantity: 1 });
      await fulfilment().reportShort(staff(), id, {
        productId: await idOf('EGGS-10'),
        pickedQuantity: 1,
        reason: 'Cracked',
      });
      await fulfilment().propose(staff(), id, {
        productId: await idOf('EGGS-10'),
        substituteProductId: await idOf('MILK-1L'),
        quantity: 1,
      });
      await orders.answerSubstitution(
        people.buyer!,
        id,
        await idOf('EGGS-10'),
        true,
      );
      await fulfilment().pick(staff(), id, { code: 'MILK-1L', quantity: 1 });
      // The bananas weigh a little less.
      await fulfilment().pick(staff(), id, { code: 'BANANA-1KG', quantity: 1 });
      await fulfilment().measure(staff(), id, {
        productId: await idOf('BANANA-1KG'),
        grams: 950,
      });

      const list = await fulfilment().pack(staff(), id, { parcels: 2 });
      expect(list.status).toBe('packed');
      await orders.advance(admin(), id, 'ready_for_dispatch');

      const stored = await row(order);
      expect(stored.status).toBe('ready_for_dispatch');
      expect(stored.lines.map((l) => [l.sku, l.quantity, l.lineTotal])).toEqual(
        [
          ['RICE-5KG', 2, 330_000],
          ['EGGS-10', 1, 55_000],
          ['MILK-1L', 1, 52_000],
          ['BANANA-1KG', 1, 28_500],
        ],
      );
      // What the buyer paid, less what came back, is what the parcel is worth.
      const payment = (await models.Payment.findOne({ orderId: id }).lean())!;
      expect(payment.amount).toBe(originalPaid);
      expect(payment.amount - payment.refundedAmount).toBe(
        stored.totals!.grandTotal,
      );
      expect(stored.originalTotals!.grandTotal).toBe(originalPaid);
      const refunds = await models.Refund.find({ orderId: id }).lean();
      expect(refunds.map((r) => r.status)).toEqual(['processed']);
      expect(refunds.reduce((sum, r) => sum + r.amount, 0)).toBe(
        payment.refundedAmount,
      );

      // Stock: the missing egg was written off, the rest is held, and the books balance.
      expect(await stockOf('EGGS-10')).toEqual([38, 1]);
      expect(await stockOf('MILK-1L')).toEqual([39, 1]);
      expect(await books()).toEqual([]);

      await orders.assign(admin(), id, people['lk.driver']!.userId);
      await orders.delivery.accept(people['lk.driver']!, id);
      await orders.delivery.pickup(people['lk.driver']!, id);
      await orders.startDelivery(people['lk.driver']!, id);
      await orders.completeDelivery(people['lk.driver']!, id, {
        code: stored.deliveryCode,
      });
      expect(await stockOf('EGGS-10')).toEqual([38, 0]);
      expect(await stockOf('MILK-1L')).toEqual([39, 0]);
      expect(await books()).toEqual([]);
    });

    it('gives everything back when the order is cancelled part-way, replacement included', async () => {
      const order = await place('card', [
        ['RICE-5KG', 1],
        ['EGGS-10', 1],
      ]);
      await pay(order);
      await fulfilment().claim(staff(), order.id);
      await fulfilment().reportShort(staff(), order.id, {
        productId: await idOf('EGGS-10'),
        pickedQuantity: 0,
        reason: 'None',
      });
      await fulfilment().propose(staff(), order.id, {
        productId: await idOf('EGGS-10'),
        substituteProductId: await idOf('MILK-1L'),
        quantity: 1,
      });
      await orders.answerSubstitution(
        people.buyer!,
        order.id,
        await idOf('EGGS-10'),
        true,
      );
      expect(await stockOf('MILK-1L')).toEqual([39, 1]);

      await orders.advance(admin(), order.id, 'cancelled');
      // Reserved stock is free again; only the lost egg stays written off.
      expect(await stockOf('MILK-1L')).toEqual([40, 0]);
      expect(await stockOf('RICE-5KG')).toEqual([40, 0]);
      expect(await stockOf('EGGS-10')).toEqual([39, 0]);
      expect(await books()).toEqual([]);
      expect(
        (await models.PickList.findOne({ orderId: order.id }).lean())!.status,
      ).toBe('cancelled');
      await expect(
        fulfilment().pick(staff(), order.id, { code: 'RICE-5KG', quantity: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      // The buyer is refunded in full.
      expect((await row(order)).refundStatus).toBe('full');
    });
  });
});
