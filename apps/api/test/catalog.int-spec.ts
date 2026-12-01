import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { apiEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import { connectDatabase, withDatabaseName } from '@mst/db';
import { seedDemo } from '@mst/domain';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';

const colombo = { lat: 6.9271, lng: 79.8612 };
const doha = { lat: 25.2854, lng: 51.531 };
const kandy = { lat: 7.2906, lng: 80.6337 };

const sample = (name: string) =>
  readFileSync(
    fileURLToPath(new URL(`../../../docs/samples/${name}`, import.meta.url)),
    'utf8',
  );

describe('catalog, search, zones, context and import over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  let redis: Redis;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_catalog_http');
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

    for (const who of ['admin', 'lk.ops', 'qa.ops', 'buyer']) {
      const response = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: `${who}@demo.test`, password: 'demo-password-123' })
        .expect(200);
      tokens[who] = response.body.tokens.accessToken;
    }
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  describe('categories and tax', () => {
    it('lists the categories of a country for visitors', async () => {
      const response = await http()
        .get('/api/v1/markets/LK/categories')
        .expect(200);
      const names = response.body.categories.map(
        (c: { name: string }) => c.name,
      );
      expect(names).toEqual([
        'Staples',
        'Dairy',
        'Fresh',
        'Drinks',
        'Household',
      ]);
      expect(response.body.categories[0].productCount).toBeGreaterThan(0);
    });

    it('lets only the group admin change categories, brands and tax', async () => {
      const body = { slug: 'bakery', name: 'Bakery' };
      await http()
        .post('/api/v1/staff/catalog/categories')
        .send(body)
        .expect(401);
      for (const who of ['buyer', 'lk.ops']) {
        await http()
          .post('/api/v1/staff/catalog/categories')
          .set(as(who))
          .send(body)
          .expect(403);
      }
      await http()
        .post('/api/v1/staff/catalog/categories')
        .set(as('admin'))
        .send(body)
        .expect(201);
      await http()
        .post('/api/v1/staff/catalog/categories')
        .set(as('admin'))
        .send(body)
        .expect(409);
      // A country admin can read them, to fill in the product form.
      const taxonomy = await http()
        .get('/api/v1/staff/catalog/taxonomy')
        .set(as('lk.ops'))
        .expect(200);
      expect(
        taxonomy.body.categories.map((c: { name: string }) => c.name),
      ).toContain('Bakery');
      await http()
        .get('/api/v1/staff/catalog/taxonomy')
        .set(as('buyer'))
        .expect(403);
    });

    it('puts tax in a quote once a rate is set', async () => {
      const taxonomy = await http()
        .get('/api/v1/staff/catalog/taxonomy')
        .set(as('admin'))
        .expect(200);
      const standard = taxonomy.body.taxCategories.find(
        (t: { code: string }) => t.code === 'standard',
      );
      await http()
        .post('/api/v1/staff/catalog/tax-rates')
        .set(as('admin'))
        .send({
          taxCategoryId: standard.id,
          countryCode: 'QA',
          rateBps: 500,
          mode: 'exclusive',
        })
        .expect(200);

      const products = await http()
        .get('/api/v1/markets/QA/products')
        .expect(200);
      const milk = products.body.products.find(
        (p: { sku: string }) => p.sku === 'MILK-1L',
      );
      const quote = await http()
        .post('/api/v1/markets/QA/quote')
        .send({
          areaCode: 'doha',
          items: [{ productId: milk.id, quantity: 2 }],
        })
        .expect(200);
      expect(quote.body.totals.tax).toBe(Math.round(milk.price * 2 * 0.05));
      expect(quote.body.totals.grandTotal).toBe(
        quote.body.totals.subtotal +
          quote.body.totals.tax +
          quote.body.totals.deliveryFee,
      );
    });

    it('lists price history for the country that owns the product, and translations', async () => {
      const stock = await http()
        .get('/api/v1/staff/stock')
        .set(as('lk.ops'))
        .expect(200);
      const item = stock.body.items[0];
      const history = await http()
        .get(`/api/v1/staff/stock/${item.id}/prices`)
        .set(as('lk.ops'))
        .expect(200);
      expect(history.body.changes[0]).toMatchObject({
        reason: 'opening price',
        currency: 'LKR',
      });
      await http()
        .get(`/api/v1/staff/stock/${item.id}/prices`)
        .set(as('qa.ops'))
        .expect(404);
      await http()
        .get('/api/v1/staff/translations')
        .set(as('buyer'))
        .expect(403);
      const missing = await http()
        .get('/api/v1/staff/translations')
        .set(as('admin'))
        .expect(200);
      expect(Array.isArray(missing.body.items)).toBe(true);
    });
  });

  describe('search', () => {
    it('searches one country, in either language, with the query string', async () => {
      const english = await http()
        .get('/api/v1/markets/LK/search?q=rice')
        .expect(200);
      expect(english.body.products.map((p: { sku: string }) => p.sku)).toEqual([
        'RICE-5KG',
      ]);
      const arabic = await http()
        .get(`/api/v1/markets/LK/search?q=${encodeURIComponent('أرز')}`)
        .expect(200);
      expect(arabic.body.total).toBe(1);
      expect(
        (await http().get('/api/v1/markets/LK/search?q=dates').expect(200)).body
          .total,
      ).toBe(0);
      expect(
        (await http().get('/api/v1/markets/QA/search?q=dates').expect(200)).body
          .total,
      ).toBe(1);
    });

    it('pages and sorts, and refuses bad or unknown query values', async () => {
      const page = await http()
        .get('/api/v1/markets/LK/search?pageSize=3&page=2&sort=price-asc')
        .expect(200);
      expect(page.body).toMatchObject({ page: 2, pageSize: 3 });
      expect(page.body.products).toHaveLength(3);
      await http().get('/api/v1/markets/LK/search?pageSize=500').expect(400);
      await http().get('/api/v1/markets/LK/search?minPrice=abc').expect(400);
      await http().get('/api/v1/markets/LK/search?country=QA').expect(400);
    });
  });

  describe('places, context and slots', () => {
    it('searches places of one country only', async () => {
      const lk = await http()
        .get('/api/v1/markets/LK/places?q=colombo')
        .expect(200);
      expect(lk.body.places[0]).toMatchObject({ label: 'Colombo' });
      expect(
        (await http().get('/api/v1/markets/QA/places?q=colombo').expect(200))
          .body.places,
      ).toEqual([]);
      await http().get('/api/v1/markets/LK/places?q=x&extra=1').expect(400);
    });

    it('resolves a destination from the location, never from what the caller claims', async () => {
      const lk = await http()
        .post('/api/v1/context')
        .send({ location: colombo })
        .expect(200);
      expect(lk.body).toMatchObject({
        serviceable: true,
        countryCode: 'LK',
        currency: 'LKR',
        zone: { code: 'colombo' },
        warehouse: { name: 'Colombo warehouse' },
      });
      expect(
        (
          await http()
            .post('/api/v1/context')
            .send({ location: kandy })
            .expect(200)
        ).body,
      ).toEqual({ serviceable: false });
      // A forged country, or a currency the caller chose, is refused.
      await http()
        .post('/api/v1/context')
        .send({ location: colombo, countryCode: 'QA' })
        .expect(422);
      await http()
        .post('/api/v1/context')
        .send({ location: colombo, currency: 'QAR' })
        .expect(400);
      await http().post('/api/v1/context').send({}).expect(400);
    });

    it('lists open slots for a location, and refuses one outside every zone', async () => {
      const slots = await http()
        .post('/api/v1/markets/LK/slots')
        .send({ location: colombo })
        .expect(200);
      expect(slots.body.timeZone).toBe('Asia/Colombo');
      expect(slots.body.slots.length).toBeGreaterThan(0);
      await http()
        .post('/api/v1/markets/LK/slots')
        .send({ location: kandy })
        .expect(422);
      await http()
        .post('/api/v1/markets/LK/slots')
        .send({ location: doha })
        .expect(422);
    });

    it('prices delivery by zone when a location is sent, and refuses one outside', async () => {
      const products = await http()
        .get('/api/v1/markets/LK/products')
        .expect(200);
      const rice = products.body.products.find(
        (p: { sku: string }) => p.sku === 'RICE-5KG',
      );
      const items = [{ productId: rice.id, quantity: 1 }];
      const quote = await http()
        .post('/api/v1/markets/LK/quote')
        .send({ areaCode: 'colombo', items, location: colombo })
        .expect(200);
      expect(quote.body.totals.deliveryFee).toBe(35_000);
      await http()
        .post('/api/v1/markets/LK/quote')
        .send({ areaCode: 'colombo', items, location: doha })
        .expect(422);
    });
  });

  describe('zones', () => {
    const outline = [
      [80.5, 7.2],
      [80.75, 7.2],
      [80.75, 7.4],
      [80.5, 7.4],
      [80.5, 7.2],
    ];
    const zone = {
      countryCode: 'LK',
      code: 'kandy',
      name: 'Kandy city',
      polygon: { type: 'Polygon', coordinates: [outline] },
      feeRule: { baseFee: 60_000 },
    };

    it('lets a country admin add a zone, and then deliveries there work', async () => {
      await http().post('/api/v1/staff/zones').send(zone).expect(401);
      await http()
        .post('/api/v1/staff/zones')
        .set(as('buyer'))
        .send(zone)
        .expect(403);
      const created = await http()
        .post('/api/v1/staff/zones')
        .set(as('lk.ops'))
        .send(zone)
        .expect(201);
      expect(created.body.code).toBe('kandy');
      expect(
        (
          await http()
            .post('/api/v1/context')
            .send({ location: kandy })
            .expect(200)
        ).body.zone.code,
      ).toBe('kandy');
    });

    it('keeps each country to its own zones', async () => {
      await http()
        .post('/api/v1/staff/zones')
        .set(as('qa.ops'))
        .send({ ...zone, code: 'wrong-country' })
        .expect(403);
      const lk = await http()
        .get('/api/v1/staff/zones')
        .set(as('lk.ops'))
        .expect(200);
      const qa = await http()
        .get('/api/v1/staff/zones')
        .set(as('qa.ops'))
        .expect(200);
      expect(
        lk.body.zones.every(
          (z: { countryCode: string }) => z.countryCode === 'LK',
        ),
      ).toBe(true);
      expect(
        qa.body.zones.every(
          (z: { countryCode: string }) => z.countryCode === 'QA',
        ),
      ).toBe(true);
      await http()
        .post(`/api/v1/staff/zones/${qa.body.zones[0].id}`)
        .set(as('lk.ops'))
        .send({ name: 'Hijacked' })
        .expect(404);
    });

    it('refuses an outline outside the country and one that does not close', async () => {
      await http()
        .post('/api/v1/staff/zones')
        .set(as('lk.ops'))
        .send({
          ...zone,
          code: 'at-sea',
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [70, 1],
                [71, 1],
                [71, 2],
                [70, 1],
              ],
            ],
          },
        })
        .expect(400);
      await http()
        .post('/api/v1/staff/zones')
        .set(as('lk.ops'))
        .send({
          ...zone,
          code: 'open',
          polygon: { type: 'Polygon', coordinates: [outline.slice(0, 4)] },
        })
        .expect(400);
    });
  });

  describe('addresses with locations', () => {
    const address = {
      label: 'Home',
      recipientName: 'Amma',
      recipientPhone: '+94771234567',
      countryCode: 'LK',
      areaCode: 'colombo',
      line: '12 Temple Road',
      coordinates: colombo,
    };

    it('needs a location, and keeps it', async () => {
      const { coordinates: _none, ...without } = address;
      await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send(without)
        .expect(400);
      const saved = await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send(address)
        .expect(201);
      expect(saved.body.coordinates).toEqual(colombo);
    });

    it('checks the format of each country', async () => {
      await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send({ ...address, postalCode: '12' })
        .expect(400);
      await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send({
          ...address,
          countryCode: 'QA',
          areaCode: 'doha',
          coordinates: doha,
        })
        .expect(400);
      await http()
        .post('/api/v1/addresses')
        .set(as('buyer'))
        .send({
          ...address,
          countryCode: 'QA',
          areaCode: 'doha',
          coordinates: doha,
          zone: '56',
          building: '12',
        })
        .expect(201);
    });
  });

  describe('import', () => {
    const run = (who: string, csv: string, apply: boolean) =>
      http()
        .post('/api/v1/staff/catalog/import')
        .set(as(who))
        .send({ csv, apply });

    it('previews, imports and repeats safely, for the group admin only', async () => {
      const csv = sample('products-qatar.csv');
      await run('lk.ops', csv, false).expect(403);
      await run('buyer', csv, false).expect(403);

      const preview = await run('admin', csv, false).expect(200);
      expect(preview.body).toMatchObject({
        applied: false,
        summary: { create: 6, error: 0 },
      });
      expect(
        (await http().get('/api/v1/markets/QA/search?q=basmati').expect(200))
          .body.total,
      ).toBe(0);

      await run('admin', csv, true).expect(200);
      expect(
        (await http().get('/api/v1/markets/QA/search?q=basmati').expect(200))
          .body.total,
      ).toBe(1);
      const again = await run('admin', csv, true).expect(200);
      expect(again.body.summary).toMatchObject({ create: 0, unchanged: 6 });
    });

    it('refuses a file with unknown columns, and an empty one', async () => {
      await run('admin', 'sku,colour\nA,red', false).expect(422);
      await http()
        .post('/api/v1/staff/catalog/import')
        .set(as('admin'))
        .send({ csv: '', apply: false })
        .expect(400);
    });
  });

  describe('selling a product in one more country', () => {
    it('adds the offer once, in a country the admin can sell in', async () => {
      const stock = await http()
        .get('/api/v1/staff/stock')
        .set(as('admin'))
        .expect(200);
      const lkOnly = stock.body.items.find(
        (i: { sku: string }) => i.sku === 'JAGGERY-500G',
      );
      await http()
        .post(`/api/v1/staff/products/${lkOnly.productId}/markets`)
        .set(as('lk.ops'))
        .send({ countryCode: 'QA', price: 1800, stock: 5, isAvailable: true })
        .expect(403);
      await http()
        .post(`/api/v1/staff/products/${lkOnly.productId}/markets`)
        .set(as('admin'))
        .send({ countryCode: 'QA', price: 1800, stock: 5, isAvailable: true })
        .expect(200);
      await http()
        .post(`/api/v1/staff/products/${lkOnly.productId}/markets`)
        .set(as('admin'))
        .send({ countryCode: 'QA', price: 1800, stock: 5, isAvailable: true })
        .expect(409);
    });
  });
});
