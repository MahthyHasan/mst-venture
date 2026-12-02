import { z } from 'zod';
import { phoneSchema } from './auth.js';
import { countryCodeSchema, currencyCodeSchema } from './markets.js';
import { coordinatesSchema } from './geo.js';
import { buyerSubstitutionSchema } from './fulfilment.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
/** Money in minor units, such as cents. Never a decimal number. */
const amount = z.int().min(0).max(1_000_000_000);
const quantity = z.int().min(1).max(99);

export const ORDER_STATUSES = [
  'pending_payment',
  'confirmed',
  'picking',
  'packed',
  'ready_for_dispatch',
  'out_for_delivery',
  'delivery_failed',
  /** A failed delivery whose parcel came back to the warehouse. */
  'returned',
  'delivered',
  'cancelled',
] as const;
export const orderStatusSchema = z.enum(ORDER_STATUSES);

/**
 * How a buyer can pay. `test_card` is a development stand-in that is paid at
 * once; it is refused in production.
 */
export const PAYMENT_METHODS = [
  'cash_on_delivery',
  'card',
  'bank_transfer',
  'test_card',
] as const;
export const paymentMethodSchema = z.enum(PAYMENT_METHODS);
/** Money received. Refunds have their own field, `refundStatus`. */
export const paymentStatusSchema = z.enum([
  'unpaid',
  'pending',
  'under_review',
  'paid',
  'failed',
]);
export const refundStatusSchema = z.enum([
  'none',
  'pending',
  'partial',
  'full',
]);

/** A delivery slot, kept on the order as it was when booked. */
export const slotChoiceSchema = z.strictObject({
  /** The local date, YYYY-MM-DD. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The slot's start time, HH:MM. */
  start: z.string().regex(/^\d{2}:\d{2}$/),
});

export const areaSchema = z.object({
  code: z.string(),
  name: z.string(),
  deliveryFee: amount,
});
export const areaListSchema = z.object({ areas: z.array(areaSchema) });

export const productSchema = z.object({
  id,
  sku: z.string(),
  name: z.string(),
  nameAr: z.string(),
  category: z.string(),
  unit: z.string(),
  /** Path of the photo on the API, when there is one. */
  imagePath: z.string().optional(),
  price: amount,
  currency: currencyCodeSchema,
  inStock: z.int().min(0),
  description: z.string().optional(),
  descriptionAr: z.string().optional(),
  brand: z.string().optional(),
  isPerishable: z.boolean().optional(),
  isVariableWeight: z.boolean().optional(),
  /** Products with the same group are choices of one item, such as sizes. */
  variantGroup: z.string().optional(),
  variantLabel: z.string().optional(),
});
export const productListSchema = z.object({
  products: z.array(productSchema),
});

const cartItemSchema = z.strictObject({ productId: id, quantity });
const cartSchema = z
  .array(cartItemSchema)
  .min(1, 'The cart is empty')
  .max(50)
  .refine(
    (items) => new Set(items.map((i) => i.productId)).size === items.length,
    { message: 'List each product once' },
  );

export const quoteRequestSchema = z.strictObject({
  areaCode: z.string().min(1).max(40),
  items: cartSchema,
  /**
   * Where the order goes. When given, it must be inside a delivery zone of the
   * country, and that zone's delivery fee applies.
   */
  location: coordinatesSchema.optional(),
  /** A discount code. Checked on every quote and again when the order is placed. */
  couponCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{2,23}$/, 'That is not a valid code')
    .optional(),
});

const lineSchema = z.object({
  productId: id,
  sku: z.string(),
  name: z.string(),
  unit: z.string(),
  unitPrice: amount,
  quantity,
  lineTotal: amount,
  /** Tax in this line. Already inside lineTotal when the price includes tax. */
  tax: amount.default(0),
});
const totalsSchema = z.object({
  subtotal: amount,
  /** Taken off the items by a coupon. */
  discount: amount.default(0),
  deliveryFee: amount,
  /** Tax in the total: contained in the prices, or added on top. */
  tax: amount.default(0),
  grandTotal: amount,
});

