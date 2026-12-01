import { z } from 'zod';
import { countryCodeSchema, currencyCodeSchema } from './markets.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const amount = z.int().min(0).max(1_000_000_000);

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,39}$/, 'Use 2 to 40 letters, digits or dashes');
const nameSchema = z.string().trim().min(1).max(80);

// ---- Categories and brands -------------------------------------------------

export const categoryInputSchema = z.strictObject({
  slug: slugSchema,
  name: nameSchema,
  nameAr: nameSchema.optional(),
  parentId: id.optional(),
  sortOrder: z.int().min(0).max(10_000).default(0),
  isActive: z.boolean().default(true),
});
export const categoryUpdateSchema = z
  .strictObject({
    name: nameSchema.optional(),
    nameAr: nameSchema.nullable().optional(),
    parentId: id.nullable().optional(),
    sortOrder: z.int().min(0).max(10_000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Change at least one detail',
  });

export const categorySchema = z.object({
  id,
  slug: z.string(),
  name: z.string(),
  nameAr: z.string().optional(),
  parentId: id.optional(),
  sortOrder: z.int(),
  isActive: z.boolean(),
});

export const brandInputSchema = z.strictObject({
  slug: slugSchema,
  name: nameSchema,
  nameAr: nameSchema.optional(),
  isActive: z.boolean().default(true),
});
export const brandUpdateSchema = z
  .strictObject({
    name: nameSchema.optional(),
    nameAr: nameSchema.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Change at least one detail',
  });
export const brandSchema = z.object({
  id,
  slug: z.string(),
  name: z.string(),
  nameAr: z.string().optional(),
  isActive: z.boolean(),
});

// ---- Tax -------------------------------------------------------------------

export const taxCategoryInputSchema = z.strictObject({
  code: slugSchema,
  name: nameSchema,
});
export const taxCategorySchema = z.object({
  id,
  code: z.string(),
  name: z.string(),
});
export const taxRateInputSchema = z.strictObject({
  taxCategoryId: id,
  countryCode: countryCodeSchema,
  /** Basis points: 1500 is 15%. */
  rateBps: z.int().min(0).max(10_000),
  mode: z.enum(['inclusive', 'exclusive']),
});
export const taxRateSchema = taxRateInputSchema.extend({ id });

export const taxonomySchema = z.object({
  categories: z.array(categorySchema),
  brands: z.array(brandSchema),
  taxCategories: z.array(taxCategorySchema),
  taxRates: z.array(taxRateSchema),
});

// ---- Storefront ------------------------------------------------------------

export const shopCategorySchema = categorySchema
  .pick({ id: true, slug: true, name: true, nameAr: true, parentId: true })
  .extend({ productCount: z.int().min(0) });
export const shopCategoryListSchema = z.object({
  categories: z.array(shopCategorySchema),
});

// ---- Prices ----------------------------------------------------------------

export const priceChangeSchema = z.object({
  price: amount,
  previousPrice: amount.optional(),
  currency: currencyCodeSchema,
  reason: z.string().optional(),
  actorName: z.string().optional(),
  at: z.iso.datetime(),
});
export const priceHistorySchema = z.object({
  changes: z.array(priceChangeSchema),
});

// ---- Translations ----------------------------------------------------------

export const LANGUAGES = ['en', 'ar'] as const;
export type Language = (typeof LANGUAGES)[number];

export const missingTranslationSchema = z.object({
  kind: z.enum(['product', 'category', 'brand']),
  id,
  name: z.string(),
  /** The Arabic fields that are empty. */
  missing: z.array(z.enum(['name', 'description'])),
});
export const missingTranslationListSchema = z.object({
  items: z.array(missingTranslationSchema),
});

/**
 * The rule for showing a translated text: the language asked for, or English
 * when that translation has not been written yet.
 */
export function pickText(
  english: string,
  arabic: string | undefined | null,
  language: Language,
): string {
  return language === 'ar' && arabic && arabic.trim() ? arabic : english;
}

export type CategoryInput = z.infer<typeof categoryInputSchema>;
export type CategoryUpdate = z.infer<typeof categoryUpdateSchema>;
export type Category = z.infer<typeof categorySchema>;
export type BrandInput = z.infer<typeof brandInputSchema>;
export type BrandUpdate = z.infer<typeof brandUpdateSchema>;
export type Brand = z.infer<typeof brandSchema>;
export type TaxCategoryInput = z.infer<typeof taxCategoryInputSchema>;
export type TaxCategory = z.infer<typeof taxCategorySchema>;
export type TaxRateInput = z.infer<typeof taxRateInputSchema>;
export type TaxRate = z.infer<typeof taxRateSchema>;
export type Taxonomy = z.infer<typeof taxonomySchema>;
export type ShopCategory = z.infer<typeof shopCategorySchema>;
export type ShopCategoryList = z.infer<typeof shopCategoryListSchema>;
export type PriceChange = z.infer<typeof priceChangeSchema>;
export type PriceHistory = z.infer<typeof priceHistorySchema>;
export type MissingTranslation = z.infer<typeof missingTranslationSchema>;
export type MissingTranslationList = z.infer<
  typeof missingTranslationListSchema
>;
