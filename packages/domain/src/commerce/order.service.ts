import { randomInt } from 'node:crypto';
import type {
  AdvanceRequest,
  BuyerOrder,
  BuyerOrderList,
  CheckoutRequest,
  CompleteDeliveryRequest,
  CountryCode,
  DriverList,
  Order,
  OrderList,
  OrderStatus,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { ClientSession, Connection } from 'mongoose';
import { DomainError } from '../errors.js';
import { inTransaction } from '../transaction.js';
import type { AuditService } from '../audit/audit.service.js';
import { countriesFor, requireScope } from '../identity/permissions.js';
import { StockService } from '../inventory/stock.service.js';
import { addEvent } from '../inventory/outbox.service.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { toRoles, type Principal } from '../identity/session.service.js';
import type { CatalogService } from './catalog.service.js';

type OrderModels = Pick<
  Models,
  | 'Order'
  | 'Counter'
  | 'MarketProduct'
  | 'StockMovement'
  | 'User'
  | 'StockBatch'
  | 'StockHold'
  | 'Warehouse'
  | 'OutboxEvent'
  | 'Coupon'
  | 'CouponUsage'
>;

/** The only changes of status that are allowed. */
export const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  confirmed: ['picking', 'cancelled'],
  picking: ['packed', 'cancelled'],
  packed: ['ready_for_dispatch', 'cancelled'],
  ready_for_dispatch: ['out_for_delivery'],
  out_for_delivery: ['delivered', 'delivery_failed'],
  delivery_failed: ['ready_for_dispatch'],
  delivered: [],
  cancelled: [],
};

export const MAX_CODE_ATTEMPTS = 5;

type OrderDocument = NonNullable<
  Awaited<ReturnType<OrderModels['Order']['findOne']>>
>;

const notFound = () => new DomainError('NOT_FOUND', 'Order not found.');
const changedElsewhere = () =>
  new DomainError('CONFLICT', 'This order has just changed. Reload it.');

function toOrder(record: OrderDocument): Order {
  const o = record.toObject();
  return {
    id: record._id.toString(),
    orderNumber: o.orderNumber,
    countryCode: o.countryCode as CountryCode,
    currency: o.currency as Order['currency'],
    timeZone: o.timeZone,
    status: o.status as OrderStatus,
    paymentMethod: o.paymentMethod as Order['paymentMethod'],
    paymentStatus: o.paymentStatus as Order['paymentStatus'],
    recipient: {
      name: o.recipient!.name,
      phone: o.recipient!.phone,
      instructions: o.recipient!.instructions ?? undefined,
    },
    address: { line: o.address!.line, areaName: o.address!.areaName },
    lines: o.lines.map((line) => ({
      productId: line.productId.toString(),
      sku: line.sku,
      name: line.name,
      unit: line.unit,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      lineTotal: line.lineTotal,
      tax: line.tax ?? 0,
    })),
    totals: {
      subtotal: o.totals!.subtotal,
      deliveryFee: o.totals!.deliveryFee,
      discount: o.totals!.discount ?? 0,
      tax: o.totals!.tax ?? 0,
      grandTotal: o.totals!.grandTotal,
    },
    couponCode: o.couponCode ?? undefined,
    history: o.history.map((event) => ({
      status: event.status as OrderStatus,
      at: event.at.toISOString(),
      note: event.note ?? undefined,
    })),
    driver: o.driverUserId
      ? { id: o.driverUserId.toString(), name: o.driverName ?? '' }
      : undefined,
    createdAt: o.createdAt.toISOString(),
  };
}

const toBuyerOrder = (record: OrderDocument): BuyerOrder => ({
  ...toOrder(record),
  deliveryCode: record.deliveryCode,
});

export class OrderService {
  private readonly stock: StockService;

  constructor(
    private readonly connection: Connection,
    private readonly models: OrderModels,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
    private readonly options: { allowTestPayments: boolean },
    private readonly now: () => Date = () => new Date(),
  ) {
    this.stock = new StockService(connection, models, now);
  }

