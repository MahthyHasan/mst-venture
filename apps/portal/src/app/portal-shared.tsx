'use client';

import type { CountryCode, Driver, Order, OrderStatus } from '@mst/contracts';
import { Badge, Button, statusLabels, type SessionClient } from '@mst/ui';

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

/** The full address of a photo, which the API reports as a path. */
export const imageUrl = (path?: string) =>
  path ? `${API_URL}${path}` : undefined;

export const DEMO =
  process.env.NODE_ENV === 'production'
    ? []
    : [
        { label: 'Group admin', email: 'admin@demo.test' },
        { label: 'Sri Lanka operations', email: 'lk.ops@demo.test' },
        { label: 'Qatar operations', email: 'qa.ops@demo.test' },
        { label: 'Warehouse, Sri Lanka', email: 'lk.warehouse@demo.test' },
      ];

export const COUNTRY_NAMES: Record<CountryCode, string> = {
  LK: 'Sri Lanka',
  QA: 'Qatar',
};

export type Scope = CountryCode | 'all';
export type Act = (request: Parameters<SessionClient['call']>[0]) => void;

export const NEXT_STEP: Partial<
  Record<OrderStatus, { to: 'picking' | 'ready_for_dispatch'; label: string }>
> = {
  confirmed: { to: 'picking', label: 'Start picking' },
  packed: { to: 'ready_for_dispatch', label: 'Ready for dispatch' },
};

/** The actions staff can take on an order in its current state. */
export function OrderActions({
  order,
  drivers,
  busy,
  act,
}: {
  order: Order;
  drivers: Driver[];
  busy: boolean;
  act: Act;
}) {
  const step = NEXT_STEP[order.status];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {step ? (
        <Button
          size="sm"
          disabled={busy}
          onClick={() => act((api) => api.advanceOrder(order.id, step.to))}
        >
          {step.label}
        </Button>
      ) : null}
      {order.status === 'picking' ? (
        <span className="text-sm text-muted">
          Being picked: continue in Fulfilment
        </span>
      ) : null}
      {order.status === 'confirmed' ||
      order.status === 'picking' ||
      order.status === 'packed' ? (
        <Button
          size="sm"
          variant="danger"
          disabled={busy}
          onClick={() => act((api) => api.advanceOrder(order.id, 'cancelled'))}
        >
          Cancel
        </Button>
      ) : null}
      {order.status === 'ready_for_dispatch' ? (
        <label className="flex items-center gap-2 text-sm font-medium">
          Driver
          <select
            className="min-h-9 rounded-xl border border-border bg-surface px-3"
            disabled={busy}
            value={order.driver?.id ?? ''}
            onChange={(event) => {
              const driverId = event.target.value;
              if (driverId) act((api) => api.assignDriver(order.id, driverId));
            }}
          >
            <option value="">Assign a driver</option>
            {drivers
              .filter((driver) => driver.countryCode === order.countryCode)
              .map((driver) => (
                <option key={driver.id} value={driver.id}>
                  {driver.name}
                </option>
              ))}
          </select>
        </label>
      ) : null}
      {order.driver && order.delivery?.stage ? (
        <Badge tone="neutral">
          {order.delivery.stage === 'assigned'
            ? 'Waiting for the driver to accept'
            : order.delivery.stage === 'accepted'
              ? 'Accepted by the driver'
              : 'Parcel collected'}
        </Badge>
      ) : null}
      {order.status === 'delivery_failed' ? (
        <>
          <span className="text-sm text-muted">
            Decide in Dispatch: try again or bring it back.
          </span>
          <span className="text-sm text-muted">
            {order.history.at(-1)?.note ?? statusLabels[order.status]}
          </span>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => act((api) => api.redispatchOrder(order.id))}
          >
            Send out again
          </Button>
        </>
      ) : null}
    </div>
  );
}
