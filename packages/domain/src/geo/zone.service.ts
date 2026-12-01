import type {
  AvailableSlot,
  Coordinates,
  CountryCode,
  FeeRule,
  SlotList,
  Zone,
  ZoneInput,
  ZoneList,
  ZoneUpdate,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { ClientSession, Connection, Model, Types } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import type { Principal } from '../identity/session.service.js';
import {
  ScopedRepository,
  scopeFor,
  type Scope,
} from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';
import { addDays, localDate, localToUtc, weekdayOf } from './time.js';

type ZoneModels = Pick<Models, 'Zone' | 'SlotBooking' | 'Warehouse' | 'Market'>;

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

/** MongoDB refuses an outline that is not a valid shape, such as one that crosses itself. */
const isBadGeometry = (error: unknown) => {
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    code === 16755 ||
    code === 2 ||
    (typeof message === 'string' &&
      /geo keys|Loop|Polygon|geometry/i.test(message))
  );
};

/** Days ahead that a shopper can book a slot. */
export const SLOT_DAYS_AHEAD = 7;

const SLOT_DAY_LIMIT = SLOT_DAYS_AHEAD + 1;

interface ZoneRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: string;
  code: string;
  name: string;
  polygon: { type: string; coordinates: number[][][] };
  warehouseId?: Types.ObjectId | null;
  feeRule: { baseFee: number; freeOverSubtotal?: number | null };
  slots: {
    label: string;
    days: number[];
    start: string;
    end: string;
    capacity: number;
    cutoffMinutes: number;
  }[];
  isEnabled: boolean;
}

/** The delivery fee of a zone for items that cost `subtotal`. */
export function deliveryFeeOf(
  rule: { baseFee: number; freeOverSubtotal?: number | null },
  subtotal: number,
): number {
  return rule.freeOverSubtotal != null && subtotal >= rule.freeOverSubtotal
    ? 0
    : rule.baseFee;
}

/**
 * The enabled zone that contains a point, if any. A point on the edge counts
 * as inside. Zones should not overlap; if they do, the first code wins.
 */
export function findZone(
  zones: Model<object>,
  point: Coordinates,
  countryCode?: CountryCode,
) {
  return zones
    .findOne({
      ...(countryCode && { countryCode }),
      isEnabled: true,
      polygon: {
        $geoIntersects: {
          $geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
        },
      },
    })
    .sort({ code: 1 });
}

const toZone = (z: ZoneRecord, warehouseName?: string): Zone => ({
  id: z._id.toString(),
  countryCode: z.countryCode as CountryCode,
  code: z.code,
  name: z.name,
  polygon: {
    type: 'Polygon',
    coordinates: z.polygon.coordinates as [number, number][][],
  },
  warehouseId: z.warehouseId?.toString(),
  warehouseName,
  feeRule: {
    baseFee: z.feeRule.baseFee,
    ...(z.feeRule.freeOverSubtotal != null && {
      freeOverSubtotal: z.feeRule.freeOverSubtotal,
    }),
  },
  slots: z.slots.map((s) => ({
    label: s.label,
    days: [...s.days],
    start: s.start,
    end: s.end,
    capacity: s.capacity,
    cutoffMinutes: s.cutoffMinutes,
  })),
  isEnabled: z.isEnabled,
});

/**
 * Delivery zones: where each warehouse delivers, what delivery costs there, and
 * which delivery slots shoppers can book. A country admin manages the zones of
 * their own country.
 */
export class ZoneService {
  private readonly zones: ScopedRepository<object>;

  constructor(
    private readonly connection: Connection,
    private readonly models: ZoneModels,
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.zones = new ScopedRepository(models.Zone as unknown as Model<object>);
  }

  async list(principal: Principal): Promise<ZoneList> {
    const scope = scopeFor(principal, 'setup.location.manage');
    const zones = (await this.zones
      .find(scope)
      .sort({ countryCode: 1, name: 1 })
      .lean()) as unknown as ZoneRecord[];
    const names = await this.warehouseNames(zones);
    return {
      zones: zones.map((z) =>
        toZone(
          z,
          z.warehouseId ? names.get(z.warehouseId.toString()) : undefined,
        ),
      ),
    };
  }

