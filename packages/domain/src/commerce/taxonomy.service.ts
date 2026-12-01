import type {
  Brand,
  BrandInput,
  BrandUpdate,
  Category,
  CategoryInput,
  MissingTranslation,
  MissingTranslationList,
  CategoryUpdate,
  CountryCode,
  ShopCategoryList,
  TaxCategory,
  TaxCategoryInput,
  TaxRate,
  TaxRateInput,
  Taxonomy,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Connection } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import {
  countriesFor,
  isSuperAdmin,
  requireScope,
} from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';
import { inTransaction } from '../transaction.js';

type TaxonomyModels = Pick<
  Models,
  | 'Category'
  | 'Brand'
  | 'TaxCategory'
  | 'TaxRate'
  | 'Product'
  | 'MarketProduct'
  | 'Market'
>;

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;
const duplicate = (what: string) =>
  new DomainError('CONFLICT', `${what} already exists.`);

interface CategoryRecord {
  _id: { toString(): string };
  slug: string;
  name: string;
  nameAr?: string | null;
  parentId?: { toString(): string } | null;
  sortOrder: number;
  isActive: boolean;
}

const toCategory = (c: CategoryRecord): Category => ({
  id: c._id.toString(),
  slug: c.slug,
  name: c.name,
  nameAr: c.nameAr ?? undefined,
  parentId: c.parentId?.toString(),
  sortOrder: c.sortOrder,
  isActive: c.isActive,
});

/**
 * Categories, brands and tax rules. These are shared by both countries, so only
 * the group admin changes them; everyone who manages products can read them.
 */
export class TaxonomyService {
  constructor(
    private readonly connection: Connection,
    private readonly models: TaxonomyModels,
    private readonly audit?: AuditService,
  ) {}

  /** What the product form and the setup screens need. */
  async taxonomy(principal: Principal): Promise<Taxonomy> {
    requireScope(principal.roles, 'catalog.product.manage');
    const countries = countriesFor(principal.roles, 'catalog.product.manage');
    const [categories, brands, taxCategories, taxRates] = await Promise.all([
      this.models.Category.find({ organizationId: principal.organizationId })
        .sort({ sortOrder: 1, name: 1 })
        .lean(),
      this.models.Brand.find({ organizationId: principal.organizationId })
        .sort({ name: 1 })
        .lean(),
      this.models.TaxCategory.find({
        organizationId: principal.organizationId,
      })
        .sort({ name: 1 })
        .lean(),
      this.models.TaxRate.find({
        organizationId: principal.organizationId,
        countryCode: { $in: countries },
      }).lean(),
    ]);
    return {
      categories: categories.map(toCategory),
      brands: brands.map((b) => ({
        id: b._id.toString(),
        slug: b.slug,
        name: b.name,
        nameAr: b.nameAr ?? undefined,
        isActive: b.isActive,
      })),
      taxCategories: taxCategories.map((t) => ({
        id: t._id.toString(),
        code: t.code,
        name: t.name,
      })),
      taxRates: taxRates.map((r) => ({
        id: r._id.toString(),
        taxCategoryId: r.taxCategoryId.toString(),
        countryCode: r.countryCode as CountryCode,
        rateBps: r.rateBps,
        mode: r.mode,
      })),
    };
  }

  /** Active categories that have something to buy in this country. */
  async shopCategories(countryCode: CountryCode): Promise<ShopCategoryList> {
    const market = await this.models.Market.findOne({
      countryCode,
      isEnabled: true,
    }).lean();
    if (!market)
      throw new DomainError('NOT_FOUND', 'This market is not open yet.');

    const [categories, listed] = await Promise.all([
      this.models.Category.find({
        organizationId: market.organizationId,
        isActive: true,
      })
        .sort({ sortOrder: 1, name: 1 })
        .lean(),
      this.models.MarketProduct.find({ countryCode, isAvailable: true })
        .select('productId')
        .lean(),
    ]);
    const products = await this.models.Product.find({
      _id: { $in: listed.map((l) => l.productId) },
    })
      .select('category')
      .lean();
    const counts = new Map<string, number>();
    for (const p of products) {
      counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    }
    return {
      categories: categories.map((c) => ({
        id: c._id.toString(),
        slug: c.slug,
        name: c.name,
        nameAr: c.nameAr ?? undefined,
        parentId: c.parentId?.toString(),
        productCount: counts.get(c.name) ?? 0,
      })),
    };
  }

