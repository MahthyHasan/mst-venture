import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { findZone, deliveryFeeOf } from '../geo/zone.service.js';
import { StockService } from '../inventory/stock.service.js';
import { calculateOrder } from '../pricing/pricing.js';
import { CouponService } from '../storefront/coupon.service.js';
import { parseAmount } from './amount.js';
import {
  pickText,
  type AreaList,
  CreateProductRequest,
  UpdateProductRequest,
  CountryCode,
  CurrencyCode,
  type PriceHistory,
  type ProductList,
  Quote,
  QuoteRequest,
  SearchParams,
  SearchResult,
  StockItem,
  StockList,
  StockUpdateRequest,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Connection, Types } from 'mongoose';
import { DomainError } from '../errors.js';
import { inTransaction } from '../transaction.js';
import { isSuperAdmin, requireScope } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';
import type { AuditService } from '../audit/audit.service.js';

type CatalogModels = Pick<
  Models,
  | 'Market'
  | 'DeliveryArea'
  | 'Product'
  | 'MarketProduct'
  | 'StockMovement'
  | 'Category'
  | 'Brand'
  | 'TaxCategory'
  | 'TaxRate'
  | 'PriceChange'
  | 'User'
  | 'Zone'
  | 'StockBatch'
  | 'StockHold'
  | 'Warehouse'
  | 'OutboxEvent'
  | 'Coupon'
  | 'CouponUsage'
>;

/** The part of a zone that pricing needs. */
interface ZoneHit {
  _id: { toString(): string };
  name: string;
  warehouseId?: { toString(): string } | null;
  feeRule: { baseFee: number; freeOverSubtotal?: number | null };
}

/** The optional details a product can carry, read from stored data. */
interface ProductDetails {
  description?: string | null;
  descriptionAr?: string | null;
  brandId?: { toString(): string } | null;
  taxCategoryId?: { toString(): string } | null;
  isPerishable?: boolean | null;
  isVariableWeight?: boolean | null;
  barcode?: string | null;
  unitWeightGrams?: number | null;
  variantGroup?: string | null;
  variantLabel?: string | null;
}

/** Only the details that are set, so absent ones stay absent in responses. */
const detailsOf = (product: ProductDetails) => ({
  ...(product.description && { description: product.description }),
  ...(product.descriptionAr && { descriptionAr: product.descriptionAr }),
  ...(product.isPerishable != null && { isPerishable: product.isPerishable }),
  ...(product.isVariableWeight != null && {
    isVariableWeight: product.isVariableWeight,
  }),
  ...(product.barcode && { barcode: product.barcode }),
  ...(product.unitWeightGrams && { unitWeightGrams: product.unitWeightGrams }),
  ...(product.variantGroup && { variantGroup: product.variantGroup }),
  ...(product.variantLabel && { variantLabel: product.variantLabel }),
});

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

/** Where the API serves a stored photo from. */
export const imagePath = (key: string | null | undefined) =>
  key ? `/api/v1/media/${key}` : undefined;

export class CatalogService {
  private readonly ledger: StockService;

  constructor(
    private readonly connection: Connection,
    private readonly models: CatalogModels,
    private readonly audit?: AuditService,
  ) {
    this.ledger = new StockService(connection, models);
    this.coupons = new CouponService(connection, models, audit);
  }

  /** Discount codes: found when quoting, taken when the order is placed. */
  readonly coupons: CouponService;

  /** A market that takes orders. The destination decides which one is used. */
  async openMarket(countryCode: CountryCode) {
    const market = await this.models.Market.findOne({
      countryCode,
      isEnabled: true,
    }).lean();
    if (!market) {
      throw new DomainError('NOT_FOUND', 'This market is not open yet.');
    }
    return market;
  }

  async areas(countryCode: CountryCode): Promise<AreaList> {
    await this.openMarket(countryCode);
    const areas = await this.models.DeliveryArea.find({ countryCode })
      .sort({ name: 1 })
      .lean();
    return {
      areas: areas.map(({ code, name, deliveryFee }) => ({
        code,
        name,
        deliveryFee,
      })),
    };
  }