  /**
   * Places an order: prices it on the server, then reserves stock and creates
   * the order in one transaction.
   */
  async checkout(
    principal: Principal,
    input: CheckoutRequest,
  ): Promise<BuyerOrder> {
    const repeat = {
      buyerUserId: principal.userId,
      idempotencyKey: String(input.idempotencyKey),
    };
    const earlier = await this.models.Order.findOne(repeat);
    if (earlier) return toBuyerOrder(earlier);

    if (
      input.paymentMethod === 'test_card' &&
      !this.options.allowTestPayments
    ) {
      throw new DomainError('INVALID', 'Card payment is not available yet.');
    }

    const { market, area, zone, lines, totals, coupon } =
      await this.catalog.price(
        input.countryCode,
        {
          areaCode: input.areaCode,
          items: input.items,
          ...(input.location && { location: input.location }),
          ...(input.couponCode && { couponCode: input.couponCode }),
        },
        principal.userId,
      );
    if (totals.grandTotal !== input.expectedTotal) {
      throw new DomainError(
        'CONFLICT',
        'Prices have changed. Review the new total and order again.',
      );
    }

    const orderNumber = await this.nextOrderNumber(input.countryCode);
    const now = this.now();

    try {
      const order = await inTransaction(this.connection, async (session) => {
        const [created] = await this.models.Order.create(
          [
            {
              organizationId: market.organizationId,
              countryCode: input.countryCode,
              orderNumber,
              ...repeat,
              currency: market.currency,
              timeZone: market.timeZone,
              status: 'confirmed',
              paymentMethod: input.paymentMethod,
              // The test card stands in for a real provider.
              paymentStatus:
                input.paymentMethod === 'test_card' ? 'paid' : 'unpaid',
              recipient: input.recipient,
              address: {
                line: input.addressLine,
                areaCode: area.code,
                areaName: area.name,
                ...(input.location && {
                  lat: input.location.lat,
                  lng: input.location.lng,
                }),
                ...(zone && { zoneId: zone.id, zoneName: zone.name }),
              },
              lines,
              totals,
              ...(coupon && { couponId: coupon.id, couponCode: coupon.code }),
              history: [
                { status: 'confirmed', at: now, actorUserId: principal.userId },
              ],
              deliveryCode: randomInt(0, 1_000_000).toString().padStart(6, '0'),
            },
          ],
          { session },
        );

        if (coupon) {
          await this.catalog.coupons.take(session, coupon.id, principal.userId);
        }
        for (const line of lines) {
          // The price and the offer must still be what the buyer was shown.
          const current = await this.models.MarketProduct.exists({
            _id: line.marketProductId,
            countryCode: input.countryCode,
            isAvailable: true,
            price: line.unitPrice,
          }).session(session);
          if (!current) {
            throw new DomainError(
              'CONFLICT',
              `${line.name} is no longer available in that quantity.`,
            );
          }
        }
        // Takes the stock from the batches that expire first. It succeeds
        // only while enough is free, so the last unit cannot be sold twice.
        const warehouse = await this.warehouseFor(
          input.countryCode,
          zone?.warehouseId,
          session,
        );
        const holdId = await this.stock.reserve(session, {
          organizationId: market.organizationId,
          countryCode: input.countryCode,
          warehouseId: warehouse,
          orderId: created!._id,
          actorUserId: principal.userId,
          lines: lines.map((line) => ({
            productId: line.productId,
            marketProductId: line.marketProductId,
            quantity: line.quantity,
            name: line.name,
          })),
        });
        await this.models.Order.updateOne(
          { _id: created!._id },
          { $set: { stockHoldId: holdId, warehouseId: warehouse } },
          { session },
        );
        await addEvent(this.models, session, {
          organizationId: String(created!.organizationId),
          countryCode: input.countryCode,
          type: 'order.placed',
          payload: {
            orderId: String(created!._id),
            orderNumber,
            total: totals.grandTotal,
          },
          now,
        });
        await this.audit.record(
          {
            organizationId: String(created!.organizationId),
            countryCode: input.countryCode,
            actorUserId: principal.userId,
            action: 'order.placed',
            targetType: 'order',
            targetId: String(created!._id),
            summary: `${orderNumber}: placed (${input.paymentMethod.replaceAll('_', ' ')})`,
            after: { status: 'confirmed', total: totals.grandTotal },
          },
          session,
        );
        return created!;
      });
      return toBuyerOrder(order);
    } catch (error) {
      // The same request arrived twice at once: return the order that won.
      if ((error as { code?: unknown }).code === 11000) {
        const winner = await this.models.Order.findOne(repeat);
        if (winner) return toBuyerOrder(winner);
      }
      throw error;
    }
  }

