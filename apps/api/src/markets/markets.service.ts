import type { Market, MarketList } from '@mst/contracts';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

@Injectable()
export class MarketsService {
  constructor(@InjectModel('Market') private readonly markets: Model<Market>) {}

  /** Markets are public reference data, so this query is not scoped. */
  async list(): Promise<MarketList> {
    const records = await this.markets.find().sort({ countryCode: 1 }).lean();

    // Copy field by field so that internal fields are never published.
    return {
      markets: records.map((record) => ({
        countryCode: record.countryCode,
        name: record.name,
        currency: record.currency,
        currencyExponent: record.currencyExponent,
        timeZone: record.timeZone,
        isEnabled: record.isEnabled,
      })),
    };
  }
}
