'use client';

import type {
  CountryCode,
  Driver,
  Order,
  OrderStatus,
  StockItem,
  User,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatMoney,
  moneyInput,
  OrderCard,
  PageShell,
  parseMoney,
  SignIn,
  Spinner,
  statusLabels,
  TextField,
  useAction,
  useIsBrowser,
  useLoad,
  useSession,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const DEMO =
  process.env.NODE_ENV === 'production'
    ? []
    : [
        { label: 'Group admin', email: 'admin@demo.test' },
        { label: 'Sri Lanka operations', email: 'lk.ops@demo.test' },
        { label: 'Qatar operations', email: 'qa.ops@demo.test' },
      ];

const countryNames: Record<CountryCode, string> = {
  LK: 'Sri Lanka',
  QA: 'Qatar',
};

const nextStep: Partial<
  Record<
    OrderStatus,
    { to: 'picking' | 'packed' | 'ready_for_dispatch'; label: string }
  >
> = {
  confirmed: { to: 'picking', label: 'Start picking' },
  picking: { to: 'packed', label: 'Mark as packed' },
  packed: { to: 'ready_for_dispatch', label: 'Ready for dispatch' },
};

export function Portal() {
  const isBrowser = useIsBrowser();
  const { client, user } = useSession(API_URL, 'mst-portal-session');

  if (!isBrowser) {
    return (
      <PageShell title="MST Venture Portal">
        <Spinner label="Loading" />
      </PageShell>
    );
  }
  if (!user) {
    return (
      <PageShell title="MST Venture Portal" subtitle="Staff sign-in">
        <SignIn client={client} demoAccounts={DEMO} />
      </PageShell>
    );
  }

  // Keyed by user, so the next person starts with a fresh tab and filter.
  return <Workspace key={user.id} client={client} user={user} />;
}

function Workspace({ client, user }: { client: SessionClient; user: User }) {
  const [tab, setTab] = useState<'orders' | 'stock'>('orders');
  const [country, setCountry] = useState<CountryCode | 'all'>('all');
  const staffRoles = user.roles.filter((r) => r.role !== 'driver');
  const countries: CountryCode[] = staffRoles.some((r) => !r.countryCode)
    ? ['LK', 'QA']
    : [...new Set(staffRoles.flatMap((r) => r.countryCode ?? []))];

  return (
    <PageShell
      title="MST Venture Portal"
      subtitle={`${user.name} · ${countries.map((c) => countryNames[c]).join(' and ') || 'No access'}`}
    >
      <nav className="flex flex-wrap gap-2">
        {(['orders', 'stock'] as const).map((name) => (
          <Button
            key={name}
            variant={tab === name ? 'primary' : 'secondary'}
            onClick={() => setTab(name)}
          >
            {name === 'orders' ? 'Orders' : 'Prices and stock'}
          </Button>
        ))}
        <Button
          variant="secondary"
          className="ms-auto"
          onClick={() => void client.signOut()}
        >
          Sign out
        </Button>
      </nav>
      {countries.length > 1 ? (
        <div className="flex flex-wrap gap-2" aria-label="Country">
          {(['all', ...countries] as const).map((code) => (
            <Button
              key={code}
              variant={country === code ? 'primary' : 'secondary'}
              onClick={() => setCountry(code)}
            >
              {code === 'all' ? 'Both countries' : countryNames[code]}
            </Button>
          ))}
        </div>
      ) : null}
      {countries.length === 0 ? (
        <Alert tone="error" title="This account has no staff access." />
      ) : tab === 'orders' ? (
        <Orders client={client} userId={user.id} country={country} />
      ) : (
        <Stock client={client} userId={user.id} country={country} />
      )}
    </PageShell>
  );
}

interface ListProps {
  client: SessionClient;
  userId: string;
  country: CountryCode | 'all';
}

function Orders({ client, userId, country }: ListProps) {
  const orders = useLoad(
    `orders-${userId}`,
    () => client.call((api) => api.staffOrders()),
    4_000,
  );
  const drivers = useLoad(`drivers-${userId}`, () =>
    client.call((api) => api.drivers()),
  );
  const action = useAction();
  const act = (request: Parameters<SessionClient['call']>[0]) =>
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
  const shown = orders.data.orders.filter(
    (order) => country === 'all' || order.countryCode === country,
  );
  const open = shown.filter(
    (o) => o.status !== 'delivered' && o.status !== 'cancelled',
  );

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        {open.length} open · {shown.length} in total. Updates automatically.
      </p>
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      {shown.length === 0 ? <EmptyState title="No orders yet" /> : null}
      {shown.map((order) => (
        <OrderCard key={order.id} order={order}>
          <OrderActions
            order={order}
            drivers={drivers.data?.drivers ?? []}
            busy={action.busy}
            act={act}
          />
        </OrderCard>
      ))}
    </div>
  );
}

