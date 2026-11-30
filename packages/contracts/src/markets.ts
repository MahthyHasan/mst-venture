import { z } from 'zod';

export const COUNTRY_CODES = ['LK', 'QA'] as const;
export const CURRENCY_CODES = ['LKR', 'QAR'] as const;

export const countryCodeSchema = z.enum(COUNTRY_CODES);
export const currencyCodeSchema = z.enum(CURRENCY_CODES);

export const marketSchema = z.object({
  countryCode: countryCodeSchema,
  name: z.string().min(1),
  currency: currencyCodeSchema,
  /** Digits after the decimal point. Money is stored in these minor units. */
  currencyExponent: z.int().min(0).max(4),
  timeZone: z.string().min(1),
  /** A market takes orders only when this is true. */
  isEnabled: z.boolean(),
});

export const marketListSchema = z.object({
  markets: z.array(marketSchema),
});

export type CountryCode = z.infer<typeof countryCodeSchema>;
export type CurrencyCode = z.infer<typeof currencyCodeSchema>;
export type Market = z.infer<typeof marketSchema>;
export type MarketList = z.infer<typeof marketListSchema>;
