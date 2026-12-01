import {
  createProductRequestSchema,
  IMPORT_COLUMNS,
  type CountryCode,
  type ImportReport,
  type ImportRequest,
  type ImportRow,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import { DomainError } from '../errors.js';
import { requireScope } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';
import { parseAmount } from './amount.js';
import type { CatalogService } from './catalog.service.js';
import { parseCsv } from './csv.js';

type ImportModels = Pick<
  Models,
  'Product' | 'MarketProduct' | 'Brand' | 'Category'
>;

const MAX_ROWS = 500;
const REQUIRED = ['sku', 'name', 'name_ar', 'category', 'unit'] as const;
const COUNTRIES: readonly CountryCode[] = ['LK', 'QA'];

/** What the file says about a product's shared details. */
interface Details {
  sku: string;
  name: string;
  nameAr: string;
  category: string;
  unit: string;
  brand?: string;
  description?: string;
  descriptionAr?: string;
}

interface Offer {
  countryCode: CountryCode;
  price: number;
  stock: number;
  isAvailable: boolean;
}

interface Parsed {
  line: number;
  details: Details;
  offer?: Offer;
}

const yes = new Set(['true', 'yes', 'y', '1']);
const no = new Set(['false', 'no', 'n', '0']);

/**
 * Brings products in from a spreadsheet saved as CSV. A preview shows what
 * would happen and changes nothing. Running the same file again changes
 * nothing further: existing products are matched by SKU, and existing
 * offers keep their stock (stock in the file only opens a new offer).
 * Only the group admin can import, because it can change shared details.
 */
export class ImportService {
  constructor(
    private readonly models: ImportModels,
    private readonly catalog: CatalogService,
  ) {}

  async run(principal: Principal, input: ImportRequest): Promise<ImportReport> {
    requireScope(principal.roles, 'catalog.taxonomy.manage');

    const table = parseCsv(input.csv);
    if (table.length === 0) {
      throw new DomainError('INVALID', 'The file is empty.');
    }
    if (table.length - 1 > MAX_ROWS) {
      throw new DomainError(
        'INVALID',
        `Import at most ${MAX_ROWS} rows at a time.`,
      );
    }
    const header = table[0]!.map((h) => h.trim().toLowerCase());
    const unknown = header.filter(
      (h) => !(IMPORT_COLUMNS as readonly string[]).includes(h),
    );
    if (unknown.length > 0) {
      throw new DomainError(
        'INVALID',
        `Unknown column: ${unknown.join(', ')}.`,
      );
    }
    const missing = REQUIRED.filter((c) => !header.includes(c));
    if (missing.length > 0) {
      throw new DomainError(
        'INVALID',
        `Missing column: ${missing.join(', ')}.`,
      );
    }
    if (new Set(header).size !== header.length) {
      throw new DomainError('INVALID', 'A column is listed twice.');
    }

    const organizationId = principal.organizationId;
    const [categories, brands] = await Promise.all([
      this.models.Category.find({ organizationId, isActive: true }).lean(),
      this.models.Brand.find({ organizationId, isActive: true }).lean(),
    ]);
    const categoryNames = new Set(categories.map((c) => c.name));
    const brandByName = new Map(brands.map((b) => [b.name.toLowerCase(), b]));

    // ---- read and check every row
    const rows: ImportRow[] = [];
    const parsed: Parsed[] = [];
    const seen = new Set<string>();
    const first = new Map<string, Details>();

    table.slice(1).forEach((cells, index) => {
      const line = index + 2;
      const value = (column: string) =>
        (cells[header.indexOf(column)] ?? '').trim();
      const messages: string[] = [];

      const details = createProductRequestSchema
        .omit({ markets: true })
        .safeParse({
          sku: value('sku'),
          name: value('name'),
          nameAr: value('name_ar'),
          category: value('category'),
          unit: value('unit'),
          ...(value('description') && { description: value('description') }),
          ...(value('description_ar') && {
            descriptionAr: value('description_ar'),
          }),
        });
      if (!details.success) {
        for (const issue of details.error.issues) {
          messages.push(`${issue.path.join('.') || 'row'}: ${issue.message}`);
        }
      }
      const brand = value('brand');
      if (brand && !brandByName.has(brand.toLowerCase())) {
        messages.push(`brand: "${brand}" is not a brand yet. Add it first.`);
      }
      if (details.success && !categoryNames.has(details.data.category)) {
        messages.push(
          `category: "${details.data.category}" is not a category.`,
        );
      }

      let offer: Offer | undefined;
      const country = value('country').toUpperCase();
      if (country || value('price') || value('stock') || value('available')) {
        if (!COUNTRIES.includes(country as CountryCode)) {
          messages.push('country: use LK or QA.');
        }
        const price = parseAmount(value('price'));
        if (price === undefined || price < 1) {
          messages.push('price: enter an amount such as 1650.00.');
        }
        const stockText = value('stock') || '0';
        if (!/^\d{1,6}$/.test(stockText)) {
          messages.push('stock: enter a whole number.');
        }
        const availableText = value('available').toLowerCase() || 'true';
        if (!yes.has(availableText) && !no.has(availableText)) {
          messages.push('available: use yes or no.');
        }
        if (messages.length === 0 && price !== undefined) {
          offer = {
            countryCode: country as CountryCode,
            price,
            stock: Number(stockText),
            isAvailable: yes.has(availableText),
          };
        }
      }

      if (details.success && messages.length === 0) {
        const data: Details = {
          sku: details.data.sku,
          name: details.data.name,
          nameAr: details.data.nameAr,
          category: details.data.category,
          unit: details.data.unit,
          ...(brand && { brand: brandByName.get(brand.toLowerCase())!.name }),
          ...(details.data.description && {
            description: details.data.description,
          }),
          ...(details.data.descriptionAr && {
            descriptionAr: details.data.descriptionAr,
          }),
        };
        const key = `${data.sku}|${offer?.countryCode ?? ''}`;
        const earlier = first.get(data.sku);
        if (seen.has(key)) {
          messages.push('This SKU and country already appear above.');
        } else if (
          earlier &&
          JSON.stringify(earlier) !== JSON.stringify(data)
        ) {
          messages.push(
            'The product details differ from the first row of this SKU.',
          );
        } else {
          seen.add(key);
          first.set(data.sku, earlier ?? data);
          parsed.push({ line, details: data, offer });
        }
      }

      if (messages.length > 0) {
        rows.push({
          line,
          ...(value('sku') && { sku: value('sku') }),
          ...(COUNTRIES.includes(country as CountryCode) && {
            country: country as CountryCode,
          }),
          action: 'error',
          messages,
        });
      }
    });

    // ---- compare with what exists, and do it
    const bySku = new Map<string, Parsed[]>();
    for (const row of parsed) {
      bySku.set(row.details.sku, [...(bySku.get(row.details.sku) ?? []), row]);
    }
    for (const [sku, group] of bySku) {
      rows.push(
        ...(await this.handle(principal, sku, group, input.apply, brandByName)),
      );
    }

    rows.sort((a, b) => a.line - b.line);
    const count = (action: ImportRow['action']) =>
      rows.filter((r) => r.action === action).length;
    return {
      applied: input.apply,
      summary: {
        create: count('create'),
        update: count('update'),
        unchanged: count('unchanged'),
        error: count('error'),
      },
      rows,
    };
  }

  /** Plans, and if asked carries out, all the rows of one SKU. */
  private async handle(
    principal: Principal,
    sku: string,
    group: Parsed[],
    apply: boolean,
    brands: Map<string, { _id: { toString(): string }; name: string }>,
  ): Promise<ImportRow[]> {
    const details = group[0]!.details;
    const brandId = details.brand
      ? brands.get(details.brand.toLowerCase())!._id.toString()
      : undefined;
    const row = (
      p: Parsed,
      action: ImportRow['action'],
      messages: string[] = [],
    ): ImportRow => ({
      line: p.line,
      sku,
      ...(p.offer && { country: p.offer.countryCode }),
      action,
      messages,
    });

    const existing = await this.models.Product.findOne({
      organizationId: principal.organizationId,
      sku,
    }).lean();

    // A new product.
    if (!existing) {
      const offers = group.flatMap((p) => (p.offer ? [p.offer] : []));
      if (offers.length === 0) {
        return group.map((p) =>
          row(p, 'error', ['A new product needs a country and a price.']),
        );
      }
      if (!apply) return group.map((p) => row(p, 'create'));
      try {
        await this.catalog.createProduct(principal, {
          sku,
          name: details.name,
          nameAr: details.nameAr,
          category: details.category,
          unit: details.unit,
          ...(details.description && { description: details.description }),
          ...(details.descriptionAr && {
            descriptionAr: details.descriptionAr,
          }),
          ...(brandId && { brandId }),
          markets: offers.map((o) => ({
            countryCode: o.countryCode,
            price: o.price,
            stock: o.stock,
            isAvailable: o.isAvailable,
          })),
        });
        return group.map((p) => row(p, 'create'));
      } catch (error) {
        return group.map((p) => row(p, 'error', [reason(error)]));
      }
    }

    // An existing product: shared details first.
    const changes: Record<string, string> = {};
    const same = (a?: string | null, b?: string) => (a ?? '') === (b ?? '');
    if (!same(existing.name, details.name)) changes.name = details.name;
    if (!same(existing.nameAr, details.nameAr)) changes.nameAr = details.nameAr;
    if (!same(existing.category, details.category))
      changes.category = details.category;
    if (!same(existing.unit, details.unit)) changes.unit = details.unit;
    // A blank description in the file leaves the stored one alone.
    if (
      details.description &&
      !same(existing.description, details.description)
    ) {
      changes.description = details.description;
    }
    if (
      details.descriptionAr &&
      !same(existing.descriptionAr, details.descriptionAr)
    ) {
      changes.descriptionAr = details.descriptionAr;
    }
    const brandChanged = brandId && existing.brandId?.toString() !== brandId;
    const detailsChanged =
      Object.keys(changes).length > 0 || Boolean(brandChanged);
    let detailsError: string | undefined;
    if (detailsChanged && apply) {
      try {
        await this.catalog.updateProduct(principal, existing._id.toString(), {
          ...changes,
          ...(brandChanged && { brandId }),
        });
      } catch (error) {
        detailsError = reason(error);
      }
    }

    const out: ImportRow[] = [];
    for (const [index, p] of group.entries()) {
      // The details change is shown on the first row of the SKU.
      const detailRow = index === 0 && detailsChanged;
      if (detailsError && index === 0) {
        out.push(row(p, 'error', [detailsError]));
        continue;
      }
      if (!p.offer) {
        out.push(row(p, detailRow ? 'update' : 'unchanged'));
        continue;
      }
      const offer = await this.models.MarketProduct.findOne({
        productId: existing._id,
        countryCode: p.offer.countryCode,
      }).lean();
      if (!offer) {
        if (apply) {
          try {
            await this.catalog.addMarketOffer(
              principal,
              existing._id.toString(),
              p.offer,
            );
          } catch (error) {
            out.push(row(p, 'error', [reason(error)]));
            continue;
          }
        }
        out.push(row(p, 'create'));
        continue;
      }
      const priceChanged = offer.price !== p.offer.price;
      const availabilityChanged = offer.isAvailable !== p.offer.isAvailable;
      if (priceChanged || availabilityChanged) {
        if (apply) {
          try {
            await this.catalog.updateStock(principal, offer._id.toString(), {
              ...(priceChanged && { price: p.offer.price }),
              ...(availabilityChanged && { isAvailable: p.offer.isAvailable }),
            });
          } catch (error) {
            out.push(row(p, 'error', [reason(error)]));
            continue;
          }
        }
        out.push(
          row(
            p,
            'update',
            p.offer.stock > 0
              ? ['Stock is not changed for an existing offer.']
              : [],
          ),
        );
      } else {
        out.push(row(p, detailRow ? 'update' : 'unchanged'));
      }
    }
    return out;
  }
}

const reason = (error: unknown) =>
  error instanceof DomainError ? error.message : 'This row could not be saved.';
