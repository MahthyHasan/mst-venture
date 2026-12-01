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
import type { Destination } from './shop-types';

/**
 * Two steps: the country the delivery goes to, then the area. The choice
 * decides which products, prices and currency the shop shows.
 */
export function DestinationPicker({
  client,
  destination,
  initialCountry,
  onChange,
}: {
  client: SessionClient;
  destination: Destination | undefined;
  /** A country to show areas for at once, such as one picked on a banner. */
  initialCountry?: CountryCode;
  onChange: (next: Destination) => void;
}) {
  const [country, setCountry] = useState<CountryCode | undefined>(
    initialCountry ?? destination?.country,
  );
  const markets = useLoad('markets', () => client.api.markets());
  const areas = useLoad(`areas-${country}`, async () =>
    country ? client.api.areas(country) : { areas: [] },
  );

  if (markets.error) return <Alert tone="error" title={markets.error} />;
  if (!markets.data) return <Spinner label="Loading destinations" />;

  const open = markets.data.markets.filter((market) => market.isEnabled);
  const market = open.find((m) => m.countryCode === country);

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="pick-country">
        <h3 id="pick-country" className="mb-2 text-sm font-semibold text-muted">
          1. Which country is the delivery going to?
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
                  <span className="block font-semibold">{item.name}</span>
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
            <Spinner label="Loading areas" />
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
                    Delivery {formatMoney(area.deliveryFee, market.currency)}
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
