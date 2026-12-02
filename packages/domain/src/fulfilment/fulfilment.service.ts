import type {
  BuyerSubstitution,
  CountryCode,
  Label,
  PackRequest,
  PickList,
  PickLineView,
  PickRequest,
  Queue,
  MeasureRequest,
  ShortRequest,
  SubstituteRequest,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { ClientSession, Connection, Model, Types } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import { countriesFor } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';
import { addEvent } from '../inventory/outbox.service.js';
import { StockService } from '../inventory/stock.service.js';
import type { PaymentService } from '../payments/payment.service.js';
import type {
  PayableOrder,
  PaymentRecord,
} from '../payments/payment.service.js';
import {
  calculateOrder,
  couponDiscount,
  weighedTotal,
} from '../pricing/pricing.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';

type FulfilmentModels = Pick<
  Models,
  | 'Order'
  | 'PickList'
  | 'Product'
  | 'MarketProduct'
  | 'StockHold'
  | 'StockBatch'
  | 'StockMovement'
  | 'Warehouse'
  | 'TaxRate'
  | 'Coupon'
  | 'User'
  | 'Payment'
  | 'Refund'
  | 'OutboxEvent'
>;

/** How long a buyer has to answer a proposed replacement. */
export const SUBSTITUTION_WINDOW_MINUTES = 30;

/** A weight outside this share of the expected weight is probably a typing error. */
const WEIGHT_MIN = 0.5;
const WEIGHT_MAX = 2;

interface Allocation {
  batchNumber: string;
  expiresAt?: Date | null;
  quantity: number;
}

interface Substitution {
  productId: Types.ObjectId;
  marketProductId: Types.ObjectId;
  sku: string;
  name: string;
  unit: string;
  barcode?: string | null;
  unitPrice: number;
  taxRateBps?: number | null;
  taxMode?: 'inclusive' | 'exclusive' | null;
  quantity: number;
  pickedQuantity: number;
  status: 'proposed' | 'approved' | 'rejected' | 'expired';
  proposedByUserId: Types.ObjectId;
  proposedAt: Date;
  expiresAt: Date;
  decidedAt?: Date | null;
  holdId?: Types.ObjectId | null;
  allocations: Allocation[];
}

interface Line {
  productId: Types.ObjectId;
  marketProductId: Types.ObjectId;
  sku: string;
  name: string;
  unit: string;
  barcode?: string | null;
  orderedQuantity: number;
  pickedQuantity: number;
  shortQuantity: number;
  shortReason?: string | null;
  unitPrice: number;
  lineTotal: number;
  taxRateBps?: number | null;
  taxMode?: 'inclusive' | 'exclusive' | null;
  isVariableWeight?: boolean | null;
  unitWeightGrams?: number | null;
  measuredGrams?: number | null;
  allocations: Allocation[];
  substitution?: Substitution | null;
}

interface PickListRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: CountryCode;
  orderId: Types.ObjectId;
  warehouseId: Types.ObjectId;
  status: 'picking' | 'packed' | 'cancelled';
  pickerUserId: Types.ObjectId;
  claimedAt: Date;
  lines: Line[];
  parcels?: number | null;
  packedAt?: Date | null;
}

const changed = () =>
  new DomainError(
    'CONFLICT',
    'The pick list has just changed. Look at it again.',
  );

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

const iso = (d?: Date | null) => (d ? d.toISOString() : undefined);

/** Nothing is left to do for the units of a line, whatever the answer was. */
function resolved(line: Line): boolean {
  const accounted =
    line.pickedQuantity + line.shortQuantity === line.orderedQuantity;
  const weighed =
    !line.isVariableWeight ||
    line.pickedQuantity === 0 ||
    Boolean(line.measuredGrams);
  const sub = line.substitution;
  const replaced =
    !sub ||
    sub.status === 'rejected' ||
    sub.status === 'expired' ||
    (sub.status === 'approved' && sub.pickedQuantity === sub.quantity);
  return accounted && weighed && replaced;
}

/**
 * What the warehouse does with a confirmed order: take it, pick each line from
 * the batches that expire first, report what is short, offer replacements,
 * weigh goods sold by weight, and pack. Packing is the moment the order's
 * money is settled to what is actually in the parcel.
 */
export class FulfilmentService {
  private readonly stock: StockService;

  constructor(
    private readonly connection: Connection,
    private readonly models: FulfilmentModels,
    private readonly payments: PaymentService,
    private readonly audit: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.stock = new StockService(connection, models, now);
  }

  // ---- The queue ------------------------------------------------------------------

  async queue(principal: Principal): Promise<Queue> {
    const scope = scopeFor(principal, 'orders.order.fulfil');
    const orders = await new ScopedRepository(
      this.models.Order as unknown as Model<object>,
    )
      .find(scope, { status: { $in: ['confirmed', 'picking'] } } as never)
      .limit(300)
      .lean();
    const rows = orders as unknown as {
      _id: Types.ObjectId;
      orderNumber: string;
      countryCode: CountryCode;
      status: 'confirmed' | 'picking';
      lines: { quantity: number }[];
      address: { areaName: string };
      deliverySlot?: {
        date?: string;
        label?: string;
        start?: string;
        end?: string;
        startsAt?: Date;
      };
      createdAt: Date;
    }[];
    const lists = (await this.models.PickList.find({
      orderId: { $in: rows.map((r) => r._id) },
      status: 'picking',
    }).lean()) as unknown as PickListRecord[];
    const pickerIds = lists.map((l) => l.pickerUserId);
    const people = await this.models.User.find({ _id: { $in: pickerIds } })
      .select('name')
      .lean();
    const names = new Map(people.map((u) => [String(u._id), u.name]));

    const items = rows
      .map((row) => {
        const list = lists.find((l) => String(l.orderId) === String(row._id));
        const slot =
          row.deliverySlot?.date && row.deliverySlot.startsAt
            ? {
                date: row.deliverySlot.date,
                label: row.deliverySlot.label ?? '',
                start: row.deliverySlot.start ?? '',
                end: row.deliverySlot.end ?? '',
                startsAt: row.deliverySlot.startsAt.toISOString(),
              }
            : undefined;
        return {
          orderId: String(row._id),
          orderNumber: row.orderNumber,
          countryCode: row.countryCode,
          status: row.status,
          ...(slot && { slot }),
          itemCount: row.lines.reduce((sum, l) => sum + l.quantity, 0),
          areaName: row.address.areaName,
          ...(list && {
            pickerId: String(list.pickerUserId),
            ...(names.get(String(list.pickerUserId)) && {
              pickerName: names.get(String(list.pickerUserId))!,
            }),
          }),
          createdAt: row.createdAt.toISOString(),
        };
      })
      // Earliest delivery first; orders without a slot after those with one.
      .sort(
        (a, b) =>
          (a.slot?.startsAt ?? '9999').localeCompare(
            b.slot?.startsAt ?? '9999',
          ) || a.createdAt.localeCompare(b.createdAt),
      );

    return { orders: items, pickers: await this.pickersFor(principal) };
  }

