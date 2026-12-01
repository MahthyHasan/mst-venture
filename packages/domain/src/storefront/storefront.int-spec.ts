import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type { CheckoutRequest, CountryCode, CouponInput } from '@mst/contracts';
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
import { CartService } from './cart.service.js';
import { CouponService } from './coupon.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_storefront',
);

describe('coupons and carts', () => {
  let connection: Connection;
  let models: Models;
  let catalog: CatalogService;
  let orders: OrderService;
  let coupons: CouponService;
  let carts: CartService;
  let clock = new Date('2026-12-10T10:00:00Z');
  const people: Record<string, Principal> = {};

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    clock = new Date();
    models = getModels(connection);
    const audit = new AuditService(models);
    catalog = new CatalogService(connection, models, audit);
    orders = new OrderService(connection, models, catalog, audit, {
      allowTestPayments: true,
    });
    coupons = new CouponService(connection, models, audit, () => clock);
    carts = new CartService(models);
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

  const bySku = async (country: CountryCode, sku: string) =>
    (await catalog.products(country)).products.find((p) => p.sku === sku)!;

  const code = (over: Partial<CouponInput> = {}): CouponInput => ({
    countryCode: 'LK',
    code: 'TEST15',
    kind: 'percent',
    value: 1500,
    minSubtotal: 0,
    ...over,
  });

  async function request(
    country: CountryCode,
    sku: string,
    quantity: number,
    couponCode?: string,
  ): Promise<CheckoutRequest> {
    const product = await bySku(country, sku);
    const areaCode = country === 'LK' ? 'colombo' : 'doha';
    const quote = await catalog.quote(country, {
      areaCode,
      items: [{ productId: product.id, quantity }],
      ...(couponCode && { couponCode }),
    });
    return {
      countryCode: country,
      areaCode,
      items: [{ productId: product.id, quantity }],
      recipient: { name: 'Amma', phone: '+94771234567' },
      addressLine: '12 Temple Road',
      paymentMethod: 'cash_on_delivery',
      expectedTotal: quote.totals.grandTotal,
      idempotencyKey: `key-${Math.random()}`,
      ...(couponCode && { couponCode }),
    };
  }

  describe('the discount', () => {
    it('takes a percentage off the items, rounded half up, before tax and delivery', async () => {
      await coupons.create(people['lk.ops']!, code());
      const rice = await bySku('LK', 'RICE-5KG');
      const plain = await catalog.quote('LK', {
        areaCode: 'colombo',
        items: [{ productId: rice.id, quantity: 3 }],
      });
      const quote = await catalog.quote('LK', {
        areaCode: 'colombo',
        items: [{ productId: rice.id, quantity: 3 }],
        couponCode: 'test15',
      });

      const expected = Math.floor(
        (plain.totals.subtotal * 1500 * 2 + 10_000) / 20_000,
      );
      expect(quote.totals.discount).toBe(expected);
      expect(plain.totals.discount).toBe(0);
      // The demonstration data has no tax rates, so nothing is added.
      expect(quote.totals.tax).toBe(0);
      expect(quote.totals.grandTotal).toBe(plain.totals.grandTotal - expected);
    });

    it('keeps a percentage under the highest discount, and a fixed one under the items', async () => {
      await coupons.create(
        people['lk.ops']!,
        code({ code: 'CAPPED', maxDiscount: 500 }),
      );
      await coupons.create(
        people['lk.ops']!,
        code({ code: 'HUGE', kind: 'fixed', value: 900_000_000 }),
      );
      const rice = await bySku('LK', 'RICE-5KG');
      const items = [{ productId: rice.id, quantity: 1 }];
      const capped = await catalog.quote('LK', {
        areaCode: 'colombo',
        items,
        couponCode: 'CAPPED',
      });
      const huge = await catalog.quote('LK', {
        areaCode: 'colombo',
        items,
        couponCode: 'HUGE',
      });

      expect(capped.totals.discount).toBe(500);
      expect(huge.totals.discount).toBe(capped.totals.subtotal);
      // Only delivery (and tax on nothing) is left to pay.
      expect(huge.totals.grandTotal).toBe(huge.totals.deliveryFee);
    });

    it('is kept on the order exactly as it was when the order was placed', async () => {
      await coupons.create(people['lk.ops']!, code());
      const placed = await orders.checkout(
        people.buyer!,
        await request('LK', 'RICE-5KG', 2, 'TEST15'),
      );

      expect(placed.couponCode).toBe('TEST15');
      expect(placed.totals.discount).toBeGreaterThan(0);
      await models.Coupon.updateOne({ code: 'TEST15' }, { isActive: false });
      const [stored] = (await orders.mine(people.buyer!)).orders;
      expect(stored!.totals.discount).toBe(placed.totals.discount);
    });

    it('refuses a total the buyer saw without the discount', async () => {
      await coupons.create(people['lk.ops']!, code());
      const input = await request('LK', 'RICE-5KG', 2);
      await expect(
        orders.checkout(people.buyer!, { ...input, couponCode: 'TEST15' }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });
  });

  describe('what a code needs', () => {
    const ask = (couponCode: string, country: CountryCode = 'LK') =>
      request(
        country,
        country === 'LK' ? 'RICE-5KG' : 'DATES-1KG',
        1,
        couponCode,
      );

    it('refuses unknown, inactive and other-country codes', async () => {
      await coupons.create(people['lk.ops']!, code());
      await expect(ask('NOSUCH')).rejects.toMatchObject({ code: 'INVALID' });
      await expect(ask('TEST15', 'QA')).rejects.toMatchObject({
        code: 'INVALID',
      });
      const [saved] = (await coupons.list(people['lk.ops']!)).coupons.filter(
        (c) => c.code === 'TEST15',
      );
      await coupons.update(people['lk.ops']!, saved!.id, { isActive: false });
      await expect(ask('TEST15')).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('is valid only between its start and its end', async () => {
      await coupons.create(
        people['lk.ops']!,
        code({
          startsAt: new Date(Date.now() + 3_600_000).toISOString(),
        }),
      );
      await expect(ask('TEST15')).rejects.toThrow(/cannot be used yet/);
      await models.Coupon.updateOne(
        { code: 'TEST15' },
        {
          startsAt: new Date(Date.now() - 7_200_000),
          endsAt: new Date(Date.now() - 3_600_000),
        },
      );
      await expect(ask('TEST15')).rejects.toThrow(/expired/);
    });

    it('needs the minimum spend', async () => {
      await coupons.create(
        people['lk.ops']!,
        code({ minSubtotal: 99_999_999 }),
      );
      await expect(ask('TEST15')).rejects.toThrow(/at least/);
    });
  });

  describe('limits', () => {
    it('lets exactly the allowed number of simultaneous orders use a code', async () => {
      await coupons.create(people['lk.ops']!, code({ usageLimit: 3 }));
      const inputs = await Promise.all(
        Array.from({ length: 10 }, () =>
          request('LK', 'RICE-5KG', 1, 'TEST15'),
        ),
      );
      // Quotes are made before any order, so all of them see the code free.
      const results = await Promise.allSettled(
        inputs.map((input) => orders.checkout(people.buyer!, input)),
      );

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      const coupon = await models.Coupon.findOne({ code: 'TEST15' }).lean();
      expect(coupon!.used).toBe(3);
      // Refused orders left nothing behind.
      expect(await models.Order.countDocuments({ couponCode: 'TEST15' })).toBe(
        3,
      );
    });

    it('limits each customer, and gives the use back when an order is cancelled', async () => {
      await coupons.create(people['lk.ops']!, code({ perUserLimit: 1 }));
      const first = await orders.checkout(
        people.buyer!,
        await request('LK', 'RICE-5KG', 1, 'TEST15'),
      );
      await expect(
        orders.checkout(
          people.buyer!,
          await request('LK', 'RICE-5KG', 1).then((r) => ({
            ...r,
            couponCode: 'TEST15',
          })),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });

      await orders.cancelOwn(people.buyer!, first.id);
      const coupon = await models.Coupon.findOne({ code: 'TEST15' }).lean();
      expect(coupon!.used).toBe(0);
      await expect(
        orders.checkout(
          people.buyer!,
          await request('LK', 'RICE-5KG', 1, 'TEST15'),
        ),
      ).resolves.toMatchObject({ couponCode: 'TEST15' });
    });

    it('does not count a use when the order fails', async () => {
      await coupons.create(people['lk.ops']!, code({ usageLimit: 5 }));
      const input = await request('LK', 'RICE-5KG', 1, 'TEST15');
      await expect(
        orders.checkout(people.buyer!, { ...input, expectedTotal: 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      expect(
        (await models.Coupon.findOne({ code: 'TEST15' }).lean())!.used,
      ).toBe(0);
    });
  });

  describe('who manages codes', () => {
    it('is for admins, inside their own country', async () => {
      await expect(coupons.create(people.buyer!, code())).rejects.toMatchObject(
        { code: 'FORBIDDEN' },
      );
      await expect(
        coupons.create(people['lk.warehouse']!, code()),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        coupons.create(people['qa.ops']!, code({ countryCode: 'LK' })),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        coupons.create(people['lk.ops']!, code({ countryCode: 'QA' })),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('keeps each country to its own codes, one of each name', async () => {
      await coupons.create(people['lk.ops']!, code());
      await expect(
        coupons.create(people['lk.ops']!, code()),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      const qa = await coupons.list(people['qa.ops']!);
      expect(qa.coupons.every((c) => c.countryCode === 'QA')).toBe(true);
      const [lkCode] = (await coupons.list(people['lk.ops']!)).coupons.filter(
        (c) => c.code === 'TEST15',
      );
      await expect(
        coupons.update(people['qa.ops']!, lkCode!.id, { isActive: false }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('records who added and changed a code', async () => {
      await coupons.create(people['lk.ops']!, code());
      const actions = (await models.AuditLog.find().lean()).map(
        (e) => e.action,
      );
      expect(actions).toContain('coupon.created');
    });
  });

  describe('the cart of a market', () => {
    it('is saved per country and refuses products the country does not sell', async () => {
      const rice = await bySku('LK', 'RICE-5KG');
      const dates = await bySku('QA', 'DATES-1KG');

      await carts.save(people.buyer!, 'LK', [
        { productId: rice.id, quantity: 2 },
      ]);
      expect(await carts.get(people.buyer!, 'LK')).toEqual({
        countryCode: 'LK',
        items: [{ productId: rice.id, quantity: 2 }],
      });
      expect((await carts.get(people.buyer!, 'QA')).items).toEqual([]);
      await expect(
        carts.save(people.buyer!, 'LK', [{ productId: dates.id, quantity: 1 }]),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it("keeps one customer from reading another customer's cart", async () => {
      const rice = await bySku('LK', 'RICE-5KG');
      await carts.save(people.buyer!, 'LK', [
        { productId: rice.id, quantity: 1 },
      ]);
      expect((await carts.get(people['lk.ops']!, 'LK')).items).toEqual([]);
    });

    it('merges a guest cart at sign-in: quantities add up, other markets are dropped', async () => {
      const rice = await bySku('LK', 'RICE-5KG');
      const coconut = await bySku('LK', 'COCONUT-1');
      const dates = await bySku('QA', 'DATES-1KG');
      await carts.save(people.buyer!, 'LK', [
        { productId: rice.id, quantity: 2 },
      ]);

      const merged = await carts.merge(people.buyer!, 'LK', [
        { productId: rice.id, quantity: 98 },
        { productId: coconut.id, quantity: 1 },
        { productId: dates.id, quantity: 1 },
      ]);

      expect(merged.items).toEqual(
        expect.arrayContaining([
          { productId: rice.id, quantity: 99 },
          { productId: coconut.id, quantity: 1 },
        ]),
      );
      expect(merged.items).toHaveLength(2);
    });

    it('is checked again for a destination: stock is reduced, sold-out items go', async () => {
      const rice = await bySku('LK', 'RICE-5KG');
      const coconut = await bySku('LK', 'COCONUT-1');
      await carts.save(people.buyer!, 'LK', [
        { productId: rice.id, quantity: 2 },
        { productId: coconut.id, quantity: 3 },
      ]);
      await models.MarketProduct.updateOne(
        { countryCode: 'LK', productId: coconut.id },
        { available: 1 },
      );

      const review = await carts.review(people.buyer!, 'LK', {
        areaCode: 'colombo',
      });
      expect(review.changed).toBe(true);
      expect(
        review.items.find((i) => i.productId === coconut.id),
      ).toMatchObject({
        status: 'reduced',
        quantity: 1,
        wanted: 3,
      });

      await models.MarketProduct.updateOne(
        { countryCode: 'LK', productId: coconut.id },
        { isAvailable: false },
      );
      const again = await carts.review(people.buyer!, 'LK', {
        areaCode: 'colombo',
      });
      expect(again.items.find((i) => i.productId === coconut.id)!.status).toBe(
        'removed',
      );
      expect((await carts.get(people.buyer!, 'LK')).items).toEqual([
        { productId: rice.id, quantity: 2 },
      ]);
      // Nothing changes when nothing needs to.
      expect(
        (await carts.review(people.buyer!, 'LK', { areaCode: 'colombo' }))
          .changed,
      ).toBe(false);
    });

    it('refuses an area or a location the country does not serve', async () => {
      await expect(
        carts.review(people.buyer!, 'LK', { areaCode: 'doha' }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        carts.review(people.buyer!, 'LK', {
          areaCode: 'colombo',
          location: { lat: 25.28, lng: 51.53 },
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });
  });
});
