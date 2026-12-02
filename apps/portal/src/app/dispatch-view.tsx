'use client';

import type { DispatchBoard, DriverView, Order, User } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  formatMoney,
  formatTime,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { CashView } from './cash-view';
import { DriversView } from './drivers-view';
import { COUNTRY_NAMES, type Scope } from './portal-shared';

const MAX_ATTEMPTS = 3;
const select =
  'min-h-9 rounded-xl border border-border bg-surface px-3 text-sm';

const FAILURES: Record<string, string> = {
  no_one_home: 'Nobody at home',
  wrong_address: 'Wrong address',
  refused: 'Recipient refused',
  cannot_pay: 'Could not pay',
  unreachable: 'Could not be reached',
  access_problem: 'Could not get in',
  other: 'Other',
};
const STAGES = {
  assigned: 'Waiting for the driver to accept',
  accepted: 'Accepted',
  picked_up: 'Parcel collected',
} as const;

type Tab = 'board' | 'drivers' | 'cash';

/** Dispatch: who delivers what, the drivers and vehicles, and the cash they hold. */
export function DispatchView({
  client,
  user,
  scope,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
}) {
  const [tab, setTab] = useState<Tab>('board');
  const tabs: [Tab, string][] = [
    ['board', 'Board'],
    ['drivers', 'Drivers and shifts'],
    ['cash', 'Cash'],
  ];
  return (
    <div className="flex flex-col gap-5">
      <div
        role="tablist"
        aria-label="Dispatch"
        className="flex gap-6 overflow-x-auto border-b border-border"
      >
        {tabs.map(([id, label]) => (
          <button
            key={id}
            role="tab"
            type="button"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`-mb-px shrink-0 border-b-2 py-3 font-medium whitespace-nowrap ${tab === id ? 'border-primary text-primary' : 'border-transparent hover:text-primary'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'board' ? (
        <Board client={client} user={user} scope={scope} />
      ) : tab === 'drivers' ? (
        <DriversView client={client} user={user} scope={scope} />
      ) : (
        <CashView client={client} user={user} scope={scope} />
      )}
    </div>
  );
}

function Board({
  client,
  user,
  scope,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
}) {
  const board = useLoad(
    `board-${user.id}`,
    () => client.call((api) => api.deliveryBoard()),
    10_000,
  );
  const { busy, error, run } = useAction();
  if (!board.data) {
    return board.error ? (
      <Alert tone="error" title={board.error} />
    ) : (
      <Spinner label="Loading the dispatch board" />
    );
  }
  const data: DispatchBoard = board.data;
  const orders = data.orders.filter(
    (o) => scope === 'all' || o.countryCode === scope,
  );
  const act = (request: Parameters<SessionClient['call']>[0]) =>
    void run(async () => {
      await client.call(request);
      board.reload();
    });

  const groups: [string, Order[], string][] = [
    [
      'Waiting for a driver',
      orders.filter((o) => o.status === 'ready_for_dispatch' && !o.driver),
      'Packed orders with no driver yet.',
    ],
    [
      'Assigned',
      orders.filter((o) => o.status === 'ready_for_dispatch' && o.driver),
      'Given to a driver who has not left yet.',
    ],
    [
      'On the road',
      orders.filter((o) => o.status === 'out_for_delivery'),
      'Out for delivery now.',
    ],
    [
      'Failed: decide',
      orders.filter((o) => o.status === 'delivery_failed'),
      'Try again or bring the parcel back.',
    ],
  ];

  return (
    <div className="flex flex-col gap-6">
      {board.error ? <Alert tone="error" title={board.error} /> : null}
      {error ? <Alert tone="error" title={error} /> : null}
      {orders.length === 0 ? (
        <EmptyState title="Nothing to dispatch">
          Orders appear here when they are packed.
        </EmptyState>
      ) : null}
      {groups.map(([title, list, hint]) =>
        list.length === 0 && orders.length === 0 ? null : (
          <section
            key={title}
            aria-label={title}
            className="flex flex-col gap-2"
          >
            <h2 className="text-lg font-semibold">
              {title} <span className="text-muted">({list.length})</span>
            </h2>
            {list.length === 0 ? (
              <p className="text-sm text-muted">{hint}</p>
            ) : (
              <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
                {list.map((order) => (
                  <li
                    key={order.id}
                    className="flex flex-col gap-3 border-b border-border p-4 last:border-b-0"
                  >
                    <JobSummary order={order} />
                    <JobActions
                      client={client}
                      order={order}
                      drivers={data.drivers}
                      busy={busy}
                      act={act}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ),
      )}
    </div>
  );
}

function JobSummary({ order }: { order: Order }) {
  const cash = order.paymentMethod === 'cash_on_delivery';
  const seen = order.delivery?.lastLocation;
  return (
    <div className="flex flex-col gap-1">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        <bdi dir="ltr">{order.orderNumber}</bdi>
        <Badge>{COUNTRY_NAMES[order.countryCode]}</Badge>
        {cash ? (
          <Badge tone="warning">
            Cash {formatMoney(order.totals.grandTotal, order.currency)}
          </Badge>
        ) : (
          <Badge tone="success">Paid</Badge>
        )}
        {order.driver ? (
          <Badge tone="neutral">{order.driver.name}</Badge>
        ) : null}
        {order.driver && order.delivery?.stage ? (
          <Badge tone="neutral">{STAGES[order.delivery.stage]}</Badge>
        ) : null}
      </p>
      <p className="text-sm text-muted">
        {order.lines.reduce((n, l) => n + l.quantity, 0)} items ·{' '}
        {order.address.areaName} · {order.recipient.name} ·{' '}
        <bdi dir="ltr">{order.recipient.phone}</bdi>
        {order.slot
          ? ` · ${order.slot.date}, ${order.slot.label} (${order.slot.start}–${order.slot.end})`
          : ' · no delivery time'}
      </p>
      {order.status === 'out_for_delivery' ? (
        <p className="text-sm text-muted">
          {seen ? (
            <>
              Last seen {formatTime(seen.at, order.timeZone)} ·{' '}
              <a
                className="font-medium text-primary underline"
                href={`https://www.openstreetmap.org/?mlat=${seen.lat}&mlon=${seen.lng}#map=16/${seen.lat}/${seen.lng}`}
                target="_blank"
                rel="noreferrer"
              >
                Open on the map
              </a>
            </>
          ) : (
            'Location is not shared.'
          )}
        </p>
      ) : null}
      {order.status === 'delivery_failed' && order.delivery?.failure ? (
        <p className="text-sm text-danger">
          {FAILURES[order.delivery.failure.code] ?? order.delivery.failure.code}
          {order.delivery.failure.note
            ? `: ${order.delivery.failure.note}`
            : ''}{' '}
          · failed {order.delivery.failedAttempts}{' '}
          {order.delivery.failedAttempts === 1 ? 'time' : 'times'}
        </p>
      ) : null}
    </div>
  );
}