  /** People who can be given an order: only for those who may assign. */
  private async pickersFor(principal: Principal): Promise<Queue['pickers']> {
    const countries = countriesFor(principal.roles, 'fulfilment.assign');
    if (countries.length === 0) return [];
    const users = await this.models.User.find({
      status: 'active',
      'roles.role': {
        $in: [
          'warehouse_staff',
          'order_manager',
          'country_admin',
          'super_admin',
        ],
      },
    })
      .sort({ name: 1 })
      .lean();
    return users.flatMap((user) =>
      countriesFor(
        (user.roles ?? []) as Principal['roles'],
        'orders.order.fulfil',
      )
        .filter((c) => countries.includes(c))
        .map((countryCode) => ({
          id: String(user._id),
          name: user.name,
          countryCode,
        })),
    );
  }

  // ---- Taking an order ---------------------------------------------------------------

  /**
   * Takes an order to pick, for yourself, or for someone else if you may
   * assign. Only one person can have an order: the order moves from confirmed
   * to picking in the same transaction that writes the pick list, which exists
   * once per order.
   */
  async claim(
    principal: Principal,
    orderId: string,
    pickerId: string = principal.userId,
  ): Promise<PickList> {
    const scope = scopeFor(principal, 'orders.order.fulfil');
    const order = (await new ScopedRepository(
      this.models.Order as unknown as Model<object>,
    )
      .findOne(scope, { _id: orderId })
      .lean()) as unknown as OrderRow | null;
    if (!order) throw new DomainError('NOT_FOUND', 'Order not found.');
    if (order.status !== 'confirmed') {
      throw new DomainError(
        'CONFLICT',
        order.status === 'picking'
          ? 'Someone has already taken this order.'
          : 'This order is not waiting to be picked.',
      );
    }
    if (pickerId !== principal.userId) {
      // Giving an order to someone else needs the right to assign.
      scopeFor(principal, 'fulfilment.assign');
      const picker = await this.models.User.findOne({
        _id: pickerId,
        status: 'active',
      }).lean();
      const allowed =
        picker &&
        countriesFor(
          (picker.roles ?? []) as Principal['roles'],
          'orders.order.fulfil',
        ).includes(order.countryCode);
      if (!allowed) {
        throw new DomainError(
          'INVALID',
          'Choose someone who works in this order’s country.',
        );
      }
    }

    const at = this.now();
    try {
      await inTransaction(this.connection, async (session) => {
        const moved = await this.models.Order.findOneAndUpdate(
          { _id: orderId, status: 'confirmed' },
          {
            $set: { status: 'picking' },
            $push: {
              history: { status: 'picking', at, actorUserId: principal.userId },
            },
          },
          { session, returnDocument: 'after' },
        );
        if (!moved)
          throw new DomainError(
            'CONFLICT',
            'Someone has already taken this order.',
          );
        const lines = await this.buildLines(session, order);
        await this.models.PickList.create(
          [
            {
              organizationId: order.organizationId,
              countryCode: order.countryCode,
              orderId: order._id,
              warehouseId:
                order.warehouseId ??
                (await this.stock.defaultWarehouse(order.countryCode, session))
                  ._id,
              status: 'picking',
              pickerUserId: pickerId,
              claimedAt: at,
              lines,
            },
          ],
          { session },
        );
        await this.audit.record(
          {
            organizationId: String(order.organizationId),
            countryCode: order.countryCode,
            actorUserId: principal.userId,
            action: 'order.picking',
            targetType: 'order',
            targetId: String(order._id),
            summary: `${order.orderNumber}: taken for picking${pickerId === principal.userId ? '' : ' (given to someone else)'}`,
            before: { status: 'confirmed' },
            after: { status: 'picking', picker: pickerId },
          },
          session,
        );
        await addEvent(this.models, session, {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode,
          type: 'order.status_changed',
          payload: { orderId: String(order._id), status: 'picking' },
          now: at,
        });
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'Someone has already taken this order.',
        );
      }
      throw error;
    }
    return this.view(principal, orderId);
  }

