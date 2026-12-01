'use client';

import type { CurrencyCode, Order } from '@mst/contracts';
import {
  Alert,
  Button,
  EmptyState,
  formatMoney,
  formatTime,
  Spinner,
  StatCard,
  StatusBadge,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { COUNTRY_NAMES, NEXT_STEP, type Scope } from './portal-shared';

const LOW_STOCK = 5;

export function Overview({
  client,
  userId,
  scope,
  open,
}: {
  client: SessionClient;
  userId: string;
  scope: Scope;
  open: (page: 'orders' | 'stock') => void;
}) {
  const orders = useLoad(
    `orders-${userId}`,
    () => client.call((api) => api.staffOrders()),
    4_000,
  );
  const stock = useLoad(
    `stock-${userId}`,
    () => client.call((api) => api.stock()),
    8_000,
  );
  const action = useAction();

  if (!orders.data || !stock.data) {
    const error = orders.error ?? stock.error;
    return error ? (
      <Alert tone="error" title={error} />
    ) : (
      <Spinner label="Loading the overview" />
    );
  }

  const inScope = <T extends { countryCode: string }>(items: T[]) =>
    items.filter((item) => scope === 'all' || item.countryCode === scope);
  const list = inScope(orders.data.orders);
  const items = inScope(stock.data.items);

  const active = list.filter(
    (o) => o.status !== 'delivered' && o.status !== 'cancelled',
  );
  const needsAction = list.filter((o) =>
    ['confirmed', 'picking', 'packed'].includes(o.status),
  );
  const onTheRoad = list.filter((o) => o.status === 'out_for_delivery');
  const lowStock = items.filter(
    (i) => i.isAvailable && i.available <= LOW_STOCK,
  );

  // Sales are kept apart by currency: LKR and QAR are never added together.
  const sales = new Map<CurrencyCode, number>();
  for (const order of list) {
    if (order.status === 'delivered') {
      sales.set(
        order.currency,
        (sales.get(order.currency) ?? 0) + order.totals.grandTotal,
      );
    }
  }

  const attention = list
    .filter((o) =>
      ['confirmed', 'ready_for_dispatch', 'delivery_failed'].includes(o.status),
    )
    .slice(0, 6);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Open orders" value={active.length} />
        <StatCard
          label="Waiting for the warehouse"
          value={needsAction.length}
          tone={needsAction.length > 0 ? 'attention' : 'neutral'}
        />
        <StatCard label="Out for delivery" value={onTheRoad.length} />
        <StatCard
          label="Low stock products"
          value={lowStock.length}
          note={`${LOW_STOCK} or fewer free`}
          tone={lowStock.length > 0 ? 'attention' : 'neutral'}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {sales.size === 0 ? (
          <StatCard
            label="Delivered sales"
            value="—"
            note="Appears after the first delivery"
          />
        ) : (
          [...sales].map(([currency, amount]) => (
            <StatCard
              key={currency}
              tone="good"
              label={`Delivered sales · ${currency}`}
              value={formatMoney(amount, currency)}
              note="Kept separate by currency"
            />
          ))
        )}
      </div>

      <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Needs your attention</h2>
          <Button variant="ghost" size="sm" onClick={() => open('orders')}>
            All orders
          </Button>
        </div>
        {action.error ? <Alert tone="error" title={action.error} /> : null}
        {attention.length === 0 ? (
          <EmptyState title="Nothing is waiting">
            New orders show up here as they arrive.
          </EmptyState>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {attention.map((order) => (
              <AttentionRow
                key={order.id}
                order={order}
                busy={action.busy}
                advance={(to) =>
                  void action.run(async () => {
                    await client.call((api) => api.advanceOrder(order.id, to));
                    orders.reload();
                  })
                }
                open={() => open('orders')}
              />
            ))}
          </ul>
        )}
      </section>

      {lowStock.length > 0 ? (
        <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Running low</h2>
            <Button variant="ghost" size="sm" onClick={() => open('stock')}>
              Manage stock
            </Button>
          </div>
          <ul className="flex flex-col divide-y divide-border text-sm">
            {lowStock.slice(0, 6).map((item) => (
              <li key={item.id} className="flex justify-between gap-3 py-2">
                <span>
                  {item.name}{' '}
                  <span className="text-muted">
                    · {COUNTRY_NAMES[item.countryCode]}
                  </span>
                </span>
                <span className="font-semibold text-warning">
                  {item.available} left
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function AttentionRow({
  order,
  busy,
  advance,
  open,
}: {
  order: Order;
  busy: boolean;
  advance: (to: 'picking') => void;
  open: () => void;
}) {
  const step = NEXT_STEP[order.status];
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div>
        <p className="font-semibold">
          <bdi dir="ltr">{order.orderNumber}</bdi>{' '}
          <span className="font-normal text-muted">
            · {order.recipient.name}, {order.address.areaName}
          </span>
        </p>
        <p className="text-sm text-muted">
          {formatTime(order.createdAt, order.timeZone)} ·{' '}
          {formatMoney(order.totals.grandTotal, order.currency)}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <StatusBadge status={order.status} />
        {order.status === 'confirmed' && step ? (
          <Button size="sm" disabled={busy} onClick={() => advance('picking')}>
            {step.label}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={open}>
            Open
          </Button>
        )}
      </div>
    </li>
  );
}
