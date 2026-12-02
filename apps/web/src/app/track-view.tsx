'use client';

import type { TrackingView } from '@mst/contracts';
import { Alert, Badge, Spinner, useLoad } from '@mst/ui';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Page } from './parts';
import { useStore } from './store';

const STEPS: { status: TrackingView['status']; label: string }[] = [
  { status: 'preparing', label: 'Being prepared' },
  { status: 'on_the_way', label: 'On the way' },
  { status: 'delivered', label: 'Delivered' },
];

const KIND: Record<
  NonNullable<TrackingView['driver']>['vehicle'] & string,
  string
> = {
  bike: 'motorbike',
  car: 'car',
  van: 'van',
  truck: 'truck',
};

const distance = (meters: number) =>
  meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;

/** "2 minutes ago", moving on its own so a stale place is plain to see. */
function useAgo(iso: string | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  if (!iso) return undefined;
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

/**
 * What the person receiving a parcel sees from the link they were given: the
 * stage, the driver's first name, and how far away the driver was when the
 * phone last reported. No sign-in, and nothing about the buyer or the payment.
 */
export function TrackView() {
  const { token } = useParams<{ token: string }>();
  const { client } = useStore();
  const page = useLoad(
    `track-${token}`,
    () => client.call((api) => api.trackOrder(token)),
    10_000,
  );
  const view = page.data;
  const ago = useAgo(view?.location?.updatedAt);

  if (!view) {
    return (
      <Page title="Follow your delivery">
        <div className="mx-auto w-full max-w-md">
          {page.error ? (
            <Alert
              tone="error"
              title="This link has expired or is not valid. Ask the person who sent it for a new one."
            />
          ) : (
            <Spinner label="Looking for your delivery" />
          )}
        </div>
      </Page>
    );
  }

  const reached =
    view.status === 'not_delivered'
      ? 1
      : STEPS.findIndex((s) => s.status === view.status);
  const location = view.location;

  return (
    <Page title="Follow your delivery">
      <div className="mx-auto flex w-full max-w-md flex-col gap-5">
        <header className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted">
              Hello {view.recipientFirstName}
            </p>
            <h2 className="text-xl font-bold">
              Order <bdi dir="ltr">{view.orderNumber}</bdi>
            </h2>
          </div>
          <Badge tone={view.status === 'not_delivered' ? 'error' : 'success'}>
            {view.status === 'not_delivered'
              ? 'Not delivered'
              : STEPS[reached]!.label}
          </Badge>
        </header>

        <ol className="flex items-start" aria-label="Progress">
          {STEPS.map((step, index) => (
            <li
              key={step.status}
              className="flex flex-1 flex-col items-center gap-1"
            >
              <span
                className={`h-3 w-3 rounded-full ${
                  index <= reached ? 'bg-primary' : 'bg-border'
                }`}
              />
              <span
                className={`text-center text-xs ${
                  index <= reached ? 'font-semibold' : 'text-muted'
                }`}
              >
                {step.label}
              </span>
            </li>
          ))}
        </ol>

        {view.status === 'not_delivered' ? (
          <Alert
            tone="warning"
            title="We could not deliver this order. The shop will be in touch."
          />
        ) : null}

        {view.slot ? (
          <p className="text-sm text-muted">
            Delivery time: {view.slot.label} ({view.slot.start}–{view.slot.end})
          </p>
        ) : null}

        {view.status === 'on_the_way' ? (
          <section className="flex flex-col gap-2 rounded-2xl border border-border p-4">
            {view.driver ? (
              <p>
                <strong>{view.driver.firstName}</strong> is bringing your order
                {view.driver.vehicle ? ` by ${KIND[view.driver.vehicle]}` : ''}.
              </p>
            ) : null}
            {location ? (
              <>
                <p className="text-lg font-semibold">
                  {location.distanceMeters != null
                    ? `About ${distance(location.distanceMeters)} away`
                    : 'On the way'}
                </p>
                <p className="text-sm text-muted">Last updated {ago}.</p>
                <a
                  className="text-sm text-primary underline"
                  target="_blank"
                  rel="noreferrer noopener"
                  href={`https://www.openstreetmap.org/?mlat=${location.lat}&mlon=${location.lng}#map=16/${location.lat}/${location.lng}`}
                >
                  See where the driver is on a map
                </a>
              </>
            ) : (
              <p className="text-sm text-muted">
                The driver&rsquo;s position is not shared yet.
              </p>
            )}
          </section>
        ) : null}
        <p className="text-xs text-muted">
          This page updates by itself. The link stops working after a day.
        </p>
      </div>
    </Page>
  );
}
