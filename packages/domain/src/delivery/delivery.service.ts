import type {
  AvailabilityRequest,
  CashDue,
  CashReport,
  CompleteDeliveryRequest,
  CountryCode,
  DispatchBoard,
  DriverMe,
  DriverProfileInput,
  DriverView,
  FailDeliveryRequest,
  FallbackDecision,
  HandoverView,
  InspectReturn,
  LocationAck,
  LocationPoint,
  Order,
  OrderList,
  OrderStatus,
  ReceiveHandover,
  RescheduleRequest,
  ReturnList,
  ReturnRequest,
  ShiftInput,
  ShiftStart,
  ShiftView,
  SyncAction,
  SyncResult,
  TrackingLink,
  TrackingView,
  VehicleInput,
  VehicleUpdate,
  VehicleView,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Connection, Model, Types } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { toOrder, type OrderDocument } from '../commerce/order-view.js';
import { DomainError } from '../errors.js';
import { requireScope } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';
import { addEvent } from '../inventory/outbox.service.js';
import { StockService } from '../inventory/stock.service.js';
import type { ZoneService } from '../geo/zone.service.js';
import type {
  PayableOrder,
  PaymentRecord,
  PaymentService,
} from '../payments/payment.service.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';
import {
  distanceMeters,
  makeTrackingToken,
  readTrackingToken,
  TRACKING_LINK_HOURS,
} from './tracking.js';

type DeliveryModels = Pick<
  Models,
  | 'Order'
  | 'User'
  | 'Vehicle'
  | 'DriverProfile'
  | 'Shift'
  | 'DriverLocation'
  | 'DriverAction'
  | 'PushSubscription'
  | 'CashHandover'
  | 'StockHold'
  | 'StockBatch'
  | 'StockMovement'
  | 'MarketProduct'
  | 'Warehouse'
  | 'OutboxEvent'
  | 'Payment'
  | 'Refund'
  | 'Zone'
  | 'SlotBooking'
  | 'Market'
>;

/** Moves an order to a new status exactly once, with its stock and audit effects. */
export type MoveOrder = (
  order: OrderDocument,
  to: OrderStatus,
  principal: Principal | undefined,
  changes?: Record<string, unknown>,
  note?: string,
) => Promise<OrderDocument>;

export interface DeliveryOptions {
  /** Signs recipient tracking links. */
  trackingSecret: string;
  /** The website's address, for tracking links. */
  webUrl: string;
  /** Days that where a driver was is kept. */
  locationRetentionDays: number;
}

/** Deliveries tried and failed before the parcel must come back. */
export const MAX_DELIVERY_ATTEMPTS = 3;
/** A driver may start a shift this long before it is planned. */
const EARLY_START_MINUTES = 30;
/** Cash not handed over after this long is flagged. */
const CASH_OVERDUE_HOURS = 24;
/** A point that claims to be from this far in the future is ignored. */
const CLOCK_SKEW_MS = 2 * 60_000;

const notFound = () => new DomainError('NOT_FOUND', 'Order not found.');

interface ProfileRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: CountryCode;
  userId: Types.ObjectId;
  phone: string;
  vehicleId?: Types.ObjectId | null;
  availability: 'available' | 'unavailable';
  unavailableReason?: string | null;
  locationConsentAt?: Date | null;
}
interface ShiftRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: CountryCode;
  driverUserId: Types.ObjectId;
  vehicleId?: Types.ObjectId | null;
  startsAt: Date;
  endsAt: Date;
  status: 'scheduled' | 'active' | 'ended' | 'cancelled';
  startedAt?: Date | null;
  endedAt?: Date | null;
}
interface VehicleRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: CountryCode;
  plate: string;
  kind: VehicleView['kind'];
  capacityKg?: number | null;
  status: VehicleView['status'];
}
interface HandoverRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: CountryCode;
  currency: string;
  driverUserId: Types.ObjectId;
  driverName: string;
  orderIds: Types.ObjectId[];
  expectedAmount: number;
  declaredAmount: number;
  driverNote?: string | null;
  status: 'submitted' | 'reconciled' | 'flagged';
  receivedAmount?: number | null;
  receivedByUserId?: Types.ObjectId | null;
  receivedAt?: Date | null;
  receiverNote?: string | null;
  createdAt: Date;
}

const toVehicle = (v: VehicleRecord): VehicleView => ({
  id: String(v._id),
  countryCode: v.countryCode,
  plate: v.plate,
  kind: v.kind,
  ...(v.capacityKg != null && { capacityKg: v.capacityKg }),
  status: v.status,
});

const toShift = (s: ShiftRecord): ShiftView => ({
  id: String(s._id),
  driverUserId: String(s.driverUserId),
  countryCode: s.countryCode,
  ...(s.vehicleId && { vehicleId: String(s.vehicleId) }),
  startsAt: s.startsAt.toISOString(),
  endsAt: s.endsAt.toISOString(),
  status: s.status,
  ...(s.startedAt && { startedAt: s.startedAt.toISOString() }),
  ...(s.endedAt && { endedAt: s.endedAt.toISOString() }),
});

const toHandover = (
  h: HandoverRecord,
  orderNumbers: string[],
): HandoverView => ({
  id: String(h._id),
  countryCode: h.countryCode,
  currency: h.currency as HandoverView['currency'],
  driverId: String(h.driverUserId),
  driverName: h.driverName,
  orderNumbers,
  expectedAmount: h.expectedAmount,
  declaredAmount: h.declaredAmount,
  ...(h.receivedAmount != null && {
    receivedAmount: h.receivedAmount,
    difference: h.receivedAmount - h.expectedAmount,
  }),
  status: h.status,
  ...(h.driverNote && { driverNote: h.driverNote }),
  ...(h.receiverNote && { receiverNote: h.receiverNote }),
  createdAt: h.createdAt.toISOString(),
  ...(h.receivedAt && { receivedAt: h.receivedAt.toISOString() }),
});

/**
 * Drivers, vehicles and shifts; dispatch; a delivery from accepting the job to
 * the door; the proof, the cash and the parcels that come back. Orders change
 * status through `move`, which belongs to the order service, so stock, audit
 * and messages follow the same road as everywhere else.
 */
export class DeliveryService {
  private readonly stock: StockService;

  constructor(
    private readonly connection: Connection,
    private readonly models: DeliveryModels,
    private readonly audit: AuditService,
    private readonly move: MoveOrder,
    private readonly payments: PaymentService,
    private readonly zones: ZoneService,
    private readonly options: DeliveryOptions,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.stock = new StockService(connection, models, now);
  }

  // ---- Vehicles, drivers and shifts -----------------------------------------------

