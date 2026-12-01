import type {
  AreaList,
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
import { requireScope } from '../identity/permissions.js';
import type { Principal } from '../identity/session.service.js';

type CatalogModels = Pick<
  Models,
  'Market' | 'DeliveryArea' | 'Product' | 'MarketProduct' | 'StockMovement'
>;

export class CatalogService {
  constructor(
    private readonly connection: Connection,
    private readonly models: CatalogModels,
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
              icon: product.icon,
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

    const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
    return {
      market,
      area,
      lines,
      totals: {
        subtotal,
        deliveryFee: area.deliveryFee,
        grandTotal: subtotal + area.deliveryFee,
      },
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
    const scope = requireScope(principal.roles, 'inventory.stock.read');
    const settings = await this.models.MarketProduct.find({
      countryCode: { $in: scope },
    }).lean();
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
      const record = await this.models.MarketProduct.findOneAndUpdate(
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
        { session, returnDocument: 'after' },
      ).lean();

      if (!record) {
        const exists = await this.models.MarketProduct.exists({
          _id: id,
          countryCode: { $in: scope },
        }).session(session);
        throw exists
          ? new DomainError('CONFLICT', 'There is not that much free stock.')
          : new DomainError('NOT_FOUND', 'Product not found.');
      }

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