export const paymentOptionSchema = z.object({
  method: paymentMethodSchema,
  available: z.boolean(),
  /** Why it cannot be chosen, when it cannot. */
  reason: z.string().optional(),
});

export const quoteSchema = z.object({
  countryCode: countryCodeSchema,
  currency: currencyCodeSchema,
  lines: z.array(lineSchema),
  totals: totalsSchema,
  /** How this order can be paid, decided by the market and the total. */
  paymentOptions: z.array(paymentOptionSchema).default([]),
});

export const checkoutRequestSchema = z.strictObject({
  countryCode: countryCodeSchema,
  areaCode: z.string().min(1).max(40),
  items: cartSchema,
  recipient: z.strictObject({
    name: z.string().trim().min(1).max(100),
    phone: phoneSchema,
    instructions: z.string().trim().max(300).optional(),
  }),
  addressLine: z.string().trim().min(3).max(200),
  /** See `quoteRequestSchema`. */
  location: coordinatesSchema.optional(),
  /** See `quoteRequestSchema`. */
  couponCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{2,23}$/, 'That is not a valid code')
    .optional(),
  paymentMethod: paymentMethodSchema,
  /** The delivery slot, for a location inside a zone. */
  slot: slotChoiceSchema.optional(),
  /** The language messages about this order are written in. */
  locale: z.enum(['en', 'ar']).optional(),
  /** The total the buyer saw. The order is refused if it has changed. */
  expectedTotal: amount,
  /** Repeating a request with the same key returns the same order. */
  idempotencyKey: z.string().min(8).max(80),
});

export const orderSchema = z.object({
  id,
  orderNumber: z.string(),
  countryCode: countryCodeSchema,
  currency: currencyCodeSchema,
  timeZone: z.string(),
  status: orderStatusSchema,
  paymentMethod: paymentMethodSchema,
  paymentStatus: paymentStatusSchema,
  refundStatus: refundStatusSchema.default('none'),
  /** Money taken back so far, in minor units. */
  refundedAmount: amount.default(0),
  slot: z
    .object({
      date: z.string(),
      label: z.string(),
      start: z.string(),
      end: z.string(),
      startsAt: z.iso.datetime(),
    })
    .optional(),
  recipient: z.object({
    name: z.string(),
    phone: z.string(),
    instructions: z.string().optional(),
  }),
  address: z.object({ line: z.string(), areaName: z.string() }),
  lines: z.array(lineSchema),
  totals: totalsSchema,
  couponCode: z.string().optional(),
  history: z.array(
    z.object({
      status: orderStatusSchema,
      at: z.iso.datetime(),
      note: z.string().optional(),
    }),
  ),
  driver: z.object({ id, name: z.string() }).optional(),
  /** How the delivery stands. Present once a driver is involved. */
  delivery: z
    .object({
      stage: z.enum(['assigned', 'accepted', 'picked_up']).optional(),
      failedAttempts: z.int().default(0),
      failure: z
        .object({
          code: z.string(),
          note: z.string().optional(),
          at: z.iso.datetime(),
        })
        .optional(),
      fallback: z
        .object({
          status: z.enum(['requested', 'approved', 'declined']),
          reason: z.string(),
          note: z.string().optional(),
        })
        .optional(),
      returnStatus: z.enum(['pending', 'done']).optional(),
      cashStatus: z
        .enum(['with_driver', 'handed_over', 'reconciled', 'flagged'])
        .optional(),
      lastLocation: z
        .object({ lat: z.number(), lng: z.number(), at: z.iso.datetime() })
        .optional(),
    })
    .optional(),
  createdAt: z.iso.datetime(),
});
export const orderListSchema = z.object({ orders: z.array(orderSchema) });
/** What the buyer sees: includes the code to give the driver. */
export const buyerPaymentSchema = z.object({
  id,
  method: paymentMethodSchema,
  status: z.enum([
    'pending',
    'under_review',
    'succeeded',
    'failed',
    'cancelled',
  ]),
  amount,
  /** Where to pay by card, while it is waiting. */
  checkoutUrl: z.string().optional(),
  /** Pay before this time or the order is cancelled. */
  dueAt: z.iso.datetime().optional(),
  /** For a bank transfer: where to send it and what to write on it. */
  bank: z.object({ details: z.string(), reference: z.string() }).optional(),
  /** True once a proof of transfer was uploaded. */
  proofUploaded: z.boolean().default(false),
  failureReason: z.string().optional(),
});
export const buyerOrderSchema = orderSchema.extend({
  deliveryCode: z.string(),
  payment: buyerPaymentSchema.optional(),
  /** Replacements the warehouse proposes for items it could not find. */
  substitutions: z.array(buyerSubstitutionSchema).default([]),
});
export const buyerOrderListSchema = z.object({
  orders: z.array(buyerOrderSchema),
});