  async create(principal: Principal, input: ZoneInput): Promise<Zone> {
    const scope = this.countryScope(principal, input.countryCode);
    const warehouseName = await this.assertWarehouse(
      scope,
      input.countryCode,
      input.warehouseId,
    );
    try {
      const record = await inTransaction(this.connection, async (session) => {
        const model = this.models.Zone as unknown as Model<object>;
        const [created] = await model.insertMany(
          [
            {
              organizationId: scope.organizationId,
              countryCode: input.countryCode,
              code: input.code,
              name: input.name,
              polygon: input.polygon,
              ...(input.warehouseId && { warehouseId: input.warehouseId }),
              feeRule: input.feeRule,
              slots: input.slots,
              isEnabled: input.isEnabled,
            } as never,
          ],
          { session },
        );
        const saved = created!.toObject() as unknown as ZoneRecord;
        await this.audit?.record(
          {
            organizationId: principal.organizationId,
            countryCode: input.countryCode,
            actorUserId: principal.userId,
            action: 'zone.created',
            targetType: 'zone',
            targetId: saved._id.toString(),
            summary: `Delivery zone ${input.name} added`,
            after: { name: input.name, baseFee: input.feeRule.baseFee },
          },
          session,
        );
        return saved;
      });
      return toZone(record, warehouseName);
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'This code is already used in this country.',
        );
      }
      if (isBadGeometry(error)) {
        throw new DomainError(
          'INVALID',
          'The outline is not a valid shape. It may cross itself.',
        );
      }
      throw error;
    }
  }

  async update(
    principal: Principal,
    id: string,
    changes: ZoneUpdate,
  ): Promise<Zone> {
    const scope = scopeFor(principal, 'setup.location.manage');
    const current = (await this.zones
      .findOne(scope, { _id: id } as never)
      .lean()) as unknown as ZoneRecord | null;
    if (!current) throw new DomainError('NOT_FOUND', 'Zone not found.');

    if (changes.polygon) {
      const { isInsideCountry } = await import('@mst/contracts');
      const ring = changes.polygon.coordinates[0]!;
      const first = ring[0]!;
      const last = ring[ring.length - 1]!;
      if (first[0] !== last[0] || first[1] !== last[1]) {
        throw new DomainError(
          'INVALID',
          'The outline must end where it starts.',
        );
      }
      if (
        ring.some(
          ([lng, lat]) =>
            !isInsideCountry(current.countryCode as CountryCode, { lat, lng }),
        )
      ) {
        throw new DomainError(
          'INVALID',
          'The outline must be inside the country.',
        );
      }
    }
    if (changes.warehouseId) {
      await this.assertWarehouse(
        scope,
        current.countryCode as CountryCode,
        changes.warehouseId,
      );
    }

    const { warehouseId, ...rest } = changes;
    const set = {
      ...rest,
      ...(warehouseId ? { warehouseId } : {}),
    };
    const unset = warehouseId === null ? { warehouseId: '' } : {};
    try {
      const after = await inTransaction(this.connection, async (session) => {
        await this.zones.updateOne(
          scope,
          { _id: id } as never,
          {
            ...(Object.keys(set).length > 0 && { $set: set }),
            ...(Object.keys(unset).length > 0 && { $unset: unset }),
          } as never,
          { session },
        );
        await this.audit?.record(
          {
            organizationId: principal.organizationId,
            countryCode: current.countryCode as CountryCode,
            actorUserId: principal.userId,
            action: 'zone.updated',
            targetType: 'zone',
            targetId: id,
            summary: `Delivery zone ${current.name} changed`,
            before: summarise(current, Object.keys(changes)),
            after: summarise(
              changes as unknown as Record<string, unknown>,
              Object.keys(changes),
            ),
          },
          session,
        );
        return (await this.zones
          .findOne(scope, { _id: id } as never)
          .session(session)
          .lean()) as unknown as ZoneRecord;
      });
      const names = await this.warehouseNames([after]);
      return toZone(
        after,
        after.warehouseId ? names.get(after.warehouseId.toString()) : undefined,
      );
    } catch (error) {
      if (isBadGeometry(error)) {
        throw new DomainError(
          'INVALID',
          'The outline is not a valid shape. It may cross itself.',
        );
      }
      throw error;
    }
  }

  /** The zone that delivers to a point in this country, if any. */
  async resolve(country: CountryCode, point: Coordinates) {
    return (await findZone(
      this.models.Zone as unknown as Model<object>,
      point,
      country,
    ).lean()) as unknown as ZoneRecord | null;
  }

  /**
   * Delivery slots a shopper can still choose for a location: none that have
   * passed their cut-off, and none that are full. Times are in the market's
   * time zone.
   */
  async openSlots(country: CountryCode, point: Coordinates): Promise<SlotList> {
    const [market, zone] = await Promise.all([
      this.models.Market.findOne({
        countryCode: country,
        isEnabled: true,
      }).lean(),
      this.resolve(country, point),
    ]);
    if (!market)
      throw new DomainError('NOT_FOUND', 'This market is not open yet.');
    if (!zone) {
      throw new DomainError(
        'INVALID',
        'We do not deliver to this location yet.',
      );
    }
    const now = this.now();
    const today = localDate(now, market.timeZone);
    const dates = Array.from({ length: SLOT_DAY_LIMIT }, (_, i) =>
      addDays(today, i),
    );
    const booked = await this.models.SlotBooking.find({
      zoneId: zone._id,
      date: { $in: dates },
    }).lean();
    const used = new Map(booked.map((b) => [`${b.date}|${b.start}`, b.count]));

    const slots: AvailableSlot[] = [];
    for (const date of dates) {
      for (const schedule of zone.slots) {
        if (!schedule.days.includes(weekdayOf(date))) continue;
        const startsAt = localToUtc(date, schedule.start, market.timeZone);
        const closesAt = new Date(
          startsAt.getTime() - schedule.cutoffMinutes * 60_000,
        );
        if (closesAt <= now) continue;
        const remaining =
          schedule.capacity - (used.get(`${date}|${schedule.start}`) ?? 0);
        if (remaining < 1) continue;
        slots.push({
          date,
          label: schedule.label,
          start: schedule.start,
          end: schedule.end,
          startsAt: startsAt.toISOString(),
          remaining,
        });
      }
    }
    slots.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return { timeZone: market.timeZone, slots };
  }

  /**
   * Takes one place in a slot. Succeeds only while a place is free, even for
   * simultaneous requests, and not after the cut-off.
   */
  async book(
    zoneId: string,
    date: string,
    start: string,
    session?: ClientSession,
  ): Promise<{ label: string; end: string; startsAt: Date }> {
    const { zone, schedule, market } = await this.findSlot(zoneId, date, start);
    const startsAt = localToUtc(date, start, market.timeZone);
    if (
      startsAt.getTime() - schedule.cutoffMinutes * 60_000 <=
      this.now().getTime()
    ) {
      throw new DomainError('CONFLICT', 'This slot is no longer open.');
    }
    // The row for a slot is made on first use; two at once is fine.
    try {
      await this.models.SlotBooking.updateOne(
        { zoneId: zone._id, date, start },
        {
          $setOnInsert: {
            organizationId: zone.organizationId,
            countryCode: zone.countryCode,
            count: 0,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    const taken = await this.models.SlotBooking.updateOne(
      { zoneId: zone._id, date, start, count: { $lt: schedule.capacity } },
      { $inc: { count: 1 } },
      session ? { session } : {},
    );
    if (taken.modifiedCount !== 1) {
      throw new DomainError('CONFLICT', 'This slot is full.');
    }
    return { label: schedule.label, end: schedule.end, startsAt };
  }

  /** Gives a place back, for example when an order is cancelled. Never below 0. */
  async release(
    zoneId: string,
    date: string,
    start: string,
    session?: ClientSession,
  ): Promise<void> {
    await this.models.SlotBooking.updateOne(
      { zoneId, date, start, count: { $gt: 0 } },
      { $inc: { count: -1 } },
      session ? { session } : {},
    );
  }

  // ---- helpers ----

  private async findSlot(zoneId: string, date: string, start: string) {
    const zone = (await this.models.Zone.findById(
      zoneId,
    ).lean()) as unknown as ZoneRecord | null;
    const market = zone
      ? await this.models.Market.findOne({
          countryCode: zone.countryCode as CountryCode,
        }).lean()
      : null;
    const schedule = zone?.slots.find(
      (s) => s.start === start && s.days.includes(weekdayOf(date)),
    );
    if (!zone || !market || !schedule) {
      throw new DomainError('INVALID', 'There is no such delivery slot.');
    }
    return { zone, schedule, market };
  }

  private countryScope(principal: Principal, countryCode: CountryCode): Scope {
    const scope = scopeFor(principal, 'setup.location.manage');
    if (!scope.countries.includes(countryCode)) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this.');
    }
    return { ...scope, countries: [countryCode] };
  }

  /** The warehouse must be in the same country. Returns its name. */
  private async assertWarehouse(
    scope: Scope,
    countryCode: CountryCode,
    warehouseId: string | undefined,
  ): Promise<string | undefined> {
    if (!warehouseId) return undefined;
    const warehouse = await new ScopedRepository(
      this.models.Warehouse as unknown as Model<object>,
    )
      .findOne({ ...scope, countries: [countryCode] }, {
        _id: warehouseId,
      } as never)
      .lean();
    if (!warehouse) {
      throw new DomainError(
        'INVALID',
        'Choose a warehouse in the same country.',
      );
    }
    return (warehouse as unknown as { name: string }).name;
  }

  private async warehouseNames(zones: ZoneRecord[]) {
    const ids = zones.flatMap((z) => (z.warehouseId ? [z.warehouseId] : []));
    if (ids.length === 0) return new Map<string, string>();
    const warehouses = await this.models.Warehouse.find({ _id: { $in: ids } })
      .select('name')
      .lean();
    return new Map(warehouses.map((w) => [w._id.toString(), w.name]));
  }
}

/** Plain values of the named fields, for the activity log. */
function summarise(source: object, keys: string[]) {
  return Object.fromEntries(
    keys.map((k) => {
      const value = (source as Record<string, unknown>)[k];
      // An outline is long; the log keeps its size only.
      if (k === 'polygon') {
        const ring = (value as { coordinates?: unknown[][] } | undefined)
          ?.coordinates?.[0];
        return [k, ring ? `${ring.length - 1} points` : null];
      }
      return [k, (value as never) ?? null];
    }),
  );
}

export type { FeeRule };
