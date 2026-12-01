import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { searchQuerySchema, type SearchQuery } from '@mst/contracts';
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
import { ImportService } from './import.service.js';
import { TaxonomyService } from './taxonomy.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_tools',
);

const sample = (name: string) =>
  readFileSync(
    fileURLToPath(new URL(`../../../../docs/samples/${name}`, import.meta.url)),
    'utf8',
  );

describe('product search and spreadsheet import', () => {
  let connection: Connection;
  let models: Models;
  let catalog: CatalogService;
  let importer: ImportService;
  let taxonomy: TaxonomyService;
  const people: Record<string, Principal> = {};

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    models = getModels(connection);
    const audit = new AuditService(models);
    catalog = new CatalogService(connection, models, audit);
    taxonomy = new TaxonomyService(connection, models, audit);
    importer = new ImportService(models, catalog);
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

  describe('search', () => {
    const search = (country: 'LK' | 'QA', query: SearchQuery = {}) =>
      catalog.search(country, searchQuerySchema.parse(query));
    const skus = async (country: 'LK' | 'QA', query: SearchQuery = {}) =>
      (await search(country, query)).products.map((p) => p.sku);

    it('finds products by an English word, from any part of the name', async () => {
      expect(await skus('LK', { q: 'rice' })).toEqual(['RICE-5KG']);
      expect(await skus('LK', { q: 'ICE' })).toContain('RICE-5KG');
    });

    it('finds the same product by its Arabic name', async () => {
      expect(await skus('LK', { q: 'أرز' })).toEqual(['RICE-5KG']);
    });

    it('finds by SKU and needs every word to match', async () => {
      expect(await skus('LK', { q: 'milk-1l' })).toEqual(['MILK-1L']);
      expect(await skus('LK', { q: 'fresh milk' })).toEqual(['MILK-1L']);
      expect(await skus('LK', { q: 'fresh rice' })).toEqual([]);
    });

    it('treats special characters as plain text', async () => {
      expect(await skus('LK', { q: '.*' })).toEqual([]);
      expect(await skus('LK', { q: '(' })).toEqual([]);
      expect(await skus('LK', { q: 'rice\\' })).toEqual([]);
    });

    it('never returns another market’s products', async () => {
      // Khalas dates and laban are sold only in Qatar; jaggery only in Sri Lanka.
      expect(await skus('LK', { q: 'dates' })).toEqual([]);
      expect(await skus('LK', { q: 'laban' })).toEqual([]);
      expect(await skus('QA', { q: 'jaggery' })).toEqual([]);
      expect(await skus('QA', { q: 'dates' })).toEqual(['DATES-1KG']);
      const all = (await search('QA', { pageSize: 48 })).products;
      expect(all.every((p) => p.currency === 'QAR')).toBe(true);
      expect(all.map((p) => p.sku)).not.toContain('JAGGERY-500G');
    });

    it('does not return a product the market has switched off', async () => {
      const lk = await models.MarketProduct.findOne({
        countryCode: 'LK',
        productId: (await models.Product.findOne({ sku: 'RICE-5KG' }))!._id,
      });
      await models.MarketProduct.updateOne(
        { _id: lk!._id },
        { isAvailable: false },
      );
      expect(await skus('LK', { q: 'rice' })).toEqual([]);
    });

    it('filters by category, price and stock', async () => {
      const dairy = await skus('LK', { category: 'Dairy' });
      expect(dairy.toSorted()).toEqual(['EGGS-10', 'MILK-1L']);

      // Prices are typed in whole currency units: 500.00 to 600.00 rupees.
      expect(
        (await skus('LK', { minPrice: '500', maxPrice: '600' })).toSorted(),
      ).toEqual(['EGGS-10', 'MILK-1L']);
      expect(await skus('LK', { minPrice: '1000.5' })).toEqual(
        expect.arrayContaining(['RICE-5KG']),
      );

      await models.MarketProduct.updateMany(
        { countryCode: 'LK' },
        { available: 0 },
      );
      expect(await skus('LK', { inStock: 'true' })).toEqual([]);
      expect((await skus('LK', { inStock: 'false' })).length).toBeGreaterThan(
        0,
      );
    });

    it('filters by brand, and finds a product by its brand name', async () => {
      const brand = await taxonomy.createBrand(people.admin!, {
        slug: 'zenith-farm',
        name: 'Zenith Farm',
        isActive: true,
      });
      const [item] = (
        await catalog.createProduct(people.admin!, {
          sku: 'BR-1',
          name: 'Plain thing',
          nameAr: 'شيء',
          category: 'Staples',
          unit: '1 kg',
          brandId: brand.id,
          markets: [
            { countryCode: 'LK', price: 1000, stock: 5, isAvailable: true },
          ],
        })
      ).items;
      expect(item).toBeDefined();

      expect(await skus('LK', { brand: 'zenith farm' })).toEqual(['BR-1']);
      expect(await skus('LK', { q: 'zenith' })).toEqual(['BR-1']);
      expect((await search('LK', { q: 'zenith' })).products[0]?.brand).toBe(
        'Zenith Farm',
      );
    });

    it('sorts by price and by name in either language', async () => {
      const cheap = (await search('LK', { sort: 'price-asc', pageSize: 48 }))
        .products;
      const dear = (await search('LK', { sort: 'price-desc', pageSize: 48 }))
        .products;
      expect(cheap.map((p) => p.price)).toEqual(
        cheap.map((p) => p.price).toSorted((a, b) => a - b),
      );
      expect(dear[0]?.price).toBe(Math.max(...dear.map((p) => p.price)));

      const arabic = (
        await search('LK', { sort: 'name', lang: 'ar', pageSize: 48 })
      ).products.map((p) => p.nameAr);
      expect(arabic).toEqual(
        arabic.toSorted((a, b) => a.localeCompare(b, 'ar')),
      );
    });

    it('puts names that start with the search first', async () => {
      const found = await skus('LK', { q: 'e' });
      const names = (await search('LK', { q: 'e' })).products.map(
        (p) => p.name,
      );
      const starts = names.filter((n) => n.toLowerCase().startsWith('e'));
      expect(found.length).toBeGreaterThan(starts.length);
      expect(names.slice(0, starts.length)).toEqual(starts);
    });

    it('pages the results and reports the total', async () => {
      const all = (await search('LK', { pageSize: 48 })).total;
      const first = await search('LK', { pageSize: 4, page: 1 });
      const second = await search('LK', { pageSize: 4, page: 2 });
      const last = await search('LK', { pageSize: 4, page: 3 });

      expect(first.total).toBe(all);
      expect(first.products).toHaveLength(4);
      expect(second.products).toHaveLength(4);
      expect(last.products).toHaveLength(all - 8);
      const ids = [...first.products, ...second.products, ...last.products].map(
        (p) => p.id,
      );
      expect(new Set(ids).size).toBe(all);
      expect((await search('LK', { pageSize: 4, page: 99 })).products).toEqual(
        [],
      );
    });

    it('refuses a closed market, and bad query values', async () => {
      await models.Market.updateOne(
        { countryCode: 'QA' },
        { isEnabled: false },
      );
      await expect(search('QA')).rejects.toMatchObject({ code: 'NOT_FOUND' });
      for (const bad of [
        { minPrice: 'abc' },
        { pageSize: '1000' },
        { page: '0' },
        { sort: 'random' },
        { extra: 'x' },
      ]) {
        expect(searchQuerySchema.safeParse(bad).success).toBe(false);
      }
    });
  });

  describe('import', () => {
    const run = (csv: string, apply: boolean, who = 'admin') =>
      importer.run(people[who]!, { csv, apply });

    it('imports the sample file for Sri Lanka, then does nothing on a second run', async () => {
      const csv = sample('products-sri-lanka.csv');

      const preview = await run(csv, false);
      expect(preview).toMatchObject({
        applied: false,
        summary: { create: 5, update: 0, unchanged: 0, error: 0 },
      });
      // A preview changes nothing.
      expect(await models.Product.countDocuments({ sku: 'TEA-BOP-200G' })).toBe(
        0,
      );

      const done = await run(csv, true);
      expect(done.summary).toEqual({
        create: 5,
        update: 0,
        unchanged: 0,
        error: 0,
      });
      const lk = (await catalog.products('LK')).products;
      const tea = lk.find((p) => p.sku === 'TEA-BOP-200G');
      expect(tea).toMatchObject({
        name: 'Ceylon black tea',
        nameAr: 'شاي سيلاني أسود',
        price: 64_000,
        inStock: 60,
        category: 'Drinks',
      });
      expect(
        (await catalog.products('QA')).products.map((p) => p.sku),
      ).not.toContain('TEA-BOP-200G');

      const again = await run(csv, true);
      expect(again.summary).toEqual({
        create: 0,
        update: 0,
        unchanged: 5,
        error: 0,
      });
      expect(await models.Product.countDocuments({ sku: 'TEA-BOP-200G' })).toBe(
        1,
      );
      expect(
        await models.StockMovement.countDocuments({
          productId: (await models.Product.findOne({ sku: 'TEA-BOP-200G' }))!
            ._id,
        }),
      ).toBe(1);
    });

    it('imports the sample file for Qatar, in QAR', async () => {
      const done = await run(sample('products-qatar.csv'), true);
      expect(done.summary).toEqual({
        create: 6,
        update: 0,
        unchanged: 0,
        error: 0,
      });
      const qa = (await catalog.products('QA')).products;
      expect(qa.find((p) => p.sku === 'LABAN-2L')).toMatchObject({
        price: 950,
        currency: 'QAR',
      });
      expect(
        (await catalog.products('LK')).products.map((p) => p.sku),
      ).not.toContain('LABAN-2L');
    });

    it('shows the problem of each bad row and still imports the good ones', async () => {
      const csv = [
        'sku,name,name_ar,category,unit,country,price,stock',
        'OK-1,Good one,جيد,Staples,1 kg,LK,10.00,5',
        'bad sku!,Bad,سيء,Staples,1 kg,LK,10.00,5',
        'OK-2,No such category,x,Gadgets,1 kg,LK,10.00,5',
        'OK-3,Bad price,x,Staples,1 kg,LK,ten,5',
        'OK-4,Bad country,x,Staples,1 kg,US,10.00,5',
        'OK-5,No country,x,Staples,1 kg,,,',
        'OK-1,Good one,جيد,Staples,1 kg,LK,10.00,5',
      ].join('\n');

      const report = await run(csv, true);

      expect(report.summary).toEqual({
        create: 1,
        update: 0,
        unchanged: 0,
        error: 6,
      });
      const byLine = (line: number) =>
        report.rows.find((r) => r.line === line)!;
      expect(byLine(2).action).toBe('create');
      expect(byLine(3).messages.join(' ')).toMatch(/sku/);
      expect(byLine(4).messages.join(' ')).toMatch(/category/);
      expect(byLine(5).messages.join(' ')).toMatch(/price/);
      expect(byLine(6).messages.join(' ')).toMatch(/country/);
      expect(byLine(7).messages.join(' ')).toMatch(/needs a country/);
      expect(byLine(8).messages.join(' ')).toMatch(/already appear/);
      expect(await models.Product.countDocuments({ sku: 'OK-1' })).toBe(1);
      expect(await models.Product.countDocuments({ sku: 'OK-2' })).toBe(0);
    });

    it('sells one product in both countries from two rows', async () => {
      const csv = [
        'sku,name,name_ar,category,unit,country,price,stock',
        'BOTH-1,Shared item,مشترك,Staples,1 kg,LK,500.00,10',
        'BOTH-1,Shared item,مشترك,Staples,1 kg,QA,20.00,10',
      ].join('\n');
      expect((await run(csv, true)).summary.create).toBe(2);
      expect(
        await models.MarketProduct.countDocuments({
          productId: (await models.Product.findOne({ sku: 'BOTH-1' }))!._id,
        }),
      ).toBe(2);
      expect(await models.Product.countDocuments({ sku: 'BOTH-1' })).toBe(1);
    });

    it('refuses rows of one SKU that disagree about its details', async () => {
      const csv = [
        'sku,name,name_ar,category,unit,country,price',
        'DIS-1,Name one,واحد,Staples,1 kg,LK,10.00',
        'DIS-1,Name two,اثنان,Staples,1 kg,QA,10.00',
      ].join('\n');
      const report = await run(csv, true);
      expect(report.rows[1]?.messages.join(' ')).toMatch(/differ/);
      expect(report.summary).toMatchObject({ create: 1, error: 1 });
    });

    it('updates a price and details of an existing product, keeps its stock, and records both', async () => {
      const csv = [
        'sku,name,name_ar,category,unit,country,price,stock',
        'RICE-5KG,Samba rice (new pack),أرز سامبا,Staples,5 kg,LK,1700.00,999',
      ].join('\n');

      const preview = await run(csv, false);
      expect(preview.rows[0]).toMatchObject({ action: 'update' });
      expect(preview.rows[0]?.messages.join(' ')).toMatch(
        /Stock is not changed/,
      );

      await run(csv, true);
      const rice = (await catalog.products('LK')).products.find(
        (p) => p.sku === 'RICE-5KG',
      );
      expect(rice).toMatchObject({
        name: 'Samba rice (new pack)',
        price: 170_000,
        inStock: 40,
      });
      const item = await models.MarketProduct.findOne({
        productId: (await models.Product.findOne({ sku: 'RICE-5KG' }))!._id,
        countryCode: 'LK',
      });
      expect(
        (
          await catalog.priceHistory(people.admin!, item!._id.toString())
        ).changes.map((c) => c.price),
      ).toEqual([170_000, 165_000]);
      expect((await run(csv, true)).summary).toMatchObject({
        update: 0,
        unchanged: 1,
      });
    });

    it('adds a second country to an existing product', async () => {
      const csv = [
        'sku,name,name_ar,category,unit,country,price,stock',
        'JAGGERY-500G,Kithul jaggery,سكر النخيل,Staples,500 g,QA,18.00,12',
      ].join('\n');
      const report = await run(csv, true);
      // The name in the file differs a little from the stored one only if so.
      expect(report.summary.error).toBe(0);
      expect(
        (await catalog.products('QA')).products.map((p) => p.sku),
      ).toContain('JAGGERY-500G');
    });

    it('refuses a file with the wrong columns', async () => {
      await expect(run('sku,name\nA-1,x', false)).rejects.toMatchObject({
        code: 'INVALID',
      });
      await expect(
        run(
          'sku,name,name_ar,category,unit,colour\nA-1,x,x,Staples,1,red',
          false,
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });
      await expect(run('', false)).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('is for the group admin only', async () => {
      for (const who of ['lk.ops', 'buyer', 'lk.driver']) {
        await expect(
          run(sample('products-sri-lanka.csv'), true, who),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
    });

    it('records each created product in the activity log', async () => {
      await run(sample('products-qatar.csv'), true);
      const entries = (await new AuditService(models).list(people.admin!))
        .entries;
      expect(
        entries.filter((e) => e.action === 'product.created'),
      ).toHaveLength(6);
    });
  });
});
