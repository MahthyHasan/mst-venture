import type {
  CountryCode,
  Transfer,
  TransferList,
  TransferRequest,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import { Types, type Connection, type Model } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import type { Principal } from '../identity/session.service.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';
import { addEvent } from './outbox.service.js';
import { StockService } from './stock.service.js';

type TransferModels = Pick<
  Models,
  | 'StockTransfer'
  | 'StockBatch'
  | 'StockHold'
  | 'StockMovement'
  | 'MarketProduct'
  | 'Warehouse'
  | 'Product'
  | 'Counter'
  | 'OutboxEvent'
>;

interface TransferRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: string;
  number: string;
  fromWarehouseId: Types.ObjectId;
  toWarehouseId: Types.ObjectId;
  status: 'in_transit' | 'received' | 'cancelled';
  lines: {
    productId: Types.ObjectId;
    quantity: number;
    batches: {
      batchNumber: string;
      expiresAt?: Date | null;
      quantity: number;
    }[];
  }[];
  createdAt: Date;
}

/**
 * Moves stock between two warehouses of one country. Stock that is on the way
 * has left the first warehouse and is not yet in the second, so it is not for
 * sale. The same batches arrive that left.
 */
export class TransferService {
  private readonly transfers: ScopedRepository<object>;
  private readonly warehouses: ScopedRepository<object>;
  private readonly stock: StockService;

  constructor(
    private readonly connection: Connection,
    private readonly models: TransferModels,
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.transfers = new ScopedRepository(
      models.StockTransfer as unknown as Model<object>,
    );
    this.warehouses = new ScopedRepository(
      models.Warehouse as unknown as Model<object>,
    );
    this.stock = new StockService(connection, models, now);
  }

  async list(principal: Principal): Promise<TransferList> {
    const scope = scopeFor(principal, 'inventory.stock.read');
    const records = (await this.transfers
      .find(scope)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()) as unknown as TransferRecord[];
    return { transfers: await this.present(records) };
  }

