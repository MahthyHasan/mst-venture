'use client';

import type {
  Adjustment,
  CountryCode,
  Inventory,
  Transfer,
  User,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatTime,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { OutboxPanel, PurchasingView } from './purchasing-view';
import { COUNTRY_NAMES, type Scope } from './portal-shared';

const select =
  'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';

const TIME_ZONE: Record<CountryCode, string> = {
  LK: 'Asia/Colombo',
  QA: 'Asia/Qatar',
};

const day = (iso?: string) => (iso ? iso.slice(0, 10) : 'Never expires');

// ---- Stock ----------------------------------------------------------------

function StockTab({
  client,
  user,
  inventory,
  scope,
}: {
  client: SessionClient;
  user: User;
  inventory: Inventory;
  scope: Scope;
}) {
  const [search, setSearch] = useState('');
  const [books, setBooks] = useState<string>();
  const { busy, error, run } = useAction();
  const admin = user.roles.some(
    (r) => r.role === 'super_admin' || r.role === 'country_admin',
  );
  const term = search.trim().toLowerCase();
  const rows = inventory.batches.filter(
    (b) =>
      (scope === 'all' || b.countryCode === scope) &&
      `${b.name} ${b.sku} ${b.batchNumber} ${b.warehouseName}`
        .toLowerCase()
        .includes(term),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <TextField
            label="Search stock"
            type="search"
            placeholder="Product, SKU, batch or warehouse"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {admin ? (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await client.call((api) => api.reconciliation());
                setBooks(
                  result.mismatches.length === 0
                    ? `The books balance: ${result.batches} batches and ${result.offers} offers agree with their history.`
                    : `${result.mismatches.length} differences found. Tell the developer before changing any stock.`,
                );
              })
            }
          >
            Check the books
          </Button>
        ) : null}
      </div>
      {books ? (
        <Alert
          tone={books.startsWith('The books') ? 'success' : 'error'}
          title={books}
        />
      ) : null}
      {error ? <Alert tone="error" title={error} /> : null}
      {rows.length === 0 ? (
        <EmptyState title="No stock found" />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface shadow-sm">
          <table className="w-full min-w-[40rem] text-start">
            <thead className="bg-surface-muted text-sm">
              <tr>
                {[
                  'Warehouse',
                  'Product',
                  'Batch',
                  'Expires',
                  'Free',
                  'Held',
                ].map((h) => (
                  <th key={h} scope="col" className="px-4 py-3 text-start">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2.5">{b.warehouseName}</td>
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{b.name}</span>{' '}
                    <span className="text-sm text-muted" dir="ltr">
                      {b.sku}
                    </span>
                  </td>
                  <td className="px-4 py-2.5" dir="ltr">
                    {b.batchNumber}
                  </td>
                  <td className="px-4 py-2.5">
                    {day(b.expiresAt)}{' '}
                    {b.expired ? <Badge tone="error">Expired</Badge> : null}
                  </td>
                  <td className="px-4 py-2.5 font-semibold">{b.quantity}</td>
                  <td className="px-4 py-2.5 text-muted">{b.reserved}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---- Alerts ---------------------------------------------------------------

function AlertsTab({
  client,
  userId,
}: {
  client: SessionClient;
  userId: string;
}) {
  const alerts = useLoad(
    `alerts-${userId}`,
    () => client.call((api) => api.stockAlerts()),
    15_000,
  );
  if (!alerts.data) {
    return alerts.error ? (
      <Alert tone="error" title={alerts.error} />
    ) : (
      <Spinner label="Loading alerts" />
    );
  }
  if (alerts.data.alerts.length === 0) {
    return (
      <EmptyState title="Nothing needs attention">
        Running low and nearly expired stock shows up here.
      </EmptyState>
    );
  }
  return (
    <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      {alerts.data.alerts.map((a) => (
        <li
          key={a.id}
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4 last:border-b-0"
        >
          <div>
            <p className="font-medium">
              {a.name}{' '}
              <span className="text-sm text-muted" dir="ltr">
                {a.sku}
              </span>
            </p>
            <p className="text-sm text-muted">
              {COUNTRY_NAMES[a.countryCode]}
              {a.kind === 'near_expiry'
                ? ` · batch ${a.batchNumber ?? ''} in ${a.warehouseName ?? ''}: ${a.quantity} expire on ${day(a.expiresAt)}`
                : ` · only ${a.quantity} free`}
            </p>
          </div>
          <Badge tone={a.kind === 'low_stock' ? 'warning' : 'error'}>
            {a.kind === 'low_stock' ? 'Running low' : 'Nearly expired'}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

// ---- Corrections ----------------------------------------------------------

function CorrectionsTab({
  client,
  user,
  inventory,
}: {
  client: SessionClient;
  user: User;
  inventory: Inventory;
}) {
  const list = useLoad(
    `adjustments-${user.id}`,
    () => client.call((api) => api.adjustments()),
    10_000,
  );
  const [form, setForm] = useState({
    warehouseId: inventory.warehouses[0]?.id ?? '',
    productId: '',
    batchNumber: '',
    change: '',
    expiresOn: '',
    reason: '',
  });
  const { busy, error, run } = useAction();
  const admin = user.roles.some(
    (r) => r.role === 'super_admin' || r.role === 'country_admin',
  );
  const warehouse = inventory.warehouses.find((w) => w.id === form.warehouseId);
  const products = inventory.products.filter(
    (p) => p.countryCode === warehouse?.countryCode,
  );
  const change = Number(form.change);

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">Ask for a correction</h2>
        <p className="text-sm text-muted">
          Use a minus for stock that was lost or damaged and a plus for stock
          that was found. Nothing changes until someone else approves it.
        </p>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await client.call((api) =>
                api.requestAdjustment({
                  warehouseId: form.warehouseId,
                  productId: form.productId || products[0]!.id,
                  quantityChange: change,
                  reason: form.reason,
                  ...(form.batchNumber && { batchNumber: form.batchNumber }),
                  ...(form.expiresOn &&
                    change > 0 && { expiresOn: form.expiresOn }),
                }),
              );
              setForm({
                ...form,
                change: '',
                reason: '',
                batchNumber: '',
                expiresOn: '',
              });
              list.reload();
            });
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Warehouse
            <select
              className={select}
              value={form.warehouseId}
              onChange={(e) =>
                setForm({ ...form, warehouseId: e.target.value, productId: '' })
              }
            >
              {inventory.warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Product
            <select
              className={select}
              value={form.productId || products[0]?.id}
              onChange={(e) => setForm({ ...form, productId: e.target.value })}
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <TextField
            label="Change in units"
            inputMode="numeric"
            required
            hint="Such as -3 or 12"
            value={form.change}
            onChange={(e) => setForm({ ...form, change: e.target.value })}
          />
          <TextField
            label="Batch (optional)"
            dir="ltr"
            value={form.batchNumber}
            onChange={(e) => setForm({ ...form, batchNumber: e.target.value })}
          />
          {change > 0 ? (
            <TextField
              label="Expires on (optional)"
              type="date"
              hint="For a new batch"
              value={form.expiresOn}
              onChange={(e) => setForm({ ...form, expiresOn: e.target.value })}
            />
          ) : null}
          <div className="sm:col-span-2">
            <TextField
              label="Why"
              required
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </div>
          <div className="sm:col-span-2">
            <Button
              type="submit"
              disabled={busy || !Number.isInteger(change) || change === 0}
            >
              Send the request
            </Button>
          </div>
        </form>
        {error ? <Alert tone="error" title={error} /> : null}
      </Card>

      {!list.data ? (
        list.error ? (
          <Alert tone="error" title={list.error} />
        ) : (
          <Spinner label="Loading requests" />
        )
      ) : list.data.adjustments.length === 0 ? (
        <EmptyState title="No requests yet" />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {list.data.adjustments.map((a) => (
            <AdjustmentRow
              key={a.id}
              client={client}
              a={a}
              canDecide={admin}
              reload={list.reload}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function AdjustmentRow({
  client,
  a,
  canDecide,
  reload,
}: {
  client: SessionClient;
  a: Adjustment;
  canDecide: boolean;
  reload: () => void;
}) {
  const { busy, error, run } = useAction();
  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">
            {a.name}{' '}
            <span dir="ltr">
              {a.quantityChange > 0 ? '+' : ''}
              {a.quantityChange}
            </span>
          </p>
          <p className="text-sm text-muted">
            {a.warehouseName} · batch {a.batchNumber} · {a.reason}
          </p>
          <p className="text-sm text-muted">
            Asked by {a.requestedByName ?? 'someone'}
            {a.decidedByName ? `, ${a.status} by ${a.decidedByName}` : ''}
            {a.decisionNote ? ` (${a.decisionNote})` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge
            tone={
              a.status === 'approved'
                ? 'success'
                : a.status === 'rejected'
                  ? 'error'
                  : 'warning'
            }
          >
            {a.status === 'pending'
              ? 'Waiting'
              : a.status === 'approved'
                ? 'Approved'
                : 'Rejected'}
          </Badge>
          {a.status === 'pending' && canDecide ? (
            <>
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await client.call((api) => api.approveAdjustment(a.id));
                    reload();
                  })
                }
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await client.call((api) => api.rejectAdjustment(a.id));
                    reload();
                  })
                }
              >
                Reject
              </Button>
            </>
          ) : null}
        </div>
      </div>
      {error ? <Alert tone="error" title={error} /> : null}
    </li>
  );
}

// ---- Transfers ------------------------------------------------------------

function TransfersTab({
  client,
  user,
  inventory,
}: {
  client: SessionClient;
  user: User;
  inventory: Inventory;
}) {
  const list = useLoad(
    `transfers-${user.id}`,
    () => client.call((api) => api.transfers()),
    10_000,
  );
  const [form, setForm] = useState({
    from: '',
    to: '',
    productId: '',
    quantity: '',
  });
  const { busy, error, run } = useAction();
  const from = form.from || inventory.warehouses[0]?.id || '';
  const source = inventory.warehouses.find((w) => w.id === from);
  const targets = inventory.warehouses.filter(
    (w) => w.id !== from && w.countryCode === source?.countryCode,
  );
  const to = form.to || targets[0]?.id || '';
  const products = inventory.products.filter(
    (p) => p.countryCode === source?.countryCode,
  );

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-3">
        <h2 className="text-lg font-bold">Send stock to another warehouse</h2>
        <p className="text-sm text-muted">
          Between warehouses of one country. Stock on the way is not for sale
          until it is received.
        </p>
        {targets.length === 0 ? (
          <p className="text-sm text-muted">
            This country needs a second warehouse first (Setup).
          </p>
        ) : (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await client.call((api) =>
                  api.createTransfer({
                    fromWarehouseId: from,
                    toWarehouseId: to,
                    lines: [
                      {
                        productId: form.productId || products[0]!.id,
                        quantity: Number(form.quantity),
                      },
                    ],
                  }),
                );
                setForm({ ...form, quantity: '' });
                list.reload();
              });
            }}
          >
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              From
              <select
                className={select}
                value={from}
                onChange={(e) =>
                  setForm({
                    ...form,
                    from: e.target.value,
                    to: '',
                    productId: '',
                  })
                }
              >
                {inventory.warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              To
              <select
                className={select}
                value={to}
                onChange={(e) => setForm({ ...form, to: e.target.value })}
              >
                {targets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Product
              <select
                className={select}
                value={form.productId || products[0]?.id}
                onChange={(e) =>
                  setForm({ ...form, productId: e.target.value })
                }
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <TextField
              label="Units"
              inputMode="numeric"
              required
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: e.target.value })}
            />
            <div className="sm:col-span-2">
              <Button
                type="submit"
                disabled={busy || !(Number(form.quantity) > 0)}
              >
                Send
              </Button>
            </div>
          </form>
        )}
        {error ? <Alert tone="error" title={error} /> : null}
      </Card>

      {!list.data ? (
        list.error ? (
          <Alert tone="error" title={list.error} />
        ) : (
          <Spinner label="Loading transfers" />
        )
      ) : list.data.transfers.length === 0 ? (
        <EmptyState title="No transfers yet" />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {list.data.transfers.map((t) => (
            <TransferRow
              key={t.id}
              client={client}
              t={t}
              reload={list.reload}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function TransferRow({
  client,
  t,
  reload,
}: {
  client: SessionClient;
  t: Transfer;
  reload: () => void;
}) {
  const { busy, error, run } = useAction();
  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium" dir="ltr">
            {t.number}
          </p>
          <p className="text-sm text-muted">
            {t.fromName} to {t.toName} ·{' '}
            {formatTime(t.createdAt, TIME_ZONE[t.countryCode])}
          </p>
          <p className="text-sm">
            {t.lines.map((l) => `${l.quantity} × ${l.name}`).join(', ')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge
            tone={
              t.status === 'received'
                ? 'success'
                : t.status === 'cancelled'
                  ? 'neutral'
                  : 'warning'
            }
          >
            {t.status === 'in_transit'
              ? 'On the way'
              : t.status === 'received'
                ? 'Received'
                : 'Sent back'}
          </Badge>
          {t.status === 'in_transit' ? (
            <>
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await client.call((api) => api.receiveTransfer(t.id));
                    reload();
                  })
                }
              >
                Receive
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await client.call((api) => api.cancelTransfer(t.id));
                    reload();
                  })
                }
              >
                Send back
              </Button>
            </>
          ) : null}
        </div>
      </div>
      {error ? <Alert tone="error" title={error} /> : null}
    </li>
  );
}

// ---- The page -------------------------------------------------------------

const TABS = [
  ['stock', 'Stock'],
  ['alerts', 'Alerts'],
  ['corrections', 'Corrections'],
  ['transfers', 'Transfers'],
  ['purchasing', 'Purchasing'],
  ['work', 'Background work'],
] as const;
type Tab = (typeof TABS)[number][0];

/** Stock by warehouse and batch, corrections, transfers, buying and alerts. */
export function InventoryView({
  client,
  user,
  scope,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
}) {
  const [tab, setTab] = useState<Tab>('stock');
  const inventory = useLoad(
    `inventory-${user.id}`,
    () => client.call((api) => api.inventoryStock()),
    15_000,
  );
  const admin = user.roles.some(
    (r) => r.role === 'super_admin' || r.role === 'country_admin',
  );
  const tabs = TABS.filter(([id]) => admin || id !== 'work');

  return (
    <div className="flex flex-col gap-5">
      <div
        role="tablist"
        aria-label="Inventory"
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
      {!inventory.data ? (
        inventory.error ? (
          <Alert tone="error" title={inventory.error} />
        ) : (
          <Spinner label="Loading stock" />
        )
      ) : tab === 'stock' ? (
        <StockTab
          client={client}
          user={user}
          inventory={inventory.data}
          scope={scope}
        />
      ) : tab === 'alerts' ? (
        <AlertsTab client={client} userId={user.id} />
      ) : tab === 'corrections' ? (
        <CorrectionsTab
          client={client}
          user={user}
          inventory={inventory.data}
        />
      ) : tab === 'transfers' ? (
        <TransfersTab client={client} user={user} inventory={inventory.data} />
      ) : tab === 'purchasing' ? (
        <PurchasingView
          client={client}
          user={user}
          inventory={inventory.data}
        />
      ) : (
        <OutboxPanel client={client} />
      )}
    </div>
  );
}
