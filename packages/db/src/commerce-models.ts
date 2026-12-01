import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  CURRENCY_CODES,
} from '@mst/contracts';
import { Schema } from 'mongoose';
import { baseSchemaOptions, tenantFields } from './schema.js';

const text = { type: String, required: true } as const;
const count = { type: Number, required: true, min: 0 } as const;
const objectId = { type: Schema.Types.ObjectId, required: true } as const;

export const deliveryAreaSchema = new Schema(
  { ...tenantFields, code: text, name: text, deliveryFee: count },
  baseSchemaOptions,
);

/** A product shared by both markets. It is not sellable by itself. */
export const productSchema = new Schema(
  {
    organizationId: tenantFields.organizationId,
    sku: text,
    name: text,
    nameAr: text,
    category: text,
    unit: text,
    /** Name of the photo in file storage. */
    imageKey: { type: String },
  },
  baseSchemaOptions,
);

/** Price, availability and stock of a product in one market. */
export const marketProductSchema = new Schema(
  {
    ...tenantFields,
    productId: objectId,
    price: count,
    isAvailable: { type: Boolean, required: true },
    /** Free to sell. */
    available: count,
    /** Held for orders that are not yet delivered. */
    reserved: count,
  },
  baseSchemaOptions,
);

export const stockMovementSchema = new Schema(
  {
    ...tenantFields,
    productId: objectId,
    availableChange: { type: Number, required: true },
    reservedChange: { type: Number, required: true },
    reason: text,
    orderId: { type: Schema.Types.ObjectId },
    actorUserId: objectId,
  },
  baseSchemaOptions,
);

const orderLine = new Schema(
  {
    productId: objectId,
    marketProductId: objectId,
    sku: text,
    name: text,
    unit: text,
    unitPrice: count,
    quantity: count,
    lineTotal: count,
  },
  { _id: false, strict: 'throw' },
);

const orderEvent = new Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    at: { type: Date, required: true },
    actorUserId: objectId,
    note: { type: String },
  },
  { _id: false, strict: 'throw' },
);

/** Keeps its own copy of prices and address; later edits never change it. */
export const orderSchema = new Schema(
  {
    ...tenantFields,
    orderNumber: text,
    buyerUserId: objectId,
    idempotencyKey: text,
    currency: { type: String, enum: CURRENCY_CODES, required: true },
    timeZone: text,
    status: { type: String, enum: ORDER_STATUSES, required: true },
    paymentMethod: { type: String, enum: PAYMENT_METHODS, required: true },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'paid', 'refunded'] as const,
      required: true,
    },
    recipient: {
      name: text,
      phone: text,
      instructions: { type: String },
    },
    address: { line: text, areaCode: text, areaName: text },
    lines: { type: [orderLine], required: true },
    totals: { subtotal: count, deliveryFee: count, grandTotal: count },
    history: { type: [orderEvent], required: true },
    driverUserId: { type: Schema.Types.ObjectId },
    driverName: { type: String },
    /** The recipient gives this to the driver as proof of delivery. */
    deliveryCode: { type: String, required: true },
    failedCodeAttempts: { type: Number, required: true, default: 0 },
    cashCollected: { type: Number, min: 0 },
  },
  baseSchemaOptions,
);

export const counterSchema = new Schema(
  { _id: { type: String }, value: count },
  { strict: 'throw', autoIndex: false, autoCreate: false, versionKey: false },
);