  /** Changes who is picking an order that has been taken. For those who may assign. */
  async assign(
    principal: Principal,
    orderId: string,
    userId: string,
  ): Promise<PickList> {
    scopeFor(principal, 'fulfilment.assign');
    const order = await this.models.Order.findOne({ _id: orderId })
      .select('status')
      .lean();
    if (order?.status === 'confirmed')
      return this.claim(principal, orderId, userId);

    const scope = scopeFor(principal, 'orders.order.fulfil');
    const list = await this.listFor(scope, orderId);
    if (list.status !== 'picking')
      throw new DomainError('CONFLICT', 'This order is not being picked.');
    const picker = await this.models.User.findOne({
      _id: userId,
      status: 'active',
    }).lean();
    if (
      !picker ||
      !countriesFor(
        (picker.roles ?? []) as Principal['roles'],
        'orders.order.fulfil',
      ).includes(list.countryCode)
    ) {
      throw new DomainError(
        'INVALID',
        'Choose someone who works in this order’s country.',
      );
    }
    await inTransaction(this.connection, async (session) => {
      const done = await this.models.PickList.updateOne(
        { _id: list._id, status: 'picking' },
        { $set: { pickerUserId: userId } },
        { session },
      );
      if (done.modifiedCount !== 1 && String(list.pickerUserId) !== userId)
        throw changed();
      await this.audit.record(
        {
          organizationId: String(list.organizationId),
          countryCode: list.countryCode,
          actorUserId: principal.userId,
          action: 'fulfilment.reassigned',
          targetType: 'order',
          targetId: orderId,
          summary: `Pick list given to ${picker.name}`,
        },
        session,
      );
    });
    return this.view(principal, orderId);
  }

  // ---- Picking -----------------------------------------------------------------------

  async view(principal: Principal, orderId: string): Promise<PickList> {
    const scope = scopeFor(principal, 'orders.order.fulfil');
    const list = await this.listFor(scope, orderId);
    const order = await this.models.Order.findById(orderId)
      .select('orderNumber currency deliverySlot')
      .lean();
    return this.toView(list, order);
  }

  /**
   * Records items picked. Scanning (or typing) a barcode or SKU finds the
   * line; anything that is not on the order is refused, and so is picking
   * more than was ordered.
   */
  async pick(
    principal: Principal,
    orderId: string,
    input: PickRequest,
  ): Promise<PickList> {
    const list = await this.mine(principal, orderId);
    const found = this.find(list, input);
    if (!found) {
      throw new DomainError('INVALID', 'This item is not on the order.');
    }
    const { line, replacement } = found;

    if (replacement) {
      const sub = line.substitution!;
      if (sub.pickedQuantity + input.quantity > sub.quantity) {
        throw new DomainError(
          'INVALID',
          'That is more of the replacement than the buyer agreed to.',
        );
      }
      await this.update(
        list,
        {
          lines: {
            $elemMatch: {
              productId: line.productId,
              'substitution.status': 'approved',
              'substitution.pickedQuantity': sub.pickedQuantity,
            },
          },
        },
        { $inc: { 'lines.$.substitution.pickedQuantity': input.quantity } },
      );
    } else {
      const room =
        line.orderedQuantity - line.shortQuantity - line.pickedQuantity;
      if (input.quantity > room) {
        throw new DomainError(
          'INVALID',
          room === 0
            ? 'Everything ordered of this item has been picked.'
            : `Only ${room} more of this item ${room === 1 ? 'is' : 'are'} needed.`,
        );
      }
      await this.update(
        list,
        {
          lines: {
            $elemMatch: {
              productId: line.productId,
              pickedQuantity: line.pickedQuantity,
            },
          },
        },
        {
          $inc: { 'lines.$.pickedQuantity': input.quantity },
          // A new weight is needed once the count changes.
          ...(line.measuredGrams && { $unset: { 'lines.$.measuredGrams': 1 } }),
        },
      );
    }
    return this.view(principal, orderId);
  }

  /**
   * Reports that fewer than ordered could be found. The missing units leave the
   * reserved stock as a recorded loss, to be corrected by a count if they turn up.
   */
  async reportShort(
    principal: Principal,
    orderId: string,
    input: ShortRequest,
  ): Promise<PickList> {
    const list = await this.mine(principal, orderId);
    const line = this.lineOf(list, input.productId);
    if (input.pickedQuantity >= line.orderedQuantity) {
      throw new DomainError(
        'INVALID',
        'Fewer than ordered were found, so the number must be lower.',
      );
    }
    if (
      line.substitution &&
      ['proposed', 'approved'].includes(line.substitution.status)
    ) {
      throw new DomainError(
        'CONFLICT',
        'A replacement is already offered for this item.',
      );
    }
    const short = line.orderedQuantity - input.pickedQuantity;
    // A shortage can only grow: stock that was written off stays written off.
    if (short < line.shortQuantity) {
      throw new DomainError(
        'CONFLICT',
        'A shortage that was reported cannot be reduced.',
      );
    }
    const newlyShort = short - line.shortQuantity;
    const order = await this.models.Order.findById(list.orderId).lean();

    await inTransaction(this.connection, async (session) => {
      const done = await this.models.PickList.updateOne(
        {
          _id: list._id,
          status: 'picking',
          lines: {
            $elemMatch: {
              productId: line.productId,
              pickedQuantity: line.pickedQuantity,
              shortQuantity: line.shortQuantity,
            },
          },
        },
        {
          $set: {
            'lines.$.pickedQuantity': input.pickedQuantity,
            'lines.$.shortQuantity': short,
            'lines.$.shortReason': input.reason,
          },
          $unset: { 'lines.$.measuredGrams': 1 },
        },
        { session },
      );
      if (done.modifiedCount !== 1) throw changed();
      if (newlyShort > 0 && order?.stockHoldId) {
        await this.stock.shorten(
          session,
          order.stockHoldId,
          line.productId,
          newlyShort,
          {
            actorUserId: principal.userId,
            reason: `short pick: ${input.reason}`,
          },
        );
      }
      await this.audit.record(
        {
          organizationId: String(list.organizationId),
          countryCode: list.countryCode,
          actorUserId: principal.userId,
          action: 'fulfilment.short',
          targetType: 'order',
          targetId: orderId,
          summary: `${line.name}: ${input.pickedQuantity} of ${line.orderedQuantity} found (${input.reason})`,
        },
        session,
      );
      if (newlyShort > 0) {
        await addEvent(this.models, session, {
          organizationId: String(list.organizationId),
          countryCode: list.countryCode,
          type: 'stock.short_pick',
          payload: {
            orderId,
            productId: String(line.productId),
            units: newlyShort,
          },
          now: this.now(),
        });
      }
    });
    return this.view(principal, orderId);
  }