  async products(countryCode: CountryCode): Promise<ProductList> {
    const market = await this.openMarket(countryCode);
    const listed = await this.models.MarketProduct.find({
      countryCode,
      isAvailable: true,
    }).lean();
    const products = await this.productsById(listed.map((i) => i.productId));
    const brands = await this.brandNames(products.values());

    return {
      products: listed
        .flatMap((item) => {
          const product = products.get(item.productId.toString());
          return product
            ? [this.shopProduct(product, item, market.currency, brands)]
            : [];
        })
        .sort(
          (a, b) =>
            a.category.localeCompare(b.category) ||
            a.name.localeCompare(b.name),
        ),
    };
  }

  /** A product as a shopper sees it in one market. */
  private shopProduct(
    product: {
      _id: { toString(): string };
      sku: string;
      name: string;
      nameAr: string;
      category: string;
      unit: string;
      imageKey?: string | null;
      brandId?: { toString(): string } | null;
    } & ProductDetails,
    item: { price: number; available: number },
    currency: string,
    brands: Map<string, string>,
  ) {
    const brand = product.brandId
      ? brands.get(product.brandId.toString())
      : undefined;
    return {
      id: product._id.toString(),
      sku: product.sku,
      name: product.name,
      nameAr: product.nameAr,
      category: product.category,
      unit: product.unit,
      imagePath: imagePath(product.imageKey),
      price: item.price,
      currency: currency as CurrencyCode,
      inStock: item.available,
      ...(brand && { brand }),
      ...detailsOf(product),
    };
  }

