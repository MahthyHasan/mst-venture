import { z } from 'zod';
import { countryCodeSchema } from './markets.js';
import { productSchema } from './commerce.js';

// ---- Search ----------------------------------------------------------------

export const SEARCH_SORTS = [
  'relevance',
  'price-asc',
  'price-desc',
  'name',
] as const;
export const MAX_PAGE_SIZE = 48;

/** The query string of a product search. All parts are optional. */
export const searchQuerySchema = z.strictObject({
  /** Words to look for, in either language, in names, descriptions and SKUs. */
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional(),
  brand: z.string().trim().max(80).optional(),
  /** In whole currency units, such as 12.50, as typed by a person. */
  minPrice: z
    .string()
    .regex(/^\d{1,7}(\.\d{1,2})?$/, 'Enter an amount such as 12.50')
    .optional(),
  maxPrice: z
    .string()
    .regex(/^\d{1,7}(\.\d{1,2})?$/, 'Enter an amount such as 12.50')
    .optional(),
  inStock: z.enum(['true', 'false']).optional(),
  sort: z.enum(SEARCH_SORTS).default('relevance'),
  /** Names are sorted in this language; both are always searched. */
  lang: z.enum(['en', 'ar']).default('en'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(12),
});

export const searchResultSchema = z.object({
  products: z.array(productSchema),
  total: z.int().min(0),
  page: z.int().min(1),
  pageSize: z.int().min(1),
});

export type SearchQuery = z.input<typeof searchQuerySchema>;
export type SearchParams = z.output<typeof searchQuerySchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;

// ---- Spreadsheet import ----------------------------------------------------

/** The columns of the import file, in this order. */
export const IMPORT_COLUMNS = [
  'sku',
  'name',
  'name_ar',
  'category',
  'unit',
  'brand',
  'description',
  'description_ar',
  'country',
  'price',
  'stock',
  'available',
] as const;

export const MAX_IMPORT_CHARACTERS = 90_000;

export const importRequestSchema = z.strictObject({
  /** The file's text, as saved from a spreadsheet as CSV. */
  csv: z.string().min(1).max(MAX_IMPORT_CHARACTERS),
  /** False shows what would happen and changes nothing. */
  apply: z.boolean(),
});

export const importRowSchema = z.object({
  /** The line in the file, counting the header as line 1. */
  line: z.int().min(1),
  sku: z.string().optional(),
  country: countryCodeSchema.optional(),
  action: z.enum(['create', 'update', 'unchanged', 'error']),
  messages: z.array(z.string()),
});

export const importReportSchema = z.object({
  applied: z.boolean(),
  summary: z.object({
    create: z.int().min(0),
    update: z.int().min(0),
    unchanged: z.int().min(0),
    error: z.int().min(0),
  }),
  rows: z.array(importRowSchema),
});

export type ImportRequest = z.infer<typeof importRequestSchema>;
export type ImportRow = z.infer<typeof importRowSchema>;
export type ImportReport = z.infer<typeof importReportSchema>;