export const advanceRequestSchema = z.strictObject({
  to: z.enum(['picking', 'packed', 'ready_for_dispatch', 'cancelled']),
});
export const assignRequestSchema = z.strictObject({ driverId: id });

export const driverSchema = z.object({
  id,
  name: z.string(),
  countryCode: countryCodeSchema,
});
export const driverListSchema = z.object({ drivers: z.array(driverSchema) });

/** A phone's own ID for something it asked for; the same one is never done twice. */
export const clientIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/, 'Not a valid request ID');

export const FAILURE_CODES = [
  'no_one_home',
  'wrong_address',
  'refused',
  'cannot_pay',
  'unreachable',
  'access_problem',
  'other',
] as const;
export const failureCodeSchema = z.enum(FAILURE_CODES);

export const completeDeliveryRequestSchema = z.strictObject({
  /** The recipient's six digits. Not needed once a manager has allowed a fallback. */
  code: z
    .string()
    .regex(/^\d{6}$/, 'Enter the 6-digit code')
    .optional(),
  /** Required for cash on delivery: the amount received. */
  cashCollected: amount.optional(),
  /** A photo of the parcel at the door, uploaded before with this ID. */
  photoId: clientIdSchema.optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  clientId: clientIdSchema.optional(),
});
export const failDeliveryRequestSchema = z.strictObject({
  code: failureCodeSchema.optional(),
  reason: z.string().trim().min(3).max(200),
  clientId: clientIdSchema.optional(),
});

export const stockItemSchema = z.object({
  /** ID of this product's settings in one market. */
  id,
  productId: id,
  nameAr: z.string(),
  category: z.string(),
  unit: z.string(),
  imagePath: z.string().optional(),
  description: z.string().optional(),
  descriptionAr: z.string().optional(),
  brandId: id.optional(),
  taxCategoryId: id.optional(),
  isPerishable: z.boolean().optional(),
  isVariableWeight: z.boolean().optional(),
  barcode: z.string().optional(),
  unitWeightGrams: z.int().optional(),
  variantGroup: z.string().optional(),
  variantLabel: z.string().optional(),
  countryCode: countryCodeSchema,
  currency: currencyCodeSchema,
  sku: z.string(),
  name: z.string(),
  price: amount,
  isAvailable: z.boolean(),
  available: z.int(),
  reserved: z.int(),
});
export const stockListSchema = z.object({ items: z.array(stockItemSchema) });
export const stockUpdateRequestSchema = z
  .strictObject({
    price: amount.min(1).optional(),
    isAvailable: z.boolean().optional(),
    stockChange: z.int().min(-100_000).max(100_000).optional(),
    /** An alert is raised when free stock falls to this many or fewer. */
    lowStockLevel: z.int().min(0).max(100_000).optional(),
    reason: z.string().trim().min(3).max(200).optional(),
  })
  .refine((v) => !v.stockChange || v.reason, {
    message: 'Give a reason for changing stock',
    path: ['reason'],
  });

export type OrderStatus = z.infer<typeof orderStatusSchema>;
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;
const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z0-9][A-Z0-9-]{1,39}$/,
    'Use capital letters, numbers and dashes, such as RICE-5KG',
  );
