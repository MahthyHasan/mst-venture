import { COUNTRY_CODES } from '@mst/contracts';
import { Schema } from 'mongoose';
import { baseSchemaOptions, tenantFields } from './schema.js';

const text = { type: String, required: true } as const;
const organizationId = tenantFields.organizationId;

/** A group of products, shared by both countries. Can sit inside another. */
export const categorySchema = new Schema(
  {
    organizationId,
    slug: { type: String, required: true, immutable: true },
    name: text,
    nameAr: { type: String },
    parentId: { type: Schema.Types.ObjectId },
    sortOrder: { type: Number, required: true, default: 0 },
    isActive: { type: Boolean, required: true, default: true },
  },
  baseSchemaOptions,
);

export const brandSchema = new Schema(
  {
    organizationId,
    slug: { type: String, required: true, immutable: true },
    name: text,
    nameAr: { type: String },
    isActive: { type: Boolean, required: true, default: true },
  },
  baseSchemaOptions,
);

/** A kind of tax, such as "Standard". The rate is set per country. */
export const taxCategorySchema = new Schema(
  {
    organizationId,
    code: { type: String, required: true, immutable: true },
    name: text,
  },
  baseSchemaOptions,
);

/** The tax of one category in one country. No rate means no tax. */
export const taxRateSchema = new Schema(
  {
    ...tenantFields,
    taxCategoryId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    /** Basis points: 1500 is 15%. */
    rateBps: { type: Number, required: true, min: 0, max: 10_000 },
    mode: {
      type: String,
      enum: ['inclusive', 'exclusive'] as const,
      required: true,
    },
  },
  baseSchemaOptions,
);

/** Every price a product has had in a market. Only ever added to. */
export const priceChangeSchema = new Schema(
  {
    ...tenantFields,
    marketProductId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    productId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    price: { type: Number, required: true, min: 0, immutable: true },
    previousPrice: { type: Number, min: 0, immutable: true },
    actorUserId: { type: Schema.Types.ObjectId, immutable: true },
    reason: { type: String, immutable: true },
  },
  baseSchemaOptions,
);

export { COUNTRY_CODES };