  /** Records what a line sold by weight weighs. */
  async measure(
    principal: Principal,
    orderId: string,
    input: MeasureRequest,
  ): Promise<PickList> {
    const list = await this.mine(principal, orderId);
    const line = this.lineOf(list, input.productId);
    if (!line.isVariableWeight || !line.unitWeightGrams) {
      throw new DomainError('INVALID', 'This item is not sold by weight.');
    }
    if (line.pickedQuantity === 0) {
      throw new DomainError('CONFLICT', 'Pick the item before weighing it.');
    }
    const expected = line.pickedQuantity * line.unitWeightGrams;
    if (
      input.grams < expected * WEIGHT_MIN ||
      input.grams > expected * WEIGHT_MAX
    ) {
      throw new DomainError(
        'INVALID',
        `That weight looks wrong: about ${expected} g was expected. Weigh it again.`,
      );
    }
    await this.update(
      list,
      {
        lines: {
          $elemMatch: {
            productId: line.productId,
            pickedQuantity: line.pickedQuantity,
          },
        },
      },
      { $set: { 'lines.$.measuredGrams': input.grams } },
    );
    return this.view(principal, orderId);
  }

  // ---- Replacements --------------------------------------------------------------------

  /**
   * Offers the buyer a replacement for units that are short. It is charged at
   * the replacement's price or the original's, whichever is lower, so the
   * buyer never pays more for a swap.
   */
  async propose(
    principal: Principal,
    orderId: string,
    input: SubstituteRequest,
  ): Promise<PickList> {
    const list = await this.mine(principal, orderId);
    const line = this.lineOf(list, input.productId);
    if (line.shortQuantity === 0) {
      throw new DomainError(
        'CONFLICT',
        'Only items that are short can be replaced.',
      );
    }
    if (
      line.substitution &&
      ['proposed', 'approved'].includes(line.substitution.status)
    ) {
      throw new DomainError(
        'CONFLICT',
        'A replacement is already offered for this item.',
      );
    }
    if (input.quantity > line.shortQuantity) {
      throw new DomainError(
        'INVALID',
        'A replacement cannot be for more than what is short.',
      );
    }
    if (input.substituteProductId === input.productId) {
      throw new DomainError('INVALID', 'Choose a different product.');
    }
    const offer = await this.models.MarketProduct.findOne({
      productId: input.substituteProductId,
      countryCode: list.countryCode,
      isAvailable: true,
    }).lean();
    const product = await this.models.Product.findById(
      input.substituteProductId,
    ).lean();
    if (!offer || !product) {
      throw new DomainError('INVALID', 'That product is not sold here.');
    }
    if (offer.available < input.quantity) {
      throw new DomainError(
        'CONFLICT',
        `Only ${offer.available} of ${product.name} are in stock.`,
      );
    }
    const rate = product.taxCategoryId
      ? await this.models.TaxRate.findOne({
          organizationId: list.organizationId,
          countryCode: list.countryCode,
          taxCategoryId: product.taxCategoryId,
        }).lean()
      : null;
    const at = this.now();
    const substitution = {
      productId: product._id,
      marketProductId: offer._id,
      sku: product.sku,
      name: product.name,
      unit: product.unit,
      ...(product.barcode && { barcode: product.barcode }),
      unitPrice: Math.min(offer.price, line.unitPrice),
      ...(rate && { taxRateBps: rate.rateBps, taxMode: rate.mode }),
      quantity: input.quantity,
      pickedQuantity: 0,
      status: 'proposed' as const,
      proposedByUserId: principal.userId,
      proposedAt: at,
      expiresAt: new Date(at.getTime() + SUBSTITUTION_WINDOW_MINUTES * 60_000),
      allocations: [],
    };
    await inTransaction(this.connection, async (session) => {
      const done = await this.models.PickList.updateOne(
        {
          _id: list._id,
          status: 'picking',
          lines: {
            $elemMatch: {
              productId: line.productId,
              shortQuantity: line.shortQuantity,
            },
          },
        },
        { $set: { 'lines.$.substitution': substitution } },
        { session },
      );
      if (done.modifiedCount !== 1) throw changed();
      await addEvent(this.models, session, {
        organizationId: String(list.organizationId),
        countryCode: list.countryCode,
        type: 'substitution.proposed',
        payload: { orderId, productId: String(line.productId) },
        now: at,
      });
      await this.audit.record(
        {
          organizationId: String(list.organizationId),
          countryCode: list.countryCode,
          actorUserId: principal.userId,
          action: 'fulfilment.substitution_proposed',
          targetType: 'order',
          targetId: orderId,
          summary: `${line.name}: ${product.name} offered instead`,
        },
        session,
      );
    });
    return this.view(principal, orderId);
  }

