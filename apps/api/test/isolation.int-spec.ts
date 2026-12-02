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

const REFUSED = [403, 404];

/**
 * Staff of one country must never read or change the other's records, and
 * people without a staff role must never reach staff routes (P1-11). Add every
 * new staff route to the tables below.
 */
describe('country and role isolation over HTTP', () => {
  let app: INestApplication<App>;
  let uri: string;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  let qaOrderId: string;
  let qaOrderNumber: string;
  let qaStockId: string;
  let qaProductId: string;
  let lkDriverId: string;
  let lkOrderId: string;

  async function order(country: 'LK' | 'QA', phone: string) {
    const products = await http()
      .get(`/api/v1/markets/${country}/products`)
      .expect(200);
    const product = products.body.products.find(
      (p: { inStock: number }) => p.inStock > 5,
    );
    const areas = await http()
      .get(`/api/v1/markets/${country}/areas`)
      .expect(200);
    const areaCode = areas.body.areas[0].code as string;
    const items = [{ productId: product.id, quantity: 1 }];
    const quote = await http()
      .post(`/api/v1/markets/${country}/quote`)
      .send({ areaCode, items })
      .expect(200);
    const placed = await http()
      .post('/api/v1/orders')
      .set(as('buyer'))
      .send({
        countryCode: country,
        areaCode,
        items,
        recipient: { name: 'Recipient', phone },
        addressLine: '1 Test Street',
        paymentMethod: 'cash_on_delivery',
        expectedTotal: quote.body.totals.grandTotal,
        idempotencyKey: crypto.randomUUID(),
      })
      .expect(201);
    return placed.body as { id: string; orderNumber: string };
  }

  beforeAll(async () => {
    loadRootEnv();
    const env = parseEnv(apiEnvSchema, { ...process.env, LOG_LEVEL: 'silent' });
    uri = withDatabaseName(env.MONGODB_URI, 'mstventure_test_isolation');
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

    for (const who of [
      'buyer',
      'admin',
      'lk.ops',
      'qa.ops',
      'lk.driver',
      'qa.driver',
    ]) {
      const response = await http()
        .post('/api/v1/auth/login')
        .send({
          identifier: `${who}@demo.test`,
          password: 'demo-password-123',
        })
        .expect(200);
      tokens[who] = response.body.tokens.accessToken;
    }

    const qa = await order('QA', '+97455123456');
    qaOrderId = qa.id;
    qaOrderNumber = qa.orderNumber;
    lkOrderId = (await order('LK', '+94771234567')).id;

    const qaStock = await http()
      .get('/api/v1/staff/stock')
      .set(as('qa.ops'))
      .expect(200);
    qaStockId = qaStock.body.items[0].id;
    qaProductId = qaStock.body.items[0].productId;
    const drivers = await http()
      .get('/api/v1/staff/drivers')
      .set(as('lk.ops'))
      .expect(200);
    lkDriverId = drivers.body.drivers[0].id;
  });

  afterAll(async () => {
    await app?.close();
    const connection = await connectDatabase(uri);
    await connection.dropDatabase();
    await connection.close();
  });

  describe('a customer or signed-out visitor on staff routes', () => {
    const ANY = 'a'.repeat(24);
    // Well-formed requests, so only the permission check can refuse them.
    const staffRoutes: [string, string, object][] = [
      ['get', '/api/v1/staff/orders', {}],
      ['get', '/api/v1/staff/stock', {}],
      ['get', '/api/v1/staff/drivers', {}],
      ['get', '/api/v1/staff/audit', {}],
      ['get', '/api/v1/staff/messages', {}],
      ['post', `/api/v1/staff/orders/${ANY}/advance`, { to: 'picking' }],
      ['post', `/api/v1/staff/orders/${ANY}/assign`, { driverId: ANY }],
      ['post', `/api/v1/staff/orders/${ANY}/redispatch`, {}],
      ['post', `/api/v1/staff/stock/${ANY}`, { price: 100 }],
      [
        'post',
        '/api/v1/staff/products',
        {
          sku: 'ISO-0',
          name: 'Nope',
          nameAr: 'لا',
          category: 'Staples',
          unit: '1 kg',
          markets: [
            { countryCode: 'LK', price: 1000, stock: 1, isAvailable: true },
          ],
        },
      ],
      ['post', `/api/v1/staff/products/${ANY}`, { name: 'Nope' }],
      ['get', '/api/v1/staff/team', {}],
      [
        'post',
        '/api/v1/staff/team/invitations',
        {
          name: 'Nope',
          email: 'nope@example.com',
          role: 'driver',
          countryCode: 'LK',
        },
      ],
      ['post', `/api/v1/staff/team/invitations/${ANY}/revoke`, {}],
      ['post', `/api/v1/staff/team/members/${ANY}/suspend`, {}],
      ['post', `/api/v1/staff/team/members/${ANY}/activate`, {}],
      [
        'post',
        `/api/v1/staff/team/members/${ANY}/roles`,
        { roles: [{ role: 'driver', countryCode: 'LK' }] },
      ],
      ['get', '/api/v1/staff/setup', {}],
      ['post', '/api/v1/staff/setup/organization', { name: 'Nope' }],
      ['post', '/api/v1/staff/setup/markets/LK', { isEnabled: false }],
      [
        'post',
        '/api/v1/staff/setup/branches',
        { countryCode: 'LK', code: 'nope-main', name: 'Nope' },
      ],
      ['post', `/api/v1/staff/setup/branches/${ANY}`, { name: 'Nope' }],
      [
        'post',
        '/api/v1/staff/setup/warehouses',
        { countryCode: 'LK', code: 'nope-wh', name: 'Nope' },
      ],
      ['post', `/api/v1/staff/setup/warehouses/${ANY}`, { name: 'Nope' }],
      ['get', '/api/v1/staff/zones', {}],
      [
        'post',
        '/api/v1/staff/zones',
        {
          countryCode: 'LK',
          code: 'nope',
          name: 'Nope',
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [79.8, 6.8],
                [79.9, 6.8],
                [79.9, 6.9],
                [79.8, 6.8],
              ],
            ],
          },
          feeRule: { baseFee: 100 },
        },
      ],
      ['post', `/api/v1/staff/zones/${ANY}`, { name: 'Nope' }],
      ['get', '/api/v1/staff/catalog/taxonomy', {}],
      [
        'post',
        '/api/v1/staff/catalog/categories',
        { slug: 'nope', name: 'Nope' },
      ],
      ['post', `/api/v1/staff/catalog/categories/${ANY}`, { name: 'Nope' }],
      ['post', '/api/v1/staff/catalog/brands', { slug: 'nope', name: 'Nope' }],
      ['post', `/api/v1/staff/catalog/brands/${ANY}`, { name: 'Nope' }],
      [
        'post',
        '/api/v1/staff/catalog/tax-categories',
        { code: 'nope', name: 'Nope' },
      ],
      [
        'post',
        '/api/v1/staff/catalog/tax-rates',
        {
          taxCategoryId: ANY,
          countryCode: 'LK',
          rateBps: 0,
          mode: 'inclusive',
        },
      ],
      [
        'post',
        '/api/v1/staff/catalog/import',
        { csv: 'sku,name,name_ar,category,unit', apply: false },
      ],
      [
        'post',
        `/api/v1/staff/products/${ANY}/markets`,
        { countryCode: 'LK', price: 100, stock: 1, isAvailable: true },
      ],
      ['get', `/api/v1/staff/stock/${ANY}/prices`, {}],
      ['get', '/api/v1/staff/translations', {}],
      ['get', '/api/v1/staff/inventory/stock', {}],
      ['get', '/api/v1/staff/inventory/adjustments', {}],
      [
        'post',
        '/api/v1/staff/inventory/adjustments',
        {
          warehouseId: ANY,
          productId: ANY,
          quantityChange: 1,
          reason: 'Nope nope',
        },
      ],
      ['post', `/api/v1/staff/inventory/adjustments/${ANY}/approve`, {}],
      ['post', `/api/v1/staff/inventory/adjustments/${ANY}/reject`, {}],
      ['get', '/api/v1/staff/inventory/transfers', {}],
      [
        'post',
        '/api/v1/staff/inventory/transfers',
        {
          fromWarehouseId: ANY,
          toWarehouseId: 'b'.repeat(24),
          lines: [{ productId: ANY, quantity: 1 }],
        },
      ],
      ['post', `/api/v1/staff/inventory/transfers/${ANY}/receive`, {}],
      ['post', `/api/v1/staff/inventory/transfers/${ANY}/cancel`, {}],
      ['get', '/api/v1/staff/inventory/alerts', {}],
      ['get', '/api/v1/staff/inventory/outbox', {}],
      ['post', `/api/v1/staff/inventory/outbox/${ANY}/retry`, {}],
      ['get', '/api/v1/staff/inventory/reconciliation', {}],
      ['get', '/api/v1/staff/procurement/suppliers', {}],
      [
        'post',
        '/api/v1/staff/procurement/suppliers',
        { countryCode: 'LK', code: 'nope', name: 'Nope' },
      ],
      ['post', `/api/v1/staff/procurement/suppliers/${ANY}`, { name: 'Nope' }],
      ['get', '/api/v1/staff/procurement/orders', {}],
      [
        'post',
        '/api/v1/staff/procurement/orders',
        {
          supplierId: ANY,
          warehouseId: ANY,
          lines: [{ productId: ANY, quantity: 1, unitCost: 100 }],
        },
      ],
      ['post', `/api/v1/staff/procurement/orders/${ANY}/approve`, {}],
      ['post', `/api/v1/staff/procurement/orders/${ANY}/cancel`, {}],
      [
        'post',
        `/api/v1/staff/procurement/orders/${ANY}/receipts`,
        {
          lines: [
            { productId: ANY, accepted: 1, rejected: 0, batchNumber: 'X-1' },
          ],
        },
      ],
      ['get', `/api/v1/staff/procurement/orders/${ANY}/receipts`, {}],
      ['get', '/api/v1/staff/fulfilment', {}],
      ['get', `/api/v1/staff/fulfilment/${ANY}`, {}],
      ['post', `/api/v1/staff/fulfilment/${ANY}/claim`, {}],
      ['post', `/api/v1/staff/fulfilment/${ANY}/assign`, { userId: ANY }],
      ['post', `/api/v1/staff/fulfilment/${ANY}/pick`, { code: 'RICE-5KG' }],
      [
        'post',
        `/api/v1/staff/fulfilment/${ANY}/short`,
        { productId: ANY, pickedQuantity: 0, reason: 'Nope nope' },
      ],
      [
        'post',
        `/api/v1/staff/fulfilment/${ANY}/weight`,
        { productId: ANY, grams: 100 },
      ],
      [
        'post',
        `/api/v1/staff/fulfilment/${ANY}/substitute`,
        { productId: ANY, substituteProductId: 'b'.repeat(24), quantity: 1 },
      ],
      ['post', `/api/v1/staff/fulfilment/${ANY}/pack`, { parcels: 1 }],
      ['get', `/api/v1/staff/fulfilment/${ANY}/label`, {}],
      ['get', '/api/v1/staff/payments', {}],
      ['get', `/api/v1/staff/payments/${ANY}/proof`, {}],
      ['post', `/api/v1/staff/payments/${ANY}/verify`, {}],
      ['post', `/api/v1/staff/payments/${ANY}/reject`, { note: 'Nope nope' }],
      ['get', '/api/v1/staff/payments/reconciliation', {}],
      ['post', '/api/v1/staff/payments/reconciliation', { countryCode: 'LK' }],
      ['get', '/api/v1/staff/refunds', {}],
      [
        'post',
        `/api/v1/staff/orders/${ANY}/refunds`,
        { amount: 100, reason: 'Nope nope' },
      ],
      ['post', `/api/v1/staff/refunds/${ANY}/approve`, {}],
      ['post', `/api/v1/staff/refunds/${ANY}/reject`, {}],
      [
        'post',
        '/api/v1/staff/setup/markets/LK',
        { payment: { codEnabled: false } },
      ],
      ['get', '/api/v1/staff/coupons', {}],
      [
        'post',
        '/api/v1/staff/coupons',
        { countryCode: 'LK', code: 'NOPE10', kind: 'percent', value: 1000 },
      ],
      ['post', `/api/v1/staff/coupons/${ANY}`, { isActive: false }],
      ['get', '/api/v1/driver/jobs', {}],
      ['get', '/api/v1/staff/delivery/board', {}],
      [
        'post',
        '/api/v1/staff/delivery/vehicles',
        { countryCode: 'LK', plate: 'NOPE 1', kind: 'bike' },
      ],
      ['post', `/api/v1/staff/delivery/vehicles/${ANY}`, { status: 'retired' }],
      [
        'post',
        `/api/v1/staff/delivery/drivers/${ANY}/profile`,
        { countryCode: 'LK', phone: '+94771110000' },
      ],
      [
        'post',
        '/api/v1/staff/delivery/shifts',
        {
          driverUserId: ANY,
          countryCode: 'LK',
          startsAt: '2031-01-01T08:00:00.000Z',
          endsAt: '2031-01-01T16:00:00.000Z',
        },
      ],
      ['post', `/api/v1/staff/delivery/shifts/${ANY}/cancel`, {}],
      ['post', `/api/v1/staff/delivery/shifts/${ANY}/end`, {}],
      ['post', `/api/v1/staff/orders/${ANY}/unassign`, {}],
      [
        'post',
        `/api/v1/staff/delivery/${ANY}/reschedule`,
        { slot: { date: '2031-01-01', start: '09:00' } },
      ],
      ['post', `/api/v1/staff/delivery/${ANY}/return`, {}],
      ['post', `/api/v1/staff/delivery/${ANY}/fallback`, { approve: true }],
      ['get', '/api/v1/staff/delivery/returns', {}],
      [
        'post',
        `/api/v1/staff/delivery/${ANY}/inspect`,
        { lines: [{ productId: ANY, resellable: 1, discarded: 0 }] },
      ],
      ['get', `/api/v1/staff/delivery/${ANY}/photo`, {}],
      ['get', '/api/v1/staff/delivery/cash', {}],
      [
        'post',
        `/api/v1/staff/delivery/cash/${ANY}/receive`,
        { receivedAmount: 0 },
      ],
      ['get', '/api/v1/driver/me', {}],
      ['get', '/api/v1/driver/cash', {}],
      ['get', '/api/v1/driver/push-key', {}],
      ['post', '/api/v1/driver/shift/start', {}],
      ['post', '/api/v1/driver/shift/end', {}],
      ['post', '/api/v1/driver/availability', { available: false }],
      ['post', '/api/v1/driver/consent', { location: true }],
      ['post', `/api/v1/driver/jobs/${ANY}/accept`, {}],
      ['post', `/api/v1/driver/jobs/${ANY}/pickup`, {}],
      [
        'post',
        `/api/v1/driver/jobs/${ANY}/fallback`,
        { reason: 'No code at the door' },
      ],
      [
        'post',
        `/api/v1/driver/jobs/${ANY}/location`,
        {
          points: [
            { lat: 6.9, lng: 79.8, recordedAt: '2031-01-01T08:00:00.000Z' },
          ],
        },
      ],
      [
        'post',
        '/api/v1/driver/sync',
        { actions: [{ clientId: 'abcdefgh', type: 'accept', orderId: ANY }] },
      ],
      ['post', '/api/v1/driver/cash/handover', { declaredAmount: 0 }],
    ];

    it.each(staffRoutes)(
      '%s %s refuses a signed-out visitor',
      async (method, path, body) => {
        const response = await http()
          [method as 'get' | 'post'](path)
          .send(body);
        expect(response.status).toBe(401);
      },
    );

    it.each(staffRoutes)(
      '%s %s refuses a customer',
      async (method, path, body) => {
        const response = await http()
          [method as 'get' | 'post'](path)
          .set(as('buyer'))
          .send(body);
        expect(response.status).toBe(403);
      },
    );
  });

  describe('Sri Lanka staff and Qatar records', () => {
    it('do not see the Qatar order, while Qatar staff and the group admin do', async () => {
      const ids = async (who: string) =>
        (
          await http().get('/api/v1/staff/orders').set(as(who)).expect(200)
        ).body.orders.map((o: { id: string }) => o.id) as string[];

      expect(await ids('lk.ops')).not.toContain(qaOrderId);
      expect(await ids('lk.ops')).toContain(lkOrderId);
      expect(await ids('qa.ops')).toContain(qaOrderId);
      expect(await ids('qa.ops')).not.toContain(lkOrderId);
      expect(await ids('admin')).toEqual(
        expect.arrayContaining([qaOrderId, lkOrderId]),
      );
    });

    it('cannot advance, assign or redispatch it', async () => {
      for (const [path, body] of [
        [`orders/${qaOrderId}/advance`, { to: 'picking' }],
        [`orders/${qaOrderId}/assign`, { driverId: lkDriverId }],
        [`orders/${qaOrderId}/redispatch`, {}],
      ] as const) {
        const response = await http()
          .post(`/api/v1/staff/${path}`)
          .set(as('lk.ops'))
          .send(body);
        expect(REFUSED).toContain(response.status);
      }
      // Nothing changed.
      const qa = await http()
        .get('/api/v1/staff/orders')
        .set(as('qa.ops'))
        .expect(200);
      const found = qa.body.orders.find(
        (o: { id: string }) => o.id === qaOrderId,
      );
      expect(found.status).toBe('confirmed');
    });

    it('cannot see or change Qatar stock, prices or products', async () => {
      const stock = await http()
        .get('/api/v1/staff/stock')
        .set(as('lk.ops'))
        .expect(200);
      expect(
        stock.body.items.every(
          (i: { countryCode: string }) => i.countryCode === 'LK',
        ),
      ).toBe(true);
      expect(stock.body.items.map((i: { id: string }) => i.id)).not.toContain(
        qaStockId,
      );

      const change = await http()
        .post(`/api/v1/staff/stock/${qaStockId}`)
        .set(as('lk.ops'))
        .send({ price: 1 });
      expect(REFUSED).toContain(change.status);

      const product = await http()
        .post(`/api/v1/staff/products/${qaProductId}`)
        .set(as('lk.ops'))
        .send({ name: 'Renamed by the wrong country' });
      expect(REFUSED).toContain(product.status);
    });

    it('cannot sell a new product in Qatar', async () => {
      const response = await http()
        .post('/api/v1/staff/products')
        .set(as('lk.ops'))
        .send({
          sku: 'ISO-1',
          name: 'Isolation test',
          nameAr: 'اختبار',
          category: 'Staples',
          unit: '1 kg',
          markets: [
            { countryCode: 'QA', price: 1000, stock: 5, isAvailable: true },
          ],
        });
      expect(REFUSED).toContain(response.status);
    });

    it('do not see Qatar drivers or Qatar activity', async () => {
      const drivers = await http()
        .get('/api/v1/staff/drivers')
        .set(as('lk.ops'))
        .expect(200);
      expect(
        drivers.body.drivers.every(
          (d: { countryCode: string }) => d.countryCode === 'LK',
        ),
      ).toBe(true);

      const audit = await http()
        .get('/api/v1/staff/audit')
        .set(as('lk.ops'))
        .expect(200);
      expect(JSON.stringify(audit.body)).not.toContain(qaOrderNumber);
    });

    it('cannot dispatch a Qatar order to a Sri Lankan driver either way', async () => {
      const response = await http()
        .post(`/api/v1/staff/orders/${qaOrderId}/assign`)
        .set(as('qa.ops'))
        .send({ driverId: lkDriverId });
      expect(response.status).toBeGreaterThanOrEqual(400);
    });
  });

  describe('Qatar staff and a Sri Lankan delivery', () => {
    it('cannot dispatch, decide, return, inspect or count anything of Sri Lanka', async () => {
      for (const [path, body] of [
        [`orders/${lkOrderId}/unassign`, {}],
        [
          `delivery/${lkOrderId}/reschedule`,
          { slot: { date: '2031-01-01', start: '09:00' } },
        ],
        [`delivery/${lkOrderId}/return`, {}],
        [`delivery/${lkOrderId}/fallback`, { approve: true }],
        [
          `delivery/${lkOrderId}/inspect`,
          { lines: [{ productId: qaProductId, resellable: 1, discarded: 0 }] },
        ],
        [`delivery/cash/${lkOrderId}/receive`, { receivedAmount: 0 }],
        [
          'delivery/vehicles',
          { countryCode: 'LK', plate: 'QA-TRY 1', kind: 'bike' },
        ],
        [
          'delivery/shifts',
          {
            driverUserId: lkDriverId,
            countryCode: 'LK',
            startsAt: '2031-01-01T08:00:00.000Z',
            endsAt: '2031-01-01T16:00:00.000Z',
          },
        ],
        [
          `delivery/drivers/${lkDriverId}/profile`,
          { countryCode: 'LK', phone: '+94771110000' },
        ],
      ] as const) {
        const response = await http()
          .post(`/api/v1/staff/${path}`)
          .set(as('qa.ops'))
          .send(body);
        expect(REFUSED).toContain(response.status);
      }
      const board = await http()
        .get('/api/v1/staff/delivery/board')
        .set(as('qa.ops'))
        .expect(200);
      expect(
        board.body.drivers.every(
          (d: { countryCode: string }) => d.countryCode === 'QA',
        ),
      ).toBe(true);
      expect(
        board.body.vehicles.every(
          (v: { countryCode: string }) => v.countryCode === 'QA',
        ),
      ).toBe(true);
      const cash = await http()
        .get('/api/v1/staff/delivery/cash')
        .set(as('qa.ops'))
        .expect(200);
      expect(cash.body).toEqual({ outstanding: [], handovers: [] });
    });
  });

  describe('drivers', () => {
    it('cannot work on another country’s delivery in any way', async () => {
      for (const [action, body] of [
        ['accept', {}],
        ['pickup', {}],
        ['fallback', { reason: 'No code at the door' }],
        [
          'location',
          {
            points: [
              { lat: 25.3, lng: 51.5, recordedAt: '2031-01-01T08:00:00.000Z' },
            ],
          },
        ],
      ] as const) {
        const response = await http()
          .post(`/api/v1/driver/jobs/${qaOrderId}/${action}`)
          .set(as('lk.driver'))
          .send(body);
        expect(REFUSED).toContain(response.status);
      }
      // A sync request for it is answered as refused, never as done.
      const sync = await http()
        .post('/api/v1/driver/sync')
        .set(as('lk.driver'))
        .send({
          actions: [
            { clientId: 'iso-sync-0001', type: 'accept', orderId: qaOrderId },
          ],
        })
        .expect(200);
      expect(sync.body.results[0].outcome).toBe('rejected');
    });

    it('cannot read or work on staff routes', async () => {
      for (const path of ['orders', 'stock', 'drivers', 'audit']) {
        await http()
          .get(`/api/v1/staff/${path}`)
          .set(as('lk.driver'))
          .expect(403);
      }
    });

    it('see only their own deliveries and cannot act on another country’s', async () => {
      const jobs = await http()
        .get('/api/v1/driver/jobs')
        .set(as('lk.driver'))
        .expect(200);
      expect(JSON.stringify(jobs.body)).not.toContain(qaOrderNumber);

      for (const [action, body] of [
        ['start', {}],
        ['complete', { code: '000000', cashCollected: 100 }],
        ['fail', { reason: 'Not my delivery' }],
      ] as const) {
        const response = await http()
          .post(`/api/v1/driver/jobs/${qaOrderId}/${action}`)
          .set(as('lk.driver'))
          .send(body);
        expect(REFUSED).toContain(response.status);
      }
    });
  });

  describe('customers', () => {
    it('cannot read or cancel another customer’s order', async () => {
      const other = await http()
        .post('/api/v1/auth/register')
        .send({
          name: 'Other Buyer',
          email: 'other-isolation@example.com',
          password: 'another-long-password',
        })
        .expect(201);
      const headers = {
        Authorization: `Bearer ${other.body.tokens.accessToken}`,
      };

      const mine = await http().get('/api/v1/orders').set(headers).expect(200);
      expect(mine.body.orders).toEqual([]);
      const cancel = await http()
        .post(`/api/v1/orders/${lkOrderId}/cancel`)
        .set(headers);
      expect(REFUSED).toContain(cancel.status);
    });
  });
});
