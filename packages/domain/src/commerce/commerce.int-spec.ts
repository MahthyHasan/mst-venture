import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type { CheckoutRequest, CountryCode } from '@mst/contracts';
import {
  connectDatabase,
  getModels,
  withDatabaseName,
  type Models,
} from '@mst/db';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedDemo } from '../demo/seed-demo.js';
import type { Principal } from '../identity/session.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CatalogService } from './catalog.service.js';
import { MAX_CODE_ATTEMPTS, OrderService } from './order.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_commerce',
);

describe('orders from destination to delivery', () => {
  let connection: Connection;
  let models: Models;
  let catalog: CatalogService;
  let orders: OrderService;
  let audit: AuditService;
  const people: Record<string, Principal> = {};

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    models = getModels(connection);
    audit = new AuditService(models);
    catalog = new CatalogService(connection, models, audit);
    orders = new OrderService(connection, models, catalog, audit, {
      allowTestPayments: true,
    });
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

  const bySku = async (country: CountryCode, sku: string) => {
    const { products } = await catalog.products(country);
    return products.find((p) => p.sku === sku)!;
  };

  async function cart(
    country: CountryCode = 'LK',
    sku = 'RICE-5KG',
    quantity = 1,
    extra: Partial<CheckoutRequest> = {},
  ): Promise<CheckoutRequest> {
    const product = await bySku(country, sku);
    const areaCode = country === 'LK' ? 'colombo' : 'doha';
    const area = (await catalog.areas(country)).areas.find(
      (a) => a.code === areaCode,
    )!;
    return {
      countryCode: country,
      areaCode,
      items: [{ productId: product.id, quantity }],
      recipient: { name: 'Amma', phone: '+94771234567' },
      addressLine: '12 Temple Road',
      paymentMethod: 'cash_on_delivery',
      expectedTotal: product.price * quantity + area.deliveryFee,
      idempotencyKey: `key-${Math.random()}`,
      ...extra,
    };
  }

  const stockOf = async (country: CountryCode, sku: string) => {
    const list = await catalog.stock(people.admin!);
    const item = list.items.find(
      (i) => i.countryCode === country && i.sku === sku,
    )!;
    return [item.available, item.reserved];
  };

  const toDispatch = async (id: string, ops = 'lk.ops') => {
    // Taking the order, picking every item, packing it, then dispatch.
    await orders.advance(people[ops]!, id, 'picking');
    const list = await orders.fulfilment.view(people[ops]!, id);
    for (const line of list.lines) {
      await orders.fulfilment.pick(people[ops]!, id, {
        productId: line.productId,
        quantity: line.ordered,
      });
    }
    await orders.fulfilment.pack(people[ops]!, id, { parcels: 1 });
    await orders.advance(people[ops]!, id, 'ready_for_dispatch');
  };

  describe('the destination decides', () => {
    it('shows each market its own products, prices and currency', async () => {
      const lk = (await catalog.products('LK')).products;
      const qa = (await catalog.products('QA')).products;

      expect(lk.map((p) => p.sku)).toContain('JAGGERY-500G');
      expect(lk.map((p) => p.sku)).not.toContain('DATES-1KG');
      expect(qa.map((p) => p.sku)).toContain('DATES-1KG');
      expect(new Set(lk.map((p) => p.currency))).toEqual(new Set(['LKR']));
      expect(new Set(qa.map((p) => p.currency))).toEqual(new Set(['QAR']));
    });

    it('refuses a product that the destination does not sell', async () => {
      const dates = await bySku('QA', 'DATES-1KG');
      const input = await cart('LK');

      await expect(
        orders.checkout(people.buyer!, {
          ...input,
          items: [{ productId: dates.id, quantity: 1 }],
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('refuses an area of the other country', async () => {
      await expect(
        orders.checkout(
          people.buyer!,
          await cart('LK', 'RICE-5KG', 1, { areaCode: 'doha' }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('hides a closed market', async () => {
      await models.Market.updateOne(
        { countryCode: 'QA' },
        { isEnabled: false },
      );

      await expect(catalog.products('QA')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });
  });

  describe('checkout', () => {
    it('prices on the server and keeps a snapshot', async () => {
      const order = await orders.checkout(
        people.buyer!,
        await cart('LK', 'RICE-5KG', 2),
      );
      await models.MarketProduct.updateMany({}, { price: 1 });

      expect(order.orderNumber).toMatch(/^LK-\d{4}-000001$/);
      expect(order.totals).toEqual({
        subtotal: 330_000,
        discount: 0,
        deliveryFee: 35_000,
        tax: 0,
        grandTotal: 365_000,
      });
      const [stored] = (await orders.mine(people.buyer!)).orders;
      expect(stored?.totals.grandTotal).toBe(365_000);
      expect(await stockOf('LK', 'RICE-5KG')).toEqual([38, 2]);
    });

    it('refuses a total that does not match', async () => {
      await expect(
        orders.checkout(
          people.buyer!,
          await cart('LK', 'RICE-5KG', 1, { expectedTotal: 1 }),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('never sells the same unit twice', async () => {
      const input = await cart('LK', 'COCONUT-1', 1);
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, (_, i) =>
          orders.checkout(people.buyer!, {
            ...input,
            idempotencyKey: `race-key-${i}`,
          }),
        ),
      );

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      expect(await stockOf('LK', 'COCONUT-1')).toEqual([0, 3]);
      expect(await models.Order.countDocuments()).toBe(3);
    });

    it('gives one order to 100 simultaneous requests for the last unit', async () => {
      await catalog.createProduct(people['lk.ops']!, {
        sku: 'LAST-1',
        name: 'Last unit',
        nameAr: 'آخر وحدة',
        category: 'Staples',
        unit: '1 kg',
        markets: [
          { countryCode: 'LK', price: 10_000, stock: 1, isAvailable: true },
        ],
      });
      const input = await cart('LK', 'LAST-1', 1);

      const results = await Promise.allSettled(
        Array.from({ length: 100 }, (_, i) =>
          orders.checkout(people.buyer!, {
            ...input,
            idempotencyKey: `last-unit-${i}`,
          }),
        ),
      );

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await stockOf('LK', 'LAST-1')).toEqual([0, 1]);
      const product = await bySku('LK', 'LAST-1').catch(() => undefined);
      // Sold out, so the shop no longer offers it.
      expect(product?.inStock ?? 0).toBe(0);
    });

    it('creates one order from repeated requests', async () => {
      const input = await cart('LK');
      const results = await Promise.all(
        Array.from({ length: 5 }, () => orders.checkout(people.buyer!, input)),
      );

      expect(new Set(results.map((o) => o.id)).size).toBe(1);
      expect(await stockOf('LK', 'RICE-5KG')).toEqual([39, 1]);
    });

    it('changes nothing when one line cannot be reserved', async () => {
      const input = await cart('LK');
      const coconut = await bySku('LK', 'COCONUT-1');
      const priced = await catalog.quote('LK', {
        areaCode: 'colombo',
        items: [...input.items, { productId: coconut.id, quantity: 3 }],
      });
      const price = catalog.price.bind(catalog);
      // Stock disappears between pricing and reserving.
      catalog.price = async (...args) => {
        const result = await price(...args);
        await models.StockBatch.updateMany(
          { countryCode: 'LK', productId: coconut.id },
          { quantity: 0 },
        );
        await models.MarketProduct.updateOne(
          { countryCode: 'LK', productId: coconut.id },
          { available: 0 },
        );
        return result;
      };

      await expect(
        orders.checkout(people.buyer!, {
          ...input,
          items: [...input.items, { productId: coconut.id, quantity: 3 }],
          expectedTotal: priced.totals.grandTotal,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(await models.Order.countDocuments()).toBe(0);
      expect(await stockOf('LK', 'RICE-5KG')).toEqual([40, 0]);
    });

    it('refuses the test card when it is switched off', async () => {
      const live = new OrderService(connection, models, catalog, audit, {
        allowTestPayments: false,
      });

      await expect(
        live.checkout(
          people.buyer!,
          await cart('LK', 'RICE-5KG', 1, { paymentMethod: 'test_card' }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('lets a buyer cancel and returns the stock', async () => {
      const order = await orders.checkout(
        people.buyer!,
        await cart('LK', 'RICE-5KG', 2, { paymentMethod: 'test_card' }),
      );

      const cancelled = await orders.cancelOwn(people.buyer!, order.id);

      // Payment and refund are separate: it was paid, and is now refunded.
      expect(cancelled.paymentStatus).toBe('paid');
      expect(cancelled.refundStatus).toBe('full');
      expect(await stockOf('LK', 'RICE-5KG')).toEqual([40, 0]);
      await expect(
        orders.cancelOwn(people.buyer!, order.id),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        orders.cancelOwn(people['lk.ops']!, order.id),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('country isolation', () => {
    it('limits staff to their own country', async () => {
      const order = await orders.checkout(people.buyer!, await cart('LK'));
      const qa = people['qa.ops']!;

      expect((await orders.staffList(qa)).orders).toEqual([]);
      expect(
        (await catalog.stock(qa)).items.every((i) => i.countryCode === 'QA'),
      ).toBe(true);
      await expect(
        orders.advance(qa, order.id, 'picking'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const lkItem = (await catalog.stock(people['lk.ops']!)).items[0]!;
      await expect(
        catalog.updateStock(qa, lkItem.id, { price: 5 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('gives customers and drivers no staff access', async () => {
      for (const who of ['buyer', 'lk.driver']) {
        await expect(orders.staffList(people[who]!)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
        await expect(catalog.stock(people[who]!)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
      }
    });

    it('never assigns a driver from the other country', async () => {
      const order = await orders.checkout(people.buyer!, await cart('LK'));
      await toDispatch(order.id);

      await expect(
        orders.assign(people.admin!, order.id, people['qa.driver']!.userId),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });
  });

  describe('delivery', () => {
    async function dispatched(extra: Partial<CheckoutRequest> = {}) {
      const order = await orders.checkout(
        people.buyer!,
        await cart('LK', 'RICE-5KG', 1, extra),
      );
      await toDispatch(order.id);
      await orders.assign(
        people['lk.ops']!,
        order.id,
        people['lk.driver']!.userId,
      );
      await orders.delivery.accept(people['lk.driver']!, order.id);
      await orders.delivery.pickup(people['lk.driver']!, order.id);
      await orders.startDelivery(people['lk.driver']!, order.id);
      return order;
    }

    it('refuses skipped steps', async () => {
      const order = await orders.checkout(people.buyer!, await cart('LK'));

      await expect(
        orders.advance(people['lk.ops']!, order.id, 'ready_for_dispatch'),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('needs the right code and the exact cash, once', async () => {
      const order = await dispatched();
      const driver = people['lk.driver']!;
      const cashCollected = order.totals.grandTotal;
      const wrong = order.deliveryCode === '000000' ? '000001' : '000000';

      await expect(
        orders.completeDelivery(driver, order.id, {
          code: wrong,
          cashCollected,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        orders.completeDelivery(driver, order.id, {
          code: order.deliveryCode,
          cashCollected: cashCollected - 1,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });

      const done = await orders.completeDelivery(driver, order.id, {
        code: order.deliveryCode,
        cashCollected,
      });
      expect(done).toMatchObject({
        status: 'delivered',
        paymentStatus: 'paid',
      });
      expect(done).not.toHaveProperty('deliveryCode');
      expect(await stockOf('LK', 'RICE-5KG')).toEqual([39, 0]);
      await expect(
        orders.completeDelivery(driver, order.id, {
          code: order.deliveryCode,
          cashCollected,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('locks after too many wrong codes', async () => {
      const order = await dispatched({ paymentMethod: 'test_card' });
      const driver = people['lk.driver']!;
      const wrong = order.deliveryCode === '000000' ? '000001' : '000000';
      for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) {
        await orders
          .completeDelivery(driver, order.id, { code: wrong })
          .catch(() => {});
      }

      await expect(
        orders.completeDelivery(driver, order.id, { code: order.deliveryCode }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('shows a driver only their own jobs', async () => {
      const order = await dispatched();

      expect((await orders.jobs(people['qa.driver']!)).orders).toEqual([]);
      await expect(
        orders.startDelivery(people['qa.driver']!, order.id),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('returns a failed delivery to dispatch', async () => {
      const order = await dispatched();
      await orders.failDelivery(
        people['lk.driver']!,
        order.id,
        'Nobody at home',
      );

      const again = await orders.redispatch(people['lk.ops']!, order.id);

      expect(again.status).toBe('ready_for_dispatch');
      expect(again.driver).toBeUndefined();
      expect(await stockOf('LK', 'RICE-5KG')).toEqual([39, 1]);
    });

    it('keeps balances equal to the stock history', async () => {
      const order = await dispatched();
      await orders.completeDelivery(people['lk.driver']!, order.id, {
        code: order.deliveryCode,
        cashCollected: order.totals.grandTotal,
      });

      for (const item of await models.MarketProduct.find().lean()) {
        const movements = await models.StockMovement.find({
          productId: item.productId,
          countryCode: item.countryCode,
        }).lean();
        expect([
          movements.reduce((s, m) => s + m.availableChange, 0),
          movements.reduce((s, m) => s + m.reservedChange, 0),
        ]).toEqual([item.available, item.reserved]);
      }
    });
  });

  describe('audit log', () => {
    const actions = async (who = 'admin') =>
      (await audit.list(people[who]!)).entries.map((e) => e.action);

    it('records each step with who did it and what changed', async () => {
      const order = await orders.checkout(people.buyer!, await cart('LK'));
      await orders.advance(people['lk.ops']!, order.id, 'picking');

      const { entries } = await audit.list(people['lk.ops']!);
      const step = entries.find((e) => e.action === 'order.picking')!;

      expect(entries.map((e) => e.action)).toContain('order.placed');
      expect(step).toMatchObject({
        actorName: 'Colombo Operations',
        countryCode: 'LK',
        before: { status: 'confirmed' },
        after: { status: 'picking' },
      });
    });

    it('records stock and price changes with before and after', async () => {
      const item = (await catalog.stock(people['lk.ops']!)).items[0]!;
      await catalog.updateStock(people['lk.ops']!, item.id, {
        price: item.price + 500,
        stockChange: 5,
        reason: 'delivery from supplier',
      });

      const entry = (await audit.list(people.admin!)).entries.find(
        (e) => e.action === 'stock.updated',
      )!;

      expect(entry.summary).toContain('delivery from supplier');
      expect(entry.before).toEqual({
        price: item.price,
        available: item.available,
      });
      expect(entry.after).toEqual({
        price: item.price + 500,
        available: item.available + 5,
      });
    });

    it('records a wrong delivery code', async () => {
      const order = await orders.checkout(people.buyer!, await cart('LK'));
      await toDispatch(order.id);
      await orders.assign(
        people['lk.ops']!,
        order.id,
        people['lk.driver']!.userId,
      );
      await orders.delivery.accept(people['lk.driver']!, order.id);
      await orders.delivery.pickup(people['lk.driver']!, order.id);
      await orders.startDelivery(people['lk.driver']!, order.id);
      const wrong = order.deliveryCode === '000000' ? '000001' : '000000';
      await orders
        .completeDelivery(people['lk.driver']!, order.id, {
          code: wrong,
          cashCollected: order.totals.grandTotal,
        })
        .catch(() => undefined);

      expect(await actions()).toContain('order.delivery_code_failed');
      expect(await actions()).toContain('order.driver_assigned');
    });

    it('shows each country only its own activity', async () => {
      await orders.checkout(people.buyer!, await cart('LK'));
      await orders.checkout(people.buyer!, await cart('QA'));

      const lk = (await audit.list(people['lk.ops']!)).entries;
      const qa = (await audit.list(people['qa.ops']!)).entries;
      const all = (await audit.list(people.admin!)).entries;

      expect(new Set(lk.map((e) => e.countryCode))).toEqual(new Set(['LK']));
      expect(new Set(qa.map((e) => e.countryCode))).toEqual(new Set(['QA']));
      expect(new Set(all.map((e) => e.countryCode))).toEqual(
        new Set(['LK', 'QA']),
      );
    });

    it('is closed to customers and drivers', async () => {
      for (const who of ['buyer', 'lk.driver']) {
        await expect(audit.list(people[who]!)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
      }
    });

    it('never records delivery codes or card details', async () => {
      const order = await orders.checkout(
        people.buyer!,
        await cart('LK', 'RICE-5KG', 1, { paymentMethod: 'test_card' }),
      );
      await orders.cancelOwn(people.buyer!, order.id);

      const text = JSON.stringify((await audit.list(people.admin!)).entries);

      expect(text).not.toContain(order.deliveryCode + '"');
      expect(text).not.toMatch(/passwordHash|argon2|deliveryCode/);
    });

    it('cannot be changed after the fact', async () => {
      await orders.checkout(people.buyer!, await cart('LK'));
      const entry = await models.AuditLog.findOne().orFail();

      // Edits to a recorded entry are ignored.
      await models.AuditLog.updateOne(
        { _id: entry._id },
        { summary: 'edited' },
      );
      expect((await models.AuditLog.findById(entry._id).orFail()).summary).toBe(
        entry.summary,
      );
    });
  });

  describe('product management', () => {
    const offer = (countryCode: CountryCode, stock = 10) => ({
      countryCode,
      price: 12_500,
      stock,
      isAvailable: true,
    });
    const jam = (sku: string, countries: CountryCode[] = ['LK']) => ({
      sku,
      name: 'Wood apple jam',
      nameAr: 'مربى',
      category: 'Staples' as const,
      unit: '300 g',
      markets: countries.map((c) => offer(c)),
    });

    it('sells a new product only where it was added', async () => {
      await catalog.createProduct(people['lk.ops']!, jam('JAM-1'));

      const lk = (await catalog.products('LK')).products.map((p) => p.sku);
      const qa = (await catalog.products('QA')).products.map((p) => p.sku);

      expect(lk).toContain('JAM-1');
      expect(qa).not.toContain('JAM-1');
    });

    it('keeps opening stock in the history and the books balanced', async () => {
      await catalog.createProduct(people.admin!, jam('JAM-2', ['LK', 'QA']));

      expect(await stockOf('LK', 'JAM-2')).toEqual([10, 0]);
      expect(await stockOf('QA', 'JAM-2')).toEqual([10, 0]);
      for (const item of await models.MarketProduct.find().lean()) {
        const moves = await models.StockMovement.find({
          productId: item.productId,
          countryCode: item.countryCode,
        }).lean();
        expect(moves.reduce((sum, m) => sum + m.availableChange, 0)).toBe(
          item.available,
        );
      }
      expect(await actions()).toContain('product.created');
    });

    const actions = async () =>
      (await audit.list(people.admin!)).entries.map((e) => e.action);

    it('refuses a duplicate SKU and leaves nothing half-created', async () => {
      await catalog.createProduct(people['lk.ops']!, jam('JAM-3'));
      const before = await models.MarketProduct.countDocuments();

      await expect(
        catalog.createProduct(people.admin!, jam('JAM-3', ['LK', 'QA'])),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      expect(await models.MarketProduct.countDocuments()).toBe(before);
      expect(await models.Product.countDocuments({ sku: 'JAM-3' })).toBe(1);
    });

    it('keeps each country to its own market', async () => {
      await expect(
        catalog.createProduct(people['lk.ops']!, jam('JAM-4', ['QA'])),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      for (const who of ['buyer', 'lk.driver']) {
        await expect(
          catalog.createProduct(people[who]!, jam('JAM-5')),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
    });

    it('lets only the group admin change shared details, and records it', async () => {
      await catalog.createProduct(people.admin!, jam('JAM-6', ['LK', 'QA']));
      const id = (await catalog.stock(people.admin!)).items.find(
        (i) => i.sku === 'JAM-6',
      )!.productId;

      await expect(
        catalog.updateProduct(people['lk.ops']!, id, { name: 'Other' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      const result = await catalog.updateProduct(people.admin!, id, {
        name: 'Kithul jam',
      });

      expect(result.items.map((i) => i.name)).toEqual([
        'Kithul jam',
        'Kithul jam',
      ]);
      const entry = (await audit.list(people.admin!)).entries.find(
        (e) => e.action === 'product.updated',
      )!;
      expect(entry.before).toEqual({ name: 'Wood apple jam' });
      expect(entry.after).toEqual({ name: 'Kithul jam' });
    });

    it('limits photos to products you can manage, and names the old one', async () => {
      await catalog.createProduct(people['qa.ops']!, jam('JAM-7', ['QA']));
      const id = (await catalog.stock(people.admin!)).items.find(
        (i) => i.sku === 'JAM-7',
      )!.productId;

      await expect(
        catalog.setProductImage(people['lk.ops']!, id, 'a'.repeat(32) + '.png'),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(
        await catalog.setProductImage(
          people['qa.ops']!,
          id,
          'b'.repeat(32) + '.png',
        ),
      ).toBeUndefined();
      expect(
        await catalog.setProductImage(
          people['qa.ops']!,
          id,
          'c'.repeat(32) + '.jpg',
        ),
      ).toBe('b'.repeat(32) + '.png');
      const shown = (await catalog.products('QA')).products.find(
        (p) => p.sku === 'JAM-7',
      );
      expect(shown?.imagePath).toBe('/api/v1/media/' + 'c'.repeat(32) + '.jpg');
    });
  });
});