  async mine(principal: Principal): Promise<BuyerOrderList> {
    const orders = await this.models.Order.find({
      buyerUserId: principal.userId,
    })
      .sort({ createdAt: -1 })
      .limit(100);
    return { orders: orders.map(toBuyerOrder) };
  }

  /** Buyers may cancel until the warehouse starts picking. */
  async cancelOwn(principal: Principal, id: string): Promise<BuyerOrder> {
    const order = await this.models.Order.findOne({
      _id: id,
      buyerUserId: principal.userId,
    });
    if (!order) throw notFound();
    if (order.status !== 'confirmed') {
      throw new DomainError(
        'CONFLICT',
        'The order is being prepared and can no longer be cancelled here.',
      );
    }
    return toBuyerOrder(await this.move(order, 'cancelled', principal));
  }

  async staffList(principal: Principal): Promise<OrderList> {
    const scope = scopeFor(principal, 'orders.order.read');
    const orders = await new ScopedRepository(this.models.Order)
      .find(scope)
      .sort({ createdAt: -1 })
      .limit(200);
    return { orders: orders.map(toOrder) };
  }

  async advance(
    principal: Principal,
    id: string,
    to: AdvanceRequest['to'],
  ): Promise<Order> {
    const order = await this.scopedOrder(principal, 'orders.order.fulfil', id);
    return toOrder(await this.move(order, to, principal));
  }

  async drivers(principal: Principal): Promise<DriverList> {
    const scope = requireScope(principal.roles, 'delivery.assignment.manage');
    const users = await this.models.User.find({
      status: 'active',
      roles: {
        $elemMatch: { role: 'driver', countryCode: { $in: scope } },
      },
    })
      .sort({ name: 1 })
      .lean();
    return {
      drivers: users.flatMap((user) =>
        countriesFor(toRoles(user.roles), 'delivery.job.perform')
          .filter((country) => scope.includes(country))
          .map((countryCode) => ({
            id: user._id.toString(),
            name: user.name,
            countryCode,
          })),
      ),
    };
  }