  /** The buyer answers a proposed replacement. */
  async decide(
    principal: Principal,
    orderId: string,
    productId: string,
    accept: boolean,
  ): Promise<void> {
    const order = await this.models.Order.findOne({
      _id: orderId,
      buyerUserId: principal.userId,
    }).lean();
    if (!order) throw new DomainError('NOT_FOUND', 'Order not found.');
    const list = (await this.models.PickList.findOne({
      orderId,
    }).lean()) as unknown as PickListRecord | null;
    const line = list?.lines.find((l) => String(l.productId) === productId);
    const sub = line?.substitution;
    if (!list || !line || !sub)
      throw new DomainError('NOT_FOUND', 'There is no such offer.');
    if (list.status !== 'picking')
      throw new DomainError(
        'CONFLICT',
        'This order is no longer being picked.',
      );
    if (sub.status !== 'proposed') {
      throw new DomainError(
        'CONFLICT',
        'This offer has already been answered or has expired.',
      );
    }
    const at = this.now();
    if (sub.expiresAt.getTime() <= at.getTime()) {
      await this.expireOne(list._id, line.productId, sub.expiresAt);
      throw new DomainError('CONFLICT', 'This offer has expired.');
    }

    const guard = {
      _id: list._id,
      status: 'picking' as const,
      lines: {
        $elemMatch: {
          productId: line.productId,
          'substitution.status': 'proposed',
        },
      },
    };
    if (!accept) {
      const done = await this.models.PickList.updateOne(guard, {
        $set: {
          'lines.$.substitution.status': 'rejected',
          'lines.$.substitution.decidedAt': at,
        },
      });
      if (done.modifiedCount !== 1) throw changed();
      await this.audit.record({
        organizationId: String(list.organizationId),
        countryCode: list.countryCode,
        actorUserId: principal.userId,
        action: 'fulfilment.substitution_rejected',
        targetType: 'order',
        targetId: orderId,
        summary: `${line.name}: replacement turned down`,
      });
      return;
    }

    try {
      await inTransaction(this.connection, async (session) => {
        const holdId = await this.stock.reserve(session, {
          organizationId: list.organizationId,
          countryCode: list.countryCode,
          warehouseId: list.warehouseId,
          orderId,
          actorUserId: principal.userId,
          lines: [
            {
              productId: String(sub.productId),
              marketProductId: String(sub.marketProductId),
              quantity: sub.quantity,
              name: sub.name,
            },
          ],
        });
        const hold = await this.models.StockHold.findById(holdId)
          .session(session)
          .lean();
        const allocations = await this.allocationsOf(
          session,
          hold!.lines[0]!.allocations,
        );
        const done = await this.models.PickList.updateOne(
          guard,
          {
            $set: {
              'lines.$.substitution.status': 'approved',
              'lines.$.substitution.decidedAt': at,
              'lines.$.substitution.holdId': holdId,
              'lines.$.substitution.allocations': allocations,
            },
          },
          { session },
        );
        if (done.modifiedCount !== 1) throw changed();
        await this.models.Order.updateOne(
          { _id: orderId },
          { $push: { extraHoldIds: holdId } },
          { session },
        );
        await this.audit.record(
          {
            organizationId: String(list.organizationId),
            countryCode: list.countryCode,
            actorUserId: principal.userId,
            action: 'fulfilment.substitution_approved',
            targetType: 'order',
            targetId: orderId,
            summary: `${line.name}: ${sub.name} accepted instead`,
          },
          session,
        );
      });
    } catch (error) {
      // The replacement sold out while the buyer was deciding.
      if (error instanceof DomainError && error.code === 'CONFLICT') {
        await this.models.PickList.updateOne(guard, {
          $set: {
            'lines.$.substitution.status': 'rejected',
            'lines.$.substitution.decidedAt': at,
          },
        });
        throw new DomainError(
          'CONFLICT',
          `${sub.name} has just sold out, so the offer is withdrawn.`,
        );
      }
      throw error;
    }
  }

  /** Treats offers the buyer did not answer in time as turned down. */
  async expireSubstitutions(limit = 50): Promise<number> {
    const at = this.now();
    const lists = (await this.models.PickList.find({
      status: 'picking',
      lines: {
        $elemMatch: {
          'substitution.status': 'proposed',
          'substitution.expiresAt': { $lte: at },
        },
      },
    })
      .limit(limit)
      .lean()) as unknown as PickListRecord[];
    let done = 0;
    for (const list of lists) {
      for (const line of list.lines) {
        const sub = line.substitution;
        if (sub?.status === 'proposed' && sub.expiresAt <= at) {
          if (await this.expireOne(list._id, line.productId, sub.expiresAt))
            done += 1;
        }
      }
    }
    return done;
  }

  private async expireOne(
    listId: Types.ObjectId,
    productId: Types.ObjectId,
    expiresAt: Date,
  ) {
    const result = await this.models.PickList.updateOne(
      {
        _id: listId,
        lines: {
          $elemMatch: {
            productId,
            'substitution.status': 'proposed',
            'substitution.expiresAt': expiresAt,
          },
        },
      },
      {
        $set: {
          'lines.$.substitution.status': 'expired',
          'lines.$.substitution.decidedAt': this.now(),
        },
      },
    );
    return result.modifiedCount === 1;
  }

  // ---- Packing ---------------------------------------------------------------------------

