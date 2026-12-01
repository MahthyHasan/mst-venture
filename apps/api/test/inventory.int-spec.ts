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

describe('stock, transfers, purchasing and alerts over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  let redis: Redis;
  let warehouseId: string;
  let secondId: string;
  let riceId: string;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_inventory_http');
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

    for (const who of [
      'admin',
      'lk.ops',
      'qa.ops',
      'lk.warehouse',
      'buyer',
      'lk.driver',
    ]) {
      const response = await http()
        .post('/api/v1/auth/login')
        .send({ identifier: `${who}@demo.test`, password: 'demo-password-123' })
        .expect(200);
      tokens[who] = response.body.tokens.accessToken;
    }

    const connection = await connectDatabase(uri);
    const models = getModels(connection);
    const warehouse = (await models.Warehouse.findOne({ countryCode: 'LK' }))!;
    warehouseId = String(warehouse._id);
    const [second] = await models.Warehouse.create([
      {
        organizationId: warehouse.organizationId,
        countryCode: 'LK',
        code: 'kandy-warehouse',
        name: 'Kandy warehouse',
        isEnabled: true,
      },
    ]);
    secondId = String(second!._id);
    riceId = String((await models.Product.findOne({ sku: 'RICE-5KG' }))!._id);
    await connection.close();
  });

  afterAll(async () => {
    await app?.close();
    redis?.disconnect();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  it('shows warehouse staff the stock of their warehouse, by batch', async () => {
    const stock = await http()
      .get('/api/v1/staff/inventory/stock')
      .set(as('lk.warehouse'))
      .expect(200);
    expect(stock.body.batches.length).toBeGreaterThan(0);
    expect(
      stock.body.batches.every(
        (b: { countryCode: string }) => b.countryCode === 'LK',
      ),
    ).toBe(true);
    const qa = await http()
      .get('/api/v1/staff/inventory/stock')
      .set(as('qa.ops'))
      .expect(200);
    expect(
      qa.body.batches.every(
        (b: { countryCode: string }) => b.countryCode === 'QA',
      ),
    ).toBe(true);
  });

  describe('corrections', () => {
    it('are asked for by warehouse staff and decided by someone else', async () => {
      const asked = await http()
        .post('/api/v1/staff/inventory/adjustments')
        .set(as('lk.warehouse'))
        .send({
          warehouseId,
          productId: riceId,
          quantityChange: -2,
          reason: 'Two bags were damaged',
        })
        .expect(201);
      expect(asked.body.status).toBe('pending');

      await http()
        .post(`/api/v1/staff/inventory/adjustments/${asked.body.id}/approve`)
        .set(as('lk.warehouse'))
        .send({})
        .expect(403);
      const approved = await http()
        .post(`/api/v1/staff/inventory/adjustments/${asked.body.id}/approve`)
        .set(as('lk.ops'))
        .send({ note: 'Seen it' })
        .expect(200);
      expect(approved.body).toMatchObject({
        status: 'approved',
        decisionNote: 'Seen it',
      });
      await http()
        .post(`/api/v1/staff/inventory/adjustments/${asked.body.id}/reject`)
        .set(as('lk.ops'))
        .send({})
        .expect(409);
    });

    it('refuse a zero change, unknown fields and the other country', async () => {
      const body = {
        warehouseId,
        productId: riceId,
        quantityChange: 0,
        reason: 'Nothing changed',
      };
      await http()
        .post('/api/v1/staff/inventory/adjustments')
        .set(as('lk.warehouse'))
        .send(body)
        .expect(400);
      await http()
        .post('/api/v1/staff/inventory/adjustments')
        .set(as('lk.warehouse'))
        .send({ ...body, quantityChange: 1, status: 'approved' })
        .expect(400);
      await http()
        .post('/api/v1/staff/inventory/adjustments')
        .set(as('qa.ops'))
        .send({ ...body, quantityChange: 1 })
        .expect(404);
    });
  });

  describe('transfers', () => {
    it('send stock on its way, then receive it', async () => {
      const sent = await http()
        .post('/api/v1/staff/inventory/transfers')
        .set(as('lk.warehouse'))
        .send({
          fromWarehouseId: warehouseId,
          toWarehouseId: secondId,
          lines: [{ productId: riceId, quantity: 5 }],
        })
        .expect(201);
      expect(sent.body).toMatchObject({
        status: 'in_transit',
        toName: 'Kandy warehouse',
      });

      const received = await http()
        .post(`/api/v1/staff/inventory/transfers/${sent.body.id}/receive`)
        .set(as('lk.warehouse'))
        .expect(200);
      expect(received.body.status).toBe('received');
      await http()
        .post(`/api/v1/staff/inventory/transfers/${sent.body.id}/cancel`)
        .set(as('lk.warehouse'))
        .expect(409);
      const list = await http()
        .get('/api/v1/staff/inventory/transfers')
        .set(as('lk.ops'))
        .expect(200);
      expect(list.body.transfers).toHaveLength(1);
    });

    it('stay inside one country', async () => {
      await http()
        .post('/api/v1/staff/inventory/transfers')
        .set(as('qa.ops'))
        .send({
          fromWarehouseId: warehouseId,
          toWarehouseId: secondId,
          lines: [{ productId: riceId, quantity: 1 }],
        })
        .expect(404);
      const list = await http()
        .get('/api/v1/staff/inventory/transfers')
        .set(as('qa.ops'))
        .expect(200);
      expect(list.body.transfers).toEqual([]);
    });
  });

  describe('purchasing', () => {
    it('goes from supplier to purchase order to goods received', async () => {
      const supplier = await http()
        .post('/api/v1/staff/procurement/suppliers')
        .set(as('lk.ops'))
        .send({ countryCode: 'LK', code: 'ceylon-mills', name: 'Ceylon Mills' })
        .expect(201);
      await http()
        .post('/api/v1/staff/procurement/suppliers')
        .set(as('lk.warehouse'))
        .send({ countryCode: 'LK', code: 'nope', name: 'Not allowed' })
        .expect(403);

      const order = await http()
        .post('/api/v1/staff/procurement/orders')
        .set(as('lk.ops'))
        .send({
          supplierId: supplier.body.id,
          warehouseId,
          lines: [{ productId: riceId, quantity: 50, unitCost: 140_000 }],
        })
        .expect(201);
      expect(order.body).toMatchObject({ status: 'draft', currency: 'LKR' });

      // Not yet approved: nothing can be received.
      const line = {
        lines: [
          {
            productId: riceId,
            accepted: 40,
            rejected: 5,
            batchNumber: 'mill-7',
            rejectReason: 'Torn bags',
          },
        ],
      };
      await http()
        .post(`/api/v1/staff/procurement/orders/${order.body.id}/receipts`)
        .set(as('lk.warehouse'))
        .send(line)
        .expect(409);
      await http()
        .post(`/api/v1/staff/procurement/orders/${order.body.id}/approve`)
        .set(as('lk.ops'))
        .expect(403);
      await http()
        .post(`/api/v1/staff/procurement/orders/${order.body.id}/approve`)
        .set(as('admin'))
        .expect(200);

      const receipt = await http()
        .post(`/api/v1/staff/procurement/orders/${order.body.id}/receipts`)
        .set(as('lk.warehouse'))
        .send(line)
        .expect(201);
      // The batch number is written in capitals.
      expect(receipt.body.lines[0]).toMatchObject({
        accepted: 40,
        rejected: 5,
        batchNumber: 'MILL-7',
      });
      const stock = await http()
        .get('/api/v1/staff/inventory/stock')
        .set(as('lk.ops'))
        .expect(200);
      expect(
        stock.body.batches.find(
          (b: { batchNumber: string }) => b.batchNumber === 'MILL-7',
        ),
      ).toMatchObject({ quantity: 40 });

      const receipts = await http()
        .get(`/api/v1/staff/procurement/orders/${order.body.id}/receipts`)
        .set(as('lk.ops'))
        .expect(200);
      expect(receipts.body.receipts).toHaveLength(1);
      await http()
        .post(`/api/v1/staff/procurement/orders/${order.body.id}/receipts`)
        .set(as('lk.warehouse'))
        .send({
          lines: [
            {
              productId: riceId,
              accepted: 100,
              rejected: 0,
              batchNumber: 'MILL-8',
            },
          ],
        })
        .expect(422);
      await http()
        .post(`/api/v1/staff/procurement/orders/${order.body.id}/cancel`)
        .set(as('lk.ops'))
        .expect(409);
    });

    it('asks for the batch of accepted units and a reason for rejected ones', async () => {
      await http()
        .post(`/api/v1/staff/procurement/orders/${'a'.repeat(24)}/receipts`)
        .set(as('lk.warehouse'))
        .send({ lines: [{ productId: riceId, accepted: 5, rejected: 0 }] })
        .expect(400);
      await http()
        .post(`/api/v1/staff/procurement/orders/${'a'.repeat(24)}/receipts`)
        .set(as('lk.warehouse'))
        .send({
          lines: [
            { productId: riceId, accepted: 0, rejected: 5, batchNumber: 'X-1' },
          ],
        })
        .expect(400);
    });

    it('keeps the orders of a country to that country', async () => {
      const lk = await http()
        .get('/api/v1/staff/procurement/orders')
        .set(as('lk.ops'))
        .expect(200);
      expect(lk.body.orders.length).toBeGreaterThan(0);
      const qa = await http()
        .get('/api/v1/staff/procurement/orders')
        .set(as('qa.ops'))
        .expect(200);
      expect(qa.body.orders).toEqual([]);
    });
  });

  describe('alerts, background work and the books', () => {
    it('lists open alerts, and refuses customers', async () => {
      const alerts = await http()
        .get('/api/v1/staff/inventory/alerts')
        .set(as('lk.ops'))
        .expect(200);
      expect(Array.isArray(alerts.body.alerts)).toBe(true);
      await http()
        .get('/api/v1/staff/inventory/alerts')
        .set(as('buyer'))
        .expect(403);
    });

    it('shows failed work to admins, with a way to retry, and nobody else', async () => {
      const list = await http()
        .get('/api/v1/staff/inventory/outbox?status=done')
        .set(as('admin'))
        .expect(200);
      expect(Array.isArray(list.body.events)).toBe(true);
      await http()
        .get('/api/v1/staff/inventory/outbox')
        .set(as('lk.warehouse'))
        .expect(403);
      await http()
        .get('/api/v1/staff/inventory/outbox?status=bogus')
        .set(as('admin'))
        .expect(400);
      await http()
        .post(`/api/v1/staff/inventory/outbox/${'a'.repeat(24)}/retry`)
        .set(as('admin'))
        .expect(404);
    });

    it('checks that the books balance, for admins only', async () => {
      const books = await http()
        .get('/api/v1/staff/inventory/reconciliation')
        .set(as('admin'))
        .expect(200);
      expect(books.body.mismatches).toEqual([]);
      expect(books.body.batches).toBeGreaterThan(0);
      await http()
        .get('/api/v1/staff/inventory/reconciliation')
        .set(as('lk.warehouse'))
        .expect(403);
    });

    it('is closed to drivers and visitors', async () => {
      await http()
        .get('/api/v1/staff/inventory/stock')
        .set(as('lk.driver'))
        .expect(403);
      await http().get('/api/v1/staff/inventory/stock').expect(401);
    });
  });
});
