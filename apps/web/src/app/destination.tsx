'use client';

import type { CountryCode } from '@mst/contracts';
import {
  Alert,
  CountryMark,
  formatMoney,
  Icon,
  Spinner,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { useLocale } from './i18n';
import type { Destination } from './shop-types';

/**
 * Two steps: the country the delivery goes to, then the area. The choice
 * decides which products, prices and currency the shop shows.
 */
export function DestinationPicker({
  client,
  destination,
  initialCountry,
  signedIn = false,
  onChange,
}: {
  client: SessionClient;
  destination: Destination | undefined;
  /** A country to show areas for at once, such as one picked on a banner. */
  initialCountry?: CountryCode;
  /** Signed-in buyers can pick one of their saved addresses. */
  signedIn?: boolean;
  onChange: (next: Destination) => void;
}) {
  const { t } = useLocale();
  const [country, setCountry] = useState<CountryCode | undefined>(
    initialCountry ?? destination?.country,
  );
  const markets = useLoad('markets', () => client.api.markets());
  const saved = useLoad(`destination-addresses-${signedIn}`, () =>
    signedIn
      ? client.call((api) => api.addresses())
      : Promise.resolve(undefined),
  );
  const areas = useLoad(`areas-${country}`, async () =>
    country ? client.api.areas(country) : { areas: [] },
  );

  if (markets.error) return <Alert tone="error" title={markets.error} />;
  if (!markets.data) return <Spinner label={t('Loading destinations')} />;

  const open = markets.data.markets.filter((market) => market.isEnabled);
  const market = open.find((m) => m.countryCode === country);

  const addresses = (saved.data?.addresses ?? []).filter((a) =>
    open.some((m) => m.countryCode === a.countryCode),
  );

  return (
    <div className="flex flex-col gap-5">
      {addresses.length > 0 ? (
        <section aria-labelledby="pick-saved">
          <h3 id="pick-saved" className="mb-2 text-sm font-semibold text-muted">
            {t('Your saved addresses')}
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {addresses.map((address) => (
              <li key={address.id}>
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      country: address.countryCode,
                      area: address.areaCode,
                    })
                  }
                  className="flex w-full items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-start transition hover:border-primary/50"
                >
                  {Icon.pin({ className: 'shrink-0 text-primary' })}
                  <span className="min-w-0">
                    <span className="block font-medium">{address.label}</span>
                    <span className="block truncate text-sm text-muted">
                      {address.line}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="pick-country">
        <h3 id="pick-country" className="mb-2 text-sm font-semibold text-muted">
          {t('1. Which country is the delivery going to?')}
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {open.map((item) => {
            const selected = item.countryCode === country;
            return (
              <button
                key={item.countryCode}
                type="button"
                aria-pressed={selected}
                onClick={() => setCountry(item.countryCode)}
                className={`flex items-center gap-3 rounded-2xl border-2 p-4 text-start transition ${
                  selected
                    ? 'border-primary bg-primary-soft'
                    : 'border-border bg-surface hover:border-primary/50'
                }`}
              >
                <CountryMark code={item.countryCode} />
                <span className="flex-1">
                  <span className="block font-semibold">{t(item.name)}</span>
                  <span className="block text-sm text-muted">
                    Prices in {item.currency}
                  </span>
                </span>
                {selected ? Icon.check({ className: 'text-primary' }) : null}
              </button>
            );
          })}
        </div>
      </section>

      {market ? (
        <section aria-labelledby="pick-area">
          <h3 id="pick-area" className="mb-2 text-sm font-semibold text-muted">
            2. Which area in {market.name}?
          </h3>
          {areas.error ? <Alert tone="error" title={areas.error} /> : null}
          {!areas.data && !areas.error ? (
            <Spinner label={t('Loading areas')} />
          ) : null}
          <div className="grid gap-2 sm:grid-cols-2">
            {areas.data?.areas.map((area) => {
              const selected =
                destination?.country === market.countryCode &&
                destination.area === area.code;
              return (
                <button
                  key={area.code}
                  type="button"
                  aria-pressed={selected}
                  onClick={() =>
                    onChange({ country: market.countryCode, area: area.code })
                  }
                  className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-start transition ${
                    selected
                      ? 'border-primary bg-primary-soft'
                      : 'border-border bg-surface hover:border-primary/50'
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    {Icon.pin({ className: 'text-muted' })}
                    {area.name}
                  </span>
                  <span className="text-sm text-muted">
                    {t('Delivery')}{' '}
                    {formatMoney(area.deliveryFee, market.currency)}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
