import type {
  CartContent,
  CartReview,
  CartReviewRequest,
  CountryCode,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Model } from 'mongoose';
import { DomainError } from '../errors.js';
import { findZone } from '../geo/zone.service.js';
import type { Principal } from '../identity/session.service.js';

type CartModels = Pick<
  Models,
  'Cart' | 'MarketProduct' | 'Product' | 'DeliveryArea' | 'Zone' | 'Market'
>;

interface Item {
  productId: string;
  quantity: number;
}

const MAX_QUANTITY = 99;
const MAX_ITEMS = 50;

/**
 * The cart of a signed-in customer, one per market. A product is accepted only
 * if the market offers it, so items cannot cross from one country to another.
 * Prices are never kept here: they come from the server's quote each time.
 */
export class CartService {
  constructor(private readonly models: CartModels) {}

  private async market(countryCode: CountryCode) {
    const market = await this.models.Market.findOne({
      countryCode,
      isEnabled: true,
    }).lean();
    if (!market) {
      throw new DomainError('INVALID', 'We do not deliver to this country.');
    }
    return market;
  }

  /** The ids of these products that the market offers. */
  private async offered(countryCode: CountryCode, ids: string[]) {
    if (ids.length === 0) return new Set<string>();
    const offers = await this.models.MarketProduct.find({
      countryCode,
      productId: { $in: ids },
    })
      .select('productId')
      .lean();
    return new Set(offers.map((o) => o.productId.toString()));
  }

  private view(countryCode: CountryCode, items: Item[]): CartContent {
    return {
      countryCode,
      items: items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
      })),
    };
  }

  private async write(userId: string, countryCode: CountryCode, items: Item[]) {
    // One document per customer and market. Replacing it keeps the last save.
    await (this.models.Cart as unknown as Model<object>).updateOne(
      { userId, countryCode },
      { $set: { items } },
      { upsert: true },
    );
  }

  private async read(userId: string, countryCode: CountryCode) {
    const cart = await this.models.Cart.findOne({
      userId,
      countryCode,
    }).lean();
    return (cart?.items ?? []).map((i) => ({
      productId: i.productId.toString(),
      quantity: i.quantity,
    }));
  }

  async get(principal: Principal, countryCode: CountryCode) {
    await this.market(countryCode);
    return this.view(
      countryCode,
      await this.read(principal.userId, countryCode),
    );
  }

  /** Replaces the stored cart. Everything in it must be sold in the market. */
  async save(
    principal: Principal,
    countryCode: CountryCode,
    items: Item[],
  ): Promise<CartContent> {
    await this.market(countryCode);
    const offered = await this.offered(
      countryCode,
      items.map((i) => i.productId),
    );
    if (items.some((i) => !offered.has(i.productId))) {
      throw new DomainError(
        'INVALID',
        'A product in the cart is not sold in this country.',
      );
    }
    await this.write(principal.userId, countryCode, items);
    return this.view(countryCode, items);
  }

  /**
   * Adds a cart built before signing in to the stored one. The same product
   * adds up (to 99); products this market does not sell are left out.
   */
  async merge(
    principal: Principal,
    countryCode: CountryCode,
    incoming: Item[],
  ): Promise<CartContent> {
    await this.market(countryCode);
    const stored = await this.read(principal.userId, countryCode);
    const offered = await this.offered(
      countryCode,
      incoming.map((i) => i.productId),
    );
    const merged = new Map(stored.map((i) => [i.productId, i.quantity]));
    for (const item of incoming) {
      if (!offered.has(item.productId)) continue;
      merged.set(
        item.productId,
        Math.min(
          (merged.get(item.productId) ?? 0) + item.quantity,
          MAX_QUANTITY,
        ),
      );
    }
    const items = [...merged]
      .slice(0, MAX_ITEMS)
      .map(([productId, quantity]) => ({ productId, quantity }));
    await this.write(principal.userId, countryCode, items);
    return this.view(countryCode, items);
  }

  /**
   * Checks the stored cart against a destination: the area and location must
   * be served, and each product must still be offered with enough stock. What
   * cannot be kept is reduced or removed, and the stored cart is corrected.
   */
  async review(
    principal: Principal,
    countryCode: CountryCode,
    input: CartReviewRequest,
  ): Promise<CartReview> {
    await this.market(countryCode);
    const area = await this.models.DeliveryArea.findOne({
      countryCode,
      code: input.areaCode,
    }).lean();
    if (!area) {
      throw new DomainError('INVALID', 'We do not deliver to this area.');
    }
    if (input.location) {
      const zone = await findZone(
        this.models.Zone as unknown as Model<object>,
        input.location,
        countryCode,
      ).lean();
      if (!zone) {
        throw new DomainError(
          'INVALID',
          'We do not deliver to this location yet.',
        );
      }
    }

    const stored = await this.read(principal.userId, countryCode);
    const ids = stored.map((i) => i.productId);
    const offers = await this.models.MarketProduct.find({
      countryCode,
      productId: { $in: ids },
    }).lean();
    const products = await this.models.Product.find({ _id: { $in: ids } })
      .select('name')
      .lean();
    const names = new Map(products.map((p) => [p._id.toString(), p.name]));

    const items: CartReview['items'] = stored.map((item) => {
      const offer = offers.find(
        (o) => o.productId.toString() === item.productId,
      );
      const fits =
        offer && offer.isAvailable
          ? Math.min(item.quantity, Math.max(offer.available, 0))
          : 0;
      return {
        productId: item.productId,
        name: names.get(item.productId) ?? 'Product',
        wanted: item.quantity,
        quantity: fits,
        ...(offer && { unitPrice: offer.price }),
        status:
          fits === item.quantity ? 'ok' : fits === 0 ? 'removed' : 'reduced',
      } as CartReview['items'][number];
    });
    const changed = items.some((i) => i.status !== 'ok');
    if (changed) {
      await this.write(
        principal.userId,
        countryCode,
        items
          .filter((i) => i.quantity > 0)
          .map((i) => ({ productId: i.productId, quantity: i.quantity })),
      );
    }
    return { countryCode, items, changed };
  }
}
