import { z } from 'zod';
import { paymentMethodSchema } from './commerce.js';
import { countryCodeSchema, currencyCodeSchema } from './markets.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const amount = z.int().min(0).max(1_000_000_000);
const note = z.string().trim().min(3).max(300);

// ---- Market payment settings (group admin) ---------------------------------

export const marketPaymentSettingsSchema = z.object({
  codEnabled: z.boolean(),
  /** Largest order total that may be paid in cash, in minor units. */
  codMaxTotal: amount.optional(),
  bankTransferEnabled: z.boolean(),
  bankDetails: z.string().optional(),
});

export const marketPaymentUpdateSchema = z
  .strictObject({
    codEnabled: z.boolean().optional(),
    codMaxTotal: amount.min(1).nullable().optional(),
    bankTransferEnabled: z.boolean().optional(),
    bankDetails: z.string().trim().min(10).max(600).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Change at least one setting',
  });

// ---- Staff: payments --------------------------------------------------------

export const paymentViewSchema = z.object({
  id,
  orderId: id,
  orderNumber: z.string(),
  countryCode: countryCodeSchema,
  method: paymentMethodSchema,
  provider: z.string(),
  currency: currencyCodeSchema,
  amount,
  status: z.enum([
    'pending',
    'under_review',
    'succeeded',
    'failed',
    'cancelled',
  ]),
  refundedAmount: amount,
  /** A report from the provider did not match; money is not counted yet. */
  needsReview: z.boolean(),
  reviewNote: z.string().optional(),
  bankReference: z.string().optional(),
  /** Where the proof of a bank transfer can be seen. */
  proofPath: z.string().optional(),
  failureReason: z.string().optional(),
  decisionNote: z.string().optional(),
  createdAt: z.iso.datetime(),
  paidAt: z.iso.datetime().optional(),
});
export const paymentListSchema = z.object({
  payments: z.array(paymentViewSchema),
});
export const paymentFilterSchema = z.strictObject({
  filter: z.enum(['attention', 'all']).default('attention'),
});
export const paymentRejectSchema = z.strictObject({ note });

/** The photo a buyer uploaded as proof of a bank transfer. */
export const paymentProofSchema = z.object({
  contentType: z.string(),
  /** The photo, as base64. */
  data: z.string(),
});
export type PaymentProof = z.infer<typeof paymentProofSchema>;

// ---- Staff: refunds -----------------------------------------------------------

export const refundRequestSchema = z.strictObject({
  /** In minor units; at most what has been paid and not yet refunded. */
  amount: z.int().min(1).max(1_000_000_000),
  reason: note,
});
export const refundDecisionSchema = z.strictObject({
  note: z.string().trim().max(300).optional(),
});
export const refundViewSchema = z.object({
  id,
  orderId: id,
  orderNumber: z.string(),
  countryCode: countryCodeSchema,
  currency: currencyCodeSchema,
  amount,
  kind: z.enum(['staff', 'cancellation', 'late_payment', 'adjustment']),
  status: z.enum(['requested', 'approved', 'rejected', 'processed', 'failed']),
  reason: z.string(),
  requestedByName: z.string().optional(),
  decidedByName: z.string().optional(),
  failureReason: z.string().optional(),
  createdAt: z.iso.datetime(),
});
export const refundListSchema = z.object({
  refunds: z.array(refundViewSchema),
});

// ---- Staff: reconciliation ----------------------------------------------------

export const reconciliationReportViewSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  provider: z.string(),
  date: z.string(),
  checked: z.int(),
  mismatches: z.array(
    z.object({
      kind: z.enum([
        'missing_at_provider',
        'missing_here',
        'amount',
        'status',
        'refunds',
      ]),
      providerRef: z.string().optional(),
      paymentId: z.string().optional(),
      detail: z.string(),
    }),
  ),
  createdAt: z.iso.datetime(),
});
export const reconciliationListSchema = z.object({
  reports: z.array(reconciliationReportViewSchema),
});
export const reconciliationRunSchema = z.strictObject({
  countryCode: countryCodeSchema,
  /** The local day to check, YYYY-MM-DD. Defaults to yesterday. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

// ---- Providers ----------------------------------------------------------------

export const webhookAckSchema = z.object({
  received: z.literal(true),
  outcome: z.string(),
});

/** What the stand-in provider's page shows. Development only. */
export const mockPaymentSchema = z.object({
  providerRef: z.string(),
  orderNumber: z.string().optional(),
  amount,
  currency: currencyCodeSchema,
  status: z.enum(['created', 'succeeded', 'failed']),
  /** Where the buyer goes afterwards. */
  returnUrl: z.string().optional(),
});
export const mockOutcomeSchema = z.enum(['success', 'failure']);

export type MarketPaymentSettings = z.infer<typeof marketPaymentSettingsSchema>;
export type MarketPaymentUpdate = z.infer<typeof marketPaymentUpdateSchema>;
export type PaymentView = z.infer<typeof paymentViewSchema>;
export type PaymentList = z.infer<typeof paymentListSchema>;
export type PaymentFilter = z.infer<typeof paymentFilterSchema>;
export type PaymentReject = z.infer<typeof paymentRejectSchema>;
export type RefundRequest = z.infer<typeof refundRequestSchema>;
export type RefundDecision = z.infer<typeof refundDecisionSchema>;
export type RefundView = z.infer<typeof refundViewSchema>;
export type RefundList = z.infer<typeof refundListSchema>;
export type ReconciliationReportView = z.infer<
  typeof reconciliationReportViewSchema
>;
export type ReconciliationList = z.infer<typeof reconciliationListSchema>;
export type ReconciliationRun = z.infer<typeof reconciliationRunSchema>;
export type WebhookAck = z.infer<typeof webhookAckSchema>;
export type MockPayment = z.infer<typeof mockPaymentSchema>;
