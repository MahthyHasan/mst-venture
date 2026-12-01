import { Schema } from 'mongoose';
import { COUNTRY_CODES } from '@mst/contracts';
import { baseSchemaOptions, tenantFields } from './schema.js';

const objectId = { type: Schema.Types.ObjectId, required: true } as const;
const count = { type: Number, required: true, min: 0 } as const;

/**
 * A discount code for one market. `used` counts orders that hold the code, so
 * the limit is checked and taken with one conditional update.
 */
export const couponSchema = new Schema(
  {
    ...tenantFields,
    /** Stored in capitals; matched without regard to case. */
    code: { type: String, required: true, immutable: true },
    description: { type: String },
    kind: {
      type: String,
      enum: ['percent', 'fixed'] as const,
      required: true,
      immutable: true,
    },
    /** For `percent`: basis points (1000 = 10%). For `fixed`: minor units. */
    value: { ...count, immutable: true },
    /** The most a percentage code takes off, in minor units. */
    maxDiscount: { type: Number, min: 1 },
    /** Items must come to at least this much, in minor units. */
    minSubtotal: { ...count, default: 0 },
    startsAt: { type: Date },
    endsAt: { type: Date },
    /** How many orders may use the code in all. Empty means no limit. */
    usageLimit: { type: Number, min: 1 },
    /** How many orders one customer may use it on. */
    perUserLimit: { type: Number, min: 1 },
    used: { ...count, default: 0 },
    isActive: { type: Boolean, required: true, default: true },
  },
  baseSchemaOptions,
);

/** How many orders one customer has used a code on. */
export const couponUsageSchema = new Schema(
  {
    couponId: { ...objectId, immutable: true },
    userId: { ...objectId, immutable: true },
    count: { ...count, default: 0 },
  },
  baseSchemaOptions,
);

const cartItem = new Schema(
  {
    productId: objectId,
    quantity: { type: Number, required: true, min: 1 },
  },
  { _id: false, strict: 'throw' },
);

/** A signed-in customer's cart in one market. Items never cross markets. */
export const cartSchema = new Schema(
  {
    userId: { ...objectId, immutable: true },
    countryCode: {
      type: String,
      enum: COUNTRY_CODES,
      required: true,
      immutable: true,
    },
    items: { type: [cartItem], required: true },
  },
  baseSchemaOptions,
);
