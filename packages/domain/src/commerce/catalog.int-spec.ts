import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import {
  pickText,
  type CheckoutRequest,
  type CountryCode,
  type CreateProductRequest,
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
import { seedDemo } from '../demo/seed-demo.js';
import { toRoles, type Principal } from '../identity/session.service.js';
import { CatalogService } from './catalog.service.js';
import { OrderService } from './order.service.js';
import { TaxonomyService } from './taxonomy.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_catalog',
);

describe('categories, brands, product details, prices, tax and translations', () => {
  let connection: Connection;
  let models: Models;
  let catalog: CatalogService;
  let taxonomy: TaxonomyService;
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
    taxonomy = new TaxonomyService(connection, models, audit);
    orders = new OrderService(connection, models, catalog, audit, {
      allowTestPayments: true,
    });
    for (const user of await models.User.find().lean()) {
      people[user.email!.split('@')[0]!] = {
        userId: user._id.toString(),
        sessionId: '0'.repeat(24),
        organizationId: user.organizationId.toString(),
        roles: toRoles(user.roles),
      };
    }
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  const jam = (
    sku: string,
    extra: Partial<CreateProductRequest> = {},
  ): CreateProductRequest => ({
    sku,
    name: 'Wood apple jam',
    nameAr: 'مربى',
    category: 'Staples',
    unit: '300 g',
    markets: [
      { countryCode: 'LK', price: 12_500, stock: 10, isAvailable: true },
    ],
    ...extra,
  });

  const actions = async () =>
    (await audit.list(people.admin!)).entries.map((e) => e.action);

  describe('categories', () => {
    it('starts with the five starter categories, in order', async () => {
      const { categories } = await taxonomy.taxonomy(people.admin!);
      expect(categories.map((c) => c.name)).toEqual([
        'Staples',
        'Dairy',
        'Fresh',
        'Drinks',
        'Household',
      ]);
    });

    it('creates, edits and switches off a category, and records it', async () => {
      const created = await taxonomy.createCategory(people.admin!, {
        slug: 'bakery',
        name: 'Bakery',
        nameAr: 'مخبوزات',
        sortOrder: 5,
        isActive: true,
      });
      const edited = await taxonomy.updateCategory(people.admin!, created.id, {
        sortOrder: 1,
        isActive: false,
      });

      expect(edited).toMatchObject({
        name: 'Bakery',
        sortOrder: 1,
        isActive: false,
      });
      expect(await actions()).toEqual(
        expect.arrayContaining(['category.created', 'category.updated']),
      );
    });

    it('refuses a duplicate name or code', async () => {
      await expect(
        taxonomy.createCategory(people.admin!, {
          slug: 'other',
          name: 'Dairy',
          sortOrder: 0,
          isActive: true,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        taxonomy.createCategory(people.admin!, {
          slug: 'dairy',
          name: 'Milk things',
          sortOrder: 0,
          isActive: true,
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('nests one level deep only, and never inside itself', async () => {
      const { categories } = await taxonomy.taxonomy(people.admin!);
      const dairy = categories.find((c) => c.name === 'Dairy')!;
      const cheese = await taxonomy.createCategory(people.admin!, {
        slug: 'cheese',
        name: 'Cheese',
        parentId: dairy.id,
        sortOrder: 0,
        isActive: true,
      });
      await expect(
        taxonomy.createCategory(people.admin!, {
          slug: 'blue',
          name: 'Blue cheese',
          parentId: cheese.id,
          sortOrder: 0,
          isActive: true,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        taxonomy.updateCategory(people.admin!, dairy.id, {
          parentId: dairy.id,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('renames the category on its products', async () => {
      const staples = (await taxonomy.taxonomy(people.admin!)).categories.find(
        (c) => c.name === 'Staples',
      )!;
      await taxonomy.updateCategory(people.admin!, staples.id, {
        name: 'Pantry',
      });

      const { products } = await catalog.products('LK');
      expect(products.find((p) => p.sku === 'RICE-5KG')?.category).toBe(
        'Pantry',
      );
      expect(products.some((p) => p.category === 'Staples')).toBe(false);
    });

    it('only lets the group admin change them', async () => {
      for (const who of ['lk.ops', 'buyer', 'lk.driver']) {
        await expect(
          taxonomy.createCategory(people[who]!, {
            slug: 'nope',
            name: 'Nope',
            sortOrder: 0,
            isActive: true,
          }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
      // Country admins can read them, to fill in the product form.
      await expect(taxonomy.taxonomy(people['lk.ops']!)).resolves.toBeDefined();
      await expect(taxonomy.taxonomy(people.buyer!)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('lists for shoppers only the active categories with products in their country', async () => {
      const lk = await taxonomy.shopCategories('LK');
      const dairy = lk.categories.find((c) => c.name === 'Dairy')!;
      expect(dairy.productCount).toBe(2);

      const { categories } = await taxonomy.taxonomy(people.admin!);
      await taxonomy.updateCategory(
        people.admin!,
        categories.find((c) => c.name === 'Drinks')!.id,
        { isActive: false },
      );
      const after = await taxonomy.shopCategories('LK');
      expect(after.categories.map((c) => c.name)).not.toContain('Drinks');
    });

    it('refuses a new product in an unknown or switched-off category', async () => {
      await expect(
        catalog.createProduct(
          people['lk.ops']!,
          jam('X-1', { category: 'Nothing' }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });

      const { categories } = await taxonomy.taxonomy(people.admin!);
      await taxonomy.updateCategory(
        people.admin!,
        categories.find((c) => c.name === 'Staples')!.id,
        { isActive: false },
      );
      await expect(
        catalog.createProduct(people['lk.ops']!, jam('X-2')),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });
  });

  describe('brands and product details', () => {
    it('creates a brand and gives a product its details', async () => {
      const brand = await taxonomy.createBrand(people.admin!, {
        slug: 'ceylon-farm',
        name: 'Ceylon Farm',
        isActive: true,
      });
      const { items } = await catalog.createProduct(
        people.admin!,
        jam('JAM-1', {
          brandId: brand.id,
          description: 'Sweet and sour jam.',
          isPerishable: false,
          variantGroup: 'wood-apple-jam',
          variantLabel: '300 g',
        }),
      );

      expect(items[0]).toMatchObject({
        brandId: brand.id,
        description: 'Sweet and sour jam.',
        isPerishable: false,
        variantGroup: 'wood-apple-jam',
        variantLabel: '300 g',
      });
      const listed = (await catalog.products('LK')).products.find(
        (p) => p.sku === 'JAM-1',
      );
      expect(listed).toMatchObject({
        brand: 'Ceylon Farm',
        variantGroup: 'wood-apple-jam',
      });
    });

    it('refuses an unknown or switched-off brand', async () => {
      await expect(
        catalog.createProduct(
          people.admin!,
          jam('JAM-1', { brandId: 'a'.repeat(24) }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });
      const brand = await taxonomy.createBrand(people.admin!, {
        slug: 'old-brand',
        name: 'Old brand',
        isActive: true,
      });
      await taxonomy.updateBrand(people.admin!, brand.id, { isActive: false });
      await expect(
        catalog.createProduct(
          people.admin!,
          jam('JAM-2', { brandId: brand.id }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('needs both a variant group and its label, or neither', async () => {
      await expect(
        catalog.createProduct(people.admin!, jam('V-1', { variantGroup: 'g' })),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        catalog.createProduct(
          people.admin!,
          jam('V-2', { variantLabel: '1 kg' }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('refuses a duplicate SKU, and allows several variants in one group', async () => {
      await catalog.createProduct(
        people.admin!,
        jam('JAM-S', { variantGroup: 'jam', variantLabel: 'Small' }),
      );
      await catalog.createProduct(
        people.admin!,
        jam('JAM-L', { variantGroup: 'jam', variantLabel: 'Large' }),
      );
      await expect(
        catalog.createProduct(
          people.admin!,
          jam('JAM-S', { variantGroup: 'jam', variantLabel: 'Small again' }),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });

      const group = (await catalog.products('LK')).products.filter(
        (p) => p.variantGroup === 'jam',
      );
      expect(
        group
          .map((p) => p.variantLabel)
          .toSorted((a, b) => String(a).localeCompare(String(b))),
      ).toEqual(['Large', 'Small']);
    });

    it('changes and clears details, and records before and after', async () => {
      const [item] = (await catalog.createProduct(people.admin!, jam('JAM-U')))
        .items;
      await catalog.updateProduct(people.admin!, item!.productId, {
        description: 'First text',
        isVariableWeight: true,
      });
      const changed = await catalog.updateProduct(
        people.admin!,
        item!.productId,
        { description: null },
      );

      expect(changed.items[0]?.description).toBeUndefined();
      expect(changed.items[0]?.isVariableWeight).toBe(true);
      const entry = (await audit.list(people.admin!)).entries.find(
        (e) => e.action === 'product.updated' && e.after?.description === null,
      );
      expect(entry?.before).toMatchObject({ description: 'First text' });
    });

    it('checks a changed category and variant against the same rules', async () => {
      const [item] = (await catalog.createProduct(people.admin!, jam('JAM-C')))
        .items;
      await expect(
        catalog.updateProduct(people.admin!, item!.productId, {
          category: 'Nothing',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(
        catalog.updateProduct(people.admin!, item!.productId, {
          variantGroup: 'only-group',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await catalog.updateProduct(people.admin!, item!.productId, {
        category: 'Dairy',
      });
      expect(
        (await catalog.products('LK')).products.find((p) => p.sku === 'JAM-C')
          ?.category,
      ).toBe('Dairy');
    });
  });

  describe('price history', () => {
    it('starts with the opening price and adds every change', async () => {
      const [item] = (
        await catalog.createProduct(people['lk.ops']!, jam('JAM-P'))
      ).items;
      await catalog.updateStock(people['lk.ops']!, item!.id, {
        price: 13_000,
      });
      await catalog.updateStock(people['lk.ops']!, item!.id, {
        price: 14_000,
        stockChange: 5,
        reason: 'new batch',
      });

      const { changes } = await catalog.priceHistory(
        people['lk.ops']!,
        item!.id,
      );

      expect(changes.map((c) => c.price)).toEqual([14_000, 13_000, 12_500]);
      expect(changes[0]).toMatchObject({
        previousPrice: 13_000,
        currency: 'LKR',
        reason: 'new batch',
      });
      expect(changes[2]?.reason).toBe('opening price');
      expect(changes[0]?.actorName).toBeTruthy();
    });

    it('adds nothing when only the stock changes', async () => {
      const [item] = (
        await catalog.createProduct(people['lk.ops']!, jam('JAM-Q'))
      ).items;
      await catalog.updateStock(people['lk.ops']!, item!.id, {
        stockChange: 2,
        reason: 'recount',
      });
      expect(
        (await catalog.priceHistory(people['lk.ops']!, item!.id)).changes,
      ).toHaveLength(1);
    });

    it('is closed to the other country and to customers, and cannot be edited', async () => {
      const [item] = (
        await catalog.createProduct(people['lk.ops']!, jam('JAM-R'))
      ).items;
      await expect(
        catalog.priceHistory(people['qa.ops']!, item!.id),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        catalog.priceHistory(people.buyer!, item!.id),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      // Prices in the history are fixed: an attempt to change one is ignored.
      await models.PriceChange.updateMany({}, { price: 1 });
      expect(
        (await catalog.priceHistory(people['lk.ops']!, item!.id)).changes[0]
          ?.price,
      ).toBe(12_500);
    });

    it('does not make a new product sellable until a market offers it', async () => {
      await catalog.createProduct(
        people['lk.ops']!,
        jam('JAM-H', {
          markets: [
            { countryCode: 'LK', price: 12_500, stock: 10, isAvailable: false },
          ],
        }),
      );
      expect(
        (await catalog.products('LK')).products.map((p) => p.sku),
      ).not.toContain('JAM-H');
      expect(
        (await catalog.products('QA')).products.map((p) => p.sku),
      ).not.toContain('JAM-H');
    });
  });

  describe('tax', () => {
    const standard = async () =>
      (await taxonomy.taxonomy(people.admin!)).taxCategories.find(
        (t) => t.code === 'standard',
      )!;

    const order = async (country: CountryCode, sku: string, qty: number) => {
      const { products } = await catalog.products(country);
      const product = products.find((p) => p.sku === sku)!;
      const areaCode = country === 'LK' ? 'colombo' : 'doha';
      const quote = await catalog.quote(country, {
        areaCode,
        items: [{ productId: product.id, quantity: qty }],
      });
      const request: CheckoutRequest = {
        countryCode: country,
        areaCode,
        items: [{ productId: product.id, quantity: qty }],
        recipient: { name: 'Amma', phone: '+94771234567' },
        addressLine: '12 Temple Road',
        paymentMethod: 'cash_on_delivery',
        expectedTotal: quote.totals.grandTotal,
        idempotencyKey: `key-${Math.random()}`,
      };
      return { quote, request };
    };

    it('taxes nothing until a rate is set', async () => {
      const { quote } = await order('LK', 'RICE-5KG', 2);
      expect(quote.totals.tax).toBe(0);
      expect(quote.totals.grandTotal).toBe(
        quote.totals.subtotal + quote.totals.deliveryFee,
      );
    });

    it('reports tax that is inside the price, without adding it', async () => {
      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: (await standard()).id,
        countryCode: 'LK',
        rateBps: 1800,
        mode: 'inclusive',
      });
      const { quote } = await order('LK', 'RICE-5KG', 2);

      // 2 × 1,650.00 = 3,300.00 including 18%: 503.39 of it is tax.
      expect(quote.totals).toMatchObject({
        subtotal: 330_000,
        tax: 50_339,
        grandTotal: 330_000 + quote.totals.deliveryFee,
      });
      expect(quote.lines[0]?.tax).toBe(50_339);
    });

    it('adds tax that is on top of the price', async () => {
      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: (await standard()).id,
        countryCode: 'QA',
        rateBps: 500,
        mode: 'exclusive',
      });
      const { quote } = await order('QA', 'MILK-1L', 3);

      expect(quote.totals.tax).toBe(Math.round(quote.totals.subtotal * 0.05));
      expect(quote.totals.grandTotal).toBe(
        quote.totals.subtotal + quote.totals.tax + quote.totals.deliveryFee,
      );
    });

    it('applies a country’s rate only in that country', async () => {
      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: (await standard()).id,
        countryCode: 'QA',
        rateBps: 500,
        mode: 'exclusive',
      });
      expect((await order('LK', 'RICE-5KG', 1)).quote.totals.tax).toBe(0);
    });

    it('keeps the tax in an order when the rate changes later', async () => {
      const category = await standard();
      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: category.id,
        countryCode: 'LK',
        rateBps: 1800,
        mode: 'inclusive',
      });
      const { request } = await order('LK', 'RICE-5KG', 2);
      const placed = await orders.checkout(people.buyer!, request);

      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: category.id,
        countryCode: 'LK',
        rateBps: 0,
        mode: 'inclusive',
      });
      const [stored] = (await orders.mine(people.buyer!)).orders;

      expect(placed.totals.tax).toBe(50_339);
      expect(stored?.totals.tax).toBe(50_339);
      expect(stored?.lines[0]?.tax).toBe(50_339);
    });

    it('refuses a changed total when the rate changed before ordering', async () => {
      const category = await standard();
      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: category.id,
        countryCode: 'QA',
        rateBps: 500,
        mode: 'exclusive',
      });
      const { request } = await order('QA', 'MILK-1L', 1);
      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: category.id,
        countryCode: 'QA',
        rateBps: 1000,
        mode: 'exclusive',
      });
      await expect(
        orders.checkout(people.buyer!, request),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    });

    it('records the old and new rate, and is for the group admin only', async () => {
      const category = await standard();
      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: category.id,
        countryCode: 'LK',
        rateBps: 1800,
        mode: 'inclusive',
      });
      await taxonomy.setTaxRate(people.admin!, {
        taxCategoryId: category.id,
        countryCode: 'LK',
        rateBps: 1500,
        mode: 'inclusive',
      });
      const entry = (await audit.list(people.admin!)).entries.find(
        (e) => e.action === 'tax.rate_set' && e.before,
      );
      expect(entry).toMatchObject({
        before: { rateBps: 1800 },
        after: { rateBps: 1500 },
      });
      await expect(
        taxonomy.setTaxRate(people['lk.ops']!, {
          taxCategoryId: category.id,
          countryCode: 'LK',
          rateBps: 0,
          mode: 'inclusive',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        taxonomy.setTaxRate(people.admin!, {
          taxCategoryId: 'b'.repeat(24),
          countryCode: 'LK',
          rateBps: 0,
          mode: 'inclusive',
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('lets a country admin see only their own country’s rates', async () => {
      const category = await standard();
      for (const countryCode of ['LK', 'QA'] as const) {
        await taxonomy.setTaxRate(people.admin!, {
          taxCategoryId: category.id,
          countryCode,
          rateBps: 100,
          mode: 'inclusive',
        });
      }
      const lk = await taxonomy.taxonomy(people['lk.ops']!);
      expect(lk.taxRates.map((r) => r.countryCode)).toEqual(['LK']);
    });
  });

  describe('translations', () => {
    it('lists what lacks an Arabic text, for each country admin’s own products', async () => {
      await catalog.createProduct(
        people.admin!,
        jam('TR-1', { description: 'Only in English' }),
      );
      await catalog.createProduct(
        people.admin!,
        jam('TR-2', {
          description: 'Both',
          descriptionAr: 'كلاهما',
          markets: [
            { countryCode: 'QA', price: 1000, stock: 1, isAvailable: true },
          ],
        }),
      );
      const brand = await taxonomy.createBrand(people.admin!, {
        slug: 'plain',
        name: 'Plain',
        isActive: true,
      });

      const group = await taxonomy.missingTranslations(people.admin!);
      expect(group.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'product',
            name: 'Wood apple jam',
            missing: ['description'],
          }),
          expect.objectContaining({
            kind: 'brand',
            id: brand.id,
            missing: ['name'],
          }),
        ]),
      );
      expect(
        group.items.some(
          (i) => i.kind === 'product' && i.missing.includes('name'),
        ),
      ).toBe(false);

      const lk = await taxonomy.missingTranslations(people['lk.ops']!);
      const lkProducts = lk.items.filter((i) => i.kind === 'product');
      // TR-2 is sold only in Qatar, and has both texts anyway.
      expect(lkProducts).toHaveLength(1);
      await expect(
        taxonomy.missingTranslations(people.buyer!),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('shows the English text when the Arabic one is missing', () => {
      expect(pickText('Rice', 'أرز', 'ar')).toBe('أرز');
      expect(pickText('Rice', undefined, 'ar')).toBe('Rice');
      expect(pickText('Rice', '   ', 'ar')).toBe('Rice');
      expect(pickText('Rice', 'أرز', 'en')).toBe('Rice');
    });
  });
});