  async createVehicle(
    principal: Principal,
    input: VehicleInput,
  ): Promise<VehicleView> {
    const scope = scopeFor(principal, 'delivery.driver.manage');
    this.inScope(scope.countries, input.countryCode);
    try {
      const vehicle = await this.models.Vehicle.create({
        organizationId: scope.organizationId,
        countryCode: input.countryCode,
        plate: input.plate,
        kind: input.kind,
        ...(input.capacityKg != null && { capacityKg: input.capacityKg }),
        status: 'active',
      });
      await this.audit.record({
        organizationId: scope.organizationId,
        countryCode: input.countryCode,
        actorUserId: principal.userId,
        action: 'vehicle.created',
        targetType: 'vehicle',
        targetId: String(vehicle._id),
        summary: `Vehicle ${vehicle.plate} added (${vehicle.kind})`,
      });
      return toVehicle(vehicle.toObject() as unknown as VehicleRecord);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new DomainError(
          'CONFLICT',
          'A vehicle with this number plate already exists in this country.',
        );
      }
      throw error;
    }
  }

  async updateVehicle(
    principal: Principal,
    id: string,
    input: VehicleUpdate,
  ): Promise<VehicleView> {
    const scope = scopeFor(principal, 'delivery.driver.manage');
    const before = await this.repo<VehicleRecord>(this.models.Vehicle)
      .findOne(scope, { _id: id })
      .lean();
    if (!before) throw new DomainError('NOT_FOUND', 'Vehicle not found.');
    const updated = await this.repo<VehicleRecord>(this.models.Vehicle)
      .findOneAndUpdate(
        scope,
        { _id: id },
        {
          $set: {
            ...(input.kind && { kind: input.kind }),
            ...(input.capacityKg != null && { capacityKg: input.capacityKg }),
            ...(input.status && { status: input.status }),
          },
        },
        { returnDocument: 'after' },
      )
      .lean();
    await this.audit.record({
      organizationId: scope.organizationId,
      countryCode: before.countryCode,
      actorUserId: principal.userId,
      action: 'vehicle.updated',
      targetType: 'vehicle',
      targetId: id,
      summary: `Vehicle ${before.plate} changed`,
      before: { status: before.status, kind: before.kind },
      after: { status: updated!.status, kind: updated!.kind },
    });
    return toVehicle(updated!);
  }

  /** Adds or changes what the company knows of a driver. */
  async saveProfile(
    principal: Principal,
    userId: string,
    input: DriverProfileInput,
  ): Promise<DriverView> {
    const scope = scopeFor(principal, 'delivery.driver.manage');
    this.inScope(scope.countries, input.countryCode);
    const user = await this.driverUser(userId, input.countryCode);
    if (input.vehicleId) {
      const vehicle = await this.repo<VehicleRecord>(this.models.Vehicle)
        .findOne(scope, {
          _id: input.vehicleId,
          countryCode: input.countryCode,
        })
        .lean();
      if (!vehicle) {
        throw new DomainError(
          'INVALID',
          'Choose a vehicle that belongs to the same country.',
        );
      }
    }
    const unavailable = input.availability === 'unavailable';
    const set = {
      phone: input.phone,
      ...(input.vehicleId && { vehicleId: input.vehicleId }),
      ...(input.availability && { availability: input.availability }),
      unavailableReason: unavailable ? (input.unavailableReason ?? '') : '',
    };
    await this.repo<ProfileRecord>(this.models.DriverProfile).updateOne(
      scope,
      { userId, countryCode: input.countryCode },
      {
        $set: set,
        ...(input.vehicleId === null && { $unset: { vehicleId: 1 } }),
        $setOnInsert: {
          organizationId: scope.organizationId,
          countryCode: input.countryCode,
          userId,
        },
      },
      { upsert: true },
    );
    await this.audit.record({
      organizationId: scope.organizationId,
      countryCode: input.countryCode,
      actorUserId: principal.userId,
      action: 'driver.profile_saved',
      targetType: 'user',
      targetId: userId,
      summary: `${user.name}: driver details saved${unavailable ? ' (unavailable)' : ''}`,
    });
    const [view] = await this.driverViews(scope.organizationId, [
      { user, countryCode: input.countryCode },
    ]);
    return view!;
  }

  async createShift(
    principal: Principal,
    input: ShiftInput,
  ): Promise<ShiftView> {
    const scope = scopeFor(principal, 'delivery.driver.manage');
    this.inScope(scope.countries, input.countryCode);
    await this.driverUser(input.driverUserId, input.countryCode);
    if (Date.parse(input.endsAt) <= this.now().getTime()) {
      throw new DomainError('INVALID', 'The shift must end in the future.');
    }
    if (input.vehicleId) {
      const ok = await this.repo<VehicleRecord>(this.models.Vehicle).exists(
        scope,
        {
          _id: input.vehicleId,
          countryCode: input.countryCode,
          status: 'active',
        },
      );
      if (!ok) {
        throw new DomainError('INVALID', 'Choose a vehicle that can be used.');
      }
    }
    const overlap = await this.models.Shift.exists({
      driverUserId: input.driverUserId,
      status: { $in: ['scheduled', 'active'] },
      startsAt: { $lt: new Date(input.endsAt) },
      endsAt: { $gt: new Date(input.startsAt) },
    });
    if (overlap) {
      throw new DomainError(
        'CONFLICT',
        'This driver already has a shift at that time.',
      );
    }
    const shift = await this.models.Shift.create({
      organizationId: scope.organizationId,
      countryCode: input.countryCode,
      driverUserId: input.driverUserId,
      ...(input.vehicleId && { vehicleId: input.vehicleId }),
      startsAt: new Date(input.startsAt),
      endsAt: new Date(input.endsAt),
      status: 'scheduled',
    });
    await this.audit.record({
      organizationId: scope.organizationId,
      countryCode: input.countryCode,
      actorUserId: principal.userId,
      action: 'shift.planned',
      targetType: 'shift',
      targetId: String(shift._id),
      summary: `Shift planned ${input.startsAt} to ${input.endsAt}`,
    });
    return toShift(shift.toObject() as unknown as ShiftRecord);
  }

  async cancelShift(principal: Principal, id: string): Promise<ShiftView> {
    return this.closeShift(principal, id, 'cancelled');
  }

  /** A manager ends a shift that is running, so the driver gets no new jobs. */
  async endShiftFor(principal: Principal, id: string): Promise<ShiftView> {
    return this.closeShift(principal, id, 'ended');
  }

  private async closeShift(
    principal: Principal,
    id: string,
    to: 'cancelled' | 'ended',
  ): Promise<ShiftView> {
    const scope = scopeFor(principal, 'delivery.driver.manage');
    const from = to === 'cancelled' ? 'scheduled' : 'active';
    const shift = await this.repo<ShiftRecord>(this.models.Shift)
      .findOneAndUpdate(
        scope,
        { _id: id, status: from },
        {
          $set: {
            status: to,
            ...(to === 'ended' && {
              endedAt: this.now(),
              endedByUserId: principal.userId,
            }),
          },
        },
        { returnDocument: 'after' },
      )
      .lean();
    if (!shift) {
      throw new DomainError(
        'CONFLICT',
        to === 'cancelled'
          ? 'Only a planned shift can be cancelled.'
          : 'This shift is not running.',
      );
    }
    await this.audit.record({
      organizationId: scope.organizationId,
      countryCode: shift.countryCode,
      actorUserId: principal.userId,
      action: `shift.${to}`,
      targetType: 'shift',
      targetId: id,
      summary: `Shift ${to}`,
    });
    return toShift(shift);
  }

  // ---- The dispatch board --------------------------------------------------------

  async board(principal: Principal): Promise<DispatchBoard> {
    const scope = scopeFor(principal, 'delivery.assignment.manage');
    const orders = await this.repo<{ _id: Types.ObjectId }>(this.models.Order)
      .find(scope, {
        status: {
          $in: ['ready_for_dispatch', 'out_for_delivery', 'delivery_failed'],
        },
      })
      .sort({ 'deliverySlot.startsAt': 1, createdAt: 1 })
      .limit(300);
    const docs = orders as unknown as OrderDocument[];
    const lastSeen = await this.lastLocations(
      docs.filter((o) => o.status === 'out_for_delivery').map((o) => o._id),
    );
    const views = docs.map((doc) => {
      const view = toOrder(doc);
      const at = lastSeen.get(String(doc._id));
      return at
        ? {
            ...view,
            delivery: {
              failedAttempts: 0,
              ...view.delivery,
              lastLocation: at,
            },
          }
        : view;
    });

    const users = await this.models.User.find({
      status: 'active',
      roles: {
        $elemMatch: { role: 'driver', countryCode: { $in: scope.countries } },
      },
    })
      .sort({ name: 1 })
      .lean();
    const pairs = users.flatMap((user) =>
      (user.roles ?? [])
        .filter(
          (r) =>
            r.role === 'driver' &&
            r.countryCode &&
            scope.countries.includes(r.countryCode as CountryCode),
        )
        .map((r) => ({ user, countryCode: r.countryCode as CountryCode })),
    );
    const drivers = await this.driverViews(scope.organizationId, pairs);

    const vehicles = await this.repo<VehicleRecord>(this.models.Vehicle)
      .find(scope, { status: { $ne: 'retired' } })
      .sort({ plate: 1 })
      .lean();
    const since = new Date(this.now().getTime() - 24 * 3600_000);
    const shifts = await this.repo<ShiftRecord>(this.models.Shift)
      .find(scope, {
        status: { $in: ['scheduled', 'active'] },
        endsAt: { $gt: since },
      })
      .sort({ startsAt: 1 })
      .limit(200)
      .lean();
    return {
      orders: views,
      drivers,
      vehicles: vehicles.map(toVehicle),
      shifts: shifts.map(toShift),
    };
  }

  /** Drivers who can be given a job now, in the countries the caller manages. */
  async assignableDrivers(principal: Principal) {
    const board = await this.board(principal);
    return {
      drivers: board.drivers
        .filter((d) => d.assignable)
        .map((d) => ({
          id: d.userId,
          name: d.name,
          countryCode: d.countryCode,
        })),
    };
  }

  async assign(
    principal: Principal,
    id: string,
    driverId: string,
  ): Promise<Order> {
    const order = await this.managedOrder(principal, id);
    if (order.status !== 'ready_for_dispatch') {
      throw new DomainError(
        'CONFLICT',
        'Only orders ready for dispatch can be assigned.',
      );
    }
    const user = await this.models.User.findOne({
      _id: driverId,
      status: 'active',
      roles: {
        $elemMatch: { role: 'driver', countryCode: order.countryCode },
      },
    });
    if (!user) {
      throw new DomainError(
        'INVALID',
        'Choose an active driver in the same country as the order.',
      );
    }
    const [view] = await this.driverViews(String(order.organizationId), [
      { user: user.toObject(), countryCode: order.countryCode as CountryCode },
    ]);
    if (!view!.assignable) {
      throw new DomainError(
        'CONFLICT',
        `${user.name} cannot take jobs now: ${view!.whyNot}`,
      );
    }
    const previous = order.driverName ?? null;
    if (String(order.driverUserId ?? '') === driverId) return toOrder(order);

    const at = this.now();
    const updated = await inTransaction(this.connection, async (session) => {
      const result = await this.models.Order.findOneAndUpdate(
        { _id: order._id, status: 'ready_for_dispatch' },
        {
          $set: {
            driverUserId: user._id,
            driverName: user.name,
            'delivery.stage': 'assigned',
            'delivery.assignedAt': at,
          },
          $unset: {
            'delivery.acceptedAt': 1,
            'delivery.pickedUpAt': 1,
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!result) throw this.changed();
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: previous
            ? 'order.driver_reassigned'
            : 'order.driver_assigned',
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: ${previous ? `moved from ${previous} to` : 'assigned to'} ${user.name}`,
          before: { driver: previous },
          after: { driver: user.name },
        },
        session,
      );
      // The worker alerts the driver's phone from this event.
      await addEvent(this.models, session, {
        organizationId: String(order.organizationId),
        countryCode: order.countryCode,
        type: 'delivery.assigned',
        payload: {
          orderId: String(order._id),
          driverUserId: driverId,
          orderNumber: order.orderNumber,
        },
        now: at,
      });
      return result;
    });
    return toOrder(updated);
  }

  async unassign(principal: Principal, id: string): Promise<Order> {
    const order = await this.managedOrder(principal, id);
    if (order.status !== 'ready_for_dispatch' || !order.driverUserId) {
      throw new DomainError(
        'CONFLICT',
        'Only a waiting job that has a driver can be taken back.',
      );
    }
    const updated = await inTransaction(this.connection, async (session) => {
      const result = await this.models.Order.findOneAndUpdate(
        { _id: order._id, status: 'ready_for_dispatch' },
        {
          $unset: {
            driverUserId: 1,
            driverName: 1,
            'delivery.stage': 1,
            'delivery.assignedAt': 1,
            'delivery.acceptedAt': 1,
            'delivery.pickedUpAt': 1,
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!result) throw this.changed();
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'order.driver_removed',
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: taken off ${order.driverName}`,
          before: { driver: order.driverName ?? null },
        },
        session,
      );
      return result;
    });
    return toOrder(updated);
  }

  // ---- The driver's jobs ---------------------------------------------------------

  /** A driver's open jobs and nothing else. The delivery code is never included. */
  async jobs(principal: Principal): Promise<OrderList> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const orders = await this.models.Order.find({
      driverUserId: principal.userId,
      countryCode: { $in: scope },
      status: {
        $in: ['ready_for_dispatch', 'out_for_delivery', 'delivery_failed'],
      },
    }).sort({ 'deliverySlot.startsAt': 1, createdAt: 1 });
    return { orders: orders.map(toOrder) };
  }

  async accept(principal: Principal, id: string): Promise<Order> {
    const order = await this.job(principal, id);
    if (order.status !== 'ready_for_dispatch') {
      throw new DomainError('CONFLICT', 'This job cannot be accepted now.');
    }
    if (order.delivery?.stage && order.delivery.stage !== 'assigned') {
      return toOrder(order);
    }
    return this.stepStage(
      principal,
      order,
      'assigned',
      'accepted',
      'acceptedAt',
    );
  }

  async pickup(principal: Principal, id: string): Promise<Order> {
    const order = await this.job(principal, id);
    if (order.status !== 'ready_for_dispatch') {
      throw new DomainError('CONFLICT', 'This job cannot be collected now.');
    }
    if (order.delivery?.stage === 'picked_up') return toOrder(order);
    if (order.delivery?.stage !== 'accepted') {
      throw new DomainError('CONFLICT', 'Accept the job first.');
    }
    return this.stepStage(
      principal,
      order,
      'accepted',
      'picked_up',
      'pickedUpAt',
    );
  }

  private async stepStage(
    principal: Principal,
    order: OrderDocument,
    from: 'assigned' | 'accepted',
    to: 'accepted' | 'picked_up',
    stamp: 'acceptedAt' | 'pickedUpAt',
  ): Promise<Order> {
    const set: Record<string, unknown> = {
      'delivery.stage': to,
      [`delivery.${stamp}`]: this.now(),
    };
    const updated = await inTransaction(this.connection, async (session) => {
      const result = await this.models.Order.findOneAndUpdate(
        {
          _id: order._id,
          driverUserId: principal.userId,
          status: 'ready_for_dispatch',
          'delivery.stage': from,
        },
        { $set: set },
        { session, returnDocument: 'after' },
      );
      if (!result) throw this.changed();
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: `order.delivery_${to}`,
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: ${to === 'accepted' ? 'accepted by' : 'parcel collected by'} ${order.driverName}`,
        },
        session,
      );
      return result;
    });
    return toOrder(updated);
  }

  async start(principal: Principal, id: string): Promise<Order> {
    const order = await this.job(principal, id);
    if (order.status === 'ready_for_dispatch') {
      if (order.delivery?.stage !== 'picked_up') {
        throw new DomainError(
          'CONFLICT',
          order.delivery?.stage === 'accepted'
            ? 'Collect the parcel first.'
            : 'Accept the job and collect the parcel first.',
        );
      }
      await this.assertOnShift(principal, order.countryCode as CountryCode);
    }
    return toOrder(
      await this.move(order, 'out_for_delivery', principal, {
        'delivery.startedAt': this.now(),
      }),
    );
  }

  async complete(
    principal: Principal,
    id: string,
    input: CompleteDeliveryRequest,
  ): Promise<Order> {
    if (input.clientId) {
      const { clientId, ...rest } = input;
      return this.once_(principal, clientId, 'complete', id, () =>
        this.complete(principal, id, rest),
      );
    }
    const order = await this.job(principal, id);
    if (order.status !== 'out_for_delivery') {
      throw new DomainError(
        'CONFLICT',
        order.status === 'delivered'
          ? 'This order has already been delivered.'
          : 'Start the delivery before completing it.',
      );
    }
    const fallback = order.delivery?.fallback?.status === 'approved';
    if (!input.code && !fallback) {
      throw new DomainError('INVALID', 'Enter the delivery code.');
    }
    if (input.code) {
      if ((order.failedCodeAttempts ?? 0) >= 5) {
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
          summary: `${order.orderNumber}: wrong delivery code (attempt ${(order.failedCodeAttempts ?? 0) + 1})`,
        });
        throw new DomainError('INVALID', 'The delivery code is not correct.');
      }
    }

    let photoPath: string | undefined;
    if (input.photoId) {
      const photo = await this.models.DriverAction.findOne({
        driverUserId: principal.userId,
        clientId: input.photoId,
        type: 'photo',
        orderId: order._id,
      }).lean();
      if (!photo?.path) {
        throw new DomainError('INVALID', 'The photo has not arrived yet.');
      }
      photoPath = photo.path;
    }
    // Delivery without the code is allowed only with a photo of the door.
    if (!input.code && !photoPath) {
      throw new DomainError(
        'INVALID',
        'Take a photo of the parcel at the door.',
      );
    }

    const cash = order.paymentMethod === 'cash_on_delivery';
    if (cash && input.cashCollected !== order.totals!.grandTotal) {
      throw new DomainError(
        'INVALID',
        'The cash received must equal the order total.',
      );
    }
    const at = this.now();
    return toOrder(
      await this.move(order, 'delivered', principal, {
        'delivery.proof': {
          method: input.code ? 'code' : 'fallback',
          ...(photoPath && { photoPath }),
          completedAt: at,
          ...(input.lat != null && { lat: input.lat }),
          ...(input.lng != null && { lng: input.lng }),
        },
        ...(cash && {
          paymentStatus: 'paid',
          cashCollected: input.cashCollected,
          cash: { status: 'with_driver', collectedAt: at },
        }),
      }),
    );
  }

  async fail(
    principal: Principal,
    id: string,
    input: string | Pick<FailDeliveryRequest, 'code' | 'reason' | 'clientId'>,
  ): Promise<Order> {
    if (typeof input !== 'string' && input.clientId) {
      const { clientId, ...rest } = input;
      return this.once_(principal, clientId, 'fail', id, () =>
        this.fail(principal, id, rest),
      );
    }
    const order = await this.job(principal, id);
    const request =
      typeof input === 'string' ? { reason: input, code: undefined } : input;
    return toOrder(
      await this.move(
        order,
        'delivery_failed',
        principal,
        {
          'delivery.failure': {
            code: request.code ?? 'other',
            note: request.reason,
            at: this.now(),
          },
          'delivery.failedAttempts': (order.delivery?.failedAttempts ?? 0) + 1,
        },
        request.reason,
      ),
    );
  }

  // ---- No code: a manager's permission ----------------------------------------

  async requestFallback(
    principal: Principal,
    id: string,
    reason: string,
  ): Promise<Order> {
    const order = await this.job(principal, id);
    if (order.status !== 'out_for_delivery') {
      throw new DomainError('CONFLICT', 'The delivery is not under way.');
    }
    if (order.delivery?.fallback?.status) {
      throw new DomainError('CONFLICT', 'This request has already been sent.');
    }
    const updated = await inTransaction(this.connection, async (session) => {
      const result = await this.models.Order.findOneAndUpdate(
        {
          _id: order._id,
          status: 'out_for_delivery',
          'delivery.fallback.status': { $exists: false },
        },
        {
          $set: {
            'delivery.fallback': {
              status: 'requested',
              reason,
              requestedAt: this.now(),
            },
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!result) throw this.changed();
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'order.fallback_requested',
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: no code, delivery without it asked for (${reason})`,
        },
        session,
      );
      return result;
    });
    return toOrder(updated);
  }

  async decideFallback(
    principal: Principal,
    id: string,
    input: FallbackDecision,
  ): Promise<Order> {
    const order = await this.managedOrder(principal, id);
    if (!input.approve && !input.note) {
      throw new DomainError('INVALID', 'Say why the request is declined.');
    }
    const updated = await inTransaction(this.connection, async (session) => {
      const result = await this.models.Order.findOneAndUpdate(
        {
          _id: order._id,
          status: 'out_for_delivery',
          'delivery.fallback.status': 'requested',
        },
        {
          $set: {
            'delivery.fallback.status': input.approve ? 'approved' : 'declined',
            'delivery.fallback.decidedByUserId': principal.userId,
            'delivery.fallback.decidedAt': this.now(),
            ...(input.note && { 'delivery.fallback.note': input.note }),
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!result) {
        throw new DomainError('CONFLICT', 'There is no request to decide.');
      }
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: input.approve
            ? 'order.fallback_approved'
            : 'order.fallback_declined',
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: delivery without the code ${input.approve ? 'allowed' : 'declined'}${input.note ? ` (${input.note})` : ''}`,
        },
        session,
      );
      return result;
    });
    return toOrder(updated);
  }

  // ---- A failed delivery: try again or bring it back ----------------------------

  /** Sends a failed delivery out again, in a new slot when the order has a zone. */
  async reschedule(
    principal: Principal,
    id: string,
    input?: RescheduleRequest,
  ): Promise<Order> {
    const order = await this.managedOrder(principal, id);
    if (order.status !== 'delivery_failed') {
      throw new DomainError(
        'CONFLICT',
        'Only a failed delivery can be sent out again.',
      );
    }
    if ((order.delivery?.failedAttempts ?? 0) >= MAX_DELIVERY_ATTEMPTS) {
      throw new DomainError(
        'CONFLICT',
        `This delivery has failed ${MAX_DELIVERY_ATTEMPTS} times. Bring the parcel back to the warehouse.`,
      );
    }
    const zoneId = order.address?.zoneId;
    let booked: { label: string; end: string; startsAt: Date } | undefined;
    if (input) {
      if (!zoneId) {
        throw new DomainError(
          'INVALID',
          'This order has no delivery zone, so it has no slots to choose from.',
        );
      }
      booked = await this.zones.book(
        String(zoneId),
        input.slot.date,
        input.slot.start,
      );
    }
    try {
      const moved = await this.move(
        order,
        'ready_for_dispatch',
        principal,
        booked
          ? {
              deliverySlot: {
                zoneId,
                date: input!.slot.date,
                start: input!.slot.start,
                label: booked.label,
                end: booked.end,
                startsAt: booked.startsAt,
              },
            }
          : {},
        booked
          ? `rescheduled to ${input!.slot.date} ${input!.slot.start}`
          : 'sent out again',
      );
      // The old place in a slot is free for someone else.
      if (booked && order.deliverySlot?.zoneId && order.deliverySlot.date) {
        await this.zones.release(
          String(order.deliverySlot.zoneId),
          order.deliverySlot.date,
          order.deliverySlot.start!,
        );
      }
      return toOrder(moved);
    } catch (error) {
      if (booked && input && zoneId) {
        await this.zones.release(
          String(zoneId),
          input.slot.date,
          input.slot.start,
        );
      }
      throw error;
    }
  }

  async returnToWarehouse(
    principal: Principal,
    id: string,
    input: ReturnRequest = {},
  ): Promise<Order> {
    const order = await this.managedOrder(principal, id);
    return toOrder(
      await this.move(
        order,
        'returned',
        principal,
        { 'delivery.returnInspection': { status: 'pending' } },
        input.note ?? 'parcel returned to the warehouse',
      ),
    );
  }

  /** Parcels that came back and need checking into stock. */
  async returned(principal: Principal): Promise<ReturnList> {
    const scope = scopeFor(principal, 'orders.order.fulfil');
    const since = new Date(this.now().getTime() - 14 * 24 * 3600_000);
    const orders = (await this.repo<{ _id: Types.ObjectId }>(this.models.Order)
      .find(scope, {
        status: 'returned',
        $or: [
          { 'delivery.returnInspection.status': 'pending' },
          { 'delivery.returnInspection.inspectedAt': { $gte: since } },
        ],
      })
      .sort({ updatedAt: -1 })
      .limit(100)) as unknown as OrderDocument[];
    return {
      returns: orders.map((o) => {
        const done = new Map(
          (o.delivery?.returnInspection?.lines ?? []).map((l) => [
            String(l.productId),
            l,
          ]),
        );
        return {
          orderId: String(o._id),
          orderNumber: o.orderNumber,
          countryCode: o.countryCode as CountryCode,
          status: (o.delivery?.returnInspection?.status ?? 'pending') as
            'pending' | 'done',
          ...(o.delivery?.failure?.note && { reason: o.delivery.failure.note }),
          lines: o.lines.map((line) => {
            const result = done.get(String(line.productId));
            return {
              productId: String(line.productId),
              name: line.name,
              unit: line.unit,
              quantity: line.quantity,
              ...(result && {
                resellable: result.resellable,
                discarded: result.discarded,
              }),
            };
          }),
        };
      }),
    };
  }

  /**
   * Checks a returned parcel into stock: what can be sold goes back on the
   * shelf, the rest is written off with a reason. A paid order's money is
   * asked back for a person to approve.
   */
  async inspectReturn(
    principal: Principal,
    id: string,
    input: InspectReturn,
  ): Promise<Order> {
    const scope = scopeFor(principal, 'orders.order.fulfil');
    const order = (await this.repo<{ _id: Types.ObjectId }>(
      this.models.Order,
    ).findOne(scope, { _id: id })) as unknown as OrderDocument | null;
    if (!order) throw notFound();
    if (
      order.status !== 'returned' ||
      order.delivery?.returnInspection?.status !== 'pending'
    ) {
      throw new DomainError(
        'CONFLICT',
        'This parcel is not waiting to be checked.',
      );
    }
    const byProduct = new Map<string, InspectReturn['lines'][number]>();
    for (const line of input.lines) {
      if (byProduct.has(line.productId)) {
        throw new DomainError('INVALID', 'Each product can be listed once.');
      }
      byProduct.set(line.productId, line);
    }
    for (const line of order.lines) {
      const entry = byProduct.get(String(line.productId));
      if (!entry || entry.resellable + entry.discarded !== line.quantity) {
        throw new DomainError(
          'INVALID',
          `Account for all ${line.quantity} × ${line.name}: units to sell plus units to write off.`,
        );
      }
      if (entry.discarded > 0 && !entry.note) {
        throw new DomainError(
          'INVALID',
          `Say why ${line.name} is written off.`,
        );
      }
    }
    if (byProduct.size !== order.lines.length) {
      throw new DomainError(
        'INVALID',
        'The list has a product that is not in this parcel.',
      );
    }

    const holds = [order.stockHoldId, ...(order.extraHoldIds ?? [])].filter(
      (h): h is Types.ObjectId => Boolean(h),
    );
    const at = this.now();
    const updated = await inTransaction(this.connection, async (session) => {
      const result = await this.models.Order.findOneAndUpdate(
        {
          _id: order._id,
          status: 'returned',
          'delivery.returnInspection.status': 'pending',
        },
        {
          $set: {
            'delivery.returnInspection': {
              status: 'done',
              inspectedByUserId: principal.userId,
              inspectedAt: at,
              lines: input.lines.map((l) => ({
                productId: l.productId,
                resellable: l.resellable,
                discarded: l.discarded,
                ...(l.note && { note: l.note }),
              })),
            },
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!result) throw this.changed();

      // What cannot be sold leaves the held stock as a recorded loss.
      for (const line of input.lines.filter((l) => l.discarded > 0)) {
        let left = line.discarded;
        for (const holdId of holds) {
          if (left === 0) break;
          const hold = await this.models.StockHold.findOne({
            _id: holdId,
            status: 'active',
          })
            .session(session)
            .lean();
          const held = hold?.lines.find(
            (l) => String(l.productId) === line.productId,
          )?.quantity;
          if (!held) continue;
          const take = Math.min(left, held);
          await this.stock.shorten(session, holdId, line.productId, take, {
            actorUserId: principal.userId,
            reason: `Returned parcel ${order.orderNumber}, written off: ${line.note}`,
          });
          left -= take;
        }
        if (left > 0) {
          throw new DomainError(
            'CONFLICT',
            'The stock held for this parcel does not match. Ask a manager to check it.',
          );
        }
      }
      // The rest goes back on the shelf.
      for (const holdId of holds) {
        await this.stock.release(session, holdId, {
          actorUserId: principal.userId,
          reason: `parcel ${order.orderNumber} returned`,
        });
      }

      if (order.paymentStatus === 'paid') {
        const payment = (await this.models.Payment.findOne({
          orderId: order._id,
          status: 'succeeded',
        })
          .session(session)
          .lean()) as unknown as PaymentRecord | null;
        const left = payment ? payment.amount - payment.refundedAmount : 0;
        if (payment && left > 0) {
          await this.payments.createRefund(session, {
            order: result.toObject() as unknown as PayableOrder,
            payment,
            amount: left,
            kind: 'cancellation',
            status: 'requested',
            reason: 'Delivery failed, parcel returned',
            requestedByUserId: principal.userId,
          });
        }
      }
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'order.return_inspected',
          targetType: 'order',
          targetId: String(order._id),
          summary: `${order.orderNumber}: returned parcel checked in (${input.lines.reduce((n, l) => n + l.resellable, 0)} back on the shelf, ${input.lines.reduce((n, l) => n + l.discarded, 0)} written off)`,
        },
        session,
      );
      return result;
    });
    return toOrder(updated);
  }

  // ---- The driver's own shift and consent --------------------------------------

  async me(principal: Principal): Promise<DriverMe> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const country = scope[0]!;
    const user = await this.models.User.findById(principal.userId)
      .select('name')
      .lean();
    const profile = (await this.models.DriverProfile.findOne({
      userId: principal.userId,
      countryCode: { $in: scope },
    }).lean()) as unknown as ProfileRecord | null;
    const shifts = (await this.models.Shift.find({
      driverUserId: principal.userId,
      status: { $in: ['active', 'scheduled'] },
      endsAt: { $gt: this.now() },
    })
      .sort({ startsAt: 1 })
      .limit(10)
      .lean()) as unknown as ShiftRecord[];
    const active = shifts.find((s) => s.status === 'active');
    const vehicleId = active?.vehicleId ?? profile?.vehicleId;
    const vehicle = vehicleId
      ? ((await this.models.Vehicle.findById(
          vehicleId,
        ).lean()) as unknown as VehicleRecord | null)
      : null;
    const due = await this.cashDue(principal);
    return {
      userId: principal.userId,
      name: user?.name ?? '',
      countryCode: profile?.countryCode ?? country,
      hasProfile: Boolean(profile),
      availability: profile?.availability ?? 'unavailable',
      ...(profile?.unavailableReason && {
        unavailableReason: profile.unavailableReason,
      }),
      ...(vehicle && { vehicle: toVehicle(vehicle) }),
      ...(active && { shift: toShift(active) }),
      upcoming: shifts.filter((s) => s.status === 'scheduled').map(toShift),
      locationConsent: Boolean(profile?.locationConsentAt),
      cashOwed: {
        amount: due.total,
        ...(due.currency && { currency: due.currency }),
        orders: due.orders.length,
      },
    };
  }

  async startShift(
    principal: Principal,
    input: ShiftStart = {},
  ): Promise<DriverMe> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const profile = await this.models.DriverProfile.findOne({
      userId: principal.userId,
      countryCode: { $in: scope },
    }).lean();
    if (!profile) {
      throw new DomainError(
        'CONFLICT',
        'Your manager has not set up your driver details yet.',
      );
    }
    const now = this.now();
    const shift = await this.models.Shift.findOneAndUpdate(
      {
        driverUserId: principal.userId,
        countryCode: profile.countryCode,
        status: 'scheduled',
        ...(input.shiftId && { _id: input.shiftId }),
        startsAt: {
          $lte: new Date(now.getTime() + EARLY_START_MINUTES * 60_000),
        },
        endsAt: { $gt: now },
      },
      { $set: { status: 'active', startedAt: now } },
      { sort: { startsAt: 1 }, returnDocument: 'after' },
    ).catch((error: { code?: number }) => {
      // The index allows one running shift per driver.
      if (error.code === 11000) {
        throw new DomainError('CONFLICT', 'You are already on a shift.');
      }
      throw error;
    });
    if (!shift) {
      throw new DomainError(
        'CONFLICT',
        'No shift is planned for now. Ask your manager.',
      );
    }
    await this.audit.record({
      organizationId: String(shift.organizationId),
      countryCode: shift.countryCode as CountryCode,
      actorUserId: principal.userId,
      action: 'shift.started',
      targetType: 'shift',
      targetId: String(shift._id),
      summary: 'Shift started',
    });
    return this.me(principal);
  }

  async endShift(principal: Principal): Promise<DriverMe> {
    requireScope(principal.roles, 'delivery.job.perform');
    const onRoad = await this.models.Order.exists({
      driverUserId: principal.userId,
      status: 'out_for_delivery',
    });
    if (onRoad) {
      throw new DomainError(
        'CONFLICT',
        'Finish or report your open deliveries before ending the shift.',
      );
    }
    const shift = await this.models.Shift.findOneAndUpdate(
      { driverUserId: principal.userId, status: 'active' },
      {
        $set: {
          status: 'ended',
          endedAt: this.now(),
          endedByUserId: principal.userId,
        },
      },
      { returnDocument: 'after' },
    );
    if (!shift) throw new DomainError('CONFLICT', 'You are not on a shift.');
    await this.audit.record({
      organizationId: String(shift.organizationId),
      countryCode: shift.countryCode as CountryCode,
      actorUserId: principal.userId,
      action: 'shift.ended',
      targetType: 'shift',
      targetId: String(shift._id),
      summary: 'Shift ended by the driver',
    });
    return this.me(principal);
  }

  async setAvailability(
    principal: Principal,
    input: AvailabilityRequest,
  ): Promise<DriverMe> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const profile = await this.models.DriverProfile.findOneAndUpdate(
      { userId: principal.userId, countryCode: { $in: scope } },
      {
        $set: {
          availability: input.available ? 'available' : 'unavailable',
          unavailableReason: input.available ? '' : (input.reason ?? 'Break'),
        },
      },
    );
    if (!profile) {
      throw new DomainError(
        'CONFLICT',
        'Your manager has not set up your driver details yet.',
      );
    }
    await this.audit.record({
      organizationId: String(profile.organizationId),
      countryCode: profile.countryCode as CountryCode,
      actorUserId: principal.userId,
      action: input.available ? 'driver.available' : 'driver.unavailable',
      targetType: 'user',
      targetId: principal.userId,
      summary: input.available
        ? 'Back from a break'
        : `On a break: ${input.reason ?? 'Break'}`,
    });
    return this.me(principal);
  }

  async setConsent(principal: Principal, agreed: boolean): Promise<DriverMe> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const profile = await this.models.DriverProfile.findOneAndUpdate(
      { userId: principal.userId, countryCode: { $in: scope } },
      agreed
        ? { $set: { locationConsentAt: this.now() } }
        : { $unset: { locationConsentAt: 1 } },
    );
    if (!profile) {
      throw new DomainError(
        'CONFLICT',
        'Your manager has not set up your driver details yet.',
      );
    }
    await this.audit.record({
      organizationId: String(profile.organizationId),
      countryCode: profile.countryCode as CountryCode,
      actorUserId: principal.userId,
      action: agreed
        ? 'driver.location_consent'
        : 'driver.location_consent_withdrawn',
      targetType: 'user',
      targetId: principal.userId,
      summary: agreed
        ? 'Agreed to share location during deliveries'
        : 'Stopped sharing location',
    });
    return this.me(principal);
  }

  // ---- Where the driver is --------------------------------------------------------

  /**
   * Keeps where the driver is, only while this delivery is under way and only
   * when they agreed. After the delivery is over the answer is to stop.
   */
  async recordLocations(
    principal: Principal,
    id: string,
    points: LocationPoint[],
  ): Promise<LocationAck> {
    const order = await this.job(principal, id);
    if (order.status !== 'out_for_delivery') {
      return { stored: 0, keepSharing: false };
    }
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const profile = await this.models.DriverProfile.findOne({
      userId: principal.userId,
      countryCode: { $in: scope },
    }).lean();
    if (!profile?.locationConsentAt) {
      throw new DomainError(
        'FORBIDDEN',
        'Location sharing is off. Turn it on in the app first.',
      );
    }
    const now = this.now();
    const from =
      (order.delivery?.startedAt ?? order.updatedAt).getTime() - 60_000;
    let stored = 0;
    for (const point of points) {
      const at = new Date(point.recordedAt);
      if (at.getTime() > now.getTime() + CLOCK_SKEW_MS || at.getTime() < from) {
        continue;
      }
      const result = await this.models.DriverLocation.updateOne(
        { orderId: order._id, recordedAt: at },
        {
          $setOnInsert: {
            organizationId: order.organizationId,
            countryCode: order.countryCode,
            driverUserId: principal.userId,
            lat: point.lat,
            lng: point.lng,
            ...(point.accuracyMeters != null && {
              accuracyMeters: point.accuracyMeters,
            }),
            receivedAt: now,
          },
        },
        { upsert: true },
      );
      if (result.upsertedCount === 1) stored += 1;
    }
    return { stored, keepSharing: true };
  }

  /** Deletes where drivers were after the retention time. Run by the worker. */
  async purgeLocations(): Promise<number> {
    const before = new Date(
      this.now().getTime() - this.options.locationRetentionDays * 24 * 3600_000,
    );
    const result = await this.models.DriverLocation.deleteMany({
      receivedAt: { $lt: before },
    });
    return result.deletedCount;
  }

  /**
   * Forgets what phones asked for long ago. A phone that was offline that long
   * would have a queue too old to matter, and the order's own status already
   * stops a repeat.
   */
  async purgeActions(days = 30): Promise<number> {
    const before = new Date(this.now().getTime() - days * 24 * 3600_000);
    const result = await this.models.DriverAction.deleteMany({
      createdAt: { $lt: before },
    });
    return result.deletedCount;
  }

  private async lastLocations(orderIds: Types.ObjectId[]) {
    const found = new Map<string, { lat: number; lng: number; at: string }>();
    if (orderIds.length === 0) return found;
    const rows = await this.models.DriverLocation.aggregate<{
      _id: Types.ObjectId;
      lat: number;
      lng: number;
      recordedAt: Date;
    }>([
      { $match: { orderId: { $in: orderIds } } },
      { $sort: { recordedAt: -1 } },
      {
        $group: {
          _id: '$orderId',
          lat: { $first: '$lat' },
          lng: { $first: '$lng' },
          recordedAt: { $first: '$recordedAt' },
        },
      },
    ]);
    for (const row of rows) {
      found.set(String(row._id), {
        lat: row.lat,
        lng: row.lng,
        at: row.recordedAt.toISOString(),
      });
    }
    return found;
  }

  // ---- Photos --------------------------------------------------------------------

  /**
   * Remembers a delivery photo by the phone's ID for it, so sending it twice
   * keeps one. Returns whether this ID had been used before.
   */
  async recordPhoto(
    principal: Principal,
    orderId: string,
    photoId: string,
    path: string,
  ): Promise<{ duplicate: boolean }> {
    const order = await this.job(principal, orderId);
    if (order.status !== 'out_for_delivery') {
      throw new DomainError('CONFLICT', 'The delivery is not under way.');
    }
    const result = await this.models.DriverAction.updateOne(
      { driverUserId: principal.userId, clientId: photoId },
      {
        $setOnInsert: {
          type: 'photo',
          orderId: order._id,
          outcome: 'applied',
          path,
        },
      },
      { upsert: true },
    );
    return { duplicate: result.upsertedCount === 0 };
  }

  /** Where the proof photo of an order is kept, for staff who manage dispatch. */
  async photoPath(principal: Principal, id: string): Promise<string> {
    const order = await this.managedOrder(principal, id);
    const path = order.delivery?.proof?.photoPath;
    if (!path)
      throw new DomainError('NOT_FOUND', 'There is no photo for this order.');
    return path;
  }

  // ---- Cash ------------------------------------------------------------------------

  async cashDue(principal: Principal): Promise<CashDue> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const orders = await this.models.Order.find({
      driverUserId: principal.userId,
      countryCode: { $in: scope },
      'cash.status': 'with_driver',
    }).sort({ 'cash.collectedAt': 1 });
    return {
      ...(orders[0] && { currency: orders[0].currency as CashDue['currency'] }),
      total: orders.reduce((sum, o) => sum + (o.cashCollected ?? 0), 0),
      orders: orders.map((o) => ({
        orderId: String(o._id),
        orderNumber: o.orderNumber,
        amount: o.cashCollected ?? 0,
        collectedAt: (o.cash?.collectedAt ?? o.updatedAt).toISOString(),
        status: 'with_driver' as const,
      })),
    };
  }

  /** The driver gives all the cash in hand to the warehouse. */
  async submitHandover(
    principal: Principal,
    input: { declaredAmount: number; note?: string | undefined },
  ): Promise<HandoverView> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const driver = await this.models.User.findById(principal.userId)
      .select('name')
      .lean();
    return inTransaction(this.connection, async (session) => {
      const orders = await this.models.Order.find({
        driverUserId: principal.userId,
        countryCode: { $in: scope },
        'cash.status': 'with_driver',
      })
        .sort({ 'cash.collectedAt': 1 })
        .session(session);
      if (orders.length === 0) {
        throw new DomainError('CONFLICT', 'You have no cash to hand over.');
      }
      if (new Set(orders.map((o) => o.currency)).size > 1) {
        throw new DomainError(
          'CONFLICT',
          'Hand over one country’s cash at a time. Ask your manager.',
        );
      }
      const expected = orders.reduce((n, o) => n + (o.cashCollected ?? 0), 0);
      if (input.declaredAmount !== expected && !input.note) {
        throw new DomainError(
          'INVALID',
          'The amount is not what you collected. Say why.',
        );
      }
      const first = orders[0]!;
      const [handover] = await this.models.CashHandover.create(
        [
          {
            organizationId: first.organizationId,
            countryCode: first.countryCode,
            currency: first.currency,
            driverUserId: principal.userId,
            driverName: driver?.name ?? '',
            orderIds: orders.map((o) => o._id),
            expectedAmount: expected,
            declaredAmount: input.declaredAmount,
            ...(input.note && { driverNote: input.note }),
            // A difference the driver reports is flagged from the start.
            status: input.declaredAmount === expected ? 'submitted' : 'flagged',
          },
        ],
        { session },
      );
      const moved = await this.models.Order.updateMany(
        {
          _id: { $in: orders.map((o) => o._id) },
          'cash.status': 'with_driver',
        },
        {
          $set: {
            'cash.status':
              input.declaredAmount === expected ? 'handed_over' : 'flagged',
            'cash.handoverId': handover!._id,
          },
        },
        { session },
      );
      if (moved.modifiedCount !== orders.length) throw this.changed();
      await this.audit.record(
        {
          organizationId: String(first.organizationId),
          countryCode: first.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'cash.handover_submitted',
          targetType: 'cashHandover',
          targetId: String(handover!._id),
          summary: `${driver?.name ?? 'Driver'} hands over ${orders.length} order(s): expected ${expected}, declared ${input.declaredAmount}`,
        },
        session,
      );
      return toHandover(
        handover!.toObject() as unknown as HandoverRecord,
        orders.map((o) => o.orderNumber),
      );
    });
  }

  /** The warehouse counted the cash: it matches, or it is flagged. */
  async receiveHandover(
    principal: Principal,
    id: string,
    input: ReceiveHandover,
  ): Promise<HandoverView> {
    const scope = scopeFor(principal, 'delivery.cash.manage');
    return inTransaction(this.connection, async (session) => {
      const handover = (await this.repo<HandoverRecord>(
        this.models.CashHandover,
      )
        .findOne(scope, { _id: id })
        .session(session)
        .lean()) as HandoverRecord | null;
      if (!handover) throw new DomainError('NOT_FOUND', 'Handover not found.');
      if (handover.receivedAmount != null) {
        throw new DomainError(
          'CONFLICT',
          'This cash has already been counted.',
        );
      }
      const difference = input.receivedAmount - handover.expectedAmount;
      const matches =
        difference === 0 && handover.declaredAmount === handover.expectedAmount;
      if (difference !== 0 && !input.note) {
        throw new DomainError(
          'INVALID',
          'The count differs. Say what happened.',
        );
      }
      const status = matches ? 'reconciled' : 'flagged';
      const updated = await this.models.CashHandover.findOneAndUpdate(
        { _id: handover._id, receivedAmount: { $exists: false } },
        {
          $set: {
            status,
            receivedAmount: input.receivedAmount,
            receivedByUserId: principal.userId,
            receivedAt: this.now(),
            ...(input.note && { receiverNote: input.note }),
          },
        },
        { session, returnDocument: 'after' },
      ).lean();
      if (!updated) throw this.changed();
      await this.models.Order.updateMany(
        { _id: { $in: handover.orderIds }, 'cash.handoverId': handover._id },
        { $set: { 'cash.status': status } },
        { session },
      );
      const orders = await this.models.Order.find({
        _id: { $in: handover.orderIds },
      })
        .select('orderNumber')
        .session(session)
        .lean();
      await this.audit.record(
        {
          organizationId: String(handover.organizationId),
          countryCode: handover.countryCode,
          actorUserId: principal.userId,
          action: matches ? 'cash.reconciled' : 'cash.flagged',
          targetType: 'cashHandover',
          targetId: id,
          summary: `Cash from ${handover.driverName}: expected ${handover.expectedAmount}, counted ${input.receivedAmount}${difference ? ` (difference ${difference})` : ''}`,
        },
        session,
      );
      return toHandover(
        updated as unknown as HandoverRecord,
        orders.map((o) => o.orderNumber),
      );
    });
  }

  async cashReport(principal: Principal): Promise<CashReport> {
    const scope = scopeFor(principal, 'delivery.cash.manage');
    const orders = (await this.repo<{ _id: Types.ObjectId }>(this.models.Order)
      .find(scope, { 'cash.status': 'with_driver' })
      .sort({ 'cash.collectedAt': 1 })
      .limit(1000)) as unknown as OrderDocument[];
    const byDriver = new Map<
      string,
      {
        driverId: string;
        driverName: string;
        countryCode: CountryCode;
        currency: string;
        amount: number;
        orders: number;
        oldestAt: Date;
      }
    >();
    for (const o of orders) {
      const key = `${String(o.driverUserId)}:${o.currency}`;
      const row = byDriver.get(key) ?? {
        driverId: String(o.driverUserId),
        driverName: o.driverName ?? '',
        countryCode: o.countryCode as CountryCode,
        currency: o.currency,
        amount: 0,
        orders: 0,
        oldestAt: o.cash?.collectedAt ?? o.updatedAt,
      };
      row.amount += o.cashCollected ?? 0;
      row.orders += 1;
      byDriver.set(key, row);
    }
    const limit = this.now().getTime() - CASH_OVERDUE_HOURS * 3600_000;
    const since = new Date(this.now().getTime() - 14 * 24 * 3600_000);
    const handovers = (await this.repo<HandoverRecord>(this.models.CashHandover)
      .find(scope, {
        $or: [
          { status: { $in: ['submitted', 'flagged'] } },
          { createdAt: { $gte: since } },
        ],
      })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()) as HandoverRecord[];
    const numbers = new Map(
      (
        await this.models.Order.find({
          _id: { $in: handovers.flatMap((h) => h.orderIds) },
        })
          .select('orderNumber')
          .lean()
      ).map((o) => [String(o._id), o.orderNumber]),
    );
    return {
      outstanding: [...byDriver.values()].map((row) => ({
        driverId: row.driverId,
        driverName: row.driverName,
        countryCode: row.countryCode,
        currency: row.currency as CashReport['outstanding'][number]['currency'],
        amount: row.amount,
        orders: row.orders,
        oldestAt: row.oldestAt.toISOString(),
        overdue: row.oldestAt.getTime() < limit,
      })),
      handovers: handovers.map((h) =>
        toHandover(
          h,
          h.orderIds.map((oid) => numbers.get(String(oid)) ?? ''),
        ),
      ),
    };
  }

  // ---- Following a delivery -----------------------------------------------------

  /** A link the recipient follows the delivery with. Only the buyer can ask for it. */
  async trackingLink(
    principal: Principal,
    id: string,
    now = this.now(),
  ): Promise<TrackingLink> {
    const order = await this.models.Order.findOne({
      _id: id,
      buyerUserId: principal.userId,
    });
    if (!order) throw notFound();
    if (['pending_payment', 'cancelled', 'returned'].includes(order.status)) {
      throw new DomainError('CONFLICT', 'This order cannot be followed.');
    }
    const expiresAt = new Date(now.getTime() + TRACKING_LINK_HOURS * 3600_000);
    return {
      url: this.trackingUrl(String(order._id), expiresAt),
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** The address to put in a message, for the person to follow the delivery with. */
  trackingUrl(orderId: string, expiresAt: Date): string {
    const token = makeTrackingToken(
      this.options.trackingSecret,
      orderId,
      expiresAt,
    );
    return `${this.options.webUrl.replace(/\/+$/, '')}/track/${token}`;
  }

  /** What anyone holding the link sees: nothing about the buyer or the payment. */
  async trackingView(token: string): Promise<TrackingView> {
    const valid = readTrackingToken(
      this.options.trackingSecret,
      token,
      this.now(),
    );
    // One answer for forged, expired and unknown, so nothing can be learned.
    const gone = () =>
      new DomainError('NOT_FOUND', 'This link has expired or is not valid.');
    if (!valid) throw gone();
    const order = await this.models.Order.findById(valid.orderId);
    if (!order || ['pending_payment', 'cancelled'].includes(order.status)) {
      throw gone();
    }
    const status: TrackingView['status'] =
      order.status === 'out_for_delivery'
        ? 'on_the_way'
        : order.status === 'delivered'
          ? 'delivered'
          : order.status === 'delivery_failed' || order.status === 'returned'
            ? 'not_delivered'
            : 'preparing';

    let location: TrackingView['location'];
    let vehicle: VehicleView['kind'] | undefined;
    if (status === 'on_the_way') {
      const last = await this.models.DriverLocation.findOne({
        orderId: order._id,
      })
        .sort({ recordedAt: -1 })
        .lean();
      if (last) {
        const target =
          order.address?.lat != null && order.address.lng != null
            ? { lat: order.address.lat, lng: order.address.lng }
            : undefined;
        location = {
          lat: last.lat,
          lng: last.lng,
          updatedAt: last.recordedAt.toISOString(),
          ...(target && {
            distanceMeters: distanceMeters(
              { lat: last.lat, lng: last.lng },
              target,
            ),
          }),
        };
      }
      const profile = order.driverUserId
        ? await this.models.DriverProfile.findOne({
            userId: order.driverUserId,
          }).lean()
        : null;
      if (profile?.vehicleId) {
        vehicle = (
          await this.models.Vehicle.findById(profile.vehicleId)
            .select('kind')
            .lean()
        )?.kind;
      }
    }
    const lastEvent = order.history[order.history.length - 1];
    return {
      orderNumber: order.orderNumber,
      status,
      recipientFirstName: (order.recipient?.name ?? '').split(/\s+/)[0] ?? '',
      ...(order.deliverySlot?.date && {
        slot: {
          label: order.deliverySlot.label ?? '',
          start: order.deliverySlot.start ?? '',
          end: order.deliverySlot.end ?? '',
        },
      }),
      ...(status === 'on_the_way' &&
        order.driverName && {
          driver: {
            firstName: order.driverName.split(/\s+/)[0] ?? '',
            ...(vehicle && { vehicle }),
          },
        }),
      ...(location && { location }),
      updatedAt: (lastEvent?.at ?? order.updatedAt).toISOString(),
      expiresAt: valid.expiresAt.toISOString(),
    };
  }

  // ---- Offline: doing what the phone saved, once -------------------------------

  /**
   * Handles each thing the phone asked for, in order. A request with an ID this
   * driver has used before is answered from the first time and does nothing.
   */
  async sync(principal: Principal, actions: SyncAction[]): Promise<SyncResult> {
    // Only drivers: anyone else is refused before anything is recorded.
    this.requireDriver(principal);
    const results: SyncResult['results'] = [];
    for (const action of actions) {
      const outcome = await this.once(
        principal,
        action.clientId,
        action.type,
        action.orderId,
        async () => {
          switch (action.type) {
            case 'accept':
              await this.accept(principal, action.orderId);
              return;
            case 'pickup':
              await this.pickup(principal, action.orderId);
              return;
            case 'start':
              await this.start(principal, action.orderId);
              return;
            case 'complete':
              await this.complete(principal, action.orderId, {
                ...(action.code && { code: action.code }),
                ...(action.cashCollected != null && {
                  cashCollected: action.cashCollected,
                }),
                ...(action.photoId && { photoId: action.photoId }),
                ...(action.lat != null && { lat: action.lat }),
                ...(action.lng != null && { lng: action.lng }),
              });
              return;
            case 'fail':
              await this.fail(principal, action.orderId, {
                reason: action.reason,
                ...(action.code && { code: action.code }),
              });
              return;
            case 'location': {
              const ack = await this.recordLocations(
                principal,
                action.orderId,
                action.points,
              );
              if (!ack.keepSharing) {
                throw new DomainError('CONFLICT', 'The delivery is over.');
              }
              return;
            }
          }
        },
      );
      results.push({ clientId: action.clientId, ...outcome });
    }
    return { results };
  }

  /** Like `once`, for a request that answers with the order. */
  private async once_(
    principal: Principal,
    clientId: string,
    type: string,
    id: string,
    run: () => Promise<Order>,
  ): Promise<Order> {
    let result: Order | undefined;
    const outcome = await this.once(principal, clientId, type, id, async () => {
      result = await run();
    });
    if (outcome.outcome === 'rejected') {
      throw new DomainError('CONFLICT', outcome.message ?? 'Refused.');
    }
    // A repeat of something done: the order as it is now.
    return result ?? toOrder(await this.job(principal, id));
  }

  /**
   * Runs `work` once for this driver and request ID. The first caller does it;
   * a repeat gets the first answer. A refusal is an answer too.
   */
  async once(
    principal: Principal,
    clientId: string,
    type: string,
    orderId: string | undefined,
    work: () => Promise<void>,
  ): Promise<{
    outcome: 'applied' | 'duplicate' | 'rejected';
    message?: string;
  }> {
    try {
      await this.models.DriverAction.create({
        driverUserId: principal.userId,
        clientId,
        type,
        ...(orderId && { orderId }),
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      // The first copy may still be working: give it a few seconds to answer.
      let first = await this.models.DriverAction.findOne({
        driverUserId: principal.userId,
        clientId,
      }).lean();
      for (let wait = 0; !first?.outcome && wait < 40; wait++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        first = await this.models.DriverAction.findOne({
          driverUserId: principal.userId,
          clientId,
        }).lean();
      }
      if (!first?.outcome) {
        throw new DomainError(
          'CONFLICT',
          'This request is still being handled. Try again in a moment.',
        );
      }
      return first.outcome === 'applied'
        ? { outcome: 'duplicate' }
        : { outcome: 'rejected', message: first.message ?? 'Refused.' };
    }
    try {
      await work();
      await this.models.DriverAction.updateOne(
        { driverUserId: principal.userId, clientId },
        { $set: { outcome: 'applied' } },
      );
      return { outcome: 'applied' };
    } catch (error) {
      if (error instanceof DomainError) {
        await this.models.DriverAction.updateOne(
          { driverUserId: principal.userId, clientId },
          { $set: { outcome: 'rejected', message: error.message } },
        );
        return { outcome: 'rejected', message: error.message };
      }
      // Something broke that is not an answer: let the phone try again.
      await this.models.DriverAction.deleteOne({
        driverUserId: principal.userId,
        clientId,
      });
      throw error;
    }
  }

  // ---- Alerts ----------------------------------------------------------------------

  async subscribePush(
    principal: Principal,
    input: { endpoint: string; keys: { p256dh: string; auth: string } },
  ): Promise<void> {
    requireScope(principal.roles, 'delivery.job.perform');
    await this.models.PushSubscription.updateOne(
      { endpoint: input.endpoint },
      {
        $set: {
          userId: principal.userId,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
        },
      },
      { upsert: true },
    );
  }

  // ---- Helpers ---------------------------------------------------------------------

  /** Refuses anyone who is not a driver. */
  requireDriver(principal: Principal): void {
    requireScope(principal.roles, 'delivery.job.perform');
  }

  private repo<T extends object>(model: unknown) {
    return new ScopedRepository<T>(model as Model<T>);
  }

  private changed() {
    return new DomainError(
      'CONFLICT',
      'This order has just changed. Reload it.',
    );
  }

  private inScope(countries: readonly CountryCode[], country: CountryCode) {
    if (!countries.includes(country)) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this.');
    }
  }

  /** An order in a country the caller dispatches for. */
  private async managedOrder(principal: Principal, id: string) {
    const scope = scopeFor(principal, 'delivery.assignment.manage');
    const order = (await this.repo<{ _id: Types.ObjectId }>(
      this.models.Order,
    ).findOne(scope, { _id: id })) as unknown as OrderDocument | null;
    if (!order) throw notFound();
    return order;
  }

  /** The driver's own order: nobody else's, whatever the ID. */
  private async job(principal: Principal, id: string): Promise<OrderDocument> {
    const scope = requireScope(principal.roles, 'delivery.job.perform');
    const order = await this.models.Order.findOne({
      _id: id,
      driverUserId: principal.userId,
      countryCode: { $in: scope },
    });
    if (!order) throw notFound();
    return order;
  }

  private async driverUser(userId: string, countryCode: CountryCode) {
    const user = await this.models.User.findOne({
      _id: userId,
      status: 'active',
      roles: { $elemMatch: { role: 'driver', countryCode } },
    }).lean();
    if (!user) {
      throw new DomainError(
        'INVALID',
        'Choose an active driver of this country.',
      );
    }
    return user;
  }

  private async assertOnShift(principal: Principal, countryCode: CountryCode) {
    const [view] = await this.driverViews(principal.organizationId, [
      {
        user: (await this.models.User.findById(principal.userId).lean())!,
        countryCode,
      },
    ]);
    if (!view?.assignable) {
      throw new DomainError(
        'CONFLICT',
        `You cannot start deliveries now: ${view?.whyNot ?? 'not on a shift'}`,
      );
    }
  }

  /** Who is a driver, and whether they can be given a job now. */
  private async driverViews(
    organizationId: string,
    pairs: {
      user: { _id: Types.ObjectId; name: string };
      countryCode: CountryCode;
    }[],
  ): Promise<DriverView[]> {
    if (pairs.length === 0) return [];
    const ids = pairs.map((p) => p.user._id);
    const [profiles, shifts, open] = await Promise.all([
      this.models.DriverProfile.find({
        organizationId,
        userId: { $in: ids },
      }).lean() as unknown as Promise<ProfileRecord[]>,
      this.models.Shift.find({
        organizationId,
        driverUserId: { $in: ids },
        status: { $in: ['active', 'scheduled'] },
        endsAt: { $gt: this.now() },
      })
        .sort({ startsAt: 1 })
        .lean() as unknown as Promise<ShiftRecord[]>,
      this.models.Order.aggregate<{ _id: Types.ObjectId; n: number }>([
        {
          $match: {
            driverUserId: { $in: ids },
            status: { $in: ['ready_for_dispatch', 'out_for_delivery'] },
          },
        },
        { $group: { _id: '$driverUserId', n: { $sum: 1 } } },
      ]),
    ]);
    const vehicleIds = [
      ...profiles.map((p) => p.vehicleId),
      ...shifts.map((s) => s.vehicleId),
    ].filter((v): v is Types.ObjectId => Boolean(v));
    const vehicles = new Map(
      (
        (await this.models.Vehicle.find({
          _id: { $in: vehicleIds },
        }).lean()) as unknown as VehicleRecord[]
      ).map((v) => [String(v._id), v]),
    );
    const jobs = new Map(open.map((o) => [String(o._id), o.n]));

    return pairs.map(({ user, countryCode }) => {
      const profile = profiles.find(
        (p) =>
          String(p.userId) === String(user._id) &&
          p.countryCode === countryCode,
      );
      const mine = shifts.filter(
        (s) =>
          String(s.driverUserId) === String(user._id) &&
          s.countryCode === countryCode,
      );
      const active = mine.find((s) => s.status === 'active');
      const shift = active ?? mine[0];
      const vehicle = vehicles.get(
        String(active?.vehicleId ?? profile?.vehicleId ?? ''),
      );
      let whyNot: string | undefined;
      if (!profile)
        whyNot = 'The driver’s phone and details are not set up yet.';
      else if (profile.availability === 'unavailable') {
        whyNot = `Unavailable${profile.unavailableReason ? `: ${profile.unavailableReason}` : ''}.`;
      } else if (!active) whyNot = 'Not on a shift.';
      else if (vehicle && vehicle.status !== 'active') {
        whyNot = 'The vehicle is not in use (maintenance).';
      }
      return {
        userId: String(user._id),
        name: user.name,
        countryCode,
        hasProfile: Boolean(profile),
        ...(profile && { phone: profile.phone }),
        availability: profile?.availability ?? 'unavailable',
        ...(profile?.unavailableReason && {
          unavailableReason: profile.unavailableReason,
        }),
        ...(vehicle && { vehicle: toVehicle(vehicle) }),
        ...(shift && { shift: toShift(shift) }),
        onShift: Boolean(active),
        assignable: whyNot === undefined,
        ...(whyNot && { whyNot }),
        openJobs: jobs.get(String(user._id)) ?? 0,
        locationConsent: Boolean(profile?.locationConsentAt),
      };
    });
  }
}
