import type {
  ContextRequest,
  CountryCode,
  CurrencyCode,
  ShoppingContext,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Model } from 'mongoose';
import { DomainError } from '../errors.js';
import { findZone } from './zone.service.js';

type ContextModels = Pick<
  Models,
  'Market' | 'DeliveryArea' | 'Zone' | 'Warehouse'
>;

/**
 * Turns a destination into what the shop needs to know: the market, its
 * currency and time zone, the delivery zone and the warehouse that fills the
 * order. The caller never says which country or currency applies: it comes
 * from the destination, and a country that does not match is refused.
 */
export class ContextService {
  constructor(private readonly models: ContextModels) {}

  async resolve(input: ContextRequest): Promise<ShoppingContext> {
    if (input.location) {
      // Any country: the point itself says where it is.
      const zone = (await findZone(
        this.models.Zone as unknown as Model<object>,
        input.location,
      ).lean()) as unknown as {
        _id: { toString(): string };
        countryCode: string;
        code: string;
        name: string;
        warehouseId?: { toString(): string } | null;
        feeRule: { baseFee: number; freeOverSubtotal?: number | null };
      } | null;
      if (!zone) return { serviceable: false };

      if (input.countryCode && input.countryCode !== zone.countryCode) {
        throw new DomainError(
          'INVALID',
          'The location is not in that country.',
        );
      }
      const country = zone.countryCode as CountryCode;
      const market = await this.openMarket(country);
      const [area, warehouse] = await Promise.all([
        input.areaCode
          ? this.models.DeliveryArea.findOne({
              countryCode: country,
              code: input.areaCode,
            }).lean()
          : null,
        zone.warehouseId
          ? this.models.Warehouse.findOne({
              _id: zone.warehouseId,
              isEnabled: true,
            }).lean()
          : null,
      ]);
      if (input.areaCode && !area) {
        throw new DomainError('INVALID', 'We do not deliver to this area.');
      }
      return {
        serviceable: true,
        countryCode: country,
        currency: market.currency as CurrencyCode,
        timeZone: market.timeZone,
        ...(area && { area: { code: area.code, name: area.name } }),
        zone: {
          id: zone._id.toString(),
          code: zone.code,
          name: zone.name,
          feeRule: {
            baseFee: zone.feeRule.baseFee,
            ...(zone.feeRule.freeOverSubtotal != null && {
              freeOverSubtotal: zone.feeRule.freeOverSubtotal,
            }),
          },
        },
        ...(warehouse && {
          warehouse: { id: warehouse._id.toString(), name: warehouse.name },
        }),
      };
    }

    const country = input.countryCode!;
    const market = await this.openMarket(country);
    const area = await this.models.DeliveryArea.findOne({
      countryCode: country,
      code: input.areaCode!,
    }).lean();
    if (!area) {
      throw new DomainError('INVALID', 'We do not deliver to this area.');
    }
    return {
      serviceable: true,
      countryCode: country,
      currency: market.currency as CurrencyCode,
      timeZone: market.timeZone,
      area: { code: area.code, name: area.name },
    };
  }

  private async openMarket(country: CountryCode) {
    const market = await this.models.Market.findOne({
      countryCode: country,
      isEnabled: true,
    }).lean();
    if (!market) {
      throw new DomainError('NOT_FOUND', 'This market is not open yet.');
    }
    return market;
  }
}