  /**
   * What still needs an Arabic text: a description that has no Arabic version,
   * and categories and brands without an Arabic name. Until it is written,
   * shoppers see the English text (`pickText`).
   */
  async missingTranslations(
    principal: Principal,
  ): Promise<MissingTranslationList> {
    const scope = requireScope(principal.roles, 'catalog.product.manage');
    const group = isSuperAdmin(principal.roles);
    const organizationId = principal.organizationId;

    // A country admin works on the products their country sells.
    let productFilter: Record<string, unknown> = { organizationId };
    if (!group) {
      const sold = await this.models.MarketProduct.find({
        countryCode: { $in: scope },
      })
        .select('productId')
        .lean();
      productFilter = {
        organizationId,
        _id: { $in: sold.map((s) => s.productId) },
      };
    }
    const [products, categories, brands] = await Promise.all([
      this.models.Product.find(productFilter).sort({ name: 1 }).lean(),
      this.models.Category.find({ organizationId, isActive: true })
        .sort({ name: 1 })
        .lean(),
      this.models.Brand.find({ organizationId, isActive: true })
        .sort({ name: 1 })
        .lean(),
    ]);
    const blank = (text?: string | null) => !text || !text.trim();

    const items: MissingTranslation[] = [];
    for (const p of products) {
      const missing: MissingTranslation['missing'] = [];
      if (blank(p.nameAr)) missing.push('name');
      if (!blank(p.description) && blank(p.descriptionAr)) {
        missing.push('description');
      }
      if (missing.length > 0) {
        items.push({
          kind: 'product',
          id: p._id.toString(),
          name: p.name,
          missing,
        });
      }
    }
    for (const [kind, list] of [
      ['category', categories],
      ['brand', brands],
    ] as const) {
      for (const x of list) {
        if (blank(x.nameAr)) {
          items.push({
            kind,
            id: x._id.toString(),
            name: x.name,
            missing: ['name'],
          });
        }
      }
    }
    return { items };
  }

  // ---- Categories ----

  async createCategory(
    principal: Principal,
    input: CategoryInput,
  ): Promise<Category> {
    this.assertGroupAdmin(principal);
    if (input.parentId) await this.assertParent(principal, input.parentId);
    try {
      return await inTransaction(this.connection, async (session) => {
        const [created] = await this.models.Category.create(
          [
            {
              organizationId: principal.organizationId,
              slug: input.slug,
              name: input.name,
              ...(input.nameAr && { nameAr: input.nameAr }),
              ...(input.parentId && { parentId: input.parentId }),
              sortOrder: input.sortOrder,
              isActive: input.isActive,
            },
          ],
          { session },
        );
        await this.record(
          principal,
          'category.created',
          'category',
          created!._id,
          `Category ${input.name} added`,
          session,
          undefined,
          {
            name: input.name,
          },
        );
        return toCategory(created!.toObject());
      });
    } catch (error) {
      if (isDuplicateKey(error))
        throw duplicate('A category with this name or code');
      throw error;
    }
  }

