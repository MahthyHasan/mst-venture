import type {
  AlertList,
  CountryCode,
  Inventory,
  OutboxList,
  Reconciliation,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import { Types, type Connection, type Model } from 'mongoose';
import { DomainError } from '../errors.js';
import {
  countriesFor,
  isSuperAdmin,
  requireScope,
} from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';
import { addEvent, OutboxDispatcher } from './outbox.service.js';
import { StockService } from './stock.service.js';

type AlertModels = Pick<
  Models,
  | 'StockAlert'
  | 'StockBatch'
  | 'StockHold'
  | 'StockMovement'
  | 'MarketProduct'
  | 'Product'
  | 'Warehouse'
  | 'OutboxEvent'
>;

/** Free stock at or below this raises an alert, unless the offer sets its own level. */
export const DEFAULT_LOW_STOCK = 5;
/** Stock that expires within this many days raises an alert. */
export const NEAR_EXPIRY_DAYS = 7;

/**
 * Watches stock for two conditions: running low, and nearing the expiry date.
 * Each condition has a key, and an alert for a key is opened once and stays
 * open until the condition clears. Opening one writes an outbox event.
 */
export class AlertService {
  private readonly alerts: ScopedRepository<object>;

  constructor(
    private readonly connection: Connection,
    private readonly models: AlertModels,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.alerts = new ScopedRepository(
      models.StockAlert as unknown as Model<object>,
    );
  }

  /** Opens alerts for new conditions and closes those that cleared. */
  async evaluate(
    options: { nearExpiryDays?: number } = {},
  ): Promise<{ opened: number; resolved: number }> {
    const now = this.now();
    const horizon = new Date(
      now.getTime() + (options.nearExpiryDays ?? NEAR_EXPIRY_DAYS) * 86_400_000,
    );
    let opened = 0;
    const open = async (alert: {
      key: string;
      kind: 'low_stock' | 'near_expiry';
      organizationId: Types.ObjectId;
      countryCode: string;
      productId: Types.ObjectId;
      warehouseId?: Types.ObjectId;
      batchId?: Types.ObjectId;
      quantity: number;
      expiresAt?: Date;
    }) => {
      await inTransaction(this.connection, async (session) => {
        const model = this.models.StockAlert as unknown as Model<object>;
        // The unique key makes a second alert for the same open condition impossible.
        const made = await model.updateOne(
          { key: alert.key, status: 'open' },
          {
            $setOnInsert: { ...alert, status: 'open', openedAt: now },
          } as never,
          { upsert: true, session },
        );
        if (made.upsertedCount === 1) {
          opened += 1;
          await addEvent(this.models, session, {
            organizationId: String(alert.organizationId),
            countryCode: alert.countryCode,
            type: `stock.alert_opened`,
            payload: {
              kind: alert.kind,
              productId: String(alert.productId),
              quantity: alert.quantity,
            },
            now,
          });
        }
      });
    };

    // Running low.
    const offers = await this.models.MarketProduct.find({
      isAvailable: true,
    }).lean();
    const lowKeys = new Set<string>();
    for (const offer of offers) {
      const level = offer.lowStockLevel ?? DEFAULT_LOW_STOCK;
      if (offer.available > level) continue;
      const key = `low:${String(offer._id)}`;
      lowKeys.add(key);
      await open({
        key,
        kind: 'low_stock',
        organizationId: offer.organizationId,
        countryCode: offer.countryCode,
        productId: offer.productId,
        quantity: offer.available,
      });
    }

    // Nearing the expiry date, and not yet expired.
    const batches = await this.models.StockBatch.find({
      quantity: { $gt: 0 },
      expiresAt: { $gt: now, $lte: horizon },
    }).lean();
    const expiryKeys = new Set<string>();
    for (const batch of batches) {
      const key = `expiry:${String(batch._id)}`;
      expiryKeys.add(key);
      await open({
        key,
        kind: 'near_expiry',
        organizationId: batch.organizationId,
        countryCode: batch.countryCode,
        productId: batch.productId,
        warehouseId: batch.warehouseId,
        batchId: batch._id,
        quantity: batch.quantity,
        expiresAt: batch.expiresAt!,
      });
    }

    // Close what no longer holds.
    const stillOpen = await this.models.StockAlert.find({ status: 'open' })
      .select('key')
      .lean();
    const clear = stillOpen
      .filter((a) => !lowKeys.has(a.key) && !expiryKeys.has(a.key))
      .map((a) => a._id);
    if (clear.length > 0) {
      await this.models.StockAlert.updateMany(
        { _id: { $in: clear }, status: 'open' },
        { $set: { status: 'resolved', resolvedAt: now } },
      );
    }
    return { opened, resolved: clear.length };
  }

  async list(principal: Principal): Promise<AlertList> {
    const scope = scopeFor(principal, 'inventory.stock.read');
    const alerts = (await this.alerts
      .find(scope, { status: 'open' } as never)
      .sort({ openedAt: -1 })
      .limit(200)
      .lean()) as unknown as {
      _id: Types.ObjectId;
      kind: 'low_stock' | 'near_expiry';
      countryCode: string;
      productId: Types.ObjectId;
      warehouseId?: Types.ObjectId | null;
      batchId?: Types.ObjectId | null;
      quantity: number;
      expiresAt?: Date | null;
      openedAt: Date;
    }[];
    const [products, warehouses, batches] = await Promise.all([
      this.models.Product.find({ _id: { $in: alerts.map((a) => a.productId) } })
        .select('sku name')
        .lean(),
      this.models.Warehouse.find({
        _id: {
          $in: alerts.flatMap((a) => (a.warehouseId ? [a.warehouseId] : [])),
        },
      })
        .select('name')
        .lean(),
      this.models.StockBatch.find({
        _id: { $in: alerts.flatMap((a) => (a.batchId ? [a.batchId] : [])) },
      })
        .select('batchNumber')
        .lean(),
    ]);
    const product = new Map(products.map((p) => [String(p._id), p]));
    const warehouse = new Map(warehouses.map((w) => [String(w._id), w.name]));
    const batch = new Map(batches.map((b) => [String(b._id), b.batchNumber]));
    return {
      alerts: alerts.map((a) => ({
        id: String(a._id),
        kind: a.kind,
        countryCode: a.countryCode as CountryCode,
        sku: product.get(String(a.productId))?.sku ?? '',
        name: product.get(String(a.productId))?.name ?? '',
        warehouseName: a.warehouseId
          ? warehouse.get(String(a.warehouseId))
          : undefined,
        batchNumber: a.batchId ? batch.get(String(a.batchId)) : undefined,
        quantity: a.quantity,
        expiresAt: a.expiresAt?.toISOString(),
        openedAt: a.openedAt.toISOString(),
      })),
    };
  }
}

/** Stock by warehouse and batch, the books check, and the failed-work view. */
export class InventoryService {
  private readonly batches: ScopedRepository<object>;
  private readonly stock: StockService;

  constructor(
    connection: Connection,
    private readonly models: AlertModels,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.batches = new ScopedRepository(
      models.StockBatch as unknown as Model<object>,
    );
    this.stock = new StockService(connection, models, now);
  }

  /** Every batch in the warehouses this person can see. */
  async stockByWarehouse(principal: Principal): Promise<Inventory> {
    const scope = scopeFor(principal, 'inventory.stock.read');
    const batches = (await this.batches
      .find(scope, {
        $or: [{ quantity: { $gt: 0 } }, { reserved: { $gt: 0 } }],
      } as never)
      .limit(1000)
      .lean()) as unknown as {
      _id: Types.ObjectId;
      countryCode: string;
      warehouseId: Types.ObjectId;
      productId: Types.ObjectId;
      batchNumber: string;
      expiresAt?: Date | null;
      quantity: number;
      reserved: number;
    }[];
    const [products, warehouses] = await Promise.all([
      this.models.Product.find({
        _id: { $in: batches.map((b) => b.productId) },
      })
        .select('sku name')
        .lean(),
      this.models.Warehouse.find({
        _id: { $in: batches.map((b) => b.warehouseId) },
      })
        .select('name')
        .lean(),
    ]);
    const product = new Map(products.map((p) => [String(p._id), p]));
    const warehouse = new Map(warehouses.map((w) => [String(w._id), w.name]));
    const now = this.now();

    // For the forms: every enabled warehouse of these countries, and the
    // products these countries sell, even those with no stock at the moment.
    const [allWarehouses, offers] = await Promise.all([
      new ScopedRepository(this.models.Warehouse as unknown as Model<object>)
        .find(scope, { isEnabled: true } as never)
        .sort({ countryCode: 1, name: 1 })
        .lean() as unknown as Promise<
        { _id: Types.ObjectId; name: string; countryCode: string }[]
      >,
      this.models.MarketProduct.find({
        organizationId: principal.organizationId,
        countryCode: { $in: [...scope.countries] },
      })
        .select('productId countryCode')
        .lean(),
    ]);
    const offered = await this.models.Product.find({
      _id: { $in: offers.map((o) => o.productId) },
    })
      .select('sku name')
      .sort({ name: 1 })
      .lean();
    const offeredIn = new Map<string, Set<string>>();
    for (const o of offers) {
      const set = offeredIn.get(String(o.productId)) ?? new Set<string>();
      set.add(o.countryCode);
      offeredIn.set(String(o.productId), set);
    }
    return {
      warehouses: allWarehouses.map((w) => ({
        id: String(w._id),
        name: w.name,
        countryCode: w.countryCode as CountryCode,
      })),
      products: offered.flatMap((p) =>
        [...(offeredIn.get(String(p._id)) ?? [])].map((country) => ({
          id: String(p._id),
          sku: p.sku,
          name: p.name,
          countryCode: country as CountryCode,
        })),
      ),
      batches: batches
        .map((b) => ({
          id: String(b._id),
          countryCode: b.countryCode as CountryCode,
          warehouseId: String(b.warehouseId),
          warehouseName: warehouse.get(String(b.warehouseId)) ?? '',
          productId: String(b.productId),
          sku: product.get(String(b.productId))?.sku ?? '',
          name: product.get(String(b.productId))?.name ?? '',
          batchNumber: b.batchNumber,
          expiresAt: b.expiresAt?.toISOString(),
          quantity: b.quantity,
          reserved: b.reserved,
          expired: Boolean(b.expiresAt && b.expiresAt <= now),
        }))
        .sort(
          (a, b) =>
            a.warehouseName.localeCompare(b.warehouseName) ||
            a.name.localeCompare(b.name) ||
            (a.expiresAt ?? '9').localeCompare(b.expiresAt ?? '9'),
        ),
    };
  }

  /** Checks that every batch equals its history and every market equals its batches. */
  async reconcile(principal: Principal): Promise<Reconciliation> {
    requireScope(principal.roles, 'inventory.outbox.manage');
    const countries = countriesFor(principal.roles, 'inventory.outbox.manage');
    const reports = await Promise.all(
      countries.map((c) => this.stock.reconcile(c)),
    );
    return {
      batches: reports.reduce((n, r) => n + r.batches, 0),
      offers: reports.reduce((n, r) => n + r.offers, 0),
      mismatches: reports.flatMap((r) => r.mismatches),
    };
  }
}

/** The view of work that failed, and a way to try it again. */
export class OutboxAdminService {
  constructor(private readonly models: Pick<Models, 'OutboxEvent'>) {}

  async list(
    principal: Principal,
    status: 'pending' | 'failed' | 'done' | 'processing' = 'failed',
  ): Promise<OutboxList> {
    const scope = requireScope(principal.roles, 'inventory.outbox.manage');
    const events = await this.models.OutboxEvent.find({
      organizationId: principal.organizationId,
      status,
      // The group admin sees everything; a country admin, their own country.
      ...(!isSuperAdmin(principal.roles) && { countryCode: { $in: scope } }),
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return {
      events: events.map((e) => ({
        id: String(e._id),
        type: e.type,
        status: e.status,
        attempts: e.attempts,
        ...(e.lastError && { lastError: e.lastError }),
        ...(e.countryCode && { countryCode: e.countryCode as CountryCode }),
        createdAt: e.createdAt.toISOString(),
        nextAttemptAt: e.nextAttemptAt.toISOString(),
      })),
    };
  }

  /** Puts a failed event back in line, with its tries counted afresh. */
  async retry(principal: Principal, id: string): Promise<void> {
    const scope = requireScope(principal.roles, 'inventory.outbox.manage');
    const retried = await this.models.OutboxEvent.updateOne(
      {
        _id: id,
        organizationId: principal.organizationId,
        status: 'failed',
        ...(!isSuperAdmin(principal.roles) && { countryCode: { $in: scope } }),
      },
      {
        $set: { status: 'pending', attempts: 0, nextAttemptAt: new Date() },
        $unset: { lastError: '' },
      },
    );
    if (retried.modifiedCount !== 1) {
      throw new DomainError('NOT_FOUND', 'No failed event with this ID.');
    }
  }
}

/** What the worker does on a schedule. */
export class InventoryJobs {
  constructor(
    private readonly stock: StockService,
    private readonly alerts: AlertService,
    private readonly outbox: OutboxDispatcher,
  ) {}

  /** Frequent work: events and holds that ran out. */
  async everyMinute() {
    return {
      events: await this.outbox.run(),
      holds: await this.stock.expireHolds(),
    };
  }

  /** Slower work: expired stock and alerts. */
  async everyFiveMinutes() {
    return {
      expired: await this.stock.writeOffExpired(),
      alerts: await this.alerts.evaluate(),
    };
  }
}