const nameSchema = z.string().trim().min(1).max(80);

/** How one country will sell a new product. */
export const marketOfferSchema = z.strictObject({
  countryCode: countryCodeSchema,
  price: amount.min(1),
  /** Opening stock, in units. */
  stock: z.int().min(0).max(100_000),
  isAvailable: z.boolean(),
});

const descriptionSchema = z.string().trim().min(1).max(1000);
const variantSchema = z.string().trim().min(1).max(60);

/** Details a product can have besides its name. */
const productDetails = {
  description: descriptionSchema.optional(),
  descriptionAr: descriptionSchema.optional(),
  brandId: id.optional(),
  taxCategoryId: id.optional(),
  isPerishable: z.boolean().optional(),
  isVariableWeight: z.boolean().optional(),
  barcode: z.string().trim().min(4).max(32).optional(),
  unitWeightGrams: z.int().min(1).max(1_000_000).optional(),
  variantGroup: variantSchema.optional(),
  variantLabel: variantSchema.optional(),
};

export const createProductRequestSchema = z.strictObject({
  sku: skuSchema,
  name: nameSchema,
  nameAr: nameSchema,
  /** The name of an active category. */
  category: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(20),
  ...productDetails,
  markets: z
    .array(marketOfferSchema)
    .min(1, 'Choose at least one country')
    .max(2)
    .refine(
      (offers) =>
        new Set(offers.map((o) => o.countryCode)).size === offers.length,
      { message: 'List each country once' },
    ),
});

export const updateProductRequestSchema = z
  .strictObject({
    name: nameSchema.optional(),
    nameAr: nameSchema.optional(),
    category: z.string().trim().min(1).max(80).optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    description: descriptionSchema.nullable().optional(),
    descriptionAr: descriptionSchema.nullable().optional(),
    brandId: id.nullable().optional(),
    taxCategoryId: id.nullable().optional(),
    isPerishable: z.boolean().optional(),
    isVariableWeight: z.boolean().optional(),
    barcode: z.string().trim().min(4).max(32).nullable().optional(),
    unitWeightGrams: z.int().min(1).max(1_000_000).nullable().optional(),
    variantGroup: variantSchema.nullable().optional(),
    variantLabel: variantSchema.nullable().optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, {
    message: 'Change at least one detail',
  });

export type CreateProductRequest = z.infer<typeof createProductRequestSchema>;
export type UpdateProductRequest = z.infer<typeof updateProductRequestSchema>;
export type Area = z.infer<typeof areaSchema>;
export type AreaList = z.infer<typeof areaListSchema>;
export type Product = z.infer<typeof productSchema>;
export type ProductList = z.infer<typeof productListSchema>;
export type BuyerPayment = z.infer<typeof buyerPaymentSchema>;
export type PaymentOption = z.infer<typeof paymentOptionSchema>;
export type RefundStatus = z.infer<typeof refundStatusSchema>;
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;
export type Quote = z.infer<typeof quoteSchema>;
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;
export type Order = z.infer<typeof orderSchema>;
export type OrderList = z.infer<typeof orderListSchema>;
export type BuyerOrder = z.infer<typeof buyerOrderSchema>;
export type BuyerOrderList = z.infer<typeof buyerOrderListSchema>;
export type AdvanceRequest = z.infer<typeof advanceRequestSchema>;
export type AssignRequest = z.infer<typeof assignRequestSchema>;
export type Driver = z.infer<typeof driverSchema>;
export type DriverList = z.infer<typeof driverListSchema>;
export type CompleteDeliveryRequest = z.infer<
  typeof completeDeliveryRequestSchema
>;
export type FailDeliveryRequest = z.infer<typeof failDeliveryRequestSchema>;
export type FailureCode = z.infer<typeof failureCodeSchema>;
export type StockItem = z.infer<typeof stockItemSchema>;
export type StockList = z.infer<typeof stockListSchema>;
export type StockUpdateRequest = z.infer<typeof stockUpdateRequestSchema>;
