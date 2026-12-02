import { VEHICLE_KINDS } from '@mst/contracts';
import { Schema } from 'mongoose';
import { baseSchemaOptions, tenantFields } from './schema.js';

const objectId = { type: Schema.Types.ObjectId, required: true } as const;
const text = { type: String, required: true, trim: true } as const;
const count = { type: Number, required: true, min: 0 } as const;

/** A vehicle of one country. */
export const vehicleSchema = new Schema(
  {
    ...tenantFields,
    plate: { type: String, required: true, trim: true, uppercase: true },
    kind: { type: String, enum: VEHICLE_KINDS, required: true },
    capacityKg: { type: Number, min: 0 },
    /** A vehicle in maintenance cannot be used on a shift. */
    status: {
      type: String,
      enum: ['active', 'maintenance', 'retired'] as const,
      required: true,
      default: 'active',
    },
  },
  baseSchemaOptions,
);

/** What the company knows about a driver beyond the sign-in account. */
export const driverProfileSchema = new Schema(
  {
    ...tenantFields,
    userId: objectId,
    phone: text,
    vehicleId: { type: Schema.Types.ObjectId },
    /** Set by the driver (a break) or a manager. Unavailable drivers get no jobs. */
    availability: {
      type: String,
      enum: ['available', 'unavailable'] as const,
      required: true,
      default: 'available',
    },
    unavailableReason: { type: String },
    /** When the driver agreed to share their location during deliveries. */
    locationConsentAt: { type: Date },
  },
  baseSchemaOptions,
);

export const shiftSchema = new Schema(
  {
    ...tenantFields,
    driverUserId: objectId,
    vehicleId: { type: Schema.Types.ObjectId },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ['scheduled', 'active', 'ended', 'cancelled'] as const,
      required: true,
      default: 'scheduled',
    },
    startedAt: { type: Date },
    endedAt: { type: Date },
    endedByUserId: { type: Schema.Types.ObjectId },
  },
  baseSchemaOptions,
);

/** Where a driver was during a delivery. Kept for a limited time. */
export const driverLocationSchema = new Schema(
  {
    ...tenantFields,
    orderId: objectId,
    driverUserId: objectId,
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
    accuracyMeters: { type: Number, min: 0 },
    /** The time on the phone, checked against the time it arrived. */
    recordedAt: { type: Date, required: true },
    receivedAt: { type: Date, required: true },
  },
  baseSchemaOptions,
);

/**
 * What a driver's phone asked for, by the phone's own ID for it. A request that
 * arrives twice (a flaky connection, a queue sent again) is answered from here
 * and does nothing a second time.
 */
export const driverActionSchema = new Schema(
  {
    driverUserId: objectId,
    clientId: { type: String, required: true },
    type: { type: String, required: true },
    orderId: { type: Schema.Types.ObjectId },
    /** Empty while the first request is still being handled. */
    outcome: { type: String, enum: ['applied', 'rejected'] as const },
    message: { type: String },
    /** For a photo: where it was stored. */
    path: { type: String },
  },
  baseSchemaOptions,
);

export const pushSubscriptionSchema = new Schema(
  {
    userId: objectId,
    endpoint: { type: String, required: true },
    p256dh: { type: String, required: true },
    auth: { type: String, required: true },
  },
  baseSchemaOptions,
);

/** Cash a driver gives to the warehouse, and what the warehouse counted. */
export const cashHandoverSchema = new Schema(
  {
    ...tenantFields,
    currency: { type: String, required: true },
    driverUserId: objectId,
    driverName: text,
    orderIds: { type: [Schema.Types.ObjectId], required: true },
    /** The cash the driver recorded on these orders. */
    expectedAmount: count,
    /** What the driver says they are handing over. */
    declaredAmount: count,
    driverNote: { type: String },
    status: {
      type: String,
      enum: ['submitted', 'reconciled', 'flagged'] as const,
      required: true,
    },
    /** What the warehouse counted. */
    receivedAmount: { type: Number, min: 0 },
    receivedByUserId: { type: Schema.Types.ObjectId },
    receivedAt: { type: Date },
    receiverNote: { type: String },
  },
  baseSchemaOptions,
);
