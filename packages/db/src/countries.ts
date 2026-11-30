import type { CountryCode, CurrencyCode } from '@mst/contracts';

export interface MarketDefinition {
  countryCode: CountryCode;
  name: string;
  currency: CurrencyCode;
  /** Digits after the decimal point. Money is stored in these minor units. */
  currencyExponent: number;
  timeZone: string;
}

export const MARKET_DEFINITIONS: readonly MarketDefinition[] = [
  {
    countryCode: 'LK',
    name: 'Sri Lanka',
    currency: 'LKR',
    currencyExponent: 2,
    timeZone: 'Asia/Colombo',
  },
  {
    countryCode: 'QA',
    name: 'Qatar',
    currency: 'QAR',
    currencyExponent: 2,
    timeZone: 'Asia/Qatar',
  },
];
