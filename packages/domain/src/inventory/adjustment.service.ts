import { DEFAULT_BATCH, type Models } from '@mst/db';
import type {
  Adjustment,
  AdjustmentDecision,
  AdjustmentList,
  AdjustmentRequest,
  CountryCode,
} from '@mst/contracts';
import type { Connection, Model, Types } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import type { Principal } from '../identity/session.service.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';
import { addEvent } from './outbox.service.js';
import { StockService } from './stock.service.js';

type AdjustModels = Pick<
  Models,
  | 'StockAdjustment'
  | 'StockBatch'
  | 'StockHold'
  | 'StockMovement'
  | 'MarketProduct'
  | 'Warehouse'
  | 'Product'
  | 'User'
  | 'OutboxEvent'
>;

/** The last moment of a calendar day, in UTC: a batch can be sold through it. */
export const endOfDay = (day: string) => new Date(`${day}T23:59:59.999Z`);

interface AdjustmentRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: string;
  warehouseId: Types.ObjectId;
  productId: Types.ObjectId;
  batchNumber: string;
  expiresAt?: Date | null;
  quantityChange: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedBy: Types.ObjectId;
  decidedBy?: Types.ObjectId | null;
  decisionNote?: string | null;
  createdAt: Date;
}

/**
 * Corrections to stock: loss, damage, or a count that found more. A request
 * changes nothing. Another person with the right to approve decides, and only
 * an approval changes the stock.
 */
export class AdjustmentService {
  private readonly requests: ScopedRepository<object>;
  private readonly warehouses: ScopedRepository<object>;
  private readonly stock: StockService;

  constructor(
    private readonly connection: Connection,
    private readonly models: AdjustModels,
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.requests = new ScopedRepository(
      models.StockAdjustment as unknown as Model<object>,
    );
    this.warehouses = new ScopedRepository(
      models.Warehouse as unknown as Model<object>,
    );
    this.stock = new StockService(connection, models, now);
  }