  /**
   * Packs an order whose lines are all resolved. This settles the money to what
   * is in the parcel: lines become what was picked (and weighed, and
   * replaced), the total follows, and anything the buyer already paid beyond
   * it is refunded.
   */
  async pack(
    principal: Principal,
    orderId: string,
    input: PackRequest,
  ): Promise<PickList> {
    const list = await this.mine(principal, orderId);
    if (!list.lines.every(resolved)) {
      throw new DomainError(
        'CONFLICT',
        'Some items are not settled yet: pick them, report them short, or wait for the buyer’s answer.',
      );
    }
    const order = (await this.models.Order.findById(
      orderId,
    ).lean()) as unknown as OrderRow | null;
    if (!order || order.status !== 'picking') throw changed();
    const final = await this.finalLines(order, list);
    if (final.lines.length === 0) {
      throw new DomainError(
        'CONFLICT',
        'Nothing was picked. Cancel the order instead.',
      );
    }

    const at = this.now();
    const refundId = await inTransaction(this.connection, async (session) => {
      const moved = await this.models.Order.findOneAndUpdate(
        { _id: orderId, status: 'picking' },
        {
          $set: {
            status: 'packed',
            parcels: input.parcels,
            lines: final.orderLines,
            totals: final.totals,
            ...(final.differs &&
              !order.originalTotals?.grandTotal && {
                originalTotals: order.totals,
              }),
          },
          $push: {
            history: {
              status: 'packed',
              at,
              actorUserId: principal.userId,
              note: `${input.parcels} parcel${input.parcels === 1 ? '' : 's'}${final.differs ? '; total changed' : ''}`,
            },
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!moved) throw changed();
      const done = await this.models.PickList.updateOne(
        { _id: list._id, status: 'picking' },
        {
          $set: {
            status: 'packed',
            parcels: input.parcels,
            packedAt: at,
            packedByUserId: principal.userId,
          },
        },
        { session },
      );
      if (done.modifiedCount !== 1) throw changed();

      // What was paid beyond the new total goes back to the buyer.
      let refund: string | undefined;
      if (final.differs && order.paymentStatus === 'paid') {
        const payment = (await this.models.Payment.findOne({
          orderId,
          status: 'succeeded',
        })
          .session(session)
          .lean()) as unknown as PaymentRecord | null;
        if (payment) {
          const owed = Math.max(
            payment.amount - final.totals.grandTotal - payment.refundedAmount,
            0,
          );
          if (owed > 0) {
            const record = await this.payments.createRefund(session, {
              order: moved.toObject() as unknown as PayableOrder,
              payment,
              amount: owed,
              kind: 'adjustment',
              // A card or test payment is returned by the system at once; money
              // paid by bank transfer is sent back by a person, who approves.
              status:
                payment.method === 'card' || payment.method === 'test_card'
                  ? 'approved'
                  : 'requested',
              reason: 'The order changed when it was packed',
              requestedByUserId: principal.userId,
            });
            refund = String(record._id);
          }
        }
      }
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode,
          actorUserId: principal.userId,
          action: 'fulfilment.packed',
          targetType: 'order',
          targetId: orderId,
          summary: `${order.orderNumber}: packed in ${input.parcels} parcel(s)${final.differs ? `; total ${order.totals.grandTotal} → ${final.totals.grandTotal}` : ''}`,
          before: { grandTotal: order.totals.grandTotal },
          after: { grandTotal: final.totals.grandTotal },
        },
        session,
      );
      await addEvent(this.models, session, {
        organizationId: String(order.organizationId),
        countryCode: order.countryCode,
        type: 'order.status_changed',
        payload: { orderId, status: 'packed' },
        now: at,
      });
      if (final.differs) {
        await addEvent(this.models, session, {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode,
          type: 'order.adjusted',
          payload: { orderId },
          now: at,
        });
      }
      return refund;
    });
    if (refundId)
      await this.payments.processRefund(refundId).catch(() => undefined);
    return this.view(principal, orderId);
  }

  /** What the parcel holds, priced, with tax and the total recalculated. */
  private async finalLines(order: OrderRow, list: PickListRecord) {
    // Money already paid online cannot be charged more for, so weighed goods
    // that came out heavier are capped at what was authorised. Cash is paid on
    // delivery, so the cash due simply follows the scale.
    const capped = order.paymentStatus === 'paid';
    const priced: {
      productId: Types.ObjectId;
      marketProductId: Types.ObjectId;
      sku: string;
      name: string;
      unit: string;
      unitPrice: number;
      quantity: number;
      lineTotal: number;
      taxRateBps?: number | null;
      taxMode?: 'inclusive' | 'exclusive' | null;
    }[] = [];
    for (const line of list.lines) {
      if (line.pickedQuantity > 0) {
        const plain = line.unitPrice * line.pickedQuantity;
        let lineTotal = plain;
        if (
          line.isVariableWeight &&
          line.unitWeightGrams &&
          line.measuredGrams
        ) {
          const byWeight = weighedTotal(
            line.unitPrice,
            line.unitWeightGrams,
            line.measuredGrams,
          );
          lineTotal = capped ? Math.min(byWeight, plain) : byWeight;
        }
        priced.push({
          productId: line.productId,
          marketProductId: line.marketProductId,
          sku: line.sku,
          name: line.name,
          unit: line.unit,
          unitPrice: line.unitPrice,
          quantity: line.pickedQuantity,
          lineTotal,
          taxRateBps: line.taxRateBps,
          taxMode: line.taxMode,
        });
      }
      const sub = line.substitution;
      if (sub?.status === 'approved' && sub.pickedQuantity > 0) {
        priced.push({
          productId: sub.productId,
          marketProductId: sub.marketProductId,
          sku: sub.sku,
          name: sub.name,
          unit: sub.unit,
          unitPrice: sub.unitPrice,
          quantity: sub.pickedQuantity,
          lineTotal: sub.unitPrice * sub.pickedQuantity,
          taxRateBps: sub.taxRateBps,
          taxMode: sub.taxMode,
        });
      }
    }

    // A discount code keeps working on what is left in the parcel.
    let discount = 0;
    const subtotal = priced.reduce((sum, l) => sum + l.lineTotal, 0);
    if (order.couponId && (order.totals.discount ?? 0) > 0) {
      const coupon = await this.models.Coupon.findById(order.couponId).lean();
      discount = coupon
        ? couponDiscount(coupon, subtotal)
        : Math.min(order.totals.discount ?? 0, subtotal);
    }
    const calc = calculateOrder({
      lines: priced.map((l) => ({
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        lineTotal: l.lineTotal,
        ...(l.taxRateBps != null &&
          l.taxMode && { tax: { rateBps: l.taxRateBps, mode: l.taxMode } }),
      })),
      deliveryFee: order.totals.deliveryFee,
      discount,
    });
    const orderLines = priced.map((l, index) => ({
      productId: l.productId,
      marketProductId: l.marketProductId,
      sku: l.sku,
      name: l.name,
      unit: l.unit,
      unitPrice: l.unitPrice,
      quantity: l.quantity,
      lineTotal: l.lineTotal,
      tax: calc.lineTaxes[index]!,
      ...(l.taxRateBps != null &&
        l.taxMode && { taxRateBps: l.taxRateBps, taxMode: l.taxMode }),
    }));
    const totals = {
      subtotal: calc.totals.subtotal,
      discount: calc.totals.discount,
      deliveryFee: calc.totals.deliveryFee,
      tax: calc.totals.tax,
      grandTotal: calc.totals.grandTotal,
    };
    const differs =
      totals.grandTotal !== order.totals.grandTotal ||
      orderLines.length !== order.lines.length ||
      orderLines.some(
        (l, i) =>
          l.quantity !== order.lines[i]!.quantity ||
          String(l.productId) !== String(order.lines[i]!.productId),
      );
    return { lines: priced, orderLines, totals, differs };
  }

