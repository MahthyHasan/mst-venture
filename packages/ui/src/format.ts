import type { CurrencyCode, OrderStatus } from '@mst/contracts';

// Both launch currencies use two decimal places.
const MINOR_PER_MAJOR = 100;

/**
 * Arabic text uses Western digits (as most Gulf websites do), so a price reads
 * the same in both languages.
 */
let language: 'en' | 'ar' = 'en';
export function setFormatLocale(next: 'en' | 'ar'): void {
  language = next;
}

export function formatMoney(amount: number, currency: CurrencyCode): string {
  return new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-latn' : 'en', {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
  }).format(amount / MINOR_PER_MAJOR);
}

/** Reads "12.5" as 1250 without floating-point arithmetic. */
export function parseMoney(text: string): number | undefined {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return undefined;
  const [, whole = '0', fraction = ''] = match;
  return Number(whole) * MINOR_PER_MAJOR + Number(fraction.padEnd(2, '0'));
}

export const moneyInput = (amount: number) =>
  `${Math.trunc(amount / MINOR_PER_MAJOR)}.${String(amount % MINOR_PER_MAJOR).padStart(2, '0')}`;

export const statusLabels: Record<OrderStatus, string> = {
  pending_payment: 'Waiting for payment',
  confirmed: 'Order confirmed',
  picking: 'Being picked',
  packed: 'Packed',
  ready_for_dispatch: 'Ready for dispatch',
  out_for_delivery: 'Out for delivery',
  delivery_failed: 'Delivery failed',
  returned: 'Returned to the warehouse',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** Shown in the market's own time zone, wherever the reader is. */
export function formatTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-u-nu-latn' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}
