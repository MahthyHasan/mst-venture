'use client';

import type { Inventory, PurchaseOrder, User } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatMoney,
  formatTime,
  parseMoney,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';

const select =
  'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';

const STATUS: Record<PurchaseOrder['status'], string> = {
  draft: 'Waiting for approval',
  approved: 'Approved',
  partially_received: 'Partly received',
  received: 'Received',
  cancelled: 'Cancelled',
};

// ---- Suppliers --------------------------------------------------------------

function Suppliers({
  client,
  inventory,
  userId,
}: {
  client: SessionClient;
  inventory: Inventory;
  userId: string;
}) {
  const list = useLoad(`suppliers-${userId}`, () =>
    client.call((api) => api.suppliers()),
  );
  const countries = [
    ...new Set(inventory.warehouses.map((w) => w.countryCode)),
  ];
  const [form, setForm] = useState({
    countryCode: '',
    code: '',
    name: '',
    email: '',
    phone: '',
  });
  const { busy, error, run } = useAction();

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">Suppliers</h2>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await client.call((api) =>
              api.createSupplier({
                countryCode: (form.countryCode || countries[0])! as 'LK' | 'QA',
                code: form.code,
                name: form.name,
                ...(form.email && { email: form.email }),
                ...(form.phone && { phone: form.phone }),
              }),
            );
            setForm({ ...form, code: '', name: '', email: '', phone: '' });
            list.reload();
          });
        }}
      >
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Country
          <select
            className={select}
            value={form.countryCode || countries[0]}
            onChange={(e) => setForm({ ...form, countryCode: e.target.value })}
          >
            {countries.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <TextField
          label="Short code"
          dir="ltr"
          required
          hint="Such as fresh-farms"
          value={form.code}
          onChange={(e) => setForm({ ...form, code: e.target.value })}
        />
        <TextField
          label="Name"
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <TextField
          label="Email (optional)"
          type="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <TextField
          label="Phone (optional)"
          type="tel"
          dir="ltr"
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
        />
        <div className="flex items-end">
          <Button type="submit" disabled={busy || countries.length === 0}>
            Add supplier
          </Button>
        </div>
      </form>
      {error ? <Alert tone="error" title={error} /> : null}
      {!list.data ? (
        list.error ? (
          <Alert tone="error" title={list.error} />
        ) : (
          <Spinner label="Loading suppliers" />
        )
      ) : list.data.suppliers.length === 0 ? (
        <EmptyState title="No suppliers yet" />
      ) : (
        <ul className="divide-y divide-border">
          {list.data.suppliers.map((s) => (
            <li
              key={s.id}
              className="flex items-center justify-between gap-2 py-2"
            >
              <span>
                <span className="font-medium">{s.name}</span>{' '}
                <span className="text-sm text-muted">
                  {s.countryCode} · {s.code}
                </span>
              </span>
              {!s.isActive ? <Badge>Not in use</Badge> : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---- New purchase order -------------------------------------------------------

function NewOrder({
  client,
  inventory,
  userId,
  done,
}: {
  client: SessionClient;
  inventory: Inventory;
  userId: string;
  done: () => void;
}) {
  const suppliers = useLoad(`po-suppliers-${userId}`, () =>
    client.call((api) => api.suppliers()),
  );
  const [form, setForm] = useState({
    supplierId: '',
    warehouseId: '',
    productId: '',
    quantity: '',
    cost: '',
    notes: '',
  });
  const { busy, error, run } = useAction();
  const active = (suppliers.data?.suppliers ?? []).filter((s) => s.isActive);
  const supplier = active.find((s) => s.id === form.supplierId) ?? active[0];
  const warehouses = inventory.warehouses.filter(
    (w) => w.countryCode === supplier?.countryCode,
  );
  const warehouseId =
    warehouses.find((w) => w.id === form.warehouseId)?.id ?? warehouses[0]?.id;
  const products = inventory.products.filter(
    (p) => p.countryCode === supplier?.countryCode,
  );
  const productId =
    products.find((p) => p.id === form.productId)?.id ?? products[0]?.id;
  const quantity = Number(form.quantity);
  const cost = parseMoney(form.cost);

  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-lg font-bold">New purchase order</h2>
      <p className="text-sm text-muted">
        Someone other than you approves it before goods can be received.
      </p>
      {active.length === 0 ? (
        <p className="text-sm text-muted">Add a supplier first.</p>
      ) : (
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await client.call((api) =>
                api.createPurchaseOrder({
                  supplierId: supplier!.id,
                  warehouseId: warehouseId!,
                  ...(form.notes && { notes: form.notes }),
                  lines: [{ productId: productId!, quantity, unitCost: cost! }],
                }),
              );
              setForm({ ...form, quantity: '', cost: '', notes: '' });
              done();
            });
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Supplier
            <select
              className={select}
              value={supplier?.id}
              onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
            >
              {active.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.countryCode})
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Deliver to
            <select
              className={select}
              value={warehouseId}
              onChange={(e) =>
                setForm({ ...form, warehouseId: e.target.value })
              }
            >
              {warehouses.map((w) => (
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
              value={productId}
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
            label="Units"
            inputMode="numeric"
            required
            value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: e.target.value })}
          />
          <TextField
            label="Cost of one unit"
            inputMode="decimal"
            required
            value={form.cost}
            onChange={(e) => setForm({ ...form, cost: e.target.value })}
          />
          <TextField
            label="Notes (optional)"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
          <div className="sm:col-span-2">
            <Button
              type="submit"
              disabled={
                busy || !warehouseId || !productId || !(quantity > 0) || !cost
              }
            >
              Create the order
            </Button>
          </div>
        </form>
      )}
      {error ? <Alert tone="error" title={error} /> : null}
    </Card>
  );
}

// ---- Orders and receiving ---------------------------------------------------

function OrderRow({
  client,
  order,
  canApprove,
  canReceive,
  reload,
}: {
  client: SessionClient;
  order: PurchaseOrder;
  canApprove: boolean;
  canReceive: boolean;
  reload: () => void;
}) {
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const outstanding = order.lines.filter(
    (l) => l.quantity - l.received - l.rejected > 0,
  );
  const [entry, setEntry] = useState<
    Record<
      string,
      {
        accepted: string;
        rejected: string;
        batch: string;
        expires: string;
        why: string;
      }
    >
  >({});
  const field = (productId: string) =>
    entry[productId] ?? {
      accepted: '',
      rejected: '',
      batch: '',
      expires: '',
      why: '',
    };
  const set = (productId: string, patch: Partial<ReturnType<typeof field>>) =>
    setEntry({ ...entry, [productId]: { ...field(productId), ...patch } });
  const lines = outstanding
    .map((l) => {
      const e = field(l.productId);
      const accepted = Number(e.accepted || 0);
      const rejected = Number(e.rejected || 0);
      return { l, e, accepted, rejected };
    })
    .filter((x) => x.accepted + x.rejected > 0);

  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium" dir="ltr">
            {order.number}
          </p>
          <p className="text-sm text-muted">
            {order.supplierName} to {order.warehouseName} ·{' '}
            {formatMoney(order.total, order.currency)} ·{' '}
            {formatTime(
              order.createdAt,
              order.countryCode === 'QA' ? 'Asia/Qatar' : 'Asia/Colombo',
            )}
          </p>
          <p className="text-sm">
            {order.lines
              .map((l) => `${l.received}/${l.quantity} × ${l.name}`)
              .join(', ')}
          </p>
          <p className="text-sm text-muted">
            Created by {order.createdByName ?? 'someone'}
            {order.approvedByName
              ? `, approved by ${order.approvedByName}`
              : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            tone={
              order.status === 'received'
                ? 'success'
                : order.status === 'cancelled'
                  ? 'neutral'
                  : 'warning'
            }
          >
            {STATUS[order.status]}
          </Badge>
          {order.status === 'draft' && canApprove ? (
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await client.call((api) =>
                    api.approvePurchaseOrder(order.id),
                  );
                  reload();
                })
              }
            >
              Approve
            </Button>
          ) : null}
          {(order.status === 'approved' ||
            order.status === 'partially_received') &&
          canReceive ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setOpen(!open)}
            >
              {open ? 'Close' : 'Receive goods'}
            </Button>
          ) : null}
          {order.status === 'draft' || order.status === 'approved' ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await client.call((api) => api.cancelPurchaseOrder(order.id));
                  reload();
                })
              }
            >
              Cancel
            </Button>
          ) : null}
        </div>
      </div>
      {open ? (
        <form
          className="flex flex-col gap-3 rounded-xl bg-surface-muted p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await client.call((api) =>
                api.receiveGoods(order.id, {
                  lines: lines.map(({ l, e, accepted, rejected }) => ({
                    productId: l.productId,
                    accepted,
                    rejected,
                    ...(e.batch && { batchNumber: e.batch }),
                    ...(e.expires && { expiresOn: e.expires }),
                    ...(e.why && { rejectReason: e.why }),
                  })),
                }),
              );
              setOpen(false);
              setEntry({});
              reload();
            });
          }}
        >
          <p className="text-sm text-muted">
            Only accepted units go into stock. Say why anything was rejected.
          </p>
          {outstanding.map((l) => {
            const e = field(l.productId);
            return (
              <fieldset key={l.productId} className="grid gap-3 sm:grid-cols-3">
                <legend className="mb-1 font-medium">
                  {l.name}{' '}
                  <span className="text-sm text-muted">
                    ({l.quantity - l.received - l.rejected} still due)
                  </span>
                </legend>
                <TextField
                  label="Accepted"
                  inputMode="numeric"
                  value={e.accepted}
                  onChange={(ev) =>
                    set(l.productId, { accepted: ev.target.value })
                  }
                />
                <TextField
                  label="Batch number"
                  dir="ltr"
                  value={e.batch}
                  onChange={(ev) =>
                    set(l.productId, { batch: ev.target.value })
                  }
                />
                <TextField
                  label="Expires on"
                  type="date"
                  value={e.expires}
                  onChange={(ev) =>
                    set(l.productId, { expires: ev.target.value })
                  }
                />
                <TextField
                  label="Rejected"
                  inputMode="numeric"
                  value={e.rejected}
                  onChange={(ev) =>
                    set(l.productId, { rejected: ev.target.value })
                  }
                />
                <div className="sm:col-span-2">
                  <TextField
                    label="Why rejected"
                    value={e.why}
                    onChange={(ev) =>
                      set(l.productId, { why: ev.target.value })
                    }
                  />
                </div>
              </fieldset>
            );
          })}
          <div>
            <Button type="submit" disabled={busy || lines.length === 0}>
              Record the delivery
            </Button>
          </div>
        </form>
      ) : null}
      {error ? <Alert tone="error" title={error} /> : null}
    </li>
  );
}