  async assign(
    principal: Principal,
    id: string,
    driverId: string,
  ): Promise<Order> {
    const order = await this.scopedOrder(
      principal,
      'delivery.assignment.manage',
      id,
    );
    if (order.status !== 'ready_for_dispatch') {
      throw new DomainError(
        'CONFLICT',
        'Only orders ready for dispatch can be assigned.',
      );
    }
    const driver = await this.models.User.findOne({
      _id: driverId,
      status: 'active',
      roles: {
        $elemMatch: { role: 'driver', countryCode: order.countryCode },
      },
    });
    if (!driver) {
      throw new DomainError(
        'INVALID',
        'Choose an active driver in the same country as the order.',
      );
    }
    const updated = await inTransaction(this.connection, async (session) => {
      const result = await this.models.Order.findOneAndUpdate(
        { _id: order._id, status: 'ready_for_dispatch' },
        { $set: { driverUserId: driver._id, driverName: driver.name } },
        { session, returnDocument: 'after' },
      );
      if (!result) throw changedElsewhere();
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'order.driver_assigned',
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: assigned to ${driver.name}`,
          before: { driver: order.driverName ?? null },
          after: { driver: driver.name },
        },
        session,
      );
      return result;
    });
    return toOrder(updated);
  }

  /** A driver's open jobs. The delivery code is never included. */
  async jobs(principal: Principal): Promise<OrderList> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const orders = await this.models.Order.find({
      driverUserId: principal.userId,
      countryCode: { $in: scope },
      status: { $in: ['ready_for_dispatch', 'out_for_delivery'] },
    }).sort({ createdAt: 1 });
    return { orders: orders.map(toOrder) };
  }

  async startDelivery(principal: Principal, id: string): Promise<Order> {
    const order = await this.job(principal, id);
    return toOrder(await this.move(order, 'out_for_delivery', principal));
  }

  async completeDelivery(
    principal: Principal,
    id: string,
    input: CompleteDeliveryRequest,
  ): Promise<Order> {
    const order = await this.job(principal, id);
    this.assertTransition(order, 'delivered');

    if (order.failedCodeAttempts >= MAX_CODE_ATTEMPTS) {
      throw new DomainError(
        'CONFLICT',
        'Too many wrong codes. Contact your delivery manager.',
      );
    }
    if (input.code !== order.deliveryCode) {
      await this.models.Order.updateOne(
        { _id: order._id },
        { $inc: { failedCodeAttempts: 1 } },
      );
      await this.audit.record({
        organizationId: String(order.organizationId),
        countryCode: order.countryCode as CountryCode,
        actorUserId: principal.userId,
        action: 'order.delivery_code_failed',
        targetType: 'order',
        targetId: String(order._id),
        summary: `${order.orderNumber}: wrong delivery code (attempt ${order.failedCodeAttempts + 1})`,
      });
      throw new DomainError('INVALID', 'The delivery code is not correct.');
    }

    const cash = order.paymentMethod === 'cash_on_delivery';
    if (cash && input.cashCollected !== order.totals!.grandTotal) {
      throw new DomainError(
        'INVALID',
        'The cash received must equal the order total.',
      );
    }

    return toOrder(
      await this.move(
        order,
        'delivered',
        principal,
        cash
          ? { paymentStatus: 'paid', cashCollected: input.cashCollected }
          : {},
      ),
    );
  }

  async failDelivery(
    principal: Principal,
    id: string,
    reason: string,
  ): Promise<Order> {
    const order = await this.job(principal, id);
    return toOrder(
      await this.move(order, 'delivery_failed', principal, {}, reason),
    );
  }

  /** Returns a failed delivery to the dispatch queue. */
  async redispatch(principal: Principal, id: string): Promise<Order> {
    const order = await this.scopedOrder(
      principal,
      'delivery.assignment.manage',
      id,
    );
    return toOrder(await this.move(order, 'ready_for_dispatch', principal));
  }

  private async scopedOrder(
    principal: Principal,
    permission: Parameters<typeof requireScope>[1],
    id: string,
  ) {
    const scope = requireScope(principal.roles, permission);
    const order = await this.models.Order.findOne({
      _id: id,
      countryCode: { $in: scope },
    });
    if (!order) throw notFound();
    return order;
  }

  private async job(principal: Principal, id: string) {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const order = await this.models.Order.findOne({
      _id: id,
      driverUserId: principal.userId,
      countryCode: { $in: scope },
    });
    if (!order) throw notFound();
    return order;
  }

  private assertTransition(order: OrderDocument, to: OrderStatus): void {
    if (!TRANSITIONS[order.status as OrderStatus].includes(to)) {
      throw new DomainError(
        'CONFLICT',
        `An order that is ${order.status.replaceAll('_', ' ')} cannot become ${to.replaceAll('_', ' ')}.`,
      );
    }
  }

  /** Changes status, with its stock effects, exactly once. */
  private async move(
    order: OrderDocument,
    to: OrderStatus,
    principal: Principal,
    changes: Record<string, unknown> = {},
    note?: string,
  ): Promise<OrderDocument> {
    this.assertTransition(order, to);

    return inTransaction(this.connection, async (session) => {
      const refund = to === 'cancelled' && order.paymentStatus === 'paid';
      const updated = await this.models.Order.findOneAndUpdate(
        // Matches only if nobody else changed the status meanwhile.
        { _id: order._id, status: order.status },
        {
          $set: {
            status: to,
            ...(refund && { paymentStatus: 'refunded' }),
            // A returned parcel goes to dispatch without a driver.
            ...(to === 'ready_for_dispatch' && {
              failedCodeAttempts: 0,
            }),
            ...changes,
          },
          ...(to === 'ready_for_dispatch' && {
            $unset: { driverUserId: 1, driverName: 1 },
          }),
          $push: {
            history: {
              status: to,
              at: this.now(),
              actorUserId: principal.userId,
              ...(note && { note }),
            },
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!updated) throw changedElsewhere();
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: `order.${to}`,
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: ${order.status} → ${to}${note ? ` (${note})` : ''}`,
          before: { status: order.status },
          after: { status: to },
        },
        session,
      );

      if (to === 'cancelled' && updated.couponId && updated.buyerUserId) {
        await this.catalog.coupons.giveBack(
          session,
          updated.couponId.toString(),
          updated.buyerUserId.toString(),
        );
      }
      if (to === 'cancelled' || to === 'delivered') {
        const reason =
          to === 'cancelled' ? 'order cancelled' : 'order delivered';
        if (updated.stockHoldId) {
          // Cancelled stock becomes free again; delivered stock leaves.
          const args = [
            session,
            updated.stockHoldId,
            { actorUserId: principal.userId, reason },
          ] as const;
          if (to === 'cancelled') await this.stock.release(...args);
          else await this.stock.consume(...args);
        } else {
          await this.settleWithoutHold(updated, to, principal.userId, session);
        }
      }
      return updated;
    });
  }

  /** Orders placed before stock was kept in batches have no hold: totals only. */
  private async settleWithoutHold(
    order: OrderDocument,
    to: 'cancelled' | 'delivered',
    actorUserId: string,
    session: ClientSession,
  ) {
    const back = to === 'cancelled' ? 1 : 0;
    for (const line of order.lines) {
      const result = await this.models.MarketProduct.updateOne(
        { _id: line.marketProductId, reserved: { $gte: line.quantity } },
        { $inc: { available: back * line.quantity, reserved: -line.quantity } },
        { session },
      );
      if (result.modifiedCount !== 1) {
        throw new Error(`Reserved stock is inconsistent for ${line.sku}`);
      }
    }
    await this.recordMovements(
      order,
      actorUserId,
      to === 'cancelled' ? 'order cancelled' : 'order delivered',
      back,
      -1,
      session,
    );
  }

  /** The warehouse that fills an order: the zone's, or the country's first. */
  private async warehouseFor(
    countryCode: CountryCode,
    zoneWarehouseId: string | undefined,
    session: ClientSession,
  ) {
    if (zoneWarehouseId) {
      const zoneWarehouse = await this.models.Warehouse.findOne({
        _id: zoneWarehouseId,
        countryCode,
        isEnabled: true,
      })
        .select('_id')
        .session(session)
        .lean();
      if (zoneWarehouse) return zoneWarehouse._id;
    }
    return (await this.stock.defaultWarehouse(countryCode, session))._id;
  }

  private async recordMovements(
    order: OrderDocument,
    actorUserId: string,
    reason: string,
    availableSign: number,
    reservedSign: number,
    session: ClientSession,
  ) {
    await this.models.StockMovement.create(
      order.lines.map((line) => ({
        organizationId: order.organizationId,
        countryCode: order.countryCode,
        productId: line.productId,
        availableChange: availableSign * line.quantity,
        reservedChange: reservedSign * line.quantity,
        reason,
        orderId: order._id,
        actorUserId,
      })),
      { session, ordered: true },
    );
  }

  /** One sequence per market and year, such as QA-2026-000001. */
  private async nextOrderNumber(countryCode: CountryCode): Promise<string> {
    const year = this.now().getUTCFullYear();
    const counter = await this.models.Counter.findOneAndUpdate(
      { _id: `order-${countryCode}-${year}` },
      { $inc: { value: 1 } },
      { upsert: true, returnDocument: 'after' },
    ).orFail();
    return `${countryCode}-${year}-${String(counter.value).padStart(6, '0')}`;
  }
}
