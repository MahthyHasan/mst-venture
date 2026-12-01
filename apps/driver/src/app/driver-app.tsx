'use client';

import type { Order } from '@mst/contracts';
import {
  Alert,
  Button,
  EmptyState,
  formatMoney,
  Icon,
  Logo,
  moneyInput,
  parseMoney,
  SignIn,
  Spinner,
  StatusBadge,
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
        { label: 'Driver, Sri Lanka', email: 'lk.driver@demo.test' },
        { label: 'Driver, Qatar', email: 'qa.driver@demo.test' },
      ];

export function DriverApp() {
  const isBrowser = useIsBrowser();
  const { client, user } = useSession(API_URL, 'mst-driver-session');

  if (!isBrowser) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner label="Loading" />
      </div>
    );
  }
  if (!user) {
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 p-5">
        <Logo subtitle="Driver app" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Welcome back</h1>
          <p className="text-muted">Sign in to see today&rsquo;s deliveries.</p>
        </div>
        <SignIn client={client} demoAccounts={DEMO} />
      </main>
    );
  }
  return (
    <>
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-md items-center justify-between gap-3 px-4">
          <Logo subtitle="Driver" />
          <Button
            variant="ghost"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => void client.signOut()}
          >
            Sign out
          </Button>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 p-4">
        <p className="text-sm text-muted">Signed in as {user.name}</p>
        <Jobs key={user.id} client={client} userId={user.id} />
      </main>
    </>
  );
}

function Jobs({ client, userId }: { client: SessionClient; userId: string }) {
  const jobs = useLoad(
    `jobs-${userId}`,
    () => client.call((api) => api.driverJobs()),
    4_000,
  );

  if (!jobs.data) {
    return jobs.error ? (
      <Alert tone="error" title={jobs.error} />
    ) : (
      <Spinner label="Loading your deliveries" />
    );
  }
  const list = jobs.data.orders;
  if (list.length === 0) {
    return (
      <EmptyState title="No deliveries assigned">
        New jobs appear here automatically.
      </EmptyState>
    );
  }
  return (
    <>
      <h1 className="text-xl font-bold">
        {list.length} {list.length === 1 ? 'delivery' : 'deliveries'} for you
      </h1>
      {list.map((order) => (
        <Job
          key={order.id}
          client={client}
          order={order}
          reload={jobs.reload}
        />
      ))}
    </>
  );
}

function Job({
  client,
  order,
  reload,
}: {
  client: SessionClient;
  order: Order;
  reload: () => void;
}) {
  const [code, setCode] = useState('');
  const [cash, setCash] = useState('');
  const [reason, setReason] = useState('');
  const action = useAction();
  const act = (request: Parameters<SessionClient['call']>[0]) =>
    void action.run(async () => {
      await client.call(request);
      reload();
    });
  const needsCash = order.paymentMethod === 'cash_on_delivery';
  const total = formatMoney(order.totals.grandTotal, order.currency);
  const place = `${order.address.line}, ${order.address.areaName}`;

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">
            <bdi dir="ltr">{order.orderNumber}</bdi>
          </h2>
          <p className="text-sm text-muted">
            {order.lines.reduce((sum, l) => sum + l.quantity, 0)} items ·{' '}
            {order.address.areaName}
          </p>
        </div>
        <StatusBadge status={order.status} />
      </header>

      <section className="flex flex-col gap-2 rounded-xl bg-surface-muted p-3">
        <p className="font-semibold">{order.recipient.name}</p>
        <p className="text-sm">{place}</p>
        {order.recipient.instructions ? (
          <p className="text-sm text-muted">“{order.recipient.instructions}”</p>
        ) : null}
        <div className="mt-1 grid grid-cols-2 gap-2">
          <a
            href={`tel:${order.recipient.phone}`}
            className="flex min-h-11 items-center justify-center rounded-xl border border-border bg-surface text-sm font-semibold hover:border-primary"
          >
            Call
          </a>
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface text-sm font-semibold hover:border-primary"
          >
            {Icon.pin({ width: 16, height: 16 })} Navigate
          </a>
        </div>
      </section>

      {needsCash ? (
        <div className="flex items-center justify-between rounded-xl bg-warning-soft px-4 py-3">
          <span className="text-sm font-medium text-warning">Collect cash</span>
          <span className="text-xl font-bold">{total}</span>
        </div>
      ) : (
        <p className="rounded-xl bg-primary-soft px-4 py-3 text-sm font-medium text-primary">
          Already paid. Do not collect money.
        </p>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-primary">
          Parcel contents
        </summary>
        <ul className="mt-2">
          {order.lines.map((line) => (
            <li key={line.productId}>
              {line.quantity} × {line.name} ({line.unit})
            </li>
          ))}
        </ul>
      </details>

      {action.error ? <Alert tone="error" title={action.error} /> : null}

      {order.status === 'ready_for_dispatch' ? (
        <Button
          size="lg"
          disabled={action.busy}
          onClick={() => act((api) => api.startDelivery(order.id))}
        >
          Collect parcel and start delivery
        </Button>
      ) : (
        <>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              act((api) =>
                api.completeDelivery(order.id, {
                  code,
                  ...(needsCash && { cashCollected: parseMoney(cash) ?? 0 }),
                }),
              );
            }}
          >
            <TextField
              label="Delivery code from the recipient"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            {needsCash ? (
              <TextField
                label={`Cash received (${order.currency})`}
                hint={`Collect ${total} (${moneyInput(order.totals.grandTotal)})`}
                inputMode="decimal"
                required
                value={cash}
                onChange={(event) => setCash(event.target.value)}
              />
            ) : null}
            <Button type="submit" size="lg" disabled={action.busy}>
              Complete delivery
            </Button>
          </form>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium text-danger">
              Could not deliver?
            </summary>
            <div className="mt-3 flex flex-col gap-3">
              <TextField
                label="Reason"
                placeholder="Nobody at home, wrong address…"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
              <Button
                variant="danger"
                disabled={action.busy || reason.trim().length < 3}
                onClick={() => act((api) => api.failDelivery(order.id, reason))}
              >
                Report failed delivery
              </Button>
            </div>
          </details>
        </>
      )}
    </article>
  );
}