function JobActions({
  client,
  order,
  drivers,
  busy,
  act,
}: {
  client: SessionClient;
  order: Order;
  drivers: DriverView[];
  busy: boolean;
  act: (request: Parameters<SessionClient['call']>[0]) => void;
}) {
  if (order.status === 'ready_for_dispatch') {
    const mine = drivers.filter((d) => d.countryCode === order.countryCode);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm font-medium">
          {order.driver ? 'Move to' : 'Driver'}
          <select
            className={select}
            disabled={busy}
            value=""
            onChange={(event) => {
              const id = event.target.value;
              if (id) act((api) => api.assignDriver(order.id, id));
            }}
          >
            <option value="">
              {order.driver ? `Now ${order.driver.name}` : 'Choose a driver'}
            </option>
            {mine.map((driver) => (
              <option
                key={driver.userId}
                value={driver.userId}
                disabled={
                  !driver.assignable || driver.userId === order.driver?.id
                }
              >
                {driver.name}
                {driver.assignable
                  ? ''
                  : ` (${driver.whyNot ?? 'unavailable'})`}
              </option>
            ))}
          </select>
        </label>
        {order.driver ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => act((api) => api.unassignDriver(order.id))}
          >
            Take back
          </Button>
        ) : null}
      </div>
    );
  }
  if (order.status === 'out_for_delivery') {
    return order.delivery?.fallback ? (
      <Fallback client={client} order={order} busy={busy} act={act} />
    ) : null;
  }
  if (order.status === 'delivery_failed') {
    return <Failed order={order} busy={busy} act={act} />;
  }
  return null;
}

/** A driver without the recipient's code asks to deliver anyway. */
function Fallback({
  order,
  busy,
  act,
}: {
  client: SessionClient;
  order: Order;
  busy: boolean;
  act: (request: Parameters<SessionClient['call']>[0]) => void;
}) {
  const [note, setNote] = useState('');
  const fallback = order.delivery!.fallback!;
  if (fallback.status !== 'requested') {
    return (
      <p className="text-sm text-muted">
        Delivery without the code: {fallback.status}
        {fallback.note ? ` (${fallback.note})` : ''}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-warning-soft p-3">
      <p className="text-sm font-medium">
        The driver has no code and asks to deliver without it: “
        {fallback.reason}”. A photo of the parcel at the door will be needed.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <TextField
          label="Note (needed to decline)"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button
          size="sm"
          disabled={busy}
          onClick={() =>
            act((api) =>
              api.decideFallback(order.id, {
                approve: true,
                ...(note.trim() && { note: note.trim() }),
              }),
            )
          }
        >
          Allow
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={busy || note.trim().length < 3}
          onClick={() =>
            act((api) =>
              api.decideFallback(order.id, {
                approve: false,
                note: note.trim(),
              }),
            )
          }
        >
          Decline
        </Button>
      </div>
    </div>
  );
}

const tomorrow = () =>
  new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

/** After a failed delivery: another try in a new slot, or the parcel comes back. */
function Failed({
  order,
  busy,
  act,
}: {
  order: Order;
  busy: boolean;
  act: (request: Parameters<SessionClient['call']>[0]) => void;
}) {
  const [date, setDate] = useState(tomorrow());
  const [start, setStart] = useState(order.slot?.start ?? '09:00');
  const [note, setNote] = useState('');
  const exhausted = (order.delivery?.failedAttempts ?? 0) >= MAX_ATTEMPTS;
  return (
    <div className="flex flex-col gap-3">
      {exhausted ? (
        <p className="text-sm text-danger">
          Failed {MAX_ATTEMPTS} times: the parcel has to come back.
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          {order.slot ? (
            <>
              <TextField
                label="New day"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
              <TextField
                label="Slot start"
                type="time"
                hint="The start time of one of the zone’s slots"
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
              <Button
                size="sm"
                disabled={busy || !date || !start}
                onClick={() =>
                  act((api) =>
                    api.rescheduleDelivery(order.id, { slot: { date, start } }),
                  )
                }
              >
                Try again
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => act((api) => api.redispatchOrder(order.id))}
            >
              Send out again
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <TextField
          label="Note (optional)"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <Button
          size="sm"
          variant="danger"
          disabled={busy}
          onClick={() =>
            act((api) =>
              api.returnToWarehouse(order.id, {
                ...(note.trim() && { note: note.trim() }),
              }),
            )
          }
        >
          Bring parcel back
        </Button>
      </div>
    </div>
  );
}