  /** What to print on the parcels. */
  async label(principal: Principal, orderId: string): Promise<Label> {
    const list = await this.listFor(
      scopeFor(principal, 'orders.order.fulfil'),
      orderId,
    );
    if (list.status !== 'packed' || !list.parcels) {
      throw new DomainError(
        'CONFLICT',
        'Labels can be printed once the order is packed.',
      );
    }
    const order = (await this.models.Order.findById(
      orderId,
    ).lean()) as unknown as OrderRow & {
      recipient: { name: string; phone: string };
      address: { line: string; areaName: string };
    };
    return {
      orderNumber: order.orderNumber,
      countryCode: order.countryCode,
      recipient: { name: order.recipient.name, phone: order.recipient.phone },
      address: order.address.line,
      areaName: order.address.areaName,
      ...(order.deliverySlot?.date &&
        order.deliverySlot.startsAt && {
          slot: {
            date: order.deliverySlot.date,
            label: order.deliverySlot.label ?? '',
            start: order.deliverySlot.start ?? '',
            end: order.deliverySlot.end ?? '',
            startsAt: order.deliverySlot.startsAt.toISOString(),
          },
        }),
      parcels: Array.from({ length: list.parcels }, (_, i) => ({
        number: i + 1,
        of: list.parcels!,
        code: `${order.orderNumber}-P${i + 1}`,
      })),
    };
  }

  // ---- What the buyer sees --------------------------------------------------------------------

  /** The replacements proposed for each of these orders, for the buyer. */
  async substitutionsFor(
    orderIds: Types.ObjectId[],
  ): Promise<Map<string, BuyerSubstitution[]>> {
    const result = new Map<string, BuyerSubstitution[]>();
    if (orderIds.length === 0) return result;
    const lists = (await this.models.PickList.find({
      orderId: { $in: orderIds },
    }).lean()) as unknown as PickListRecord[];
    for (const list of lists) {
      const items = list.lines.flatMap((line) =>
        line.substitution
          ? [
              {
                productId: String(line.productId),
                originalName: line.name,
                unitsShort: line.shortQuantity,
                substitute: {
                  name: line.substitution.name,
                  unit: line.substitution.unit,
                  unitPrice: line.substitution.unitPrice,
                  quantity: line.substitution.quantity,
                },
                status: line.substitution.status,
                expiresAt: line.substitution.expiresAt.toISOString(),
              },
            ]
          : [],
      );
      if (items.length > 0) result.set(String(list.orderId), items);
    }
    return result;
  }

  // ---- helpers -----------------------------------------------------------------------------------

  private async listFor(
    scope: ReturnType<typeof scopeFor>,
    orderId: string,
  ): Promise<PickListRecord> {
    const list = (await new ScopedRepository(
      this.models.PickList as unknown as Model<object>,
    )
      .findOne(scope, { orderId })
      .lean()) as unknown as PickListRecord | null;
    if (!list)
      throw new DomainError(
        'NOT_FOUND',
        'There is no pick list for this order.',
      );
    return list;
  }

  /** The pick list, for someone allowed to work on it: its picker, or a manager. */
  private async mine(
    principal: Principal,
    orderId: string,
  ): Promise<PickListRecord> {
    const list = await this.listFor(
      scopeFor(principal, 'orders.order.fulfil'),
      orderId,
    );
    if (String(list.pickerUserId) !== principal.userId) {
      const manager = countriesFor(
        principal.roles,
        'fulfilment.assign',
      ).includes(list.countryCode);
      if (!manager)
        throw new DomainError(
          'FORBIDDEN',
          'This order is being picked by someone else.',
        );
    }
    if (list.status !== 'picking') {
      throw new DomainError(
        'CONFLICT',
        'This order is no longer being picked.',
      );
    }
    return list;
  }

  private lineOf(list: PickListRecord, productId: string): Line {
    const line = list.lines.find((l) => String(l.productId) === productId);
    if (!line)
      throw new DomainError('INVALID', 'This item is not on the order.');
    return line;
  }

  /** Finds the line (or an agreed replacement) a scanned code or chosen product means. */
  private find(list: PickListRecord, input: PickRequest) {
    const code = input.code?.toLowerCase();
    for (const line of list.lines) {
      const sub = line.substitution;
      const replacement = sub?.status === 'approved';
      const matchesLine = input.productId
        ? String(line.productId) === input.productId
        : line.sku.toLowerCase() === code ||
          line.barcode?.toLowerCase() === code;
      if (matchesLine) return { line, replacement: false };
      const matchesSub =
        replacement &&
        (input.productId
          ? String(sub!.productId) === input.productId
          : sub!.sku.toLowerCase() === code ||
            sub!.barcode?.toLowerCase() === code);
      if (matchesSub) return { line, replacement: true };
    }
    return undefined;
  }

  /** A guarded update of the list: it must still look the way the caller saw it. */
  private async update(
    list: PickListRecord,
    guard: Record<string, unknown>,
    update: Record<string, unknown>,
  ) {
    const done = await this.models.PickList.updateOne(
      { _id: list._id, status: 'picking', ...guard },
      update,
    );
    if (done.modifiedCount !== 1) throw changed();
  }