  async updateCategory(
    principal: Principal,
    id: string,
    changes: CategoryUpdate,
  ): Promise<Category> {
    this.assertGroupAdmin(principal);
    if (changes.parentId) {
      if (changes.parentId === id) {
        throw new DomainError(
          'INVALID',
          'A category cannot sit inside itself.',
        );
      }
      await this.assertParent(principal, changes.parentId, id);
    }
    const { nameAr, parentId, ...rest } = changes;
    const set = {
      ...rest,
      ...(nameAr ? { nameAr } : {}),
      ...(parentId ? { parentId } : {}),
    };
    const unset = {
      ...(nameAr === null ? { nameAr: '' } : {}),
      ...(parentId === null ? { parentId: '' } : {}),
    };

    try {
      return await inTransaction(this.connection, async (session) => {
        const before = await this.models.Category.findOneAndUpdate(
          { _id: id, organizationId: principal.organizationId },
          {
            ...(Object.keys(set).length > 0 && { $set: set }),
            ...(Object.keys(unset).length > 0 && { $unset: unset }),
          },
          { session, returnDocument: 'before' },
        ).lean();
        if (!before) throw new DomainError('NOT_FOUND', 'Category not found.');
        // Products carry the category's name, so a rename follows them.
        if (changes.name && changes.name !== before.name) {
          await this.models.Product.updateMany(
            { organizationId: principal.organizationId, category: before.name },
            { $set: { category: changes.name } },
            { session },
          );
        }
        await this.record(
          principal,
          'category.updated',
          'category',
          before._id,
          `Category ${before.name} changed`,
          session,
          Object.fromEntries(
            Object.keys(changes).map((k) => [k, (before as never)[k] ?? null]),
          ),
          changes as never,
        );
        const after = await this.models.Category.findById(id)
          .session(session)
          .lean();
        return toCategory(after!);
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw duplicate('A category with this name');
      throw error;
    }
  }

  // ---- Brands ----

  async createBrand(principal: Principal, input: BrandInput): Promise<Brand> {
    this.assertGroupAdmin(principal);
    try {
      return await inTransaction(this.connection, async (session) => {
        const [created] = await this.models.Brand.create(
          [
            {
              organizationId: principal.organizationId,
              slug: input.slug,
              name: input.name,
              ...(input.nameAr && { nameAr: input.nameAr }),
              isActive: input.isActive,
            },
          ],
          { session },
        );
        await this.record(
          principal,
          'brand.created',
          'brand',
          created!._id,
          `Brand ${input.name} added`,
          session,
          undefined,
          { name: input.name },
        );
        const b = created!.toObject();
        return {
          id: b._id.toString(),
          slug: b.slug,
          name: b.name,
          nameAr: b.nameAr ?? undefined,
          isActive: b.isActive,
        };
      });
    } catch (error) {
      if (isDuplicateKey(error))
        throw duplicate('A brand with this name or code');
      throw error;
    }
  }

  async updateBrand(
    principal: Principal,
    id: string,
    changes: BrandUpdate,
  ): Promise<Brand> {
    this.assertGroupAdmin(principal);
    const { nameAr, ...rest } = changes;
    const set = { ...rest, ...(nameAr ? { nameAr } : {}) };
    const unset = nameAr === null ? { nameAr: '' } : {};
    try {
      return await inTransaction(this.connection, async (session) => {
        const before = await this.models.Brand.findOneAndUpdate(
          { _id: id, organizationId: principal.organizationId },
          {
            ...(Object.keys(set).length > 0 && { $set: set }),
            ...(Object.keys(unset).length > 0 && { $unset: unset }),
          },
          { session, returnDocument: 'before' },
        ).lean();
        if (!before) throw new DomainError('NOT_FOUND', 'Brand not found.');
        await this.record(
          principal,
          'brand.updated',
          'brand',
          before._id,
          `Brand ${before.name} changed`,
          session,
          Object.fromEntries(
            Object.keys(changes).map((k) => [k, (before as never)[k] ?? null]),
          ),
          changes as never,
        );
        const b = (await this.models.Brand.findById(id)
          .session(session)
          .lean())!;
        return {
          id: b._id.toString(),
          slug: b.slug,
          name: b.name,
          nameAr: b.nameAr ?? undefined,
          isActive: b.isActive,
        };
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw duplicate('A brand with this name');
      throw error;
    }
  }

  // ---- Tax ----

  async createTaxCategory(
    principal: Principal,
    input: TaxCategoryInput,
  ): Promise<TaxCategory> {
    this.assertGroupAdmin(principal);
    try {
      return await inTransaction(this.connection, async (session) => {
        const [created] = await this.models.TaxCategory.create(
          [
            {
              organizationId: principal.organizationId,
              code: input.code,
              name: input.name,
            },
          ],
          { session },
        );
        await this.record(
          principal,
          'tax.category_created',
          'taxCategory',
          created!._id,
          `Tax category ${input.name} added`,
          session,
          undefined,
          { name: input.name },
        );
        return {
          id: created!._id.toString(),
          code: input.code,
          name: input.name,
        };
      });
    } catch (error) {
      if (isDuplicateKey(error))
        throw duplicate('A tax category with this code');
      throw error;
    }
  }

  /** Sets the tax of one category in one country, and records the old rate. */
  async setTaxRate(
    principal: Principal,
    input: TaxRateInput,
  ): Promise<TaxRate> {
    this.assertGroupAdmin(principal);
    const category = await this.models.TaxCategory.findOne({
      _id: input.taxCategoryId,
      organizationId: principal.organizationId,
    }).lean();
    if (!category)
      throw new DomainError('INVALID', 'Choose a tax category from the list.');

    return inTransaction(this.connection, async (session) => {
      const before = await this.models.TaxRate.findOneAndUpdate(
        {
          organizationId: principal.organizationId,
          countryCode: input.countryCode,
          taxCategoryId: input.taxCategoryId,
        },
        { $set: { rateBps: input.rateBps, mode: input.mode } },
        {
          session,
          upsert: true,
          returnDocument: 'before',
          setDefaultsOnInsert: true,
        },
      ).lean();
      const saved = await this.models.TaxRate.findOne({
        organizationId: principal.organizationId,
        countryCode: input.countryCode,
        taxCategoryId: input.taxCategoryId,
      })
        .session(session)
        .lean();
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: input.countryCode,
          actorUserId: principal.userId,
          action: 'tax.rate_set',
          targetType: 'taxRate',
          targetId: saved!._id.toString(),
          summary: `Tax of ${category.name} in ${input.countryCode} set to ${input.rateBps / 100}% (${input.mode})`,
          ...(before && {
            before: { rateBps: before.rateBps, mode: before.mode },
          }),
          after: { rateBps: input.rateBps, mode: input.mode },
        },
        session,
      );
      return { ...input, id: saved!._id.toString() };
    });
  }

  // ---- helpers ----

  private assertGroupAdmin(principal: Principal) {
    // Shared by both countries, so only the group admin decides.
    requireScope(principal.roles, 'catalog.taxonomy.manage');
  }

  /** A parent must be a top-level category: the tree is two levels deep. */
  private async assertParent(
    principal: Principal,
    parentId: string,
    selfId?: string,
  ) {
    const parent = await this.models.Category.findOne({
      _id: parentId,
      organizationId: principal.organizationId,
    }).lean();
    if (!parent)
      throw new DomainError(
        'INVALID',
        'Choose a parent category from the list.',
      );
    if (parent.parentId) {
      throw new DomainError(
        'INVALID',
        'Categories can be nested one level deep only.',
      );
    }
    if (selfId && (await this.models.Category.exists({ parentId: selfId }))) {
      throw new DomainError(
        'INVALID',
        'A category that has sub-categories cannot move inside another.',
      );
    }
  }

  private async record(
    principal: Principal,
    action: string,
    targetType: string,
    targetId: { toString(): string },
    summary: string,
    session: import('mongoose').ClientSession,
    before?: Record<string, unknown>,
    after?: Record<string, unknown>,
  ) {
    await this.audit?.record(
      {
        organizationId: principal.organizationId,
        actorUserId: principal.userId,
        action,
        targetType,
        targetId: targetId.toString(),
        summary,
        ...(before && { before }),
        ...(after && { after }),
      },
      session,
    );
  }
}