  /** Takes the stock out of the first warehouse and sends it on its way. */
  async create(
    principal: Principal,
    input: TransferRequest,
  ): Promise<Transfer> {
    const scope = scopeFor(principal, 'inventory.transfer.manage');
    if (input.fromWarehouseId === input.toWarehouseId) {
      throw new DomainError('INVALID', 'Choose two different warehouses.');
    }
    const found = (await this.warehouses
      .find(scope, {
        _id: { $in: [input.fromWarehouseId, input.toWarehouseId] },
        isEnabled: true,
      } as never)
      .lean()) as unknown as { _id: Types.ObjectId; countryCode: string }[];
    const from = found.find((w) => String(w._id) === input.fromWarehouseId);
    const to = found.find((w) => String(w._id) === input.toWarehouseId);
    if (!from || !to)
      throw new DomainError('NOT_FOUND', 'Warehouse not found.');
    if (from.countryCode !== to.countryCode) {
      throw new DomainError(
        'INVALID',
        'Stock moves only between warehouses of the same country.',
      );
    }
    const countryCode = from.countryCode as CountryCode;
    const products = await this.models.Product.find({
      _id: { $in: input.lines.map((l) => l.productId) },
      organizationId: principal.organizationId,
    })
      .select('sku name')
      .lean();
    if (products.length !== input.lines.length) {
      throw new DomainError('NOT_FOUND', 'Product not found.');
    }
    const number = await this.nextNumber(countryCode);

    const saved = await inTransaction(this.connection, async (session) => {
      const transferId = new Types.ObjectId();
      const lines = [];
      for (const line of input.lines) {
        const name = products.find(
          (p) => String(p._id) === line.productId,
        )!.name;
        // The batches that expire first leave first, and never an expired one.
        const batches = (
          await this.models.StockBatch.find({
            warehouseId: from._id,
            productId: line.productId,
            quantity: { $gt: 0 },
            $or: [{ expiresAt: null }, { expiresAt: { $gt: this.now() } }],
          })
            .session(session)
            .lean()
        ).sort(
          (a, b) =>
            (a.expiresAt?.getTime() ?? Infinity) -
              (b.expiresAt?.getTime() ?? Infinity) ||
            a.receivedAt.getTime() - b.receivedAt.getTime(),
        );
        let remaining = line.quantity;
        const taken = [];
        for (const batch of batches) {
          if (remaining === 0) break;
          const take = Math.min(batch.quantity, remaining);
          await this.stock.move(
            session,
            batch,
            { available: -take, reserved: 0 },
            {
              organizationId: principal.organizationId,
              countryCode,
              kind: 'transfer_out',
              reason: `transfer ${number} dispatched`,
              actorUserId: principal.userId,
              refType: 'stockTransfer',
              refId: transferId,
            },
          );
          taken.push({
            batchNumber: batch.batchNumber,
            ...(batch.expiresAt && { expiresAt: batch.expiresAt }),
            quantity: take,
          });
          remaining -= take;
        }
        if (remaining > 0) {
          throw new DomainError(
            'CONFLICT',
            `There is not enough free stock of ${name} to send.`,
          );
        }
        lines.push({
          productId: line.productId,
          quantity: line.quantity,
          batches: taken,
        });
      }

      const model = this.models.StockTransfer as unknown as Model<object>;
      const [created] = await model.insertMany(
        [
          {
            _id: transferId,
            organizationId: principal.organizationId,
            countryCode,
            number,
            fromWarehouseId: from._id,
            toWarehouseId: to._id,
            status: 'in_transit',
            lines,
            createdBy: principal.userId,
          } as never,
        ],
        { session },
      );
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode,
          actorUserId: principal.userId,
          action: 'stock.transfer_sent',
          targetType: 'stockTransfer',
          targetId: String(transferId),
          summary: `Transfer ${number} sent (${input.lines.length} products)`,
        },
        session,
      );
      await addEvent(this.models, session, {
        organizationId: principal.organizationId,
        countryCode,
        type: 'stock.transfer_dispatched',
        payload: { transferId: String(transferId), number },
        now: this.now(),
      });
      return created!.toObject() as unknown as TransferRecord;
    });
    return (await this.present([saved]))[0]!;
  }

  /** The stock arrives, in the same batches that left. */
  receive(principal: Principal, id: string): Promise<Transfer> {
    return this.finish(principal, id, 'received');
  }

  /** The stock is sent back to where it came from. */
  cancel(principal: Principal, id: string): Promise<Transfer> {
    return this.finish(principal, id, 'cancelled');
  }

  private async finish(
    principal: Principal,
    id: string,
    status: 'received' | 'cancelled',
  ): Promise<Transfer> {
    const scope = scopeFor(principal, 'inventory.transfer.manage');
    const exists = await this.transfers.exists(scope, { _id: id } as never);
    if (!exists) throw new DomainError('NOT_FOUND', 'Transfer not found.');

    const done = await inTransaction(this.connection, async (session) => {
      // Only the first to finish it does the work.
      const claimed = (await this.transfers
        .findOneAndUpdate(
          scope,
          { _id: id, status: 'in_transit' } as never,
          {
            $set: {
              status,
              closedBy: principal.userId,
              closedAt: this.now(),
            },
          } as never,
          { session, returnDocument: 'after' },
        )
        .lean()) as unknown as TransferRecord | null;
      if (!claimed) {
        throw new DomainError('CONFLICT', 'This transfer is already finished.');
      }
      const target =
        status === 'received' ? claimed.toWarehouseId : claimed.fromWarehouseId;
      for (const line of claimed.lines) {
        for (const batch of line.batches) {
          await this.stock.receive(
            session,
            {
              warehouseId: target,
              productId: line.productId,
              quantity: batch.quantity,
              batchNumber: batch.batchNumber,
              expiresAt: batch.expiresAt ?? undefined,
            },
            {
              organizationId: claimed.organizationId,
              countryCode: claimed.countryCode as CountryCode,
              kind: 'transfer_in',
              reason:
                status === 'received'
                  ? `transfer ${claimed.number} received`
                  : `transfer ${claimed.number} sent back`,
              actorUserId: principal.userId,
              refType: 'stockTransfer',
              refId: claimed._id,
            },
          );
        }
      }
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: claimed.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: `stock.transfer_${status}`,
          targetType: 'stockTransfer',
          targetId: id,
          summary: `Transfer ${claimed.number} ${status === 'received' ? 'received' : 'cancelled'}`,
          before: { status: 'in_transit' },
          after: { status },
        },
        session,
      );
      return claimed;
    });
    return (await this.present([done]))[0]!;
  }

  private async nextNumber(countryCode: CountryCode): Promise<string> {
    const year = this.now().getUTCFullYear();
    const counter = await this.models.Counter.findOneAndUpdate(
      { _id: `transfer-${countryCode}-${year}` },
      { $inc: { value: 1 } },
      { upsert: true, returnDocument: 'after' },
    ).orFail();
    return `TR-${countryCode}-${year}-${String(counter.value).padStart(5, '0')}`;
  }

  private async present(records: TransferRecord[]): Promise<Transfer[]> {
    const [warehouses, products] = await Promise.all([
      this.models.Warehouse.find({
        _id: {
          $in: records.flatMap((r) => [r.fromWarehouseId, r.toWarehouseId]),
        },
      })
        .select('name')
        .lean(),
      this.models.Product.find({
        _id: { $in: records.flatMap((r) => r.lines.map((l) => l.productId)) },
      })
        .select('sku name')
        .lean(),
    ]);
    const warehouse = new Map(warehouses.map((w) => [String(w._id), w.name]));
    const product = new Map(products.map((p) => [String(p._id), p]));
    return records.map((r) => ({
      id: String(r._id),
      number: r.number,
      countryCode: r.countryCode as CountryCode,
      fromName: warehouse.get(String(r.fromWarehouseId)) ?? '',
      toName: warehouse.get(String(r.toWarehouseId)) ?? '',
      status: r.status,
      lines: r.lines.map((l) => ({
        productId: String(l.productId),
        sku: product.get(String(l.productId))?.sku ?? '',
        name: product.get(String(l.productId))?.name ?? '',
        quantity: l.quantity,
      })),
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
