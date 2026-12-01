import type { CountryCode } from '@mst/contracts';

export interface Destination {
  country: CountryCode;
  area: string;
}

/** One cart per market: items never move between countries. */
export type Carts = Partial<Record<CountryCode, Record<string, number>>>;

export type View = 'shop' | 'checkout' | 'orders';

export type Cart = Record<string, number>;
/** Pass a function to change the latest cart rather than a stale copy. */
export type SetCart = (next: Cart | ((current: Cart) => Cart)) => void;

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

/** The full address of a photo, which the API reports as a path. */
export const imageUrl = (path?: string) =>
  path ? `${API_URL}${path}` : undefined;

export const DEMO_BUYER =
  process.env.NODE_ENV === 'production'
    ? []
    : [{ label: 'Demo buyer', email: 'buyer@demo.test' }];

export const COUNTRY_NAMES: Record<CountryCode, string> = {
  LK: 'Sri Lanka',
  QA: 'Qatar',
};
