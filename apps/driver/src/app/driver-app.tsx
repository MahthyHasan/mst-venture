'use client';

import type { Order } from '@mst/contracts';
import {
  Alert,
  Button,
  EmptyState,
  formatMoney,
  moneyInput,
  OrderCard,
  PageShell,
  parseMoney,
  SignIn,
  Spinner,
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
      <PageShell title="MST Venture Driver">
        <Spinner label="Loading" />
      </PageShell>
    );
  }
  if (!user) {
    return (
      <PageShell title="MST Venture Driver" subtitle="Driver sign-in">
        <SignIn client={client} demoAccounts={DEMO} />
      </PageShell>
    );
  }
  return (
    <PageShell title="MST Venture Driver" subtitle={user.name}>
      <Button variant="secondary" onClick={() => void client.signOut()}>
        Sign out
      </Button>
      <Jobs key={user.id} client={client} userId={user.id} />
    </PageShell>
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
  if (jobs.data.orders.length === 0) {
    return (
      <EmptyState title="No deliveries assigned">
        New jobs appear here automatically.
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {jobs.data.orders.map((order) => (
        <Job
          key={order.id}
          client={client}
          order={order}
          reload={jobs.reload}
        />
      ))}
    </div>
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
  const place = `${order.address.line}, ${order.address.areaName}`;

  return (
    <OrderCard order={order}>
      <div className="flex flex-wrap gap-4 text-sm font-semibold text-primary underline">
        <a href={`tel:${order.recipient.phone}`}>Call recipient</a>
        <a
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`}
          target="_blank"
          rel="noreferrer"
        >
          Open in maps
        </a>
      </div>
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      {order.status === 'ready_for_dispatch' ? (
        <Button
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
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            {needsCash ? (
              <TextField
                label={`Cash received (${order.currency})`}
                hint={`Collect ${formatMoney(order.totals.grandTotal, order.currency)} (${moneyInput(order.totals.grandTotal)})`}
                inputMode="decimal"
                required
                value={cash}
                onChange={(event) => setCash(event.target.value)}
              />
            ) : null}
            <Button type="submit" disabled={action.busy}>
              Complete delivery
            </Button>
          </form>
          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <TextField
              label="Could not deliver? Give the reason"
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
        </>
      )}
    </OrderCard>
  );
}