  /**
   * Searches one market's products: by words in either language (names,
   * descriptions, SKUs and brands), category, brand, price and stock. Only
   * products this market sells are ever returned.
   */
  async search(
    countryCode: CountryCode,
    params: SearchParams,
  ): Promise<SearchResult> {
    const market = await this.openMarket(countryCode);
    const organizationId = market.organizationId;
    const words = (params.q ?? '').split(/\s+/).filter(Boolean).slice(0, 6);
    const patterns = words.map(
      (w) => new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    );

    // A word can also name a brand.
    const brandHits = patterns.length
      ? await this.models.Brand.find({
          organizationId,
          $or: patterns.flatMap((re) => [{ name: re }, { nameAr: re }]),
        })
          .select('name nameAr')
          .lean()
      : [];
    const brandIds = (re: RegExp) =>
      brandHits
        .filter(
          (b) => re.test(b.name) || (b.nameAr ? re.test(b.nameAr) : false),
        )
        .map((b) => b._id);

    const filter: Record<string, unknown> = { organizationId };
    if (params.category) filter.category = params.category;
    if (params.brand) {
      const wanted = await this.models.Brand.find({
        organizationId,
        name: new RegExp(
          `^${params.brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
          'i',
        ),
      })
        .select('_id')
        .lean();
      filter.brandId = { $in: wanted.map((b) => b._id) };
    }
    if (patterns.length) {
      filter.$and = patterns.map((re) => ({
        $or: [
          { name: re },
          { nameAr: re },
          { sku: re },
          { description: re },
          { descriptionAr: re },
          { brandId: { $in: brandIds(re) } },
        ],
      }));
    }
    const matching = await this.models.Product.find(filter).lean();

    const min = params.minPrice ? parseAmount(params.minPrice) : undefined;
    const max = params.maxPrice ? parseAmount(params.maxPrice) : undefined;
    const listed = await this.models.MarketProduct.find({
      countryCode,
      isAvailable: true,
      productId: { $in: matching.map((p) => p._id) },
      ...((min !== undefined || max !== undefined) && {
        price: {
          ...(min !== undefined && { $gte: min }),
          ...(max !== undefined && { $lte: max }),
        },
      }),
      ...(params.inStock === 'true' && { available: { $gt: 0 } }),
    }).lean();

    const byId = new Map(matching.map((p) => [p._id.toString(), p]));
    const brands = await this.brandNames(matching);
    const found = listed.flatMap((item) => {
      const product = byId.get(item.productId.toString());
      return product
        ? [this.shopProduct(product, item, market.currency, brands)]
        : [];
    });

    const name = (p: { name: string; nameAr: string }) =>
      pickText(p.name, p.nameAr, params.lang);
    const first = words[0]?.toLowerCase();
    const rank = (p: { name: string; nameAr: string }) =>
      first
        ? Number(name(p).toLowerCase().startsWith(first)) * 2 +
          Number(name(p).toLowerCase().includes(first))
        : 0;
    found.sort((a, b) => {
      if (params.sort === 'price-asc')
        return a.price - b.price || a.id.localeCompare(b.id);
      if (params.sort === 'price-desc')
        return b.price - a.price || a.id.localeCompare(b.id);
      const byName = name(a).localeCompare(name(b), params.lang);
      return params.sort === 'name' ? byName : rank(b) - rank(a) || byName;
    });

    const start = (params.page - 1) * params.pageSize;
    return {
      products: found.slice(start, start + params.pageSize),
      total: found.length,
      page: params.page,
      pageSize: params.pageSize,
    };
  }

  /**
   * Prices a cart from the database. Nothing about money is taken from the
   * client, and products outside the destination market are refused.
   */
  async price(
    countryCode: CountryCode,
    input: QuoteRequest,
    buyerUserId?: string,
  ) {
    const market = await this.openMarket(countryCode);
    const area = await this.models.DeliveryArea.findOne({
      countryCode,
      code: String(input.areaCode),
    }).lean();
    if (!area) {
      throw new DomainError('INVALID', 'We do not deliver to this area.');
    }

    const listed = await this.models.MarketProduct.find({
      countryCode,
      isAvailable: true,
      productId: { $in: input.items.map((i) => i.productId) },
    }).lean();
    const products = await this.productsById(listed.map((i) => i.productId));
    const rates = await this.models.TaxRate.find({
      organizationId: market.organizationId,
      countryCode,
      taxCategoryId: {
        $in: [...products.values()].flatMap((p) =>
          p.taxCategoryId ? [p.taxCategoryId] : [],
        ),
      },
    }).lean();

    const lines = input.items.map((item) => {
      const setting = listed.find(
        (s) => s.productId.toString() === item.productId,
      );
      const product = products.get(item.productId);
      if (!setting || !product) {
        throw new DomainError(
          'INVALID',
          'A product in the cart is not sold at this destination.',
        );
      }
      if (setting.available < item.quantity) {
        throw new DomainError(
          'CONFLICT',
          `Only ${setting.available} of ${product.name} left.`,
        );
      }
      return {
        productId: item.productId,
        marketProductId: setting._id.toString(),
        sku: product.sku,
        name: product.name,
        unit: product.unit,
        unitPrice: setting.price,
        quantity: item.quantity,
        lineTotal: setting.price * item.quantity,
        // No rate for a category in this country means no tax.
        taxRule: rates.find(
          (r) =>
            r.taxCategoryId.toString() === product.taxCategoryId?.toString(),
        ),
      };
    });

    // A location, when given, must be inside a delivery zone of this country,
    // and that zone sets the delivery fee. It is checked again on every quote
    // and order, so a stale or forged location cannot keep an old fee.
    let zone = null as ZoneHit | null;
    if (input.location) {
      zone = (await findZone(
        this.models.Zone as unknown as import('mongoose').Model<object>,
        input.location,
        countryCode,
      ).lean()) as unknown as ZoneHit | null;
      if (!zone) {
        throw new DomainError(
          'INVALID',
          'We do not deliver to this location yet.',
        );
      }
    }
    const itemsTotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
    const deliveryFee = zone
      ? deliveryFeeOf(zone.feeRule, itemsTotal)
      : area.deliveryFee;

    // A code is found first; what it takes off depends on the items.
    const coupon = input.couponCode
      ? await this.coupons.prepare(countryCode, input.couponCode, buyerUserId)
      : undefined;

    // The one calculation of what an order costs.
    const { totals, lineTaxes } = calculateOrder({
      lines: lines.map((line) => ({
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        ...(line.taxRule && {
          tax: { rateBps: line.taxRule.rateBps, mode: line.taxRule.mode },
        }),
      })),
      deliveryFee,
      ...(coupon && { discount: coupon.discountOf(itemsTotal) }),
    });
    return {
      coupon,
      market,
      area,
      zone: zone
        ? {
            id: zone._id.toString(),
            name: zone.name,
            warehouseId: zone.warehouseId?.toString(),
          }
        : undefined,
      lines: lines.map(({ taxRule, ...line }, index) => ({
        ...line,
        tax: lineTaxes[index]!,
        ...(taxRule && {
          taxRateBps: taxRule.rateBps,
          taxMode: taxRule.mode,
        }),
      })),
      totals: {
        subtotal: totals.subtotal,
        discount: totals.discount,
        deliveryFee: totals.deliveryFee,
        tax: totals.tax,
        grandTotal: totals.grandTotal,
      },
    };
  }

  async quote(
    countryCode: CountryCode,
    input: QuoteRequest,
    buyerUserId?: string,
  ): Promise<Quote> {
    const { market, lines, totals } = await this.price(
      countryCode,
      input,
      buyerUserId,
    );
    return {
      countryCode,
      currency: market.currency as CurrencyCode,
      lines: lines.map(
        ({
          marketProductId: _internal,
          taxRateBps: _rate,
          taxMode: _mode,
          ...line
        }) => line,
      ),
      totals,
      // The order service adds how the buyer may pay.
      paymentOptions: [],
    };
  }

  async stock(principal: Principal): Promise<StockList> {
    const scope = scopeFor(principal, 'inventory.stock.read');
    const settings = await new ScopedRepository(this.models.MarketProduct)
      .find(scope)
      .lean();
    return { items: await this.stockItems(settings) };
  }

  async updateStock(
    principal: Principal,
    id: string,
    change: StockUpdateRequest,
  ): Promise<StockItem> {
    const scope = requireScope(principal.roles, 'inventory.stock.manage');
    const {
      price,
      isAvailable,
      stockChange = 0,
      reason,
      lowStockLevel,
    } = change;

    const updated = await inTransaction(this.connection, async (session) => {
      const filter = { _id: id, countryCode: { $in: scope } };
      const sets = {
        ...(price !== undefined && { price }),
        ...(isAvailable !== undefined && { isAvailable }),
        ...(lowStockLevel !== undefined && { lowStockLevel }),
      };
      const before =
        Object.keys(sets).length > 0
          ? await this.models.MarketProduct.findOneAndUpdate(
              filter,
              { $set: sets },
              { session, returnDocument: 'before' },
            ).lean()
          : await this.models.MarketProduct.findOne(filter)
              .session(session)
              .lean();

      if (!before) throw new DomainError('NOT_FOUND', 'Product not found.');

      const record = {
        ...before,
        price: price ?? before.price,
        isAvailable: isAvailable ?? before.isAvailable,
        available: before.available + stockChange,
      };
      const changed = {
        ...(record.price !== before.price && {
          price: [before.price, record.price],
        }),
        ...(record.isAvailable !== before.isAvailable && {
          isAvailable: [before.isAvailable, record.isAvailable],
        }),
        ...(stockChange !== 0 && {
          available: [before.available, record.available],
        }),
        ...(lowStockLevel !== undefined &&
          lowStockLevel !== (before.lowStockLevel ?? null) && {
            lowStockLevel: [before.lowStockLevel ?? null, lowStockLevel],
          }),
      };
      await this.audit?.record(
        {
          organizationId: String(before.organizationId),
          countryCode: before.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'stock.updated',
          targetType: 'marketProduct',
          targetId: id,
          summary: `Changed ${Object.keys(changed).join(', ') || 'nothing'}${reason ? ` (${reason})` : ''}`,
          before: Object.fromEntries(
            Object.entries(changed).map(([k, v]) => [k, v[0]]),
          ),
          after: Object.fromEntries(
            Object.entries(changed).map(([k, v]) => [k, v[1]]),
          ),
        },
        session,
      );

      if (record.price !== before.price) {
        await this.models.PriceChange.create(
          [
            {
              organizationId: record.organizationId,
              countryCode: record.countryCode,
              marketProductId: record._id,
              productId: record.productId,
              price: record.price,
              previousPrice: before.price,
              actorUserId: principal.userId,
              ...(reason && { reason }),
            },
          ],
          { session },
        );
      }

      if (stockChange !== 0) {
        // A gain opens or tops up the default batch; a loss takes the stock
        // that expires first. Both are recorded in the history.
        const warehouse = await this.ledger.defaultWarehouse(
          record.countryCode as CountryCode,
          session,
        );
        await this.ledger.adjust(
          session,
          {
            warehouseId: warehouse._id,
            productId: record.productId,
            quantityChange: stockChange,
          },
          {
            organizationId: record.organizationId,
            countryCode: record.countryCode as CountryCode,
            kind: 'adjustment',
            reason: reason ?? 'adjustment',
            actorUserId: principal.userId,
          },
        );
      }
      return record;
    });

    const [item] = await this.stockItems([updated]);
    return item!;
  }

  /** Adds a new product, with its price and opening stock per country. */
  async createProduct(
    principal: Principal,
    input: CreateProductRequest,
  ): Promise<StockList> {
    const scope = requireScope(principal.roles, 'catalog.product.manage');
    for (const offer of input.markets) {
      if (!scope.includes(offer.countryCode)) {
        throw new DomainError(
          'FORBIDDEN',
          `You cannot sell products in ${offer.countryCode}.`,
        );
      }
    }
    const markets = await this.models.Market.find({
      countryCode: { $in: input.markets.map((m) => m.countryCode) },
    }).lean();
    if (markets.length !== input.markets.length) {
      throw new DomainError('INVALID', 'That country is not set up.');
    }
    const organizationId = markets[0]!.organizationId;
    const refs = await this.resolveReferences(String(organizationId), input);
    this.assertVariant(input.variantGroup, input.variantLabel);

    try {
      const created = await inTransaction(this.connection, async (session) => {
        const [product] = await this.models.Product.create(
          [
            {
              organizationId,
              sku: input.sku,
              name: input.name,
              nameAr: input.nameAr,
              category: input.category,
              unit: input.unit,
              ...refs,
              ...(input.description && { description: input.description }),
              ...(input.descriptionAr && {
                descriptionAr: input.descriptionAr,
              }),
              ...(input.isPerishable !== undefined && {
                isPerishable: input.isPerishable,
              }),
              ...(input.isVariableWeight !== undefined && {
                isVariableWeight: input.isVariableWeight,
              }),
              ...(input.variantGroup && { variantGroup: input.variantGroup }),
              ...(input.variantLabel && { variantLabel: input.variantLabel }),
            },
          ],
          { session },
        );
        const settings = [];
        for (const offer of input.markets) {
          const shared = {
            organizationId,
            countryCode: offer.countryCode,
            productId: product!._id,
          };
          const [setting] = await this.models.MarketProduct.create(
            [
              {
                ...shared,
                price: offer.price,
                isAvailable: offer.isAvailable,
                // The opening stock is received below, so it has a batch.
                available: 0,
                reserved: 0,
              },
            ],
            { session },
          );
          settings.push({ ...setting!.toObject(), available: offer.stock });
          // The first entry of the price history.
          await this.models.PriceChange.create(
            [
              {
                ...shared,
                marketProductId: setting!._id,
                price: offer.price,
                actorUserId: principal.userId,
                reason: 'opening price',
              },
            ],
            { session },
          );
          if (offer.stock > 0) {
            const warehouse = await this.ledger.defaultWarehouse(
              offer.countryCode,
              session,
            );
            await this.ledger.receive(
              session,
              {
                warehouseId: warehouse._id,
                productId: product!._id,
                quantity: offer.stock,
              },
              {
                organizationId,
                countryCode: offer.countryCode,
                kind: 'opening',
                reason: 'opening stock',
                actorUserId: principal.userId,
              },
            );
          }
        }
        await this.audit?.record(
          {
            organizationId: String(organizationId),
            actorUserId: principal.userId,
            action: 'product.created',
            targetType: 'product',
            targetId: String(product!._id),
            summary: `Added ${input.name} (${input.sku}) in ${input.markets.map((m) => m.countryCode).join(', ')}`,
            after: { sku: input.sku, name: input.name },
          },
          session,
        );
        return settings;
      });
      return { items: await this.stockItems(created) };
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'A product with this SKU already exists.',
        );
      }
      throw error;
    }
  }

  /** Starts selling an existing product in one more country. */
  async addMarketOffer(
    principal: Principal,
    productId: string,
    offer: CreateProductRequest['markets'][number],
  ): Promise<StockList> {
    const scope = requireScope(principal.roles, 'catalog.product.manage');
    if (!scope.includes(offer.countryCode)) {
      throw new DomainError(
        'FORBIDDEN',
        `You cannot sell products in ${offer.countryCode}.`,
      );
    }
    const [product, market] = await Promise.all([
      this.models.Product.findById(productId).lean(),
      this.models.Market.findOne({ countryCode: offer.countryCode }).lean(),
    ]);
    if (!product) throw new DomainError('NOT_FOUND', 'Product not found.');
    if (!market)
      throw new DomainError('INVALID', 'That country is not set up.');

    try {
      const setting = await inTransaction(this.connection, async (session) => {
        const shared = {
          organizationId: product.organizationId,
          countryCode: offer.countryCode,
          productId: product._id,
        };
        const [created] = await this.models.MarketProduct.create(
          [
            {
              ...shared,
              price: offer.price,
              isAvailable: offer.isAvailable,
              available: 0,
              reserved: 0,
            },
          ],
          { session },
        );
        await this.models.PriceChange.create(
          [
            {
              ...shared,
              marketProductId: created!._id,
              price: offer.price,
              actorUserId: principal.userId,
              reason: 'opening price',
            },
          ],
          { session },
        );
        if (offer.stock > 0) {
          const warehouse = await this.ledger.defaultWarehouse(
            offer.countryCode,
            session,
          );
          await this.ledger.receive(
            session,
            {
              warehouseId: warehouse._id,
              productId: product._id,
              quantity: offer.stock,
            },
            {
              organizationId: product.organizationId,
              countryCode: offer.countryCode,
              kind: 'opening',
              reason: 'opening stock',
              actorUserId: principal.userId,
            },
          );
        }
        await this.audit?.record(
          {
            organizationId: String(product.organizationId),
            countryCode: offer.countryCode,
            actorUserId: principal.userId,
            action: 'product.market_added',
            targetType: 'product',
            targetId: productId,
            summary: `${product.name} (${product.sku}) is now sold in ${offer.countryCode}`,
            after: { price: offer.price, isAvailable: offer.isAvailable },
          },
          session,
        );
        return { ...created!.toObject(), available: offer.stock };
      });
      return { items: await this.stockItems([setting]) };
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'This product is already sold in that country.',
        );
      }
      throw error;
    }
  }

  /** Shared details are the same in every country, so only the group admin edits them. */
  async updateProduct(
    principal: Principal,
    id: string,
    changes: UpdateProductRequest,
  ): Promise<StockList> {
    if (!isSuperAdmin(principal.roles)) {
      throw new DomainError(
        'FORBIDDEN',
        'Only the group admin can change shared product details.',
      );
    }
    const current = await this.models.Product.findById(id).lean();
    if (!current) throw new DomainError('NOT_FOUND', 'Product not found.');

    const refs = await this.resolveReferences(
      String(current.organizationId),
      changes,
    );
    // A value of null clears the detail.
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) unset[key] = '';
      else set[key] = value;
    }
    Object.assign(set, refs);
    for (const key of ['brandId', 'taxCategoryId'] as const) {
      if (unset[key] !== undefined) unset[key] = '';
    }
    if ('category' in changes && !refs.categoryId) delete set.categoryId;

    const merged = { ...current, ...set } as {
      variantGroup?: string;
      variantLabel?: string;
    };
    for (const key of Object.keys(unset)) {
      delete (merged as Record<string, unknown>)[key];
    }
    this.assertVariant(merged.variantGroup, merged.variantLabel);

    const before = await this.models.Product.findOneAndUpdate(
      { _id: id },
      {
        ...(Object.keys(set).length > 0 && { $set: set }),
        ...(Object.keys(unset).length > 0 && { $unset: unset }),
      },
      { returnDocument: 'before' },
    ).lean();
    if (!before) throw new DomainError('NOT_FOUND', 'Product not found.');

    const keys = Object.keys(changes) as (keyof UpdateProductRequest)[];
    await this.audit?.record({
      organizationId: String(before.organizationId),
      actorUserId: principal.userId,
      action: 'product.updated',
      targetType: 'product',
      targetId: id,
      summary: `Changed ${keys.join(', ')} of ${before.sku}`,
      before: Object.fromEntries(
        keys.map((k) => [k, (before as Record<string, unknown>)[k] ?? null]),
      ),
      after: Object.fromEntries(keys.map((k) => [k, changes[k] ?? null])),
    });
    return this.productItems(principal, id);
  }

  /** Refuses unless this person may manage the product's photo and details. */
  async assertCanManageProduct(
    principal: Principal,
    id: string,
  ): Promise<void> {
    const scope = requireScope(principal.roles, 'catalog.product.manage');
    const product = await this.models.Product.exists({ _id: id });
    const inScope =
      product &&
      (isSuperAdmin(principal.roles) ||
        (await this.models.MarketProduct.exists({
          productId: id,
          countryCode: { $in: scope },
        })));
    if (!inScope) throw new DomainError('NOT_FOUND', 'Product not found.');
  }

  /** Records the new photo and returns the name of the one it replaces. */
  async setProductImage(
    principal: Principal,
    id: string,
    key: string,
  ): Promise<string | undefined> {
    await this.assertCanManageProduct(principal, id);
    const before = await this.models.Product.findOneAndUpdate(
      { _id: id },
      { $set: { imageKey: key } },
      { returnDocument: 'before' },
    ).lean();
    if (!before) throw new DomainError('NOT_FOUND', 'Product not found.');

    await this.audit?.record({
      organizationId: String(before.organizationId),
      actorUserId: principal.userId,
      action: 'product.photo_changed',
      targetType: 'product',
      targetId: id,
      summary: `Changed the photo of ${before.sku}`,
    });
    return before.imageKey ?? undefined;
  }

  /** A product's settings in the countries this person can see. */
  async productItems(principal: Principal, id: string): Promise<StockList> {
    const scope = requireScope(principal.roles, 'inventory.stock.read');
    const settings = await this.models.MarketProduct.find({
      productId: id,
      countryCode: { $in: scope },
    }).lean();
    return { items: await this.stockItems(settings) };
  }

  private async stockItems(
    settings: {
      _id: { toString(): string };
      productId: { toString(): string };
      countryCode: string;
      price: number;
      isAvailable: boolean;
      available: number;
      reserved: number;
    }[],
  ): Promise<StockItem[]> {
    const [products, markets] = await Promise.all([
      this.productsById(settings.map((s) => s.productId.toString())),
      this.models.Market.find().lean(),
    ]);
    return settings
      .map((setting) => {
        const product = products.get(setting.productId.toString())!;
        const market = markets.find(
          (m) => m.countryCode === setting.countryCode,
        )!;
        return {
          id: setting._id.toString(),
          countryCode: setting.countryCode as CountryCode,
          currency: market.currency as CurrencyCode,
          productId: setting.productId.toString(),
          nameAr: product.nameAr,
          category: product.category,
          unit: product.unit,
          imagePath: imagePath(product.imageKey),
          ...detailsOf(product),
          ...(product.brandId && { brandId: product.brandId.toString() }),
          ...(product.taxCategoryId && {
            taxCategoryId: product.taxCategoryId.toString(),
          }),
          sku: product.sku,
          name: product.name,
          price: setting.price,
          isAvailable: setting.isAvailable,
          available: setting.available,
          reserved: setting.reserved,
        };
      })
      .sort(
        (a, b) =>
          a.countryCode.localeCompare(b.countryCode) ||
          a.name.localeCompare(b.name),
      );
  }

  /**
   * Checks the category, brand and tax category a product names, and returns
   * their IDs. A category is named by its name; the others by ID.
   */
  private async resolveReferences(
    organizationId: string,
    input: {
      category?: string;
      brandId?: string | null;
      taxCategoryId?: string | null;
    },
  ) {
    const refs: {
      categoryId?: Types.ObjectId;
      brandId?: string;
      taxCategoryId?: string;
    } = {};
    if (input.category !== undefined) {
      const category = await this.models.Category.findOne({
        organizationId,
        name: input.category,
        isActive: true,
      })
        .select('_id')
        .lean();
      if (!category) {
        throw new DomainError('INVALID', 'Choose a category from the list.');
      }
      refs.categoryId = category._id;
    }
    if (input.brandId) {
      const brand = await this.models.Brand.exists({
        _id: input.brandId,
        organizationId,
        isActive: true,
      });
      if (!brand)
        throw new DomainError('INVALID', 'Choose a brand from the list.');
      refs.brandId = input.brandId;
    }
    if (input.taxCategoryId) {
      const tax = await this.models.TaxCategory.exists({
        _id: input.taxCategoryId,
        organizationId,
      });
      if (!tax) {
        throw new DomainError(
          'INVALID',
          'Choose a tax category from the list.',
        );
      }
      refs.taxCategoryId = input.taxCategoryId;
    }
    return refs;
  }

  /** A variant needs both its group and its label, or neither. */
  private assertVariant(group?: string | null, label?: string | null) {
    if (Boolean(group) !== Boolean(label)) {
      throw new DomainError(
        'INVALID',
        'Give both the variant group and its label, or neither.',
      );
    }
  }

  private async brandNames(
    products: Iterable<{ brandId?: { toString(): string } | null }>,
  ) {
    const ids = [...products].flatMap((p) => (p.brandId ? [p.brandId] : []));
    if (ids.length === 0) return new Map<string, string>();
    const brands = await this.models.Brand.find({ _id: { $in: ids } })
      .select('name')
      .lean();
    return new Map(brands.map((b) => [b._id.toString(), b.name]));
  }

  /** Every price of a product in a market, newest first. */
  async priceHistory(
    principal: Principal,
    marketProductId: string,
  ): Promise<PriceHistory> {
    const scope = scopeFor(principal, 'inventory.stock.read');
    const item = await new ScopedRepository(this.models.MarketProduct)
      .findOne(scope, { _id: marketProductId })
      .lean();
    if (!item) throw new DomainError('NOT_FOUND', 'Product not found.');

    const [market, changes] = await Promise.all([
      this.models.Market.findOne({ countryCode: item.countryCode }).lean(),
      this.models.PriceChange.find({ marketProductId })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);
    const actors = await this.models.User.find({
      _id: {
        $in: changes.flatMap((c) => (c.actorUserId ? [c.actorUserId] : [])),
      },
    })
      .select('name')
      .lean();
    const names = new Map(actors.map((a) => [a._id.toString(), a.name]));
    return {
      changes: changes.map((c) => ({
        price: c.price,
        ...(c.previousPrice != null && { previousPrice: c.previousPrice }),
        currency: market!.currency as CurrencyCode,
        ...(c.reason && { reason: c.reason }),
        ...(c.actorUserId && names.get(c.actorUserId.toString())
          ? { actorName: names.get(c.actorUserId.toString()) }
          : {}),
        at: c.createdAt.toISOString(),
      })),
    };
  }

  private async productsById(ids: { toString(): string }[]) {
    const products = await this.models.Product.find({
      _id: { $in: ids.map(String) },
    }).lean();
    return new Map(products.map((p) => [p._id.toString(), p]));
  }
}
