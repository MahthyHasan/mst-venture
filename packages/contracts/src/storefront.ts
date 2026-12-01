import { z } from 'zod';
import { coordinatesSchema } from './geo.js';
import { countryCodeSchema, currencyCodeSchema } from './markets.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const amount = z.int().min(0).max(1_000_000_000);
const quantity = z.int().min(1).max(99);

// ---- Coupons ---------------------------------------------------------------

/** What a customer types: letters, numbers and dashes, kept in capitals. */
export const couponCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{2,23}$/, 'Use 3 to 24 letters, numbers or dashes');

export const couponInputSchema = z
  .strictObject({
    countryCode: countryCodeSchema,
    code: couponCodeSchema,
    description: z.string().trim().max(200).optional(),
    kind: z.enum(['percent', 'fixed']),
    /** Basis points for a percentage (1000 = 10%), minor units for a fixed amount. */
    value: z.int().min(1).max(1_000_000_000),
    /** The most a percentage code takes off, in minor units. */
    maxDiscount: amount.min(1).optional(),
    /** Items must come to at least this much, in minor units. */
    minSubtotal: amount.default(0),
    startsAt: z.iso.datetime().optional(),
    endsAt: z.iso.datetime().optional(),
    usageLimit: z.int().min(1).max(1_000_000).optional(),
    perUserLimit: z.int().min(1).max(1000).optional(),
  })
  .refine((c) => c.kind !== 'percent' || c.value <= 10_000, {
    message: 'A percentage cannot be more than 100%',
    path: ['value'],
  })
  .refine((c) => c.kind === 'percent' || c.maxDiscount === undefined, {
    message: 'A highest discount is only for percentage codes',
    path: ['maxDiscount'],
  })
  .refine((c) => !c.startsAt || !c.endsAt || c.startsAt < c.endsAt, {
    message: 'The end must be after the start',
    path: ['endsAt'],
  });

export const couponUpdateSchema = z
  .strictObject({
    description: z.string().trim().max(200).nullable().optional(),
    endsAt: z.iso.datetime().nullable().optional(),
    usageLimit: z.int().min(1).max(1_000_000).nullable().optional(),
    perUserLimit: z.int().min(1).max(1000).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Change at least one detail',
  });

export const couponSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  currency: currencyCodeSchema,
  code: z.string(),
  description: z.string().optional(),
  kind: z.enum(['percent', 'fixed']),
  value: z.int(),
  maxDiscount: z.int().optional(),
  minSubtotal: z.int(),
  startsAt: z.iso.datetime().optional(),
  endsAt: z.iso.datetime().optional(),
  usageLimit: z.int().optional(),
  perUserLimit: z.int().optional(),
  used: z.int(),
  isActive: z.boolean(),
});
export const couponListSchema = z.object({ coupons: z.array(couponSchema) });

// ---- Carts -------------------------------------------------------------------

const cartItems = z
  .array(z.strictObject({ productId: id, quantity }))
  .max(50)
  .refine(
    (items) => new Set(items.map((i) => i.productId)).size === items.length,
    { message: 'List each product once' },
  );

/** The whole cart of one market, replacing what was stored. */
export const cartPutSchema = z.strictObject({ items: cartItems });
/** A cart built before signing in, added to the stored one. */
export const cartMergeSchema = z.strictObject({ items: cartItems });
export const cartSchema = z.object({
  countryCode: countryCodeSchema,
  items: z.array(z.object({ productId: id, quantity })),
});

export const cartReviewRequestSchema = z.strictObject({
  areaCode: z.string().min(1).max(40),
  location: coordinatesSchema.optional(),
});
export const cartReviewSchema = z.object({
  countryCode: countryCodeSchema,
  items: z.array(
    z.object({
      productId: id,
      name: z.string(),
      /** What the cart asked for. */
      wanted: quantity,
      /** What the cart now holds: fewer when stock is short, none when sold out. */
      quantity: z.int().min(0).max(99),
      unitPrice: amount.optional(),
      status: z.enum(['ok', 'reduced', 'removed']),
    }),
  ),
  /** True when anything was reduced or removed. */
  changed: z.boolean(),
});

export type CouponInput = z.infer<typeof couponInputSchema>;
export type CouponUpdate = z.infer<typeof couponUpdateSchema>;
export type Coupon = z.infer<typeof couponSchema>;
export type CouponList = z.infer<typeof couponListSchema>;
export type CartPut = z.infer<typeof cartPutSchema>;
export type CartMerge = z.infer<typeof cartMergeSchema>;
export type CartContent = z.infer<typeof cartSchema>;
export type CartReviewRequest = z.infer<typeof cartReviewRequestSchema>;
export type CartReview = z.infer<typeof cartReviewSchema>;
