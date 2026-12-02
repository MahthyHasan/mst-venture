import { Schema } from 'mongoose';
import { baseSchemaOptions, tenantFields } from './schema.js';

const objectId = { type: Schema.Types.ObjectId, required: true } as const;
const count = { type: Number, required: true, min: 0 } as const;

const allocation = new Schema(
  {
    batchNumber: { type: String, required: true },
    expiresAt: { type: Date },
    quantity: count,
  },
  { _id: false, strict: 'throw' },
);

/** A replacement proposed for goods that could not be found. */
const substitution = new Schema(
  {
    productId: objectId,
    marketProductId: objectId,
    sku: { type: String, required: true },
    name: { type: String, required: true },
    unit: { type: String, required: true },
    barcode: { type: String },
    /** What the buyer pays per unit: never more than the original's price. */
    unitPrice: count,
    taxRateBps: { type: Number, min: 0, max: 10_000 },
    taxMode: { type: String, enum: ['inclusive', 'exclusive'] as const },
    /** Units offered, at most the units that were short. */
    quantity: { type: Number, required: true, min: 1 },
    pickedQuantity: { type: Number, required: true, min: 0, default: 0 },
    status: {
      type: String,
      enum: ['proposed', 'approved', 'rejected', 'expired'] as const,
      required: true,
    },
    proposedByUserId: objectId,
    proposedAt: { type: Date, required: true },
    /** The buyer must answer before this time. */
    expiresAt: { type: Date, required: true },
    decidedAt: { type: Date },
    /** The stock set aside for the replacement once the buyer agrees. */
    holdId: { type: Schema.Types.ObjectId },
    allocations: { type: [allocation], default: [] },
  },
  { _id: false, strict: 'throw' },
);

const pickLine = new Schema(
  {
    productId: objectId,
    marketProductId: objectId,
    sku: { type: String, required: true },
    name: { type: String, required: true },
    unit: { type: String, required: true },
    barcode: { type: String },
    orderedQuantity: { type: Number, required: true, min: 1 },
    pickedQuantity: { type: Number, required: true, min: 0, default: 0 },
    /** Units that could not be found; set when the picker reports a shortage. */
    shortQuantity: { type: Number, required: true, min: 0, default: 0 },
    shortReason: { type: String },
    /** As sold: the price, tax and line total on the order. */
    unitPrice: count,
    lineTotal: count,
    taxRateBps: { type: Number, min: 0, max: 10_000 },
    taxMode: { type: String, enum: ['inclusive', 'exclusive'] as const },
    isVariableWeight: { type: Boolean, default: false },
    /** Weight of one unit, for goods charged by what is weighed. */
    unitWeightGrams: { type: Number, min: 1 },
    measuredGrams: { type: Number, min: 1 },
    /** The batches the picker is sent to. */
    allocations: { type: [allocation], default: [] },
    substitution: { type: substitution },
  },
  { _id: false, strict: 'throw' },
);

/**
 * What the warehouse does for one order: the lines to pick and where to find
 * them, who is picking, what was found, and the replacements offered. One per
 * order, so two people cannot pick the same order.
 */
export const pickListSchema = new Schema(
  {
    ...tenantFields,
    orderId: { ...objectId, immutable: true },
    warehouseId: { ...objectId, immutable: true },
    status: {
      type: String,
      enum: ['picking', 'packed', 'cancelled'] as const,
      required: true,
    },
    pickerUserId: objectId,
    claimedAt: { type: Date, required: true },
    lines: { type: [pickLine], required: true },
    parcels: { type: Number, min: 1 },
    packedByUserId: { type: Schema.Types.ObjectId },
    packedAt: { type: Date },
  },
  baseSchemaOptions,
);
