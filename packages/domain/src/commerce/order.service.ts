import { randomInt } from 'node:crypto';
import type {
  AdvanceRequest,
  BuyerOrder,
  BuyerPayment,
  BuyerSubstitution,
  BuyerOrderList,
  CheckoutRequest,
  CompleteDeliveryRequest,
  CountryCode,
  DriverList,
  Order,
  OrderList,
  OrderStatus,
  Quote,
  QuoteRequest,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { ClientSession, Connection } from 'mongoose';
import { DomainError } from '../errors.js';
import { inTransaction } from '../transaction.js';
import type { AuditService } from '../audit/audit.service.js';
import { countriesFor, requireScope } from '../identity/permissions.js';
import { FulfilmentService } from '../fulfilment/fulfilment.service.js';
import { ZoneService } from '../geo/zone.service.js';
import { StockService } from '../inventory/stock.service.js';
import { IdempotencyService } from '../payments/idempotency.service.js';
import {
  DEFAULT_PAYMENT_SETTINGS,
  PaymentService,
  type PayableOrder,
  type PaymentRecord,
  type PaymentSettings,
} from '../payments/payment.service.js';
import { ProviderRegistry } from '../payments/provider.js';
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
  | 'StockHold'
  | 'Warehouse'
  | 'OutboxEvent'
  | 'Coupon'
  | 'CouponUsage'
  | 'Payment'
  | 'Refund'
  | 'Market'
  | 'Zone'
  | 'SlotBooking'
  | 'IdempotencyKey'
  | 'PickList'
  | 'Product'
  | 'StockBatch'
  | 'TaxRate'
>;

/** The only changes of status that are allowed. */
export const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending_payment: ['confirmed', 'cancelled'],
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
    refundStatus: (o.refundStatus ?? 'none') as Order['refundStatus'],
    refundedAmount: o.refundedAmount ?? 0,
    ...(o.deliverySlot?.date && {
      slot: {
        date: o.deliverySlot.date,
        label: o.deliverySlot.label ?? '',
        start: o.deliverySlot.start ?? '',
        end: o.deliverySlot.end ?? '',
        startsAt: o.deliverySlot.startsAt!.toISOString(),
      },
    }),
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

const toBuyerOrder = (
  record: OrderDocument,
  payment?: BuyerPayment,
  substitutions: BuyerSubstitution[] = [],
): BuyerOrder => ({
  ...toOrder(record),
  deliveryCode: record.deliveryCode,
  ...(payment && { payment }),
  substitutions,
});

export interface OrderOptions {
  allowTestPayments: boolean;
  /** Card providers per country. Without one, card payment is not offered. */
  providers?: ProviderRegistry;
  payments?: Partial<Omit<PaymentSettings, 'allowTestPayments'>>;
}

export class OrderService {
  private readonly stock: StockService;
  private readonly zones: ZoneService;
  private readonly idempotency: IdempotencyService;
  /** The records of money; shared with the payment flow. */
  readonly payments: PaymentService;
  /** Picking, replacements and packing. */
  readonly fulfilment: FulfilmentService;

  constructor(
    private readonly connection: Connection,
    private readonly models: OrderModels,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
    private readonly options: OrderOptions,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.stock = new StockService(connection, models, now);
    this.zones = new ZoneService(connection, models, undefined, now);
    this.idempotency = new IdempotencyService(models, now);
    this.payments = new PaymentService(
      connection,
      models,
      options.providers ?? new ProviderRegistry({}),
      {
        ...DEFAULT_PAYMENT_SETTINGS,
        ...options.payments,
        allowTestPayments: options.allowTestPayments,
      },
      now,
    );
    this.fulfilment = new FulfilmentService(
      connection,
      models,
      this.payments,
      audit,
      now,
    );
  }

  /**
   * Places an order. The first request with an idempotency key does the work;
   * repeating it returns the same order, and a key cannot be reused for a
   * different request.
   */
  async checkout(
    principal: Principal,
    input: CheckoutRequest,
  ): Promise<BuyerOrder> {
    const { idempotencyKey, ...request } = input;
    return this.idempotency.run(
      principal.userId,
      'checkout',
      String(idempotencyKey),
      request,
      () => this.place(principal, input),
    );
  }

  /**
   * Prices the order on the server, then reserves stock and a delivery slot and
   * creates the order and its payment record in one transaction: if anything
   * fails, nothing is kept.
   */
  private async place(
    principal: Principal,
    input: CheckoutRequest,
  ): Promise<BuyerOrder> {
    const repeat = {
      buyerUserId: principal.userId,
      idempotencyKey: String(input.idempotencyKey),
    };
    const earlier = await this.models.Order.findOne(repeat);
    if (earlier) return this.buyerView(earlier);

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
    // The market and the total decide how this order may be paid.
    const method = input.paymentMethod;
    const option = this.payments
      .optionsFor(
        {
          countryCode: input.countryCode,
          payment: (market as { payment?: never }).payment,
        },
        totals.grandTotal,
      )
      .find((o) => o.method === method);
    if (!option?.available) {
      throw new DomainError(
        'INVALID',
        option?.reason ?? 'Card payment is not available yet.',
      );
    }
    if (input.slot && !zone) {
      throw new DomainError(
        'INVALID',
        'A delivery slot needs a location inside a delivery zone.',
      );
    }

    const online = method === 'card' || method === 'bank_transfer';
    const orderNumber = await this.nextOrderNumber(input.countryCode);
    const now = this.now();
    const dueAt = this.payments.dueAt(method);
    let started: PaymentRecord | undefined;

    try {
      const order = await inTransaction(this.connection, async (session) => {
        // A place in the slot is taken in the same transaction, so a full slot
        // fails the whole order.
        const slot = input.slot
          ? await this.zones.book(
              zone!.id,
              input.slot.date,
              input.slot.start,
              session,
            )
          : undefined;
        const [created] = await this.models.Order.create(
          [
            {
              organizationId: market.organizationId,
              countryCode: input.countryCode,
              orderNumber,
              ...repeat,
              currency: market.currency,
              timeZone: market.timeZone,
              status: online ? 'pending_payment' : 'confirmed',
              paymentMethod: method,
              // A card or transfer is waiting for money; the test card stands
              // in for a real provider and is paid at once.
              paymentStatus:
                method === 'cash_on_delivery'
                  ? 'unpaid'
                  : method === 'test_card'
                    ? 'paid'
                    : 'pending',
              refundStatus: 'none',
              locale: input.locale ?? 'en',
              ...(dueAt && { paymentDueAt: dueAt }),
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
              ...(slot &&
                input.slot && {
                  deliverySlot: {
                    zoneId: zone!.id,
                    date: input.slot.date,
                    start: input.slot.start,
                    label: slot.label,
                    end: slot.end,
                    startsAt: slot.startsAt,
                  },
                }),
              lines,
              totals,
              ...(coupon && { couponId: coupon.id, couponCode: coupon.code }),
              history: [
                {
                  status: online ? 'pending_payment' : 'confirmed',
                  at: now,
                  actorUserId: principal.userId,
                },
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
        if (method !== 'cash_on_delivery') {
          started = await this.payments.create(
            session,
            created!.toObject() as unknown as PayableOrder,
            method,
            { succeeded: method === 'test_card' },
          );
        }
        await addEvent(this.models, session, {
          organizationId: String(created!.organizationId),
          countryCode: input.countryCode,
          type: 'order.placed',
          payload: {
            orderId: String(created!._id),
            orderNumber,
            total: totals.grandTotal,
            status: online ? 'pending_payment' : 'confirmed',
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
            summary: `${orderNumber}: placed (${method.replaceAll('_', ' ')})`,
            after: {
              status: online ? 'pending_payment' : 'confirmed',
              total: totals.grandTotal,
            },
          },
          session,
        );
        return created!;
      });
      // The provider is asked outside the transaction. If it is down, the
      // order keeps waiting and the buyer can start the payment again.
      if (method === 'card' && started) {
        started = await this.payments
          .start(String(started._id))
          .catch(() => started);
      }
      return this.buyerView(order);
    } catch (error) {
      // The same request arrived twice at once: return the order that won.
      if ((error as { code?: unknown }).code === 11000) {
        const winner = await this.models.Order.findOne(repeat);
        if (winner) return this.buyerView(winner);
      }
      throw error;
    }
  }

  /** A quote, with the ways the buyer may pay for this total. */
  async quote(countryCode: CountryCode, input: QuoteRequest): Promise<Quote> {
    const quote = await this.catalog.quote(countryCode, input);
    const market = await this.catalog.openMarket(countryCode);
    return {
      ...quote,
      paymentOptions: this.payments.optionsFor(
        { countryCode, payment: (market as { payment?: never }).payment },
        quote.totals.grandTotal,
      ),
    };
  }

  /** The buyer answers a replacement the warehouse proposed. */
  async answerSubstitution(
    principal: Principal,
    id: string,
    productId: string,
    accept: boolean,
  ): Promise<BuyerOrder> {
    await this.fulfilment.decide(principal, id, productId, accept);
    return this.buyerView((await this.models.Order.findById(id))!);
  }

  /** Starts, or starts again, the card payment of an unpaid order. */
  async pay(principal: Principal, id: string): Promise<BuyerOrder> {
    const order = await this.models.Order.findOne({
      _id: id,
      buyerUserId: principal.userId,
    });
    if (!order) throw notFound();
    if (order.paymentMethod !== 'card' || order.status !== 'pending_payment') {
      throw new DomainError(
        'CONFLICT',
        'This order is not waiting for a card payment.',
      );
    }
    const latest = (await this.models.Payment.findOne({ orderId: order._id })
      .sort({ createdAt: -1 })
      .lean()) as unknown as PaymentRecord | null;
    if (
      latest &&
      (latest.status === 'pending' || latest.status === 'succeeded')
    ) {
      await this.payments.start(String(latest._id));
    } else {
      // The last attempt failed: a new attempt, with its own provider reference.
      const attempt = await inTransaction(this.connection, (session) =>
        this.payments.create(
          session,
          order.toObject() as unknown as PayableOrder,
          'card',
        ),
      );
      await this.models.Order.updateOne(
        { _id: order._id, status: 'pending_payment' },
        { $set: { paymentStatus: 'pending' } },
      );
      await this.payments.start(String(attempt._id));
    }
    return this.buyerView((await this.models.Order.findById(order._id))!);
  }

  /** An order as its buyer sees it, with its payment. */
  async buyerView(order: OrderDocument): Promise<BuyerOrder> {
    const views = await this.paymentViews([order]);
    const offers = await this.fulfilment.substitutionsFor([order._id]);
    return toBuyerOrder(
      order,
      views.get(String(order._id)),
      offers.get(String(order._id)),
    );
  }

  private async paymentViews(orders: OrderDocument[]) {
    const views = new Map<string, BuyerPayment>();
    if (orders.length === 0) return views;
    const payments = (await this.models.Payment.find({
      orderId: { $in: orders.map((o) => o._id) },
    })
      .sort({ createdAt: -1 })
      .lean()) as unknown as PaymentRecord[];
    const markets = await this.models.Market.find({
      countryCode: { $in: [...new Set(orders.map((o) => o.countryCode))] },
    }).lean();
    for (const order of orders) {
      const payment = payments.find(
        (p) => String(p.orderId) === String(order._id),
      );
      if (!payment) continue;
      const waiting =
        payment.status === 'pending' || payment.status === 'under_review';
      const market = markets.find((m) => m.countryCode === order.countryCode);
      const details = (
        market as { payment?: { bankDetails?: string | null } } | undefined
      )?.payment?.bankDetails;
      views.set(String(order._id), {
        id: String(payment._id),
        method: payment.method,
        status: payment.status,
        amount: payment.amount,
        ...(payment.method === 'card' &&
          payment.status === 'pending' &&
          payment.checkoutUrl && { checkoutUrl: payment.checkoutUrl }),
        ...(waiting &&
          order.paymentDueAt && { dueAt: order.paymentDueAt.toISOString() }),
        ...(payment.method === 'bank_transfer' &&
          waiting &&
          details &&
          payment.bankReference && {
            bank: { details, reference: payment.bankReference },
          }),
        proofUploaded: Boolean(payment.proof?.path),
        ...(payment.failureReason && { failureReason: payment.failureReason }),
      });
    }
    return views;
  }

  async mine(principal: Principal): Promise<BuyerOrderList> {
    const orders = await this.models.Order.find({
      buyerUserId: principal.userId,
    })
      .sort({ createdAt: -1 })
      .limit(100);
    const views = await this.paymentViews(orders);
    const offers = await this.fulfilment.substitutionsFor(
      orders.map((o) => o._id),
    );
    return {
      orders: orders.map((o) =>
        toBuyerOrder(o, views.get(String(o._id)), offers.get(String(o._id))),
      ),
    };
  }

  /** Buyers may cancel until the warehouse starts picking. */
  async cancelOwn(principal: Principal, id: string): Promise<BuyerOrder> {
    const order = await this.models.Order.findOne({
      _id: id,
      buyerUserId: principal.userId,
    });
    if (!order) throw notFound();
    if (order.status !== 'confirmed' && order.status !== 'pending_payment') {
      throw new DomainError(
        'CONFLICT',
        'The order is being prepared and can no longer be cancelled here.',
      );
    }
    const cancelled = await this.move(order, 'cancelled', principal);
    // A paid order is refunded; the money goes back outside the transaction.
    await this.payments.processApprovedRefunds().catch(() => undefined);
    return this.buyerView(
      (await this.models.Order.findById(cancelled._id)) ?? cancelled,
    );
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
    if (to === 'picking') {
      // Taking an order is how picking starts; only one person can.
      await this.fulfilment.claim(principal, id);
      return toOrder((await this.models.Order.findById(id))!);
    }
    if (to === 'packed') {
      throw new DomainError(
        'CONFLICT',
        'An order is packed from its pick list, once every item is settled.',
      );
    }
    const moved = await this.move(order, to, principal);
    // A paid order that was cancelled is paid back now, not at the next job run.
    if (to === 'cancelled') {
      await this.payments.processApprovedRefunds().catch(() => undefined);
    }
    return toOrder((await this.models.Order.findById(moved._id)) ?? moved);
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

  // ---- Used by the payment flow ---------------------------------------------

  /**
   * Money for an order has arrived: the order is confirmed. Runs in the
   * caller's transaction and changes nothing unless the order was waiting.
   */
  async confirmPaid(
    session: ClientSession,
    orderId: string,
    note: string,
  ): Promise<boolean> {
    const at = this.now();
    const updated = await this.models.Order.findOneAndUpdate(
      { _id: orderId, status: 'pending_payment' },
      {
        $set: { status: 'confirmed', paymentStatus: 'paid' },
        $unset: { paymentDueAt: 1 },
        $push: { history: { status: 'confirmed', at, note } },
      },
      { session, returnDocument: 'after' },
    );
    if (!updated) return false;
    await this.audit.record(
      {
        organizationId: String(updated.organizationId),
        countryCode: updated.countryCode as CountryCode,
        action: 'order.confirmed',
        targetType: 'order',
        targetId: String(updated._id),
        summary: `${updated.orderNumber}: payment received, order confirmed`,
        before: { status: 'pending_payment' },
        after: { status: 'confirmed', paymentStatus: 'paid' },
      },
      session,
    );
    await addEvent(this.models, session, {
      organizationId: String(updated.organizationId),
      countryCode: updated.countryCode,
      type: 'order.status_changed',
      payload: { orderId: String(updated._id), status: 'confirmed' },
      now: at,
    });
    return true;
  }

  /** Cancels an unpaid order for the system, releasing stock, slot and coupon. */
  async cancelUnpaid(orderId: string, note: string): Promise<boolean> {
    const order = await this.models.Order.findOne({
      _id: orderId,
      status: 'pending_payment',
    });
    if (!order) return false;
    try {
      await this.move(
        order,
        'cancelled',
        undefined,
        { paymentStatus: 'failed' },
        note,
      );
      return true;
    } catch (error) {
      if (error instanceof DomainError && error.code === 'CONFLICT')
        return false;
      throw error;
    }
  }

  /**
   * A payment arrived after its order was cancelled for not being paid in
   * time. If the stock is still there, the order is put back; if not, this
   * throws and the caller refunds.
   */
  async reinstate(orderId: string, note: string): Promise<boolean> {
    return inTransaction(this.connection, async (session) => {
      const order = await this.models.Order.findOne({
        _id: orderId,
        status: 'cancelled',
        paymentStatus: 'failed',
      }).session(session);
      if (!order || !order.warehouseId) return false;
      const holdId = await this.stock.reserve(session, {
        organizationId: order.organizationId,
        countryCode: order.countryCode as CountryCode,
        warehouseId: order.warehouseId,
        orderId: order._id,
        lines: order.lines.map((line) => ({
          productId: String(line.productId),
          marketProductId: String(line.marketProductId),
          quantity: line.quantity,
          name: line.name,
        })),
      });
      const at = this.now();
      await this.models.Order.updateOne(
        { _id: order._id, status: 'cancelled' },
        {
          $set: {
            status: 'confirmed',
            paymentStatus: 'paid',
            stockHoldId: holdId,
          },
          $unset: { paymentDueAt: 1, deliverySlot: 1 },
          $push: { history: { status: 'confirmed', at, note } },
        },
        { session },
      );
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          action: 'order.reinstated',
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: paid late, order put back`,
        },
        session,
      );
      await addEvent(this.models, session, {
        organizationId: String(order.organizationId),
        countryCode: order.countryCode,
        type: 'order.status_changed',
        payload: { orderId: String(order._id), status: 'confirmed' },
        now: at,
      });
      return true;
    });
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
    /** The person making the change; empty when the system does, such as an expired payment. */
    principal: Principal | undefined,
    changes: Record<string, unknown> = {},
    note?: string,
  ): Promise<OrderDocument> {
    this.assertTransition(order, to);
    const actorUserId = principal?.userId;

    return inTransaction(this.connection, async (session) => {
      const updated = await this.models.Order.findOneAndUpdate(
        // Matches only if nobody else changed the status meanwhile.
        { _id: order._id, status: order.status },
        {
          $set: {
            status: to,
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
              ...(actorUserId && { actorUserId }),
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
          ...(actorUserId && { actorUserId }),
          action: `order.${to}`,
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: ${order.status} → ${to}${note ? ` (${note})` : ''}`,
          before: { status: order.status },
          after: { status: to },
        },
        session,
      );
      await addEvent(this.models, session, {
        organizationId: String(order.organizationId),
        countryCode: order.countryCode,
        type: 'order.status_changed',
        payload: { orderId: String(order._id), status: to },
        now: this.now(),
      });

      if (to === 'cancelled') {
        // Payments still waiting are closed; money already received goes back.
        await this.models.Payment.updateMany(
          { orderId: order._id, status: { $in: ['pending', 'under_review'] } },
          { $set: { status: 'cancelled' } },
          { session },
        );
        if (updated.deliverySlot?.zoneId && updated.deliverySlot.date) {
          await this.zones.release(
            String(updated.deliverySlot.zoneId),
            updated.deliverySlot.date,
            updated.deliverySlot.start!,
            session,
          );
        }
        if (updated.paymentStatus === 'paid') {
          const payment = (await this.models.Payment.findOne({
            orderId: order._id,
            status: 'succeeded',
          })
            .session(session)
            .lean()) as unknown as PaymentRecord | null;
          const left = payment ? payment.amount - payment.refundedAmount : 0;
          if (payment && left > 0) {
            await this.payments.createRefund(session, {
              order: updated.toObject() as unknown as PayableOrder,
              payment,
              amount: left,
              kind: 'cancellation',
              status: 'approved',
              reason: 'Order cancelled',
              ...(actorUserId && { requestedByUserId: actorUserId }),
            });
          }
        }
      }
      if (
        to === 'delivered' &&
        updated.paymentMethod === 'cash_on_delivery' &&
        updated.paymentStatus === 'paid'
      ) {
        // The cash the driver collected is a payment like any other.
        await this.payments.create(
          session,
          updated.toObject() as unknown as PayableOrder,
          'cash_on_delivery',
          { succeeded: true },
        );
      }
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
            { ...(actorUserId && { actorUserId }), reason },
          ] as const;
          if (to === 'cancelled') await this.stock.release(...args);
          else await this.stock.consume(...args);
        } else {
          await this.settleWithoutHold(updated, to, actorUserId, session);
        }
        // Stock set aside for replacements follows the same road.
        for (const extra of updated.extraHoldIds ?? []) {
          const args = [
            session,
            extra,
            { ...(actorUserId && { actorUserId }), reason },
          ] as const;
          if (to === 'cancelled') await this.stock.release(...args);
          else await this.stock.consume(...args);
        }
        if (to === 'cancelled') {
          await this.models.PickList.updateOne(
            { orderId: updated._id, status: 'picking' },
            { $set: { status: 'cancelled' } },
            { session },
          );
        }
      }
      return updated;
    });
  }

  /** Orders placed before stock was kept in batches have no hold: totals only. */
  private async settleWithoutHold(
    order: OrderDocument,
    to: 'cancelled' | 'delivered',
    actorUserId: string | undefined,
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
    actorUserId: string | undefined,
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