  async request(
    principal: Principal,
    input: AdjustmentRequest,
  ): Promise<Adjustment> {
    const scope = scopeFor(principal, 'inventory.adjust.request');
    const warehouse = (await this.warehouses
      .findOne(scope, { _id: input.warehouseId } as never)
      .lean()) as unknown as {
      _id: Types.ObjectId;
      countryCode: string;
      name: string;
    } | null;
    if (!warehouse) throw new DomainError('NOT_FOUND', 'Warehouse not found.');
    const product = await this.models.Product.findOne({
      _id: input.productId,
      organizationId: principal.organizationId,
    }).lean();
    if (!product) throw new DomainError('NOT_FOUND', 'Product not found.');
    if (input.expiresOn && input.quantityChange < 0) {
      throw new DomainError(
        'INVALID',
        'An expiry date is for stock that is added.',
      );
    }

    const batchNumber = input.batchNumber ?? DEFAULT_BATCH;
    if (input.quantityChange < 0 && input.batchNumber) {
      const batch = await this.models.StockBatch.exists({
        warehouseId: warehouse._id,
        productId: input.productId,
        batchNumber,
      });
      if (!batch)
        throw new DomainError('INVALID', 'That batch does not exist.');
    }

    const created = await inTransaction(this.connection, async (session) => {
      const model = this.models.StockAdjustment as unknown as Model<object>;
      const [saved] = await model.insertMany(
        [
          {
            organizationId: principal.organizationId,
            countryCode: warehouse.countryCode,
            warehouseId: warehouse._id,
            productId: input.productId,
            batchNumber,
            ...(input.expiresOn && { expiresAt: endOfDay(input.expiresOn) }),
            quantityChange: input.quantityChange,
            reason: input.reason,
            status: 'pending',
            requestedBy: principal.userId,
          } as never,
        ],
        { session },
      );
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: warehouse.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'stock.adjustment_requested',
          targetType: 'stockAdjustment',
          targetId: String(saved!._id),
          summary: `Asked to change ${product.sku} by ${input.quantityChange} (${input.reason})`,
          after: { quantityChange: input.quantityChange },
        },
        session,
      );
      return saved!.toObject() as unknown as AdjustmentRecord;
    });
    return (await this.present([created]))[0]!;
  }

  async list(principal: Principal): Promise<AdjustmentList> {
    const scope = scopeFor(principal, 'inventory.stock.read');
    const records = (await this.requests
      .find(scope)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean()) as unknown as AdjustmentRecord[];
    // Waiting requests first, for the person who has to decide.
    records.sort(
      (a, b) =>
        Number(b.status === 'pending') - Number(a.status === 'pending') ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );
    return { adjustments: await this.present(records) };
  }

  /** Approves or rejects a request. Never the person who made it. */
  async decide(
    principal: Principal,
    id: string,
    approve: boolean,
    input: AdjustmentDecision = {},
  ): Promise<Adjustment> {
    const scope = scopeFor(principal, 'inventory.adjust.approve');
    const request = (await this.requests
      .findOne(scope, { _id: id } as never)
      .lean()) as unknown as AdjustmentRecord | null;
    if (!request) throw new DomainError('NOT_FOUND', 'Request not found.');
    if (String(request.requestedBy) === principal.userId) {
      throw new DomainError(
        'FORBIDDEN',
        'Someone else has to decide on a request you made.',
      );
    }

    const decided = await inTransaction(this.connection, async (session) => {
      // The first decision wins; a second finds it already decided.
      const claimed = (await this.requests
        .findOneAndUpdate(
          scope,
          { _id: id, status: 'pending' } as never,
          {
            $set: {
              status: approve ? 'approved' : 'rejected',
              decidedBy: principal.userId,
              decidedAt: this.now(),
              ...(input.note && { decisionNote: input.note }),
            },
          } as never,
          { session, returnDocument: 'after' },
        )
        .lean()) as unknown as AdjustmentRecord | null;
      if (!claimed) {
        throw new DomainError(
          'CONFLICT',
          'This request has already been decided.',
        );
      }
      if (approve) {
        // A loss that the stock can no longer cover fails, and the request stays open.
        await this.stock.adjust(
          session,
          {
            warehouseId: request.warehouseId,
            productId: request.productId,
            quantityChange: request.quantityChange,
            batchNumber: request.batchNumber,
            expiresAt: request.expiresAt ?? undefined,
          },
          {
            organizationId: request.organizationId,
            countryCode: request.countryCode as CountryCode,
            kind: 'adjustment',
            reason: request.reason,
            actorUserId: principal.userId,
            refType: 'stockAdjustment',
            refId: request._id,
          },
        );
      }
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: request.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: approve
            ? 'stock.adjustment_approved'
            : 'stock.adjustment_rejected',
          targetType: 'stockAdjustment',
          targetId: id,
          summary: `${approve ? 'Approved' : 'Rejected'} a change of ${request.quantityChange}`,
          before: { status: 'pending' },
          after: { status: claimed.status },
        },
        session,
      );
      await addEvent(this.models, session, {
        organizationId: principal.organizationId,
        countryCode: request.countryCode,
        type: 'stock.adjustment_decided',
        payload: { adjustmentId: id, approved: approve },
        now: this.now(),
      });
      return claimed;
    });
    return (await this.present([decided]))[0]!;
  }

  private async present(records: AdjustmentRecord[]): Promise<Adjustment[]> {
    const [warehouses, products, users] = await Promise.all([
      this.models.Warehouse.find({
        _id: { $in: records.map((r) => r.warehouseId) },
      })
        .select('name')
        .lean(),
      this.models.Product.find({
        _id: { $in: records.map((r) => r.productId) },
      })
        .select('sku name')
        .lean(),
      this.models.User.find({
        _id: {
          $in: records.flatMap((r) => [
            r.requestedBy,
            ...(r.decidedBy ? [r.decidedBy] : []),
          ]),
        },
      })
        .select('name')
        .lean(),
    ]);
    const warehouse = new Map(warehouses.map((w) => [String(w._id), w.name]));
    const product = new Map(products.map((p) => [String(p._id), p]));
    const user = new Map(users.map((u) => [String(u._id), u.name]));
    return records.map((r) => ({
      id: String(r._id),
      countryCode: r.countryCode as CountryCode,
      warehouseName: warehouse.get(String(r.warehouseId)) ?? '',
      sku: product.get(String(r.productId))?.sku ?? '',
      name: product.get(String(r.productId))?.name ?? '',
      batchNumber: r.batchNumber,
      quantityChange: r.quantityChange,
      reason: r.reason,
      status: r.status,
      requestedByName: user.get(String(r.requestedBy)),
      decidedByName: r.decidedBy ? user.get(String(r.decidedBy)) : undefined,
      decisionNote: r.decisionNote ?? undefined,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
