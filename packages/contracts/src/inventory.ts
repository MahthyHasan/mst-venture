import { z } from 'zod';
import { countryCodeSchema, currencyCodeSchema } from './markets.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const amount = z.int().min(0).max(1_000_000_000);
const units = z.int().min(1).max(100_000);
const reason = z.string().trim().min(3).max(200);

const batchNumber = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z0-9][A-Z0-9-]{0,39}$/,
    'Use capital letters, numbers and dashes',
  );
/** A calendar day, such as 2027-03-31: the last day the batch can be sold. */
const day = z.iso.date();

// ---- Stock by warehouse and batch ------------------------------------------

export const batchRowSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  warehouseId: id,
  warehouseName: z.string(),
  productId: id,
  sku: z.string(),
  name: z.string(),
  batchNumber: z.string(),
  expiresAt: z.iso.datetime().optional(),
  /** Free to sell. */
  quantity: z.int().min(0),
  /** Held for orders. */
  reserved: z.int().min(0),
  expired: z.boolean(),
});
export const inventorySchema = z.object({
  batches: z.array(batchRowSchema),
  /** The warehouses this person can see, for the forms. */
  warehouses: z.array(
    z.object({ id, name: z.string(), countryCode: countryCodeSchema }),
  ),
  /** The products sold in their countries, for the forms. */
  products: z.array(
    z.object({
      id,
      sku: z.string(),
      name: z.string(),
      countryCode: countryCodeSchema,
    }),
  ),
});

// ---- Adjustments -----------------------------------------------------------

export const adjustmentRequestSchema = z.strictObject({
  warehouseId: id,
  productId: id,
  /** The batch to correct. A gain without one goes into the default batch. */
  batchNumber: batchNumber.optional(),
  /** For a gain that opens a new batch. */
  expiresOn: day.optional(),
  /** Positive for stock found, negative for stock lost or damaged. */
  quantityChange: z
    .int()
    .min(-100_000)
    .max(100_000)
    .refine((n) => n !== 0, 'The change cannot be zero'),
  reason,
});

export const adjustmentDecisionSchema = z.strictObject({
  note: z.string().trim().max(200).optional(),
});

export const adjustmentSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  warehouseName: z.string(),
  sku: z.string(),
  name: z.string(),
  batchNumber: z.string(),
  quantityChange: z.int(),
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
  requestedByName: z.string().optional(),
  decidedByName: z.string().optional(),
  decisionNote: z.string().optional(),
  createdAt: z.iso.datetime(),
});
export const adjustmentListSchema = z.object({
  adjustments: z.array(adjustmentSchema),
});

// ---- Transfers -------------------------------------------------------------

export const transferRequestSchema = z.strictObject({
  fromWarehouseId: id,
  toWarehouseId: id,
  lines: z
    .array(z.strictObject({ productId: id, quantity: units }))
    .min(1)
    .max(50)
    .refine((l) => new Set(l.map((x) => x.productId)).size === l.length, {
      message: 'List each product once',
    }),
});

export const transferSchema = z.object({
  id,
  number: z.string(),
  countryCode: countryCodeSchema,
  fromName: z.string(),
  toName: z.string(),
  status: z.enum(['in_transit', 'received', 'cancelled']),
  lines: z.array(
    z.object({
      productId: id,
      sku: z.string(),
      name: z.string(),
      quantity: z.int(),
    }),
  ),
  createdAt: z.iso.datetime(),
});
export const transferListSchema = z.object({
  transfers: z.array(transferSchema),
});

// ---- Suppliers and purchase orders -----------------------------------------

export const supplierInputSchema = z.strictObject({
  countryCode: countryCodeSchema,
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,30}$/,
      'Use 2 to 31 letters, digits or dashes',
    ),
  name: z.string().trim().min(2).max(100),
  contactName: z.string().trim().max(100).optional(),
  email: z.email().max(254).optional(),
  phone: z.string().trim().max(32).optional(),
});
export const supplierUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100).optional(),
    contactName: z.string().trim().max(100).nullable().optional(),
    email: z.email().max(254).nullable().optional(),
    phone: z.string().trim().max(32).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Change at least one detail',
  });
export const supplierSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  code: z.string(),
  name: z.string(),
  contactName: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  isActive: z.boolean(),
});
export const supplierListSchema = z.object({
  suppliers: z.array(supplierSchema),
});

export const purchaseOrderInputSchema = z.strictObject({
  supplierId: id,
  /** Where the goods are delivered. */
  warehouseId: id,
  notes: z.string().trim().max(300).optional(),
  lines: z
    .array(
      z.strictObject({
        productId: id,
        quantity: units,
        /** Cost of one unit, in minor units. */
        unitCost: amount.min(1),
      }),
    )
    .min(1)
    .max(100)
    .refine((l) => new Set(l.map((x) => x.productId)).size === l.length, {
      message: 'List each product once',
    }),
});

export const PO_STATUSES = [
  'draft',
  'approved',
  'partially_received',
  'received',
  'cancelled',
] as const;

