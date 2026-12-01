import { Schema } from 'mongoose';
import { baseSchemaOptions, tenantFields } from './schema.js';

const slot = new Schema(
  {
    /** Short name shown to shoppers, such as "Morning". */
    label: { type: String, required: true },
    /** 0 is Sunday. */
    days: { type: [Number], required: true },
    /** Local time in the market's time zone, as HH:MM. */
    start: { type: String, required: true },
    end: { type: String, required: true },
    capacity: { type: Number, required: true, min: 1 },
    /** Orders for the slot close this many minutes before it starts. */
    cutoffMinutes: { type: Number, required: true, min: 0 },
  },
  { _id: false, strict: 'throw' },
);

/**
 * An area that one warehouse serves, drawn as a polygon, with its delivery fee
 * and the delivery slots it offers.
 */
export const zoneSchema = new Schema(
  {
    ...tenantFields,
    code: { type: String, required: true, immutable: true },
    name: { type: String, required: true },
    /** GeoJSON, as [longitude, latitude]. The first and last point are equal. */
    polygon: {
      type: {
        type: String,
        enum: ['Polygon'] as const,
        required: true,
      },
      coordinates: { type: [[[Number]]], required: true },
    },
    /** The warehouse this zone is delivered from. */
    warehouseId: { type: Schema.Types.ObjectId },
    feeRule: {
      /** Delivery fee in minor units. */
      baseFee: { type: Number, required: true, min: 0 },
      /** No fee when the items cost at least this much. */
      freeOverSubtotal: { type: Number, min: 0 },
    },
    slots: { type: [slot], default: [] },
    isEnabled: { type: Boolean, required: true, default: true },
  },
  baseSchemaOptions,
);

/** How many orders hold one slot on one day. Raised and lowered atomically. */
export const slotBookingSchema = new Schema(
  {
    ...tenantFields,
    zoneId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    /** The local date, YYYY-MM-DD. */
    date: { type: String, required: true, immutable: true },
    /** The slot's start time, HH:MM. */
    start: { type: String, required: true, immutable: true },
    count: { type: Number, required: true, min: 0, default: 0 },
  },
  baseSchemaOptions,
);
