import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { calculateTotals } from '../pricing/pricing.js';
import type {
  AreaList,
  CreateProductRequest,
  UpdateProductRequest,
  CountryCode,
  CurrencyCode,
  ProductList,
  Quote,
  QuoteRequest,
  StockItem,
  StockList,
  StockUpdateRequest,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Connection } from 'mongoose';
import { DomainError } from '../errors.js';
import { inTransaction } from '../transaction.js';
import { isSuperAdmin, requireScope } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';
import type { AuditService } from '../audit/audit.service.js';

type CatalogModels = Pick<
  Models,
  'Market' | 'DeliveryArea' | 'Product' | 'MarketProduct' | 'StockMovement'
>;

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

/** Where the API serves a stored photo from. */
export const imagePath = (key: string | null | undefined) =>
  key ? `/api/v1/media/${key}` : undefined;

export class CatalogService {
  constructor(
    private readonly connection: Connection,
    private readonly models: CatalogModels,
    private readonly audit?: AuditService,
  ) {}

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

    return {
      products: listed
        .flatMap((item) => {
          const product = products.get(item.productId.toString());
          if (!product) return [];
          return [
            {
              id: product._id.toString(),
              sku: product.sku,
              name: product.name,
              nameAr: product.nameAr,
              category: product.category,
              unit: product.unit,
              imagePath: imagePath(product.imageKey),
              price: item.price,
              currency: market.currency as CurrencyCode,
              inStock: item.available,
            },
          ];
        })
        .sort(
          (a, b) =>
            a.category.localeCompare(b.category) ||
            a.name.localeCompare(b.name),
        ),
    };
  }

  /**
   * Prices a cart from the database. Nothing about money is taken from the
   * client, and products outside the destination market are refused.
   */
  async price(countryCode: CountryCode, input: QuoteRequest) {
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
      };
    });

    // The one calculation of what an order costs. No tax rules are configured
    // yet (P2-09), so only items and the delivery fee count.
    const { subtotal, deliveryFee, grandTotal } = calculateTotals({
      lines,
      deliveryFee: area.deliveryFee,
    });
    return {
      market,
      area,
      lines,
      totals: { subtotal, deliveryFee, grandTotal },
    };
  }

  async quote(countryCode: CountryCode, input: QuoteRequest): Promise<Quote> {
    const { market, lines, totals } = await this.price(countryCode, input);
    return {
      countryCode,
      currency: market.currency as CurrencyCode,
      lines: lines.map(({ marketProductId: _internal, ...line }) => line),
      totals,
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
    const { price, isAvailable, stockChange = 0, reason } = change;

    const updated = await inTransaction(this.connection, async (session) => {
      const before = await this.models.MarketProduct.findOneAndUpdate(
        {
          _id: id,
          countryCode: { $in: scope },
          // A reduction must not take more than is free.
          ...(stockChange < 0 && { available: { $gte: -stockChange } }),
        },
        {
          ...((price !== undefined || isAvailable !== undefined) && {
            $set: {
              ...(price !== undefined && { price }),
              ...(isAvailable !== undefined && { isAvailable }),
            },
          }),
          $inc: { available: stockChange },
        },
        { session, returnDocument: 'before' },
      ).lean();

      if (!before) {
        const exists = await this.models.MarketProduct.exists({
          _id: id,
          countryCode: { $in: scope },
        }).session(session);
        throw exists
          ? new DomainError('CONFLICT', 'There is not that much free stock.')
          : new DomainError('NOT_FOUND', 'Product not found.');
      }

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

      if (stockChange !== 0) {
        await this.models.StockMovement.create(
          [
            {
              organizationId: record.organizationId,
              countryCode: record.countryCode,
              productId: record.productId,
              availableChange: stockChange,
              reservedChange: 0,
              reason: reason ?? 'adjustment',
              actorUserId: principal.userId,
            },
          ],
          { session },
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
                available: offer.stock,
                reserved: 0,
              },
            ],
            { session },
          );
          settings.push(setting!.toObject());
          if (offer.stock > 0) {
            await this.models.StockMovement.create(
              [
                {
                  ...shared,
                  availableChange: offer.stock,
                  reservedChange: 0,
                  reason: 'opening stock',
                  actorUserId: principal.userId,
                },
              ],
              { session },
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
    const before = await this.models.Product.findOneAndUpdate(
      { _id: id },
      { $set: changes },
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
      before: Object.fromEntries(keys.map((k) => [k, before[k]])),
      after: Object.fromEntries(keys.map((k) => [k, changes[k]])),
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

  private async productsById(ids: { toString(): string }[]) {
    const products = await this.models.Product.find({
      _id: { $in: ids.map(String) },
    }).lean();
    return new Map(products.map((p) => [p._id.toString(), p]));
  }
}