/** Suppliers, purchase orders and receiving goods. */
export function PurchasingView({
  client,
  user,
  inventory,
}: {
  client: SessionClient;
  user: User;
  inventory: Inventory;
}) {
  const orders = useLoad(
    `pos-${user.id}`,
    () => client.call((api) => api.purchaseOrders()),
    15_000,
  );
  const admin = user.roles.some(
    (r) => r.role === 'super_admin' || r.role === 'country_admin',
  );
  const receiver =
    admin || user.roles.some((r) => r.role === 'warehouse_staff');

  return (
    <div className="flex flex-col gap-5">
      {admin ? (
        <>
          <Suppliers client={client} inventory={inventory} userId={user.id} />
          <NewOrder
            client={client}
            inventory={inventory}
            userId={user.id}
            done={orders.reload}
          />
        </>
      ) : null}
      {!orders.data ? (
        orders.error ? (
          <Alert tone="error" title={orders.error} />
        ) : (
          <Spinner label="Loading purchase orders" />
        )
      ) : orders.data.orders.length === 0 ? (
        <EmptyState title="No purchase orders yet" />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {orders.data.orders.map((o) => (
            <OrderRow
              key={o.id}
              client={client}
              order={o}
              canApprove={admin}
              canReceive={receiver}
              reload={orders.reload}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- Background work ----------------------------------------------------------

/** Events that failed after every attempt, with a way to try them again. */
export function OutboxPanel({ client }: { client: SessionClient }) {
  const failed = useLoad(
    'outbox-failed',
    () => client.call((api) => api.outboxEvents('failed')),
    15_000,
  );
  const { busy, error, run } = useAction();
  if (!failed.data) {
    return failed.error ? (
      <Alert tone="error" title={failed.error} />
    ) : (
      <Spinner label="Loading background work" />
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        Messages and follow-up work are tried again on their own. Anything that
        kept failing waits here.
      </p>
      {error ? <Alert tone="error" title={error} /> : null}
      {failed.data.events.length === 0 ? (
        <EmptyState title="Nothing has failed" />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {failed.data.events.map((e) => (
            <li
              key={e.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4 last:border-b-0"
            >
              <div>
                <p className="font-medium" dir="ltr">
                  {e.type}
                </p>
                <p className="text-sm text-muted">
                  {e.attempts} attempts{e.lastError ? ` · ${e.lastError}` : ''}
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await client.call((api) => api.retryOutboxEvent(e.id));
                    failed.reload();
                  })
                }
              >
                Try again
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
