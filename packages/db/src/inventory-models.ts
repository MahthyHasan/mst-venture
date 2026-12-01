import { Schema } from 'mongoose';
import { baseSchemaOptions, tenantFields } from './schema.js';

const text = { type: String, required: true } as const;
const objectId = { type: Schema.Types.ObjectId, required: true } as const;
const count = { type: Number, required: true, min: 0 } as const;

/** The batch used for stock that has no batch number of its own. */
export const DEFAULT_BATCH = 'DEFAULT';

/**
 * Stock of one product in one warehouse, from one delivery (batch). Every unit
 * of stock sits in exactly one batch. A batch has no expiry date when the
 * product does not expire.
 */
export const stockBatchSchema = new Schema(
  {
    ...tenantFields,
    warehouseId: { ...objectId, immutable: true },
    productId: { ...objectId, immutable: true },
    batchNumber: { ...text, immutable: true },
    expiresAt: { type: Date, immutable: true },
    /** Free to sell. */
    quantity: count,
    /** Held for orders that are not yet delivered. */
    reserved: count,
    receivedAt: { type: Date, required: true, immutable: true },
  },
  baseSchemaOptions,
);

const allocation = new Schema(
  { batchId: objectId, quantity: count },
  { _id: false, strict: 'throw' },
);
const holdLine = new Schema(
  {
    productId: objectId,
    marketProductId: objectId,
    quantity: count,
    allocations: { type: [allocation], required: true },
  },
  { _id: false, strict: 'throw' },
);

/**
 * Stock set aside for an order, taken from named batches, until the order is
 * delivered or cancelled, or the hold runs out.
 */
export const stockHoldSchema = new Schema(
  {
    ...tenantFields,
    warehouseId: { ...objectId, immutable: true },
    orderId: { type: Schema.Types.ObjectId, immutable: true },
    status: {
      type: String,
      enum: ['active', 'released', 'consumed', 'expired'] as const,
      required: true,
    },
    /** After this time an unclaimed hold is released by a job. */
    expiresAt: { type: Date },
    lines: { type: [holdLine], required: true },
    closedAt: { type: Date },
  },
  baseSchemaOptions,
);

/** A request to correct stock: loss, damage or a count. Changes nothing until approved. */
export const stockAdjustmentSchema = new Schema(
  {
    ...tenantFields,
    warehouseId: { ...objectId, immutable: true },
    productId: { ...objectId, immutable: true },
    batchNumber: { type: String, required: true, immutable: true },
    /** For a gain that opens a new batch. */
    expiresAt: { type: Date, immutable: true },
    quantityChange: { type: Number, required: true, immutable: true },
    reason: { ...text, immutable: true },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'] as const,
      required: true,
    },
    requestedBy: { ...objectId, immutable: true },
    decidedBy: { type: Schema.Types.ObjectId },
    decidedAt: { type: Date },
    decisionNote: { type: String },
  },
  baseSchemaOptions,
);

const transferLine = new Schema(
  {
    productId: objectId,
    quantity: count,
    /** What left the source, by batch, so the same batches arrive. */
    batches: {
      type: [
        new Schema(
          {
            batchNumber: text,
            expiresAt: { type: Date },
            quantity: count,
          },
          { _id: false, strict: 'throw' },
        ),
      ],
      required: true,
    },
  },
  { _id: false, strict: 'throw' },
);

/** Stock moving between two warehouses of one country. Not sellable on the way. */
export const stockTransferSchema = new Schema(
  {
    ...tenantFields,
    number: { ...text, immutable: true },
    fromWarehouseId: { ...objectId, immutable: true },
    toWarehouseId: { ...objectId, immutable: true },
    status: {
      type: String,
      enum: ['in_transit', 'received', 'cancelled'] as const,
      required: true,
    },
    lines: { type: [transferLine], required: true },
    createdBy: { ...objectId, immutable: true },
    closedBy: { type: Schema.Types.ObjectId },
    closedAt: { type: Date },
  },
  baseSchemaOptions,
);