function OrderActions({
  order,
  drivers,
  busy,
  act,
}: {
  order: Order;
  drivers: Driver[];
  busy: boolean;
  act: (request: Parameters<SessionClient['call']>[0]) => void;
}) {
  const step = nextStep[order.status];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {step ? (
        <>
          <Button
            disabled={busy}
            onClick={() => act((api) => api.advanceOrder(order.id, step.to))}
          >
            {step.label}
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() =>
              act((api) => api.advanceOrder(order.id, 'cancelled'))
            }
          >
            Cancel
          </Button>
        </>
      ) : null}
      {order.status === 'ready_for_dispatch' ? (
        <label className="flex items-center gap-2 text-sm font-medium">
          Driver
          <select
            className="min-h-11 rounded-lg border border-border bg-surface px-3"
            disabled={busy}
            value={order.driver?.id ?? ''}
            onChange={(event) => {
              const driverId = event.target.value;
              if (driverId) {
                act((api) => api.assignDriver(order.id, driverId));
              }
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
      {order.status === 'delivery_failed' ? (
        <>
          <span className="text-sm text-muted">
            {order.history.at(-1)?.note ?? statusLabels[order.status]}
          </span>
          <Button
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

function Stock({ client, userId, country }: ListProps) {
  const stock = useLoad(
    `stock-${userId}`,
    () => client.call((api) => api.stock()),
    8_000,
  );

  if (!stock.data) {
    return stock.error ? (
      <Alert tone="error" title={stock.error} />
    ) : (
      <Spinner label="Loading stock" />
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {stock.data.items
        .filter((item) => country === 'all' || item.countryCode === country)
        .map((item) => (
          <li key={item.id}>
            <StockRow client={client} item={item} reload={stock.reload} />
          </li>
        ))}
    </ul>
  );
}

function StockRow({
  client,
  item,
  reload,
}: {
  client: SessionClient;
  item: StockItem;
  reload: () => void;
}) {
  const [price, setPrice] = useState<string>();
  const [received, setReceived] = useState('');
  const action = useAction();
  const save = (change: Parameters<SessionClient['api']['updateStock']>[1]) =>
    action.run(async () => {
      await client.call((api) => api.updateStock(item.id, change));
      setPrice(undefined);
      setReceived('');
      reload();
    });
  const newPrice = price === undefined ? undefined : parseMoney(price);
  const change = /^-?\d+$/.test(received) ? Number(received) : 0;

  return (
    <Card>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-semibold">
            {item.name}{' '}
            <span className="text-sm text-muted">
              {countryNames[item.countryCode]} · {item.sku}
            </span>
          </p>
          <Badge tone={item.isAvailable ? 'success' : 'neutral'}>
            {item.isAvailable ? 'On sale' : 'Hidden'}
          </Badge>
        </div>
        <p className="text-sm text-muted">
          {formatMoney(item.price, item.currency)} · {item.available} free ·{' '}
          {item.reserved} held for orders
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            label={`Price (${item.currency})`}
            inputMode="decimal"
            value={price ?? moneyInput(item.price)}
            onChange={(event) => setPrice(event.target.value)}
          />
          <Button
            variant="secondary"
            disabled={action.busy || !newPrice}
            onClick={() => void save({ price: newPrice })}
          >
            Save price
          </Button>
          <TextField
            label="Add or remove stock"
            inputMode="numeric"
            placeholder="10 or -2"
            value={received}
            onChange={(event) => setReceived(event.target.value)}
          />
          <Button
            variant="secondary"
            disabled={action.busy || change === 0}
            onClick={() =>
              void save({
                stockChange: change,
                reason: change > 0 ? 'stock received' : 'stock removed',
              })
            }
          >
            Update stock
          </Button>
          <Button
            variant="secondary"
            disabled={action.busy}
            onClick={() => void save({ isAvailable: !item.isAvailable })}
          >
            {item.isAvailable ? 'Hide' : 'Put on sale'}
          </Button>
        </div>
        {action.error ? <Alert tone="error" title={action.error} /> : null}
      </div>
    </Card>
  );
}
