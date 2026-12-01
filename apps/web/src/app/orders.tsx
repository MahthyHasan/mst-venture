'use client';

import type { BuyerOrder } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  formatMoney,
  formatTime,
  OrderProgress,
  Spinner,
  statusLabels,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';

function OrderPanel({
  order,
  busy,
  cancel,
}: {
  order: BuyerOrder;
  busy: boolean;
  cancel: () => void;
}) {
  const money = (amount: number) => formatMoney(amount, order.currency);
  const active = order.status !== 'delivered' && order.status !== 'cancelled';

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">
            Order <bdi dir="ltr">{order.orderNumber}</bdi>
          </h2>
          <p className="text-sm text-muted">
            Placed {formatTime(order.createdAt, order.timeZone)}
          </p>
        </div>
        <Badge tone={order.status === 'delivered' ? 'success' : 'neutral'}>
          {statusLabels[order.status]}
        </Badge>
      </header>

      <OrderProgress status={order.status} />

      {active ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-primary-soft p-4">
          <div>
            <p className="text-sm font-medium text-primary">
              Delivery code for the recipient
            </p>
            <p className="text-sm text-muted">
              Give this to the driver when the order arrives.
            </p>
          </div>
          <p
            dir="ltr"
            className="rounded-lg bg-surface px-4 py-2 font-mono text-2xl font-bold tracking-[0.25em]"
          >
            {order.deliveryCode}
          </p>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="mb-1 text-sm font-semibold text-muted">Items</h3>
          <ul className="flex flex-col gap-1 text-sm">
            {order.lines.map((line) => (
              <li key={line.productId} className="flex justify-between gap-3">
                <span>
                  {line.quantity} × {line.name}
                </span>
                <span>{money(line.lineTotal)}</span>
              </li>
            ))}
            <li className="flex justify-between gap-3 text-muted">
              <span>Delivery</span>
              <span>{money(order.totals.deliveryFee)}</span>
            </li>
            <li className="flex justify-between gap-3 border-t border-border pt-1 font-bold">
              <span>Total</span>
              <span>{money(order.totals.grandTotal)}</span>
            </li>
          </ul>
        </div>
        <div className="text-sm">
          <h3 className="mb-1 font-semibold text-muted">Delivery</h3>
          <p>
            {order.recipient.name} ·{' '}
            <bdi dir="ltr">{order.recipient.phone}</bdi>
          </p>
          <p>
            {order.address.line}, {order.address.areaName}
          </p>
          {order.driver ? (
            <p className="mt-1">Driver: {order.driver.name}</p>
          ) : null}
          <p className="mt-1 text-muted">
            {order.paymentMethod === 'test_card'
              ? 'Test card'
              : 'Cash on delivery'}{' '}
            · {order.paymentStatus}
          </p>
        </div>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-primary">
          Order history
        </summary>
        <ol className="mt-2 border-s-2 border-primary ps-3">
          {order.history.map((event) => (
            <li key={`${event.status}-${event.at}`} className="py-0.5">
              {statusLabels[event.status]}
              <span className="text-muted">
                {' '}
                — {formatTime(event.at, order.timeZone)}
                {event.note ? ` (${event.note})` : ''}
              </span>
            </li>
          ))}
        </ol>
      </details>

      {order.status === 'confirmed' ? (
        <div>
          <Button variant="danger" disabled={busy} onClick={cancel}>
            Cancel order
          </Button>
        </div>
      ) : null}
    </article>
  );
}

export function MyOrders({
  client,
  userId,
}: {
  client: SessionClient;
  userId: string;
}) {
  const orders = useLoad(
    `my-orders-${userId}`,
    () => client.call((api) => api.myOrders()),
    4_000,
  );
  const action = useAction();

  if (!orders.data) {
    return orders.error ? (
      <Alert tone="error" title={orders.error} />
    ) : (
      <Spinner label="Loading your orders" />
    );
  }
  if (orders.data.orders.length === 0) {
    return (
      <EmptyState title="No orders yet">
        Your orders and their delivery progress appear here.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      {orders.data.orders.map((order) => (
        <OrderPanel
          key={order.id}
          order={order}
          busy={action.busy}
          cancel={() =>
            void action.run(async () => {
              await client.call((api) => api.cancelOrder(order.id));
              orders.reload();
            })
          }
        />
      ))}
    </div>
  );
}
