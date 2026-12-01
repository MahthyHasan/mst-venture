'use client';

import { Button, useIsBrowser, useStored } from '@mst/ui';
import { useEffect } from 'react';
import { useLocale } from './i18n';

type Consent = 'granted' | 'denied';

/** Where events are sent, once the visitor agrees. Empty means only the page's data layer. */
const ENDPOINT = process.env.NEXT_PUBLIC_ANALYTICS_URL;
const KEY = 'mst-consent';

export type ShopEvent =
  | { name: 'view_item'; productId: string; country: string }
  | {
      name: 'add_to_cart';
      productId: string;
      quantity: number;
      country: string;
    }
  | { name: 'begin_checkout'; value: number; currency: string; country: string }
  | {
      name: 'purchase';
      orderNumber: string;
      value: number;
      currency: string;
      country: string;
    };

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

/**
 * Sends a shopping event. Nothing leaves the browser unless the visitor has
 * agreed: without consent this does nothing at all. Events carry product,
 * order number and amounts only, never names, phone numbers or addresses.
 */
export function track(event: ShopEvent): void {
  if (typeof window === 'undefined') return;
  if (window.localStorage.getItem(KEY) !== JSON.stringify('granted')) return;
  const entry = { ...event, at: new Date().toISOString() };
  (window.dataLayer ??= []).push(entry);
  if (ENDPOINT) {
    try {
      navigator.sendBeacon(ENDPOINT, JSON.stringify(entry));
    } catch {
      // Analytics must never break shopping.
    }
  }
}

/** Calls `track` once when a screen appears. */
export function useTrackOnce(event: ShopEvent | undefined, key: string): void {
  useEffect(() => {
    if (event) track(event);
    // One event per screen and key, however often the page re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** Asks once; the answer is kept, and can be changed from the footer link. */
export function ConsentBanner() {
  const [consent, setConsent] = useStored<Consent>(KEY);
  const { t } = useLocale();
  const browser = useIsBrowser();
  if (!browser || consent) return null;
  return (
    <section
      aria-label={t('Cookies and analytics')}
      className="fixed inset-x-0 bottom-0 z-50 border-t border-border bg-surface p-4 shadow-2xl"
    >
      <div className="mx-auto flex max-w-360 flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-sm">
          {t(
            'We would like to count which pages and products are viewed, to improve the shop. No names, phone numbers or addresses are shared.',
          )}
        </p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setConsent('denied')}>
            {t('No thanks')}
          </Button>
          <Button onClick={() => setConsent('granted')}>{t('Allow')}</Button>
        </div>
      </div>
    </section>
  );
}

/** Lets the visitor change their mind. */
export function ConsentLink() {
  const [consent, setConsent] = useStored<Consent>(KEY);
  const { t } = useLocale();
  return (
    <button
      type="button"
      className="text-muted underline underline-offset-4 hover:text-primary"
      onClick={() => setConsent(consent === 'granted' ? 'denied' : 'granted')}
    >
      {consent === 'granted' ? t('Stop analytics') : t('Allow analytics')}
    </button>
  );
}
