import type {
  CountryCode,
  CurrencyCode,
  PurchaseOrder,
  PurchaseOrderInput,
  PurchaseOrderList,
  Receipt,
  ReceiptInput,
  Supplier,
  SupplierInput,
  SupplierList,
  SupplierUpdate,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import { Types, type Connection, type Model } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import type { Principal } from '../identity/session.service.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';
import { endOfDay } from './adjustment.service.js';
import { addEvent } from './outbox.service.js';
import { StockService } from './stock.service.js';

type ProcurementModels = Pick<
  Models,
  | 'Supplier'
  | 'PurchaseOrder'
  | 'GoodsReceipt'
  | 'Warehouse'
  | 'Product'
  | 'Market'
  | 'Counter'
  | 'User'
  | 'StockBatch'
  | 'StockHold'
  | 'StockMovement'
  | 'MarketProduct'
  | 'OutboxEvent'
>;

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

interface OrderRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: string;
  number: string;
  supplierId: Types.ObjectId;
  warehouseId: Types.ObjectId;
  currency: string;
  status: PurchaseOrder['status'];
  lines: {
    productId: Types.ObjectId;
    quantity: number;
    unitCost: number;
    received: number;
    rejected: number;
  }[];
  notes?: string | null;
  createdBy: Types.ObjectId;
  approvedBy?: Types.ObjectId | null;
  createdAt: Date;
}

/**
 * Buying: suppliers, purchase orders and what arrives against them. An order
 * is approved by someone other than whoever wrote it. Only accepted units
 * enter stock; units turned away are recorded and never counted.
 */
export class ProcurementService {
  private readonly suppliers: ScopedRepository<object>;
  private readonly orders: ScopedRepository<object>;
  private readonly warehouses: ScopedRepository<object>;
  private readonly stock: StockService;

  constructor(
    private readonly connection: Connection,
    private readonly models: ProcurementModels,
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.suppliers = new ScopedRepository(
      models.Supplier as unknown as Model<object>,
    );
    this.orders = new ScopedRepository(
      models.PurchaseOrder as unknown as Model<object>,
    );
    this.warehouses = new ScopedRepository(
      models.Warehouse as unknown as Model<object>,
    );
    this.stock = new StockService(connection, models, now);
  }

  // ---- suppliers ----

  async listSuppliers(principal: Principal): Promise<SupplierList> {
    const scope = scopeFor(principal, 'procurement.receive');
    const suppliers = (await this.suppliers
      .find(scope)
      .sort({ name: 1 })
      .lean()) as unknown as SupplierRecord[];
    return { suppliers: suppliers.map(toSupplier) };
  }

