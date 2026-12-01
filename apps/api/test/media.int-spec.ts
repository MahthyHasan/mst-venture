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

// A valid 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

const newProduct = (sku: string, countries: ('LK' | 'QA')[] = ['LK']) => ({
  sku,
  name: 'Test jam',
  nameAr: 'مربى',
  category: 'Staples',
  unit: '300 g',
  markets: countries.map((countryCode) => ({
    countryCode,
    price: 45_000,
    stock: 12,
    isAvailable: true,
  })),
});

describe('products and photos over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_media');
    await seedDemo(uri, 'test', { keepSchema: true });
    const redis = new Redis(env.REDIS_URL);
    const used = await redis.keys('rl:*');
    if (used.length > 0) await redis.del(...used);
    redis.disconnect();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ ...env, MONGODB_URI: uri })],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();

    for (const who of ['admin', 'lk.ops', 'qa.ops', 'buyer']) {
      const response = await http()
        .post('/api/v1/auth/login')
        .send({
          identifier: `${who}@demo.test`,
          password: 'demo-password-123',
        })
        .expect(200);
      tokens[who] = response.body.tokens.accessToken;
    }
  });

  afterAll(async () => {
    await app?.close();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  async function create(who: string, sku: string, countries?: ('LK' | 'QA')[]) {
    const response = await http()
      .post('/api/v1/staff/products')
      .set(as(who))
      .send(newProduct(sku, countries))
      .expect(201);
    return response.body.items[0].productId as string;
  }

  const upload = (
    who: string,
    productId: string,
    file: Buffer,
    name = 'a.png',
  ) =>
    http()
      .post(`/api/v1/staff/products/${productId}/image`)
      .set(as(who))
      .attach('file', file, { filename: name });

  it('adds a product that only its own country sells', async () => {
    await create('lk.ops', 'JAM-300G');

    const lk = await http().get('/api/v1/markets/LK/products').expect(200);
    const qa = await http().get('/api/v1/markets/QA/products').expect(200);

    expect(lk.body.products.map((p: { sku: string }) => p.sku)).toContain(
      'JAM-300G',
    );
    expect(qa.body.products.map((p: { sku: string }) => p.sku)).not.toContain(
      'JAM-300G',
    );
  });

  it('refuses a duplicate SKU, a country you do not run, and customers', async () => {
    await http()
      .post('/api/v1/staff/products')
      .set(as('lk.ops'))
      .send(newProduct('JAM-300G'))
      .expect(409);
    await http()
      .post('/api/v1/staff/products')
      .set(as('lk.ops'))
      .send(newProduct('JAM-QA', ['QA']))
      .expect(403);
    await http()
      .post('/api/v1/staff/products')
      .set(as('buyer'))
      .send(newProduct('JAM-BUYER'))
      .expect(403);
    await http()
      .post('/api/v1/staff/products')
      .set(as('lk.ops'))
      .send({ ...newProduct('lower case!'), markets: [] })
      .expect(400);
  });

  it('stores a photo, serves it publicly and replaces it', async () => {
    const productId = await create('admin', 'JAM-PHOTO', ['LK', 'QA']);

    const first = await upload('admin', productId, PNG).expect(200);
    const path: string = first.body.items[0].imagePath;
    expect(path).toMatch(/^\/api\/v1\/media\/[0-9a-f]{32}\.png$/);

    const served = await http().get(path).buffer(true).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['cache-control']).toContain('immutable');
    expect(served.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(served.body, PNG)).toBe(0);

    const shop = await http().get('/api/v1/markets/LK/products').expect(200);
    expect(
      shop.body.products.find((p: { sku: string }) => p.sku === 'JAM-PHOTO')
        .imagePath,
    ).toBe(path);

    const second = await upload('admin', productId, JPEG, 'b.jpg').expect(200);
    expect(second.body.items[0].imagePath).toMatch(/\.jpg$/);
    await http().get(path).expect(404);
  });

  it('refuses files that are not photos, however they are named', async () => {
    const productId = await create('lk.ops', 'JAM-BAD');

    await upload(
      'lk.ops',
      productId,
      Buffer.from('<svg onload="x()"/>'),
      'x.png',
    ).expect(415);
    await upload(
      'lk.ops',
      productId,
      Buffer.from('MZ program'),
      'x.jpg',
    ).expect(415);
    await http()
      .post(`/api/v1/staff/products/${productId}/image`)
      .set(as('lk.ops'))
      .expect(400);
    await upload(
      'lk.ops',
      productId,
      Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]),
    ).expect(413);
  });

  it('limits who can change a photo', async () => {
    const qaOnly = await create('qa.ops', 'JAM-QA-ONLY', ['QA']);

    await upload('lk.ops', qaOnly, PNG).expect(404);
    await upload('buyer', qaOnly, PNG).expect(403);
    await http()
      .post(`/api/v1/staff/products/${qaOnly}/image`)
      .attach('file', PNG, { filename: 'a.png' })
      .expect(401);
  });

  it('lets only the group admin change shared details', async () => {
    const productId = await create('lk.ops', 'JAM-EDIT');

    await http()
      .post(`/api/v1/staff/products/${productId}`)
      .set(as('lk.ops'))
      .send({ name: 'Renamed' })
      .expect(403);
    const changed = await http()
      .post(`/api/v1/staff/products/${productId}`)
      .set(as('admin'))
      .send({ name: 'Renamed jam' })
      .expect(200);

    expect(changed.body.items[0].name).toBe('Renamed jam');
  });

  it('does not serve odd photo names', async () => {
    await http()
      .get('/api/v1/media/00000000000000000000000000000000.png')
      .expect(404);
    await http().get('/api/v1/media/..%2F..%2Fsecret').expect(400);
    await http().get('/api/v1/media/not-a-photo').expect(400);
  });
});