export const purchaseOrderSchema = z.object({
  id,
  number: z.string(),
  countryCode: countryCodeSchema,
  currency: currencyCodeSchema,
  supplierName: z.string(),
  warehouseName: z.string(),
  status: z.enum(PO_STATUSES),
  lines: z.array(
    z.object({
      productId: id,
      sku: z.string(),
      name: z.string(),
      quantity: z.int(),
      unitCost: amount,
      received: z.int(),
      rejected: z.int(),
    }),
  ),
  total: amount,
  notes: z.string().optional(),
  createdByName: z.string().optional(),
  approvedByName: z.string().optional(),
  createdAt: z.iso.datetime(),
});
export const purchaseOrderListSchema = z.object({
  orders: z.array(purchaseOrderSchema),
});

export const receiptInputSchema = z.strictObject({
  lines: z
    .array(
      z
        .strictObject({
          productId: id,
          accepted: z.int().min(0).max(100_000),
          rejected: z.int().min(0).max(100_000),
          /** Needed for accepted units. */
          batchNumber: batchNumber.optional(),
          expiresOn: day.optional(),
          rejectReason: reason.optional(),
        })
        .refine((l) => l.accepted + l.rejected > 0, {
          message: 'Enter what arrived',
        })
        .refine((l) => l.accepted === 0 || l.batchNumber, {
          message: 'Give the batch number of accepted units',
          path: ['batchNumber'],
        })
        .refine((l) => l.rejected === 0 || l.rejectReason, {
          message: 'Say why units were rejected',
          path: ['rejectReason'],
        }),
    )
    .min(1)
    .max(100)
    .refine((l) => new Set(l.map((x) => x.productId)).size === l.length, {
      message: 'List each product once',
    }),
});

export const receiptSchema = z.object({
  id,
  number: z.string(),
  purchaseOrderNumber: z.string(),
  lines: z.array(
    z.object({
      sku: z.string(),
      name: z.string(),
      accepted: z.int(),
      rejected: z.int(),
      batchNumber: z.string(),
      expiresAt: z.iso.datetime().optional(),
      rejectReason: z.string().optional(),
    }),
  ),
  receivedByName: z.string().optional(),
  createdAt: z.iso.datetime(),
});

export const receiptListSchema = z.object({
  receipts: z.array(receiptSchema),
});

// ---- Alerts, the outbox and the books --------------------------------------

export const alertSchema = z.object({
  id,
  kind: z.enum(['low_stock', 'near_expiry']),
  countryCode: countryCodeSchema,
  sku: z.string(),
  name: z.string(),
  warehouseName: z.string().optional(),
  batchNumber: z.string().optional(),
  quantity: z.int(),
  expiresAt: z.iso.datetime().optional(),
  openedAt: z.iso.datetime(),
});
export const alertListSchema = z.object({ alerts: z.array(alertSchema) });

export const outboxEventSchema = z.object({
  id,
  type: z.string(),
  status: z.enum(['pending', 'processing', 'done', 'failed']),
  attempts: z.int(),
  lastError: z.string().optional(),
  countryCode: countryCodeSchema.optional(),
  createdAt: z.iso.datetime(),
  nextAttemptAt: z.iso.datetime(),
});
export const outboxListSchema = z.object({
  events: z.array(outboxEventSchema),
});

export const reconciliationSchema = z.object({
  batches: z.int(),
  offers: z.int(),
  mismatches: z.array(
    z.object({
      kind: z.enum(['batch', 'market']),
      id: z.string(),
      expected: z.object({ available: z.int(), reserved: z.int() }),
      actual: z.object({ available: z.int(), reserved: z.int() }),
    }),
  ),
});

export type BatchRow = z.infer<typeof batchRowSchema>;
export type Inventory = z.infer<typeof inventorySchema>;
export type AdjustmentRequest = z.infer<typeof adjustmentRequestSchema>;
export type AdjustmentDecision = z.infer<typeof adjustmentDecisionSchema>;
export type Adjustment = z.infer<typeof adjustmentSchema>;
export type AdjustmentList = z.infer<typeof adjustmentListSchema>;
export type TransferRequest = z.infer<typeof transferRequestSchema>;
export type Transfer = z.infer<typeof transferSchema>;
export type TransferList = z.infer<typeof transferListSchema>;
export type SupplierInput = z.infer<typeof supplierInputSchema>;
export type SupplierUpdate = z.infer<typeof supplierUpdateSchema>;
export type Supplier = z.infer<typeof supplierSchema>;
export type SupplierList = z.infer<typeof supplierListSchema>;
export type PurchaseOrderInput = z.infer<typeof purchaseOrderInputSchema>;
export type PurchaseOrder = z.infer<typeof purchaseOrderSchema>;
export type PurchaseOrderList = z.infer<typeof purchaseOrderListSchema>;
export type ReceiptInput = z.infer<typeof receiptInputSchema>;
export type OutboxStatus = 'pending' | 'processing' | 'done' | 'failed';
export type Receipt = z.infer<typeof receiptSchema>;
export type ReceiptList = z.infer<typeof receiptListSchema>;
export type StockAlertView = z.infer<typeof alertSchema>;
export type AlertList = z.infer<typeof alertListSchema>;
export type OutboxEventView = z.infer<typeof outboxEventSchema>;
export type OutboxList = z.infer<typeof outboxListSchema>;
export type Reconciliation = z.infer<typeof reconciliationSchema>;
