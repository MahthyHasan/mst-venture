import { Schema } from 'mongoose';
import { COUNTRY_CODES, CURRENCY_CODES } from '@mst/contracts';
import { baseSchemaOptions, tenantFields } from './schema.js';

const objectId = { type: Schema.Types.ObjectId, required: true } as const;
const count = { type: Number, required: true, min: 0 } as const;

export const PAYMENT_STATUSES = [
  'pending',
  'under_review',
  'succeeded',
  'failed',
  'cancelled',
] as const;

/**
 * One attempt to be paid for one order. The amount and currency are fixed when
 * it is made; a provider's report must match them before money counts.
 */
export const paymentSchema = new Schema(
  {
    ...tenantFields,
    orderId: { ...objectId, immutable: true },
    buyerUserId: { ...objectId, immutable: true },
    method: {
      type: String,
      enum: ['card', 'bank_transfer', 'test_card', 'cash_on_delivery'] as const,
      required: true,
      immutable: true,
    },
    /** Who takes the money: `mock`, `test`, `bank`, later a real provider. */
    provider: { type: String, required: true, immutable: true },
    currency: {
      type: String,
      enum: CURRENCY_CODES,
      required: true,
      immutable: true,
    },
    amount: { ...count, immutable: true },
    status: { type: String, enum: PAYMENT_STATUSES, required: true },
    /** The provider's own reference. Unique per provider once known. */
    providerRef: { type: String },
    checkoutUrl: { type: String },
    failureReason: { type: String },
    paidAt: { type: Date },
    /** Total refunded or being refunded; never above `amount`. */
    refundedAmount: { ...count, default: 0 },
    /** A provider report did not match: money is not counted until a person looks. */
    needsReview: { type: Boolean, required: true, default: false },
    reviewNote: { type: String },
    /** What the buyer quotes on a bank transfer, so it can be matched. */
    bankReference: { type: String },
    proof: {
      path: { type: String },
      contentType: { type: String },
      uploadedAt: { type: Date },
    },
    decidedByUserId: { type: Schema.Types.ObjectId },
    decidedAt: { type: Date },
    decisionNote: { type: String },
  },
  baseSchemaOptions,
);

/** Every report a provider sends, kept once, so a repeat does nothing. */
export const paymentEventSchema = new Schema(
  {
    provider: { type: String, required: true, immutable: true },
    eventId: { type: String, required: true, immutable: true },
    type: { type: String, required: true, immutable: true },
    providerRef: { type: String },
    paymentId: { type: Schema.Types.ObjectId },
    amount: { type: Number },
    currency: { type: String },
    outcome: {
      type: String,
      enum: ['processed', 'ignored', 'mismatch', 'unknown_payment'] as const,
      required: true,
    },
    note: { type: String },
  },
  baseSchemaOptions,
);

export const REFUND_STATUSES = [
  'requested',
  'approved',
  'rejected',
  'processed',
  'failed',
] as const;

/** Money going back to a buyer. Staff requests need a second person to approve. */
export const refundSchema = new Schema(
  {
    ...tenantFields,
    orderId: { ...objectId, immutable: true },
    paymentId: { ...objectId, immutable: true },
    amount: { type: Number, required: true, min: 1, immutable: true },
    currency: {
      type: String,
      enum: CURRENCY_CODES,
      required: true,
      immutable: true,
    },
    kind: {
      type: String,
      enum: ['staff', 'cancellation', 'late_payment', 'adjustment'] as const,
      required: true,
      immutable: true,
    },
    status: { type: String, enum: REFUND_STATUSES, required: true },
    reason: { type: String, required: true, immutable: true },
    requestedByUserId: { type: Schema.Types.ObjectId },
    decidedByUserId: { type: Schema.Types.ObjectId },
    decidedAt: { type: Date },
    providerRef: { type: String },
    failureReason: { type: String },
    processedAt: { type: Date },
  },
  baseSchemaOptions,
);

/**
 * Stores the first answer to a request, so sending it again returns that
 * answer instead of doing the work twice.
 */
export const idempotencyKeySchema = new Schema(
  {
    userId: { ...objectId, immutable: true },
    action: { type: String, required: true, immutable: true },
    key: { type: String, required: true, immutable: true },
    /** Fingerprint of the request, so a key cannot be reused for another one. */
    fingerprint: { type: String, required: true, immutable: true },
    status: {
      type: String,
      enum: ['in_progress', 'done'] as const,
      required: true,
    },
    result: { type: Schema.Types.Mixed },
  },
  baseSchemaOptions,
);

/** The daily comparison of a provider's records with ours. */
export const reconciliationReportSchema = new Schema(
  {
    ...tenantFields,
    provider: { type: String, required: true, immutable: true },
    /** The local day that was checked, YYYY-MM-DD. */
    date: { type: String, required: true, immutable: true },
    checked: count,
    mismatches: {
      type: [
        new Schema(
          {
            kind: {
              type: String,
              enum: [
                'missing_at_provider',
                'missing_here',
                'amount',
                'status',
                'refunds',
              ] as const,
              required: true,
            },
            providerRef: { type: String },
            paymentId: { type: String },
            detail: { type: String, required: true },
          },
          { _id: false, strict: 'throw' },
        ),
      ],
      required: true,
    },
  },
  baseSchemaOptions,
);

/** The mock provider's own books: what a real provider would keep on its side. */
export const mockTransactionSchema = new Schema(
  {
    providerRef: { type: String, required: true, immutable: true },
    countryCode: {
      type: String,
      enum: COUNTRY_CODES,
      required: true,
      immutable: true,
    },
    currency: {
      type: String,
      enum: CURRENCY_CODES,
      required: true,
      immutable: true,
    },
    amount: { ...count, immutable: true },
    status: {
      type: String,
      enum: ['created', 'succeeded', 'failed'] as const,
      required: true,
    },
    returnUrl: { type: String },
    reference: { type: String },
    refunded: { ...count, default: 0 },
    refunds: {
      type: [
        new Schema(
          { ref: String, key: String, amount: Number },
          { _id: false, strict: 'throw' },
        ),
      ],
      default: [],
    },
  },
  baseSchemaOptions,
);

/** One message to one person, kept so a retry never sends it twice. */
export const notificationLogSchema = new Schema(
  {
    /** `<outbox event>:<channel>`, unique. */
    key: { type: String, required: true, immutable: true },
    userId: { type: Schema.Types.ObjectId },
    orderId: { type: Schema.Types.ObjectId },
    template: { type: String, required: true },
    channel: {
      type: String,
      enum: ['email', 'sms', 'push'] as const,
      required: true,
    },
    locale: { type: String, required: true },
    status: {
      type: String,
      enum: ['sent', 'skipped'] as const,
      required: true,
    },
  },
  baseSchemaOptions,
);