  async createSupplier(
    principal: Principal,
    input: SupplierInput,
  ): Promise<Supplier> {
    const scope = scopeFor(principal, 'procurement.manage');
    if (!scope.countries.includes(input.countryCode)) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this.');
    }
    try {
      return await inTransaction(this.connection, async (session) => {
        const model = this.models.Supplier as unknown as Model<object>;
        const [created] = await model.insertMany(
          [
            {
              organizationId: principal.organizationId,
              countryCode: input.countryCode,
              code: input.code,
              name: input.name,
              ...(input.contactName && { contactName: input.contactName }),
              ...(input.email && { email: input.email }),
              ...(input.phone && { phone: input.phone }),
              isActive: true,
            } as never,
          ],
          { session },
        );
        const saved = created!.toObject() as unknown as SupplierRecord;
        await this.audit?.record(
          {
            organizationId: principal.organizationId,
            countryCode: input.countryCode,
            actorUserId: principal.userId,
            action: 'supplier.created',
            targetType: 'supplier',
            targetId: String(saved._id),
            summary: `Supplier ${input.name} added`,
          },
          session,
        );
        return toSupplier(saved);
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'This code is already used in this country.',
        );
      }
      throw error;
    }
  }

  async updateSupplier(
    principal: Principal,
    id: string,
    changes: SupplierUpdate,
  ): Promise<Supplier> {
    const scope = scopeFor(principal, 'procurement.manage');
    const { contactName, email, phone, ...rest } = changes;
    const set: Record<string, unknown> = { ...rest };
    const unset: Record<string, ''> = {};
    for (const [key, value] of Object.entries({ contactName, email, phone })) {
      if (value === null) unset[key] = '';
      else if (value !== undefined) set[key] = value;
    }
    return inTransaction(this.connection, async (session) => {
      const before = (await this.suppliers
        .findOneAndUpdate(
          scope,
          { _id: id } as never,
          {
            ...(Object.keys(set).length > 0 && { $set: set }),
            ...(Object.keys(unset).length > 0 && { $unset: unset }),
          } as never,
          { session, returnDocument: 'before' },
        )
        .lean()) as unknown as SupplierRecord | null;
      if (!before) throw new DomainError('NOT_FOUND', 'Supplier not found.');
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: before.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'supplier.updated',
          targetType: 'supplier',
          targetId: id,
          summary: `Supplier ${before.name} changed`,
          before: Object.fromEntries(
            Object.keys(changes).map((k) => [k, (before as never)[k] ?? null]),
          ),
          after: changes as never,
        },
        session,
      );
      const after = (await this.suppliers
        .findOne(scope, { _id: id } as never)
        .session(session)
        .lean()) as unknown as SupplierRecord;
      return toSupplier(after);
    });
  }

  // ---- purchase orders ----

  async listOrders(principal: Principal): Promise<PurchaseOrderList> {
    const scope = scopeFor(principal, 'procurement.receive');
    const records = (await this.orders
      .find(scope)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()) as unknown as OrderRecord[];
    return { orders: await this.present(records) };
  }

  async createOrder(
    principal: Principal,
    input: PurchaseOrderInput,
  ): Promise<PurchaseOrder> {
    const scope = scopeFor(principal, 'procurement.manage');
    const supplier = (await this.suppliers
      .findOne(scope, { _id: input.supplierId, isActive: true } as never)
      .lean()) as unknown as SupplierRecord | null;
    if (!supplier) throw new DomainError('NOT_FOUND', 'Supplier not found.');
    const warehouse = (await this.warehouses
      .findOne(scope, { _id: input.warehouseId, isEnabled: true } as never)
      .lean()) as unknown as {
      _id: Types.ObjectId;
      countryCode: string;
    } | null;
    if (!warehouse) throw new DomainError('NOT_FOUND', 'Warehouse not found.');
    if (warehouse.countryCode !== supplier.countryCode) {
      throw new DomainError(
        'INVALID',
        'The supplier and the warehouse must be in the same country.',
      );
    }
    const countryCode = supplier.countryCode as CountryCode;
    const [market, products] = await Promise.all([
      this.models.Market.findOne({ countryCode }).lean(),
      this.models.Product.find({
        _id: { $in: input.lines.map((l) => l.productId) },
        organizationId: principal.organizationId,
      })
        .select('_id')
        .lean(),
    ]);
    if (products.length !== input.lines.length) {
      throw new DomainError('NOT_FOUND', 'Product not found.');
    }
    const number = await this.nextNumber('PO', countryCode, 'purchase');

    return inTransaction(this.connection, async (session) => {
      const model = this.models.PurchaseOrder as unknown as Model<object>;
      const [created] = await model.insertMany(
        [
          {
            organizationId: principal.organizationId,
            countryCode,
            number,
            supplierId: supplier._id,
            warehouseId: warehouse._id,
            currency: market!.currency,
            status: 'draft',
            lines: input.lines.map((l) => ({ ...l, received: 0, rejected: 0 })),
            ...(input.notes && { notes: input.notes }),
            createdBy: principal.userId,
          } as never,
        ],
        { session },
      );
      const saved = created!.toObject() as unknown as OrderRecord;
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode,
          actorUserId: principal.userId,
          action: 'purchase_order.created',
          targetType: 'purchaseOrder',
          targetId: String(saved._id),
          summary: `Purchase order ${number} written for ${supplier.name}`,
        },
        session,
      );
      return (await this.present([saved], session))[0]!;
    });
  }

  /** Approves an order. Never the person who wrote it. */
  async approve(principal: Principal, id: string): Promise<PurchaseOrder> {
    const scope = scopeFor(principal, 'procurement.approve');
    const order = (await this.orders
      .findOne(scope, { _id: id } as never)
      .lean()) as unknown as OrderRecord | null;
    if (!order) throw new DomainError('NOT_FOUND', 'Purchase order not found.');
    if (String(order.createdBy) === principal.userId) {
      throw new DomainError(
        'FORBIDDEN',
        'Someone else has to approve an order you wrote.',
      );
    }
    return inTransaction(this.connection, async (session) => {
      const approved = (await this.orders
        .findOneAndUpdate(
          scope,
          { _id: id, status: 'draft' } as never,
          {
            $set: {
              status: 'approved',
              approvedBy: principal.userId,
              approvedAt: this.now(),
            },
          } as never,
          { session, returnDocument: 'after' },
        )
        .lean()) as unknown as OrderRecord | null;
      if (!approved) {
        throw new DomainError(
          'CONFLICT',
          'Only a draft order can be approved.',
        );
      }
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'purchase_order.approved',
          targetType: 'purchaseOrder',
          targetId: id,
          summary: `Purchase order ${order.number} approved`,
          before: { status: 'draft' },
          after: { status: 'approved' },
        },
        session,
      );
      await addEvent(this.models, session, {
        organizationId: principal.organizationId,
        countryCode: order.countryCode,
        type: 'purchase_order.approved',
        payload: { purchaseOrderId: id, number: order.number },
        now: this.now(),
      });
      return (await this.present([approved], session))[0]!;
    });
  }

  /** Cancels an order that nothing has arrived for. */
  async cancel(principal: Principal, id: string): Promise<PurchaseOrder> {
    const scope = scopeFor(principal, 'procurement.manage');
    return inTransaction(this.connection, async (session) => {
      const cancelled = (await this.orders
        .findOneAndUpdate(
          scope,
          {
            _id: id,
            status: { $in: ['draft', 'approved'] },
            // Nothing has been received on any line.
            lines: {
              $not: {
                $elemMatch: {
                  $or: [{ received: { $gt: 0 } }, { rejected: { $gt: 0 } }],
                },
              },
            },
          } as never,
          { $set: { status: 'cancelled', cancelledAt: this.now() } } as never,
          { session, returnDocument: 'after' },
        )
        .lean()) as unknown as OrderRecord | null;
      if (!cancelled) {
        const exists = await this.orders.exists(scope, { _id: id } as never);
        throw exists
          ? new DomainError(
              'CONFLICT',
              'This order can no longer be cancelled: goods have arrived or it is closed.',
            )
          : new DomainError('NOT_FOUND', 'Purchase order not found.');
      }
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: cancelled.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'purchase_order.cancelled',
          targetType: 'purchaseOrder',
          targetId: id,
          summary: `Purchase order ${cancelled.number} cancelled`,
        },
        session,
      );
      return (await this.present([cancelled], session))[0]!;
    });
  }

  // ---- goods receipts ----

  /**
   * Records a delivery against an approved order. Accepted units enter stock in
   * the batch named for them; rejected units are noted and never counted. More
   * than is still outstanding cannot be received.
   */
  async receive(
    principal: Principal,
    id: string,
    input: ReceiptInput,
  ): Promise<Receipt> {
    const scope = scopeFor(principal, 'procurement.receive');
    const exists = await this.orders.exists(scope, { _id: id } as never);
    if (!exists)
      throw new DomainError('NOT_FOUND', 'Purchase order not found.');

    const result = await inTransaction(this.connection, async (session) => {
      const order = (await this.orders
        .findOne(scope, { _id: id } as never)
        .session(session)
        .lean()) as unknown as OrderRecord;
      if (
        order.status !== 'approved' &&
        order.status !== 'partially_received'
      ) {
        throw new DomainError(
          'CONFLICT',
          'Goods can be received only against an approved order.',
        );
      }
      const now = this.now();
      const sets: Record<string, number> = {};
      const lines = input.lines.map((line) => {
        const index = order.lines.findIndex(
          (l) => String(l.productId) === line.productId,
        );
        if (index < 0) {
          throw new DomainError(
            'INVALID',
            'That product is not on this order.',
          );
        }
        const ordered = order.lines[index]!;
        const outstanding = ordered.quantity - ordered.received;
        if (line.accepted + line.rejected > outstanding) {
          throw new DomainError(
            'INVALID',
            `More arrived than is still outstanding (${outstanding}).`,
          );
        }
        if (line.expiresOn && endOfDay(line.expiresOn) <= now) {
          throw new DomainError(
            'INVALID',
            'The expiry date has already passed.',
          );
        }
        sets[`lines.${index}.received`] = ordered.received + line.accepted;
        sets[`lines.${index}.rejected`] = ordered.rejected + line.rejected;
        return line;
      });

      const complete = order.lines.every((l, index) => {
        const received = sets[`lines.${index}.received`] ?? l.received;
        return received >= l.quantity;
      });
      await this.orders.updateOne(
        scope,
        { _id: id } as never,
        {
          $set: {
            ...sets,
            status: complete ? 'received' : 'partially_received',
          },
        } as never,
        { session },
      );

      const number = await this.nextNumber(
        'GR',
        order.countryCode as CountryCode,
        'receipt',
      );
      const receiptId = new Types.ObjectId();
      for (const line of lines) {
        // Only accepted units enter stock.
        if (line.accepted === 0) continue;
        await this.stock.receive(
          session,
          {
            warehouseId: order.warehouseId,
            productId: line.productId,
            quantity: line.accepted,
            batchNumber: line.batchNumber,
            expiresAt: line.expiresOn ? endOfDay(line.expiresOn) : undefined,
          },
          {
            organizationId: order.organizationId,
            countryCode: order.countryCode as CountryCode,
            kind: 'receipt',
            reason: `received on ${order.number}`,
            actorUserId: principal.userId,
            refType: 'goodsReceipt',
            refId: receiptId,
          },
        );
      }
      const model = this.models.GoodsReceipt as unknown as Model<object>;
      const [created] = await model.insertMany(
        [
          {
            _id: receiptId,
            organizationId: order.organizationId,
            countryCode: order.countryCode,
            number,
            purchaseOrderId: order._id,
            warehouseId: order.warehouseId,
            lines: lines.map((l) => ({
              productId: l.productId,
              accepted: l.accepted,
              rejected: l.rejected,
              batchNumber: l.batchNumber ?? '-',
              ...(l.expiresOn && { expiresAt: endOfDay(l.expiresOn) }),
              ...(l.rejectReason && { rejectReason: l.rejectReason }),
            })),
            receivedBy: principal.userId,
          } as never,
        ],
        { session },
      );
      const accepted = lines.reduce((sum, l) => sum + l.accepted, 0);
      const rejected = lines.reduce((sum, l) => sum + l.rejected, 0);
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'goods.received',
          targetType: 'goodsReceipt',
          targetId: String(receiptId),
          summary: `${number} on ${order.number}: ${accepted} accepted, ${rejected} rejected`,
          after: { accepted, rejected },
        },
        session,
      );
      await addEvent(this.models, session, {
        organizationId: principal.organizationId,
        countryCode: order.countryCode,
        type: 'goods.received',
        payload: { receiptId: String(receiptId), number, accepted, rejected },
        now,
      });
      return {
        created: created!.toObject() as unknown as ReceiptRecord,
        order,
      };
    });
    return this.presentReceipt(result.created, result.order.number);
  }

  async listReceipts(
    principal: Principal,
    orderId: string,
  ): Promise<Receipt[]> {
    const scope = scopeFor(principal, 'procurement.receive');
    const order = (await this.orders
      .findOne(scope, { _id: orderId } as never)
      .lean()) as unknown as OrderRecord | null;
    if (!order) throw new DomainError('NOT_FOUND', 'Purchase order not found.');
    const receipts = await this.models.GoodsReceipt.find({
      purchaseOrderId: order._id,
    })
      .sort({ createdAt: -1 })
      .lean();
    return Promise.all(
      receipts.map((r) => this.presentReceipt(r, order.number)),
    );
  }

  // ---- helpers ----

  private async nextNumber(
    prefix: 'PO' | 'GR',
    countryCode: CountryCode,
    sequence: string,
  ): Promise<string> {
    const year = this.now().getUTCFullYear();
    const counter = await this.models.Counter.findOneAndUpdate(
      { _id: `${sequence}-${countryCode}-${year}` },
      { $inc: { value: 1 } },
      { upsert: true, returnDocument: 'after' },
    ).orFail();
    return `${prefix}-${countryCode}-${year}-${String(counter.value).padStart(5, '0')}`;
  }

  private async present(
    records: OrderRecord[],
    session?: import('mongoose').ClientSession,
  ): Promise<PurchaseOrder[]> {
    const [suppliers, warehouses, products, users] = await Promise.all([
      this.models.Supplier.find({
        _id: { $in: records.map((r) => r.supplierId) },
      })
        .select('name')
        .session(session ?? null)
        .lean(),
      this.models.Warehouse.find({
        _id: { $in: records.map((r) => r.warehouseId) },
      })
        .select('name')
        .session(session ?? null)
        .lean(),
      this.models.Product.find({
        _id: { $in: records.flatMap((r) => r.lines.map((l) => l.productId)) },
      })
        .select('sku name')
        .session(session ?? null)
        .lean(),
      this.models.User.find({
        _id: {
          $in: records.flatMap((r) => [
            r.createdBy,
            ...(r.approvedBy ? [r.approvedBy] : []),
          ]),
        },
      })
        .select('name')
        .session(session ?? null)
        .lean(),
    ]);
    const name = <T extends { _id: { toString(): string }; name: string }>(
      list: T[],
    ) => new Map(list.map((x) => [String(x._id), x.name]));
    const supplier = name(suppliers);
    const warehouse = name(warehouses);
    const user = name(users);
    const product = new Map(products.map((p) => [String(p._id), p]));
    return records.map((r) => ({
      id: String(r._id),
      number: r.number,
      countryCode: r.countryCode as CountryCode,
      currency: r.currency as CurrencyCode,
      supplierName: supplier.get(String(r.supplierId)) ?? '',
      warehouseName: warehouse.get(String(r.warehouseId)) ?? '',
      status: r.status,
      lines: r.lines.map((l) => ({
        productId: String(l.productId),
        sku: product.get(String(l.productId))?.sku ?? '',
        name: product.get(String(l.productId))?.name ?? '',
        quantity: l.quantity,
        unitCost: l.unitCost,
        received: l.received,
        rejected: l.rejected,
      })),
      total: r.lines.reduce((sum, l) => sum + l.quantity * l.unitCost, 0),
      notes: r.notes ?? undefined,
      createdByName: user.get(String(r.createdBy)),
      approvedByName: r.approvedBy ? user.get(String(r.approvedBy)) : undefined,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private async presentReceipt(
    receipt: ReceiptRecord,
    orderNumber: string,
  ): Promise<Receipt> {
    const [products, user] = await Promise.all([
      this.models.Product.find({
        _id: { $in: receipt.lines.map((l) => l.productId) },
      })
        .select('sku name')
        .lean(),
      this.models.User.findById(receipt.receivedBy).select('name').lean(),
    ]);
    const product = new Map(products.map((p) => [String(p._id), p]));
    return {
      id: receipt._id.toString(),
      number: receipt.number,
      purchaseOrderNumber: orderNumber,
      lines: receipt.lines.map((l) => ({
        sku: product.get(String(l.productId))?.sku ?? '',
        name: product.get(String(l.productId))?.name ?? '',
        accepted: l.accepted,
        rejected: l.rejected,
        batchNumber: l.batchNumber,
        ...(l.expiresAt && { expiresAt: l.expiresAt.toISOString() }),
        ...(l.rejectReason && { rejectReason: l.rejectReason }),
      })),
      receivedByName: user?.name,
      createdAt: receipt.createdAt.toISOString(),
    };
  }
}

interface ReceiptRecord {
  _id: { toString(): string };
  number: string;
  lines: {
    productId: Types.ObjectId;
    accepted: number;
    rejected: number;
    batchNumber: string;
    expiresAt?: Date | null;
    rejectReason?: string | null;
  }[];
  receivedBy: Types.ObjectId;
  createdAt: Date;
}

interface SupplierRecord {
  _id: Types.ObjectId;
  countryCode: string;
  code: string;
  name: string;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  isActive: boolean;
}

const toSupplier = (s: SupplierRecord): Supplier => ({
  id: String(s._id),
  countryCode: s.countryCode as CountryCode,
  code: s.code,
  name: s.name,
  contactName: s.contactName ?? undefined,
  email: s.email ?? undefined,
  phone: s.phone ?? undefined,
  isActive: s.isActive,
});
