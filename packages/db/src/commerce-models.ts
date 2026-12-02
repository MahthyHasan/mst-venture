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
    description: { type: String },
    descriptionAr: { type: String },
    /** The category's name, kept here so lists need no second look-up. */
    categoryId: { type: Schema.Types.ObjectId },
    brandId: { type: Schema.Types.ObjectId },
    taxCategoryId: { type: Schema.Types.ObjectId },
    isPerishable: { type: Boolean },
    /** Sold by weight: the amount charged follows what is weighed. */
    isVariableWeight: { type: Boolean },
    /** The code on the package, scanned when picking. */
    barcode: { type: String },
    /** Weight of one unit in grams, for goods sold by weight. */
    unitWeightGrams: { type: Number, min: 1 },
    /** Products with the same group are choices of one item, such as sizes. */
    variantGroup: { type: String },
    variantLabel: { type: String },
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
    /** An alert is raised when the free stock falls to this many or fewer. */
    lowStockLevel: { type: Number, min: 0 },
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
    /** Missing for work done by a job. */
    actorUserId: { type: Schema.Types.ObjectId },
    /** Where and in which batch the stock moved. */
    warehouseId: { type: Schema.Types.ObjectId },
    batchId: { type: Schema.Types.ObjectId },
    kind: {
      type: String,
      enum: [
        'legacy',
        'opening',
        'receipt',
        'reserve',
        'release',
        'consume',
        'adjustment',
        'transfer_out',
        'transfer_in',
        'expiry',
      ] as const,
    },
    /** The document that caused it, such as a goods receipt or a transfer. */
    refType: { type: String },
    refId: { type: Schema.Types.ObjectId },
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
    /** The tax in this line and how it was worked out, as sold. */
    tax: { type: Number, min: 0, default: 0 },
    taxRateBps: { type: Number, min: 0, max: 10_000 },
    taxMode: { type: String, enum: ['inclusive', 'exclusive'] as const },
  },
  { _id: false, strict: 'throw' },
);

const orderEvent = new Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    at: { type: Date, required: true },
    /** Empty when the system made the change, such as an expired payment. */
    actorUserId: { type: Schema.Types.ObjectId },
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
      enum: ['unpaid', 'pending', 'under_review', 'paid', 'failed'] as const,
      required: true,
    },
    refundStatus: {
      type: String,
      enum: ['none', 'pending', 'partial', 'full'] as const,
      required: true,
      default: 'none',
    },
    refundedAmount: { type: Number, min: 0, default: 0 },
    /** What the order cost before picking changed it (short items, weight). */
    originalTotals: {
      subtotal: { type: Number, min: 0 },
      discount: { type: Number, min: 0 },
      tax: { type: Number, min: 0 },
      deliveryFee: { type: Number, min: 0 },
      grandTotal: { type: Number, min: 0 },
    },
    /** Stock set aside for replacements the buyer agreed to. */
    extraHoldIds: { type: [Schema.Types.ObjectId], default: [] },
    parcels: { type: Number, min: 1 },
    /** An unpaid online order is cancelled if this time passes. */
    paymentDueAt: { type: Date },
    locale: { type: String, enum: ['en', 'ar'] as const, default: 'en' },
    /** The slot booked for delivery, as it was when booked. */
    deliverySlot: {
      zoneId: { type: Schema.Types.ObjectId },
      date: { type: String },
      label: { type: String },
      start: { type: String },
      end: { type: String },
      startsAt: { type: Date },
    },
    recipient: {
      name: text,
      phone: text,
      instructions: { type: String },
    },
    address: {
      line: text,
      areaCode: text,
      areaName: text,
      /** Where it was delivered, and the zone that priced the delivery. */
      lat: { type: Number },
      lng: { type: Number },
      zoneId: { type: Schema.Types.ObjectId },
      zoneName: { type: String },
    },
    lines: { type: [orderLine], required: true },
    /** The stock set aside for this order, and where it comes from. */
    stockHoldId: { type: Schema.Types.ObjectId },
    warehouseId: { type: Schema.Types.ObjectId },
    totals: {
      subtotal: count,
      deliveryFee: count,
      tax: { type: Number, min: 0, default: 0 },
      /** Taken off the items by the coupon, in minor units. */
      discount: { type: Number, min: 0, default: 0 },
      grandTotal: count,
    },
    /** The coupon this order used, kept as it was when the order was placed. */
    couponId: { type: Schema.Types.ObjectId },
    couponCode: { type: String },
    history: { type: [orderEvent], required: true },
    driverUserId: { type: Schema.Types.ObjectId },
    driverName: { type: String },
    /** The recipient gives this to the driver as proof of delivery. */
    deliveryCode: { type: String, required: true },
    failedCodeAttempts: { type: Number, required: true, default: 0 },
    cashCollected: { type: Number, min: 0 },
    /** Where the delivery stands, beyond the order's status. */
    delivery: {
      stage: {
        type: String,
        enum: ['assigned', 'accepted', 'picked_up'] as const,
      },
      assignedAt: { type: Date },
      acceptedAt: { type: Date },
      pickedUpAt: { type: Date },
      startedAt: { type: Date },
      /** How many times a delivery was tried and failed. */
      failedAttempts: { type: Number, min: 0, default: 0 },
      failure: {
        code: { type: String },
        note: { type: String },
        at: { type: Date },
      },
      /** Delivery without the recipient's code, allowed by a manager. */
      fallback: {
        status: {
          type: String,
          enum: ['requested', 'approved', 'declined'] as const,
        },
        reason: { type: String },
        requestedAt: { type: Date },
        decidedByUserId: { type: Schema.Types.ObjectId },
        decidedAt: { type: Date },
        note: { type: String },
      },
      proof: {
        method: { type: String, enum: ['code', 'fallback'] as const },
        photoPath: { type: String },
        completedAt: { type: Date },
        lat: { type: Number },
        lng: { type: Number },
      },
      /** The parcel came back and its goods are checked into stock. */
      returnInspection: {
        status: { type: String, enum: ['pending', 'done'] as const },
        inspectedByUserId: { type: Schema.Types.ObjectId },
        inspectedAt: { type: Date },
        lines: {
          type: [
            new Schema(
              {
                productId: { type: Schema.Types.ObjectId, required: true },
                resellable: { type: Number, required: true, min: 0 },
                discarded: { type: Number, required: true, min: 0 },
                note: { type: String },
              },
              { _id: false, strict: 'throw' },
            ),
          ],
          default: undefined,
        },
      },
    },
    /** Cash collected at the door: with the driver until the warehouse counts it. */
    cash: {
      status: {
        type: String,
        enum: ['with_driver', 'handed_over', 'reconciled', 'flagged'] as const,
      },
      collectedAt: { type: Date },
      handoverId: { type: Schema.Types.ObjectId },
    },
  },
  baseSchemaOptions,
);

export const counterSchema = new Schema(
  { _id: { type: String }, value: count },
  { strict: 'throw', autoIndex: false, autoCreate: false, versionKey: false },
);