export const supplierSchema = new Schema(
  {
    ...tenantFields,
    code: { ...text, immutable: true },
    name: text,
    contactName: { type: String },
    email: { type: String },
    phone: { type: String },
    isActive: { type: Boolean, required: true, default: true },
  },
  baseSchemaOptions,
);

const poLine = new Schema(
  {
    productId: objectId,
    quantity: { type: Number, required: true, min: 1 },
    /** Cost of one unit, in minor units. */
    unitCost: count,
    /** Accepted into stock so far. */
    received: { type: Number, required: true, min: 0, default: 0 },
    /** Turned away so far. */
    rejected: { type: Number, required: true, min: 0, default: 0 },
  },
  { _id: false, strict: 'throw' },
);

export const purchaseOrderSchema = new Schema(
  {
    ...tenantFields,
    number: { ...text, immutable: true },
    supplierId: { ...objectId, immutable: true },
    warehouseId: { ...objectId, immutable: true },
    currency: { ...text, immutable: true },
    status: {
      type: String,
      enum: [
        'draft',
        'approved',
        'partially_received',
        'received',
        'cancelled',
      ] as const,
      required: true,
    },
    lines: { type: [poLine], required: true },
    notes: { type: String },
    createdBy: { ...objectId, immutable: true },
    approvedBy: { type: Schema.Types.ObjectId },
    approvedAt: { type: Date },
    cancelledAt: { type: Date },
  },
  baseSchemaOptions,
);

const receiptLine = new Schema(
  {
    productId: objectId,
    accepted: count,
    rejected: count,
    batchNumber: text,
    expiresAt: { type: Date },
    rejectReason: { type: String },
  },
  { _id: false, strict: 'throw' },
);

/** What arrived against a purchase order. Never changed afterwards. */
export const goodsReceiptSchema = new Schema(
  {
    ...tenantFields,
    number: { ...text, immutable: true },
    purchaseOrderId: { ...objectId, immutable: true },
    warehouseId: { ...objectId, immutable: true },
    lines: { type: [receiptLine], required: true },
    receivedBy: { ...objectId, immutable: true },
  },
  baseSchemaOptions,
);

/**
 * An open condition that someone should look at. The key names the condition
 * (such as low stock of one product in one market), so it is raised once and
 * not again until it has cleared.
 */
export const stockAlertSchema = new Schema(
  {
    ...tenantFields,
    key: { ...text, immutable: true },
    kind: {
      type: String,
      enum: ['low_stock', 'near_expiry'] as const,
      required: true,
      immutable: true,
    },
    productId: { ...objectId, immutable: true },
    batchId: { type: Schema.Types.ObjectId, immutable: true },
    warehouseId: { type: Schema.Types.ObjectId, immutable: true },
    status: {
      type: String,
      enum: ['open', 'resolved'] as const,
      required: true,
    },
    /** For low stock: units free now. For near expiry: units in the batch. */
    quantity: count,
    /** For near expiry: when the batch expires. */
    expiresAt: { type: Date },
    openedAt: { type: Date, required: true, immutable: true },
    resolvedAt: { type: Date },
  },
  baseSchemaOptions,
);

/** Work to be done after a change, written in the same transaction as the change. */
export const outboxEventSchema = new Schema(
  {
    organizationId: tenantFields.organizationId,
    countryCode: { type: String },
    type: { ...text, immutable: true },
    /** Plain values only: never passwords, codes or card details. */
    payload: { type: Schema.Types.Mixed, required: true, immutable: true },
    status: {
      type: String,
      enum: ['pending', 'processing', 'done', 'failed'] as const,
      required: true,
    },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    /** Not tried before this time. */
    nextAttemptAt: { type: Date, required: true },
    /** While processing: when another worker may take it over. */
    lockedUntil: { type: Date },
    lastError: { type: String },
    processedAt: { type: Date },
  },
  { ...baseSchemaOptions, minimize: false },
);
