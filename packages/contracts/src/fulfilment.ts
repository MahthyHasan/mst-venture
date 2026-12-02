import { z } from 'zod';
import { countryCodeSchema, currencyCodeSchema } from './markets.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const amount = z.int().min(0).max(1_000_000_000);
const reason = z.string().trim().min(3).max(200);

// ---- The queue ------------------------------------------------------------------

export const slotViewSchema = z.object({
  date: z.string(),
  label: z.string(),
  start: z.string(),
  end: z.string(),
  startsAt: z.iso.datetime(),
});

export const queueItemSchema = z.object({
  orderId: id,
  orderNumber: z.string(),
  countryCode: countryCodeSchema,
  /** `confirmed` waits to be claimed; `picking` is being picked. */
  status: z.enum(['confirmed', 'picking']),
  slot: slotViewSchema.optional(),
  itemCount: z.int(),
  areaName: z.string(),
  pickerId: id.optional(),
  pickerName: z.string().optional(),
  createdAt: z.iso.datetime(),
});

export const queueSchema = z.object({
  /** Earliest delivery slot first, then oldest order. */
  orders: z.array(queueItemSchema),
  /** People who can be given an order to pick, in the countries you manage. */
  pickers: z.array(
    z.object({ id, name: z.string(), countryCode: countryCodeSchema }),
  ),
});

// ---- A pick list ------------------------------------------------------------------

export const batchToPickSchema = z.object({
  batchNumber: z.string(),
  expiresAt: z.iso.datetime().optional(),
  quantity: z.int(),
});

export const substitutionViewSchema = z.object({
  productId: id,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  /** Per unit, and never more than the price of what it replaces. */
  unitPrice: amount,
  quantity: z.int(),
  pickedQuantity: z.int(),
  status: z.enum(['proposed', 'approved', 'rejected', 'expired']),
  expiresAt: z.iso.datetime(),
  allocations: z.array(batchToPickSchema),
});

export const pickLineViewSchema = z.object({
  productId: id,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  barcode: z.string().optional(),
  ordered: z.int(),
  picked: z.int(),
  short: z.int(),
  shortReason: z.string().optional(),
  unitPrice: amount,
  /** Where to find it: earliest expiry first. */
  batches: z.array(batchToPickSchema),
  /** Sold by weight: the weight measured for the whole line, in grams. */
  isVariableWeight: z.boolean(),
  expectedGrams: z.int().optional(),
  measuredGrams: z.int().optional(),
  substitution: substitutionViewSchema.optional(),
  /** Nothing is left to do for this line. */
  resolved: z.boolean(),
});

export const pickListSchema = z.object({
  orderId: id,
  orderNumber: z.string(),
  countryCode: countryCodeSchema,
  currency: currencyCodeSchema,
  status: z.enum(['picking', 'packed', 'cancelled']),
  pickerId: id,
  pickerName: z.string().optional(),
  claimedAt: z.iso.datetime(),
  slot: slotViewSchema.optional(),
  lines: z.array(pickLineViewSchema),
  /** Every line is resolved, so the order can be packed. */
  canPack: z.boolean(),
  parcels: z.int().optional(),
  packedAt: z.iso.datetime().optional(),
});

// ---- Doing the work ------------------------------------------------------------------

export const pickRequestSchema = z
  .strictObject({
    /** A barcode or a SKU, as scanned or typed. */
    code: z.string().trim().min(1).max(64).optional(),
    /** Or the product itself, when picking by hand. */
    productId: id.optional(),
    quantity: z.int().min(1).max(9999).default(1),
  })
  .refine((v) => Boolean(v.code) !== Boolean(v.productId), {
    message: 'Give a code or a product, not both',
  });

export const shortRequestSchema = z.strictObject({
  productId: id,
  /** How many were found: fewer than were ordered. */
  pickedQuantity: z.int().min(0).max(9999),
  reason,
});

export const measureRequestSchema = z.strictObject({
  productId: id,
  /** What the whole line weighs on the scale. */
  grams: z.int().min(1).max(1_000_000),
});

export const substituteRequestSchema = z.strictObject({
  /** The line that is short. */
  productId: id,
  substituteProductId: id,
  quantity: z.int().min(1).max(9999),
});

export const packRequestSchema = z.strictObject({
  parcels: z.int().min(1).max(50),
});

export const assignPickerRequestSchema = z.strictObject({ userId: id });

export const labelSchema = z.object({
  orderNumber: z.string(),
  countryCode: countryCodeSchema,
  recipient: z.object({ name: z.string(), phone: z.string() }),
  address: z.string(),
  areaName: z.string(),
  slot: slotViewSchema.optional(),
  parcels: z.array(
    z.object({ number: z.int(), of: z.int(), code: z.string() }),
  ),
});

// ---- The buyer's side of a replacement --------------------------------------------------

export const buyerSubstitutionSchema = z.object({
  /** The product that was short. */
  productId: id,
  originalName: z.string(),
  /** Units of the original that could not be found. */
  unitsShort: z.int(),
  substitute: z.object({
    name: z.string(),
    unit: z.string(),
    unitPrice: amount,
    quantity: z.int(),
  }),
  status: z.enum(['proposed', 'approved', 'rejected', 'expired']),
  /** The buyer must answer before this time. */
  expiresAt: z.iso.datetime(),
});

export type SlotView = z.infer<typeof slotViewSchema>;
export type QueueItem = z.infer<typeof queueItemSchema>;
export type Queue = z.infer<typeof queueSchema>;
export type PickLineView = z.infer<typeof pickLineViewSchema>;
export type PickList = z.infer<typeof pickListSchema>;
export type PickRequest = z.infer<typeof pickRequestSchema>;
export type ShortRequest = z.infer<typeof shortRequestSchema>;
export type MeasureRequest = z.infer<typeof measureRequestSchema>;
export type SubstituteRequest = z.infer<typeof substituteRequestSchema>;
export type PackRequest = z.infer<typeof packRequestSchema>;
export type AssignPickerRequest = z.infer<typeof assignPickerRequestSchema>;
export type Label = z.infer<typeof labelSchema>;
export type BuyerSubstitution = z.infer<typeof buyerSubstitutionSchema>;
