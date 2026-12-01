import { dbEnvSchema, loadRootEnv, parseEnv } from '@mst/config';
import type { CheckoutRequest, CountryCode, ZoneInput } from '@mst/contracts';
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
import { toRoles, type Principal } from '../identity/session.service.js';
import { ContextService } from './context.service.js';
import { ZoneService, deliveryFeeOf } from './zone.service.js';

loadRootEnv();
const uri = withDatabaseName(
  parseEnv(dbEnvSchema).MONGODB_URI,
  'mstventure_test_geo',
);

// Inside the demonstration zones of Colombo and Doha.
const colombo = { lat: 6.9271, lng: 79.8612 };
const doha = { lat: 25.2854, lng: 51.531 };
// Kandy and Lusail are in their countries but outside every zone.
const kandy = { lat: 7.2906, lng: 80.6337 };

const ring = (points: [number, number][]) => [[...points, points[0]!]];
const box = (
  west: number,
  south: number,
  east: number,
  north: number,
): [number, number][] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
];

describe('delivery zones, fees, slots and the shopping context', () => {
  let connection: Connection;
  let models: Models;
  let clock: Date;
  let zones: ZoneService;
  let context: ContextService;
  let catalog: CatalogService;
  let orders: OrderService;
  const people: Record<string, Principal> = {};

  beforeAll(async () => {
    connection = await connectDatabase(uri);
  });

  beforeEach(async () => {
    await seedDemo(uri, 'test', { keepSchema: true });
    models = getModels(connection);
    // 08:30 in Sri Lanka and 06:00 in Qatar, on a Tuesday.
    clock = new Date('2026-12-01T03:00:00Z');
    const audit = new AuditService(models);
    zones = new ZoneService(connection, models, audit, () => clock);
    context = new ContextService(models);
    catalog = new CatalogService(connection, models, audit);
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

  const newZone = (
    code: string,
    countryCode: CountryCode,
    outline: [number, number][],
    extra: Partial<ZoneInput> = {},
  ): ZoneInput => ({
    countryCode,
    code,
    name: `Zone ${code}`,
    polygon: { type: 'Polygon', coordinates: ring(outline) },
    feeRule: { baseFee: 5_000 },
    slots: [],
    isEnabled: true,
    ...extra,
  });

  describe('serviceability', () => {
    it('finds the zone that contains a point, and none for a point outside', async () => {
      expect((await zones.resolve('LK', colombo))?.code).toBe('colombo');
      expect((await zones.resolve('QA', doha))?.code).toBe('doha');
      expect(await zones.resolve('LK', kandy)).toBeNull();
    });

    it('counts a corner and a point on an edge as inside', async () => {
      // The corner of the demonstration box, and a point on its west edge
      // (a line of constant longitude).
      expect(await zones.resolve('LK', { lat: 6.8, lng: 79.8 })).not.toBeNull();
      expect(await zones.resolve('LK', { lat: 6.9, lng: 79.8 })).not.toBeNull();
      // Just outside the same edge.
      expect(await zones.resolve('LK', { lat: 6.9, lng: 79.799 })).toBeNull();
    });

    it('does not match a point in the other country', async () => {
      expect(await zones.resolve('QA', colombo)).toBeNull();
      expect(await zones.resolve('LK', doha)).toBeNull();
    });

    it('ignores a zone that is switched off', async () => {
      const [zone] = (await zones.list(people['lk.ops']!)).zones;
      await zones.update(people['lk.ops']!, zone!.id, { isEnabled: false });
      expect(await zones.resolve('LK', colombo)).toBeNull();
    });

    it('adds a zone, lists it, and links it to a warehouse of the same country', async () => {
      const lkWarehouse = (await models.Warehouse.findOne({
        countryCode: 'LK',
      }))!;
      const created = await zones.create(
        people['lk.ops']!,
        newZone('kandy', 'LK', box(80.5, 7.2, 80.75, 7.4), {
          warehouseId: lkWarehouse._id.toString(),
        }),
      );

      expect(created.warehouseName).toBe(lkWarehouse.name);
      expect((await zones.resolve('LK', kandy))?.code).toBe('kandy');
      expect(
        (await zones.list(people['lk.ops']!)).zones.map((z) => z.code),
      ).toEqual(expect.arrayContaining(['colombo', 'kandy']));
    });

    it('refuses the other country, a duplicate code and a foreign warehouse', async () => {
      await expect(
        zones.create(
          people['lk.ops']!,
          newZone('lusail', 'QA', box(51.45, 25.38, 51.55, 25.45)),
        ),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        zones.create(
          people['lk.ops']!,
          newZone('colombo', 'LK', box(80.5, 7.2, 80.75, 7.4)),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      const qaWarehouse = (await models.Warehouse.findOne({
        countryCode: 'QA',
      }))!;
      await expect(
        zones.create(
          people['lk.ops']!,
          newZone('galle', 'LK', box(80.1, 6.0, 80.3, 6.1), {
            warehouseId: qaWarehouse._id.toString(),
          }),
        ),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('refuses an outline that crosses itself', async () => {
      // A bow tie.
      const bowTie: [number, number][] = [
        [80.5, 7.2],
        [80.7, 7.4],
        [80.7, 7.2],
        [80.5, 7.4],
      ];
      await expect(
        zones.create(people['lk.ops']!, newZone('bow', 'LK', bowTie)),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('lets each country admin see and change only their own zones', async () => {
      const lk = (await zones.list(people['lk.ops']!)).zones;
      const qa = (await zones.list(people['qa.ops']!)).zones;
      expect(lk.every((z) => z.countryCode === 'LK')).toBe(true);
      expect(qa.every((z) => z.countryCode === 'QA')).toBe(true);
      await expect(
        zones.update(people['lk.ops']!, qa[0]!.id, { name: 'Hijacked' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      for (const who of ['buyer', 'lk.driver']) {
        await expect(zones.list(people[who]!)).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
      }
    });

    it('records changes in the activity log', async () => {
      const [zone] = (await zones.list(people['lk.ops']!)).zones;
      await zones.update(people['lk.ops']!, zone!.id, {
        feeRule: { baseFee: 45_000 },
      });
      const entries = (await new AuditService(models).list(people.admin!))
        .entries;
      expect(entries.map((e) => e.action)).toContain('zone.updated');
      const entry = entries.find((e) => e.action === 'zone.updated')!;
      expect(entry.before).toMatchObject({ feeRule: { baseFee: 35_000 } });
      expect(entry.after).toMatchObject({ feeRule: { baseFee: 45_000 } });
    });
  });

  describe('delivery fees', () => {
    it('charges the base fee, and nothing above the free-delivery amount', () => {
      const rule = { baseFee: 35_000, freeOverSubtotal: 1_000_000 };
      expect(deliveryFeeOf(rule, 0)).toBe(35_000);
      expect(deliveryFeeOf(rule, 999_999)).toBe(35_000);
      expect(deliveryFeeOf(rule, 1_000_000)).toBe(0);
      expect(deliveryFeeOf({ baseFee: 500 }, 99_999_999)).toBe(500);
    });

    const rice = async (country: CountryCode, quantity: number) => {
      const { products } = await catalog.products(country);
      const product =
        products.find((p) => p.sku === 'RICE-5KG') ?? products[0]!;
      return { id: product.id, quantity };
    };

    it('uses the zone’s fee when a location is given', async () => {
      const [zone] = (await zones.list(people['lk.ops']!)).zones;
      await zones.update(people['lk.ops']!, zone!.id, {
        feeRule: { baseFee: 45_000 },
      });
      const item = await rice('LK', 1);
      const withLocation = await catalog.quote('LK', {
        areaCode: 'colombo',
        items: [{ productId: item.id, quantity: item.quantity }],
        location: colombo,
      });
      const withoutLocation = await catalog.quote('LK', {
        areaCode: 'colombo',
        items: [{ productId: item.id, quantity: item.quantity }],
      });
      expect(withLocation.totals.deliveryFee).toBe(45_000);
      expect(withoutLocation.totals.deliveryFee).toBe(35_000);
    });

    it('makes delivery free over the amount set for the zone', async () => {
      const item = await rice('LK', 7); // 7 × 1,650.00 = 11,550.00 ≥ 10,000.00
      const quote = await catalog.quote('LK', {
        areaCode: 'colombo',
        items: [{ productId: item.id, quantity: item.quantity }],
        location: colombo,
      });
      expect(quote.totals.deliveryFee).toBe(0);
      expect(quote.totals.grandTotal).toBe(quote.totals.subtotal);
    });

    it('refuses a location outside every zone, or inside another country’s zone', async () => {
      const item = await rice('LK', 1);
      const request = (location: { lat: number; lng: number }) =>
        catalog.quote('LK', {
          areaCode: 'colombo',
          items: [{ productId: item.id, quantity: 1 }],
          location,
        });
      await expect(request(kandy)).rejects.toMatchObject({ code: 'INVALID' });
      // Doha is a zone of Qatar, so Sri Lanka cannot use it.
      await expect(request(doha)).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('checks the location again when the order is placed, and keeps the zone', async () => {
      const item = await rice('LK', 1);
      const quote = await catalog.quote('LK', {
        areaCode: 'colombo',
        items: [{ productId: item.id, quantity: 1 }],
        location: colombo,
      });
      const request: CheckoutRequest = {
        countryCode: 'LK',
        areaCode: 'colombo',
        items: [{ productId: item.id, quantity: 1 }],
        recipient: { name: 'Amma', phone: '+94771234567' },
        addressLine: '12 Temple Road',
        location: colombo,
        paymentMethod: 'cash_on_delivery',
        expectedTotal: quote.totals.grandTotal,
        idempotencyKey: 'zone-order-1',
      };
      // The zone is switched off before the order arrives.
      const [zone] = (await zones.list(people['lk.ops']!)).zones;
      await zones.update(people['lk.ops']!, zone!.id, { isEnabled: false });
      await expect(
        orders.checkout(people.buyer!, request),
      ).rejects.toMatchObject({ code: 'INVALID' });

      await zones.update(people['lk.ops']!, zone!.id, { isEnabled: true });
      await orders.checkout(people.buyer!, request);
      const stored = await models.Order.findOne().lean();
      expect(stored?.address).toMatchObject({
        zoneName: 'Colombo city',
        lat: colombo.lat,
        lng: colombo.lng,
      });
    });
  });

  describe('delivery slots', () => {
    it('hides slots past their cut-off, and shows the rest in local time', async () => {
      // 08:30 in Colombo: the morning slot (09:00, closes 2 hours before)
      // has closed; the afternoon slot (14:00) is open until 12:00.
      const { slots, timeZone } = await zones.openSlots('LK', colombo);
      expect(timeZone).toBe('Asia/Colombo');
      expect(slots[0]).toMatchObject({
        date: '2026-12-01',
        label: 'Afternoon',
        start: '14:00',
        startsAt: '2026-12-01T08:30:00.000Z',
      });
      expect(
        slots.some((s) => s.date === '2026-12-01' && s.label === 'Morning'),
      ).toBe(false);
      // Seven more days follow, two slots each.
      expect(slots).toHaveLength(1 + 7 * 2);
      expect(slots.at(-1)?.date).toBe('2026-12-08');
    });

    it('uses the market’s own day, not the UTC day', async () => {
      // 20:00 UTC is already the next morning in Sri Lanka.
      clock = new Date('2026-12-01T20:00:00Z');
      const { slots } = await zones.openSlots('LK', colombo);
      expect(slots[0]?.date).toBe('2026-12-02');
    });

    it('hides a slot that is full', async () => {
      const [zone] = (await zones.list(people['lk.ops']!)).zones;
      await zones.update(people['lk.ops']!, zone!.id, {
        slots: [
          {
            label: 'Evening',
            days: [0, 1, 2, 3, 4, 5, 6],
            start: '17:00',
            end: '19:00',
            capacity: 2,
            cutoffMinutes: 60,
          },
        ],
      });
      await zones.book(zone!.id, '2026-12-01', '17:00');
      expect((await zones.openSlots('LK', colombo)).slots[0]).toMatchObject({
        date: '2026-12-01',
        remaining: 1,
      });
      await zones.book(zone!.id, '2026-12-01', '17:00');

      const after = await zones.openSlots('LK', colombo);
      expect(after.slots.some((s) => s.date === '2026-12-01')).toBe(false);
      expect(after.slots[0]?.date).toBe('2026-12-02');
    });

    it('limits only the days a slot is offered on', async () => {
      const [zone] = (await zones.list(people['lk.ops']!)).zones;
      await zones.update(people['lk.ops']!, zone!.id, {
        slots: [
          {
            label: 'Weekend',
            days: [0],
            start: '10:00',
            end: '12:00',
            capacity: 5,
            cutoffMinutes: 0,
          },
        ],
      });
      const { slots } = await zones.openSlots('LK', colombo);
      expect(slots.map((s) => s.date)).toEqual(['2026-12-06']);
    });

    it('gives each place of a slot to one order, even for simultaneous requests', async () => {
      const [zone] = (await zones.list(people['lk.ops']!)).zones;
      await zones.update(people['lk.ops']!, zone!.id, {
        slots: [
          {
            label: 'Evening',
            days: [0, 1, 2, 3, 4, 5, 6],
            start: '17:00',
            end: '19:00',
            capacity: 3,
            cutoffMinutes: 60,
          },
        ],
      });
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, () =>
          zones.book(zone!.id, '2026-12-03', '17:00'),
        ),
      );

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      const stored = await models.SlotBooking.findOne({
        zoneId: zone!.id,
        date: '2026-12-03',
      }).lean();
      expect(stored?.count).toBe(3);
      expect(
        results
          .filter((r) => r.status === 'rejected')
          .every(
            (r) => (r as PromiseRejectedResult).reason.code === 'CONFLICT',
          ),
      ).toBe(true);
    });

    it('gives a place back, never below zero, and refuses a past or unknown slot', async () => {
      const [zone] = (await zones.list(people['lk.ops']!)).zones;
      await zones.book(zone!.id, '2026-12-02', '14:00');
      await zones.release(zone!.id, '2026-12-02', '14:00');
      await zones.release(zone!.id, '2026-12-02', '14:00');
      expect(
        (await models.SlotBooking.findOne({ zoneId: zone!.id }).lean())?.count,
      ).toBe(0);

      // Past the cut-off of today's morning slot.
      await expect(
        zones.book(zone!.id, '2026-12-01', '09:00'),
      ).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(
        zones.book(zone!.id, '2026-12-02', '03:33'),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('refuses a location outside every zone', async () => {
      await expect(zones.openSlots('LK', kandy)).rejects.toMatchObject({
        code: 'INVALID',
      });
      await expect(zones.openSlots('LK', doha)).rejects.toMatchObject({
        code: 'INVALID',
      });
    });

    it('uses each market’s own time zone', async () => {
      const qa = await zones.openSlots('QA', doha);
      expect(qa.timeZone).toBe('Asia/Qatar');
      // 06:00 in Doha: both slots are still open today.
      expect(qa.slots.filter((s) => s.date === '2026-12-01')).toHaveLength(2);
      expect(qa.slots[0]?.startsAt).toBe('2026-12-01T06:00:00.000Z');
    });
  });

  describe('shopping context', () => {
    it('resolves a location to market, currency, zone and warehouse', async () => {
      const result = await context.resolve({ location: colombo });
      expect(result).toMatchObject({
        serviceable: true,
        countryCode: 'LK',
        currency: 'LKR',
        timeZone: 'Asia/Colombo',
        zone: { code: 'colombo', feeRule: { baseFee: 35_000 } },
        warehouse: { name: 'Colombo warehouse' },
      });
      expect((await context.resolve({ location: doha })).currency).toBe('QAR');
    });

    it('says a location outside every zone is not served', async () => {
      expect(await context.resolve({ location: kandy })).toEqual({
        serviceable: false,
      });
    });

    it('takes the country from the location and refuses one that does not match', async () => {
      expect(
        (await context.resolve({ location: colombo, countryCode: 'LK' }))
          .countryCode,
      ).toBe('LK');
      await expect(
        context.resolve({ location: colombo, countryCode: 'QA' }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('resolves a country and an area without a zone', async () => {
      expect(
        await context.resolve({ countryCode: 'QA', areaCode: 'doha' }),
      ).toMatchObject({
        serviceable: true,
        currency: 'QAR',
        area: { code: 'doha', name: 'Doha' },
      });
      await expect(
        context.resolve({ countryCode: 'QA', areaCode: 'colombo' }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('does not resolve a closed market', async () => {
      await models.Market.updateOne(
        { countryCode: 'QA' },
        { isEnabled: false },
      );
      await expect(context.resolve({ location: doha })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(
        context.resolve({ countryCode: 'QA', areaCode: 'doha' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });
});
