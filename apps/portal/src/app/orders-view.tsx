'use client';

import type { Order } from '@mst/contracts';
import {
  Alert,
  Button,
  Badge,
  Drawer,
  EmptyState,
  formatMoney,
  formatTime,
  OrderProgress,
  Spinner,
  payment as paymentText,
  StatusBadge,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { RefundAsk } from './payments-view';
import {
  COUNTRY_NAMES,
  OrderActions,
  type Act,
  type Scope,
} from './portal-shared';

const FILTERS = [
  { id: 'unpaid', label: 'Waiting for payment', statuses: ['pending_payment'] },
  {
    id: 'todo',
    label: 'Warehouse',
    statuses: ['confirmed', 'picking', 'packed'],
  },
  {
    id: 'dispatch',
    label: 'Dispatch',
    statuses: ['ready_for_dispatch', 'delivery_failed'],
  },
  { id: 'road', label: 'On the road', statuses: ['out_for_delivery'] },
  {
    id: 'done',
    label: 'Completed',
    statuses: ['delivered', 'cancelled', 'returned'],
  },
  { id: 'all', label: 'All', statuses: [] },
] as const;

export function OrdersView({
  client,
  userId,
  scope,
}: {
  client: SessionClient;
  userId: string;
  scope: Scope;
}) {
  const orders = useLoad(
    `orders-${userId}`,
    () => client.call((api) => api.staffOrders()),
    4_000,
  );
  const drivers = useLoad(`drivers-${userId}`, () =>
    client.call((api) => api.drivers()),
  );
  const action = useAction();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('todo');
  const [openId, setOpenId] = useState<string>();

  const act: Act = (request) =>
    void action.run(async () => {
      try {
        await client.call(request);
      } finally {
        orders.reload();
      }
    });

  if (!orders.data) {
    return orders.error ? (
      <Alert tone="error" title={orders.error} />
    ) : (
      <Spinner label="Loading orders" />
    );
  }

  const inScope = orders.data.orders.filter(
    (o) => scope === 'all' || o.countryCode === scope,
  );
  const matching = (id: (typeof FILTERS)[number]['id']) => {
    const { statuses } = FILTERS.find((f) => f.id === id)!;
    return inScope.filter(
      (o) =>
        statuses.length === 0 ||
        (statuses as readonly string[]).includes(o.status),
    );
  };
  const shown = matching(filter);
  const selected = inScope.find((o) => o.id === openId);

  return (
    <div className="flex flex-col gap-4">
      <div
        role="tablist"
        aria-label="Order stage"
        className="flex flex-wrap gap-2"
      >
        {FILTERS.map((item) => (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={filter === item.id}
            onClick={() => setFilter(item.id)}
            className={`rounded-full border px-4 py-2 text-sm font-medium transition ${
              filter === item.id
                ? 'border-primary bg-primary text-on-primary'
                : 'border-border bg-surface hover:border-primary'
            }`}
          >
            {item.label}{' '}
            <span className="opacity-70">{matching(item.id).length}</span>
          </button>
        ))}
      </div>

      {action.error ? <Alert tone="error" title={action.error} /> : null}
      {shown.length === 0 ? (
        <EmptyState title="No orders here">
          Orders move through the stages as the team works on them.
        </EmptyState>
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {shown.map((order) => (
            <li
              key={order.id}
              className="flex flex-col gap-3 border-b border-border p-4 last:border-b-0 lg:flex-row lg:items-center"
            >
              <button
                type="button"
                onClick={() => setOpenId(order.id)}
                className="flex-1 text-start"
                aria-label={`Open order ${order.orderNumber}`}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">
                    <bdi dir="ltr">{order.orderNumber}</bdi>
                  </span>
                  <Badge>{COUNTRY_NAMES[order.countryCode]}</Badge>
                </span>
                <span className="block text-sm text-muted">
                  {order.recipient.name} · {order.address.areaName} ·{' '}
                  {formatTime(order.createdAt, order.timeZone)}
                </span>
              </button>
              <span className="font-semibold lg:w-32 lg:text-end">
                {formatMoney(order.totals.grandTotal, order.currency)}
              </span>
              <span className="lg:w-44">
                <StatusBadge status={order.status} />
              </span>
              <div className="lg:w-72">
                <OrderActions
                  order={order}
                  drivers={drivers.data?.drivers ?? []}
                  busy={action.busy}
                  act={act}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <Drawer
        open={Boolean(selected)}
        onClose={() => setOpenId(undefined)}
        title={selected ? `Order ${selected.orderNumber}` : 'Order'}
      >
        {selected ? (
          <OrderDetail
            order={selected}
            drivers={drivers.data?.drivers ?? []}
            busy={action.busy}
            act={act}
            client={client}
            reload={orders.reload}
          />
        ) : null}
      </Drawer>
    </div>
  );
}

function OrderDetail({
  order,
  drivers,
  busy,
  act,
  client,
  reload,
}: {
  order: Order;
  drivers: Parameters<typeof OrderActions>[0]['drivers'];
  busy: boolean;
  act: Act;
  client: SessionClient;
  reload: () => void;
}) {
  const money = (amount: number) => formatMoney(amount, order.currency);
  return (
    <div className="flex flex-col gap-5">
      <OrderProgress status={order.status} />
      <OrderActions order={order} drivers={drivers} busy={busy} act={act} />

      <section>
        <h3 className="mb-1 text-sm font-semibold text-muted">Deliver to</h3>
        <p className="font-medium">
          {order.recipient.name} · <bdi dir="ltr">{order.recipient.phone}</bdi>
        </p>
        <p className="text-sm">
          {order.address.line}, {order.address.areaName},{' '}
          {COUNTRY_NAMES[order.countryCode]}
        </p>
        {order.recipient.instructions ? (
          <p className="mt-1 rounded-lg bg-surface-muted px-3 py-2 text-sm">
            {order.recipient.instructions}
          </p>
        ) : null}
      </section>

      <section>
        <h3 className="mb-1 text-sm font-semibold text-muted">Items</h3>
        <ul className="flex flex-col gap-1 text-sm">
          {order.lines.map((line) => (
            <li key={line.productId} className="flex justify-between gap-3">
              <span>
                {line.quantity} × {line.name} ({line.unit})
              </span>
              <span>{money(line.lineTotal)}</span>
            </li>
          ))}
          <li className="flex justify-between text-muted">
            <span>Delivery</span>
            <span>{money(order.totals.deliveryFee)}</span>
          </li>
          <li className="flex justify-between border-t border-border pt-1 font-bold">
            <span>Total</span>
            <span>{money(order.totals.grandTotal)}</span>
          </li>
        </ul>
        <p className="mt-2 text-sm text-muted">
          {paymentText(order)}
          {order.driver ? ` · Driver ${order.driver.name}` : ''}
        </p>
        {order.slot ? (
          <p className="text-sm text-muted">
            Delivery time: {order.slot.date}, {order.slot.label} (
            <bdi dir="ltr">
              {order.slot.start}–{order.slot.end}
            </bdi>
            )
          </p>
        ) : null}
        {order.paymentStatus === 'paid' && order.refundStatus !== 'full' ? (
          <div className="mt-2">
            <RefundAsk client={client} order={order} done={reload} />
          </div>
        ) : null}
      </section>

      {order.status === 'delivered' ? (
        <ProofPhoto client={client} orderId={order.id} />
      ) : null}

      <section>
        <h3 className="mb-1 text-sm font-semibold text-muted">History</h3>
        <ol className="border-s-2 border-primary ps-3 text-sm">
          {order.history.map((event) => (
            <li key={`${event.status}-${event.at}`} className="py-0.5">
              <StatusBadge status={event.status} />{' '}
              <span className="text-muted">
                {formatTime(event.at, order.timeZone)}
                {event.note ? ` (${event.note})` : ''}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/** The photo the driver took at the door, for people who dispatch. */
function ProofPhoto({
  client,
  orderId,
}: {
  client: SessionClient;
  orderId: string;
}) {
  const [photo, setPhoto] = useState<string>();
  const { busy, error, run } = useAction();
  return (
    <section className="flex flex-col gap-2">
      <Button
        size="sm"
        variant="secondary"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            const proof = await client.call((api) =>
              api.deliveryPhoto(orderId),
            );
            setPhoto(`data:${proof.contentType};base64,${proof.data}`);
          })
        }
      >
        Proof photo
      </Button>
      {error ? <Alert tone="error" title={error} /> : null}
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photo}
          alt="Parcel at the door"
          className="max-w-xs rounded-xl"
        />
      ) : null}
    </section>
  );
}