  private async allocationsOf(
    session: ClientSession | undefined,
    allocations: { batchId: Types.ObjectId; quantity: number }[],
  ): Promise<Allocation[]> {
    const batches = await this.models.StockBatch.find({
      _id: { $in: allocations.map((a) => a.batchId) },
    })
      .session(session ?? null)
      .lean();
    return allocations
      .map((a) => {
        const batch = batches.find((b) => String(b._id) === String(a.batchId));
        return {
          batchNumber: batch?.batchNumber ?? '',
          ...(batch?.expiresAt && { expiresAt: batch.expiresAt }),
          quantity: a.quantity,
        };
      })
      .sort(
        (a, b) =>
          (a.expiresAt?.getTime() ?? Infinity) -
          (b.expiresAt?.getTime() ?? Infinity),
      );
  }

  /** The lines to pick, with the batches the hold set aside. */
  private async buildLines(
    session: ClientSession,
    order: OrderRow,
  ): Promise<Line[]> {
    const hold = order.stockHoldId
      ? await this.models.StockHold.findById(order.stockHoldId)
          .session(session)
          .lean()
      : null;
    const products = await this.models.Product.find({
      _id: { $in: order.lines.map((l) => l.productId) },
    })
      .session(session)
      .lean();
    const lines: Line[] = [];
    for (const line of order.lines) {
      const product = products.find(
        (p) => String(p._id) === String(line.productId),
      );
      const held = hold?.lines.find(
        (h) => String(h.productId) === String(line.productId),
      );
      lines.push({
        productId: line.productId,
        marketProductId: line.marketProductId,
        sku: line.sku,
        name: line.name,
        unit: line.unit,
        ...(product?.barcode && { barcode: product.barcode }),
        orderedQuantity: line.quantity,
        pickedQuantity: 0,
        shortQuantity: 0,
        unitPrice: line.unitPrice,
        lineTotal: line.lineTotal,
        ...(line.taxRateBps != null && { taxRateBps: line.taxRateBps }),
        ...(line.taxMode && { taxMode: line.taxMode }),
        isVariableWeight: Boolean(
          product?.isVariableWeight && product.unitWeightGrams,
        ),
        ...(product?.unitWeightGrams && {
          unitWeightGrams: product.unitWeightGrams,
        }),
        allocations: held
          ? await this.allocationsOf(session, held.allocations)
          : [],
      } as Line);
    }
    return lines;
  }

  private toView(
    list: PickListRecord,
    order: {
      orderNumber: string;
      currency: string;
      deliverySlot?: OrderRow['deliverySlot'];
    } | null,
  ): PickList {
    const slot = order?.deliverySlot;
    return {
      orderId: String(list.orderId),
      orderNumber: order?.orderNumber ?? '',
      countryCode: list.countryCode,
      currency: (order?.currency ?? 'LKR') as PickList['currency'],
      ...(slot?.date &&
        slot.startsAt && {
          slot: {
            date: slot.date,
            label: slot.label ?? '',
            start: slot.start ?? '',
            end: slot.end ?? '',
            startsAt: slot.startsAt.toISOString(),
          },
        }),
      status: list.status,
      pickerId: String(list.pickerUserId),
      claimedAt: list.claimedAt.toISOString(),
      lines: list.lines.map((line): PickLineView => ({
        productId: String(line.productId),
        sku: line.sku,
        name: line.name,
        unit: line.unit,
        ...(line.barcode && { barcode: line.barcode }),
        ordered: line.orderedQuantity,
        picked: line.pickedQuantity,
        short: line.shortQuantity,
        ...(line.shortReason && { shortReason: line.shortReason }),
        unitPrice: line.unitPrice,
        batches: line.allocations.map((a) => ({
          batchNumber: a.batchNumber,
          ...(a.expiresAt && { expiresAt: iso(a.expiresAt)! }),
          quantity: a.quantity,
        })),
        isVariableWeight: Boolean(line.isVariableWeight),
        ...(line.isVariableWeight &&
          line.unitWeightGrams && {
            expectedGrams: line.pickedQuantity * line.unitWeightGrams,
          }),
        ...(line.measuredGrams && { measuredGrams: line.measuredGrams }),
        ...(line.substitution && {
          substitution: {
            productId: String(line.substitution.productId),
            sku: line.substitution.sku,
            name: line.substitution.name,
            unit: line.substitution.unit,
            unitPrice: line.substitution.unitPrice,
            quantity: line.substitution.quantity,
            pickedQuantity: line.substitution.pickedQuantity,
            status: line.substitution.status,
            expiresAt: line.substitution.expiresAt.toISOString(),
            allocations: line.substitution.allocations.map((a) => ({
              batchNumber: a.batchNumber,
              ...(a.expiresAt && { expiresAt: iso(a.expiresAt)! }),
              quantity: a.quantity,
            })),
          },
        }),
        resolved: resolved(line),
      })),
      canPack:
        list.status === 'picking' &&
        list.lines.every(resolved) &&
        list.lines.some(
          (l) =>
            l.pickedQuantity > 0 || (l.substitution?.pickedQuantity ?? 0) > 0,
        ),
      ...(list.parcels && { parcels: list.parcels }),
      ...(list.packedAt && { packedAt: list.packedAt.toISOString() }),
    };
  }
}

/** The part of an order that fulfilment reads. */
interface OrderRow {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: CountryCode;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  warehouseId?: Types.ObjectId | null;
  stockHoldId?: Types.ObjectId | null;
  couponId?: Types.ObjectId | null;
  lines: {
    productId: Types.ObjectId;
    marketProductId: Types.ObjectId;
    sku: string;
    name: string;
    unit: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    taxRateBps?: number | null;
    taxMode?: 'inclusive' | 'exclusive' | null;
  }[];
  totals: {
    subtotal: number;
    discount?: number | null;
    tax?: number | null;
    deliveryFee: number;
    grandTotal: number;
  };
  originalTotals?: { grandTotal?: number | null } | null;
  deliverySlot?: {
    date?: string | null;
    label?: string | null;
    start?: string | null;
    end?: string | null;
    startsAt?: Date | null;
  } | null;
}
