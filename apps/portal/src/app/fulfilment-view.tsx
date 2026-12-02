'use client';

import type {
  CountryCode,
  Label,
  PickLineView,
  PickList,
  Queue,
  User,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatMoney,
  formatTime,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useEffect, useRef, useState } from 'react';
import { COUNTRY_NAMES, type Scope } from './portal-shared';
import { ReturnsView } from './returns-view';

const TIME_ZONE: Record<CountryCode, string> = {
  LK: 'Asia/Colombo',
  QA: 'Asia/Qatar',
};

const select =
  'min-h-11 rounded-xl border border-border bg-surface px-3 text-base';

// ---- The queue -----------------------------------------------------------------

function QueueView({
  client,
  user,
  scope,
  open,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
  open: (orderId: string) => void;
}) {
  const queue = useLoad(
    `queue-${user.id}`,
    () => client.call((api) => api.fulfilmentQueue()),
    5_000,
  );
  const { busy, error, run } = useAction();
  const [giveTo, setGiveTo] = useState<Record<string, string>>({});

  if (!queue.data) {
    return queue.error ? (
      <Alert tone="error" title={queue.error} />
    ) : (
      <Spinner label="Loading the queue" />
    );
  }
  const data: Queue = queue.data;
  const shown = data.orders.filter(
    (o) => scope === 'all' || o.countryCode === scope,
  );
  if (shown.length === 0) {
    return (
      <EmptyState title="Nothing to pick">
        Paid orders appear here, earliest delivery time first.
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {error ? <Alert tone="error" title={error} /> : null}
      <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
        {shown.map((order) => {
          const mine = order.pickerId === user.id;
          const pickers = data.pickers.filter(
            (p) => p.countryCode === order.countryCode,
          );
          return (
            <li
              key={order.orderId}
              className="flex flex-col gap-3 border-b border-border p-4 last:border-b-0 lg:flex-row lg:items-center"
            >
              <div className="flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  <bdi dir="ltr">{order.orderNumber}</bdi>
                  <Badge>{COUNTRY_NAMES[order.countryCode]}</Badge>
                  <Badge
                    tone={order.status === 'picking' ? 'warning' : 'neutral'}
                  >
                    {order.status === 'picking'
                      ? `Being picked${order.pickerName ? ` by ${order.pickerName}` : ''}`
                      : 'Waiting'}
                  </Badge>
                </p>
                <p className="text-sm text-muted">
                  {order.itemCount} item{order.itemCount === 1 ? '' : 's'} ·{' '}
                  {order.areaName}
                  {order.slot
                    ? ` · deliver ${order.slot.date}, ${order.slot.label} (${order.slot.start}–${order.slot.end})`
                    : ' · no delivery time chosen'}
                </p>
                <p className="text-xs text-muted">
                  Placed{' '}
                  {formatTime(order.createdAt, TIME_ZONE[order.countryCode])}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {order.status === 'confirmed' ? (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await client.call((api) =>
                          api.claimPickList(order.orderId),
                        );
                        open(order.orderId);
                      })
                    }
                  >
                    Take this order
                  </Button>
                ) : (
                  <Button
                    variant={mine ? 'primary' : 'secondary'}
                    onClick={() => open(order.orderId)}
                  >
                    {mine ? 'Continue picking' : 'Look at it'}
                  </Button>
                )}
                {pickers.length > 0 ? (
                  <>
                    <label
                      className="sr-only"
                      htmlFor={`give-${order.orderId}`}
                    >
                      Give {order.orderNumber} to
                    </label>
                    <select
                      id={`give-${order.orderId}`}
                      className={select}
                      value={giveTo[order.orderId] ?? ''}
                      onChange={(e) =>
                        setGiveTo({
                          ...giveTo,
                          [order.orderId]: e.target.value,
                        })
                      }
                    >
                      <option value="">Give to…</option>
                      {pickers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || !giveTo[order.orderId]}
                      onClick={() =>
                        void run(async () => {
                          await client.call((api) =>
                            api.assignPicker(order.orderId, {
                              userId: giveTo[order.orderId]!,
                            }),
                          );
                          queue.reload();
                        })
                      }
                    >
                      Give
                    </Button>
                  </>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---- A line to pick --------------------------------------------------------------

function Line({
  client,
  orderId,
  line,
  country,
  currency,
  done,
}: {
  client: SessionClient;
  orderId: string;
  line: PickLineView;
  country: CountryCode;
  currency: PickList['currency'];
  done: (list: PickList) => void;
}) {
  const { busy, error, run } = useAction();
  const [mode, setMode] = useState<'short' | 'replace' | undefined>();
  const [found, setFound] = useState('');
  const [reason, setReason] = useState('');
  const [grams, setGrams] = useState('');
  const [swap, setSwap] = useState('');
  const [swapQty, setSwapQty] = useState('1');
  const stock = useLoad(`swap-${orderId}-${line.productId}-${mode}`, () =>
    mode === 'replace'
      ? client.call((api) => api.stock())
      : Promise.resolve(undefined),
  );
  const choices = (stock.data?.items ?? []).filter(
    (i) =>
      i.countryCode === country &&
      i.productId !== line.productId &&
      i.isAvailable &&
      i.available > 0,
  );
  const need = line.ordered - line.short;
  const sub = line.substitution;

  const call = (work: () => Promise<PickList>) =>
    void run(async () => {
      done(await work());
      setMode(undefined);
    });

  return (
    <li
      className={`flex flex-col gap-3 rounded-2xl border p-4 ${line.resolved ? 'border-success bg-success-soft/40' : 'border-border bg-surface'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-semibold">{line.name}</p>
          <p className="text-sm text-muted">
            <bdi dir="ltr">{line.sku}</bdi> · {line.unit}
            {line.barcode ? (
              <>
                {' '}
                · <bdi dir="ltr">{line.barcode}</bdi>
              </>
            ) : null}
          </p>
        </div>
        <p
          className="text-2xl font-bold"
          aria-label={`${line.picked} of ${line.ordered} picked`}
        >
          {line.picked}
          <span className="text-muted"> / {line.ordered}</span>
        </p>
      </div>

      {line.batches.length > 0 ? (
        <p className="text-sm">
          <span className="font-medium">Find it in: </span>
          {line.batches.map((b, i) => (
            <span key={b.batchNumber}>
              {i > 0 ? '; ' : ''}
              batch <bdi dir="ltr">{b.batchNumber}</bdi>
              {b.expiresAt ? `, expires ${b.expiresAt.slice(0, 10)}` : ''} (
              {b.quantity})
            </span>
          ))}
        </p>
      ) : null}

      {line.short > 0 ? (
        <p className="text-sm text-danger">
          {line.short} could not be found
          {line.shortReason ? `: ${line.shortReason}` : ''}.
        </p>
      ) : null}

      {sub ? (
        <div className="rounded-xl bg-surface-muted p-3 text-sm">
          <p className="font-medium">
            Replacement: {sub.quantity} × {sub.name} at{' '}
            {formatMoney(sub.unitPrice, currency)} each
          </p>
          <p>
            {sub.status === 'proposed'
              ? `Waiting for the buyer until ${formatTime(sub.expiresAt, TIME_ZONE[country])}.`
              : sub.status === 'approved'
                ? `The buyer agreed. Picked ${sub.pickedQuantity} of ${sub.quantity}${sub.allocations.length ? `; find it in batch ${sub.allocations.map((a) => a.batchNumber).join(', ')}` : ''}.`
                : sub.status === 'rejected'
                  ? 'The buyer turned it down.'
                  : 'The buyer did not answer in time.'}
          </p>
          {sub.status === 'approved' && sub.pickedQuantity < sub.quantity ? (
            <p className="mt-1 text-muted">
              Scan <bdi dir="ltr">{sub.sku}</bdi> to pick it.
            </p>
          ) : null}
        </div>
      ) : null}

      {line.isVariableWeight && line.picked > 0 ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            call(() =>
              client.call((api) =>
                api.measureWeight(orderId, {
                  productId: line.productId,
                  grams: Number(grams),
                }),
              ),
            );
          }}
        >
          <div className="w-44">
            <TextField
              label="Weight on the scale (g)"
              inputMode="numeric"
              hint={
                line.expectedGrams ? `About ${line.expectedGrams} g` : undefined
              }
              value={
                grams || (line.measuredGrams ? String(line.measuredGrams) : '')
              }
              onChange={(e) => setGrams(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={busy || !Number(grams)}
          >
            Save the weight
          </Button>
        </form>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {line.picked < need ? (
          <>
            <Button
              disabled={busy}
              onClick={() =>
                call(() =>
                  client.call((api) =>
                    api.pickItem(orderId, {
                      productId: line.productId,
                      quantity: 1,
                    }),
                  ),
                )
              }
            >
              +1
            </Button>
            {need - line.picked > 1 ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  call(() =>
                    client.call((api) =>
                      api.pickItem(orderId, {
                        productId: line.productId,
                        quantity: need - line.picked,
                      }),
                    ),
                  )
                }
              >
                All {need - line.picked}
              </Button>
            ) : null}
          </>
        ) : null}
        {!line.resolved && line.short === 0 ? (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => setMode(mode === 'short' ? undefined : 'short')}
          >
            Cannot find it
          </Button>
        ) : null}
        {line.short > 0 &&
        (!sub || sub.status === 'rejected' || sub.status === 'expired') ? (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => setMode(mode === 'replace' ? undefined : 'replace')}
          >
            Offer a replacement
          </Button>
        ) : null}
        {line.resolved ? <Badge tone="success">Done</Badge> : null}
      </div>

      {mode === 'short' ? (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl bg-surface-muted p-3"
          onSubmit={(event) => {
            event.preventDefault();
            call(() =>
              client.call((api) =>
                api.reportShort(orderId, {
                  productId: line.productId,
                  pickedQuantity: Number(found),
                  reason,
                }),
              ),
            );
          }}
        >
          <div className="w-36">
            <TextField
              label={`Found (of ${line.ordered})`}
              inputMode="numeric"
              required
              value={found}
              onChange={(e) => setFound(e.target.value)}
            />
          </div>
          <div className="min-w-48 flex-1">
            <TextField
              label="What happened"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            variant="danger"
            disabled={busy || found === '' || reason.trim().length < 3}
          >
            Report the shortage
          </Button>
        </form>
      ) : null}

      {mode === 'replace' ? (
        <form
          className="flex flex-wrap items-end gap-2 rounded-xl bg-surface-muted p-3"
          onSubmit={(event) => {
            event.preventDefault();
            call(() =>
              client.call((api) =>
                api.proposeSubstitute(orderId, {
                  productId: line.productId,
                  substituteProductId: swap,
                  quantity: Number(swapQty),
                }),
              ),
            );
          }}
        >
          <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-sm font-medium">
            Offer instead
            <select
              className={select}
              value={swap}
              onChange={(e) => setSwap(e.target.value)}
            >
              <option value="">Choose a product…</option>
              {choices.map((i) => (
                <option key={i.productId} value={i.productId}>
                  {i.name} ({i.available} in stock)
                </option>
              ))}
            </select>
          </label>
          <div className="w-28">
            <TextField
              label="How many"
              inputMode="numeric"
              value={swapQty}
              onChange={(e) => setSwapQty(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy || !swap || !Number(swapQty)}>
            Ask the buyer
          </Button>
          <p className="w-full text-xs text-muted">
            The buyer has 30 minutes to agree. They pay the replacement&rsquo;s
            price or the original&rsquo;s, whichever is lower.
          </p>
        </form>
      ) : null}
      {error ? <Alert tone="error" title={error} /> : null}
    </li>
  );
}

// ---- The labels ---------------------------------------------------------------------

function Labels({
  client,
  orderId,
}: {
  client: SessionClient;
  orderId: string;
}) {
  const label = useLoad(`label-${orderId}`, () =>
    client.call((api) => api.parcelLabels(orderId)),
  );
  if (!label.data) {
    return label.error ? (
      <Alert tone="error" title={label.error} />
    ) : (
      <Spinner label="Preparing the labels" />
    );
  }
  const data: Label = label.data;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <p className="font-medium">Parcel labels</p>
        <Button onClick={() => window.print()}>Print the labels</Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 print:grid-cols-1">
        {data.parcels.map((parcel) => (
          <div
            key={parcel.code}
            className="break-inside-avoid rounded-xl border-2 border-text p-4"
          >
            <p className="text-sm text-muted">
              Parcel {parcel.number} of {parcel.of}
            </p>
            <p className="font-mono text-2xl font-bold" dir="ltr">
              {parcel.code}
            </p>
            <p className="mt-2 font-semibold">{data.recipient.name}</p>
            <p dir="ltr" className="text-sm">
              {data.recipient.phone}
            </p>
            <p className="text-sm">
              {data.address}, {data.areaName}
            </p>
            {data.slot ? (
              <p className="mt-1 text-sm font-medium">
                {data.slot.date} · {data.slot.label} ({data.slot.start}–
                {data.slot.end})
              </p>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- The picking screen ---------------------------------------------------------------------

function PickScreen({
  client,
  orderId,
  user,
  back,
}: {
  client: SessionClient;
  orderId: string;
  user: User;
  back: () => void;
}) {
  const list = useLoad(
    `picklist-${orderId}-${user.id}`,
    () => client.call((api) => api.pickList(orderId)),
    6_000,
  );
  const [current, setCurrent] = useState<PickList>();
  const scan = useAction();
  const pack = useAction();
  const [code, setCode] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [parcels, setParcels] = useState('1');
  const input = useRef<HTMLInputElement>(null);
  const data = current ?? list.data;

  // Ready for the next scan, as a scanner types a code and presses Enter.
  useEffect(() => {
    input.current?.focus();
  }, [data]);

  if (!data) {
    return list.error ? (
      <Alert tone="error" title={list.error} />
    ) : (
      <Spinner label="Loading the pick list" />
    );
  }
  const todo = data.lines.filter((l) => !l.resolved).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">
            Order <bdi dir="ltr">{data.orderNumber}</bdi>
          </h2>
          <p className="text-sm text-muted">
            {data.status === 'picking'
              ? `${todo} item${todo === 1 ? '' : 's'} left`
              : data.status === 'packed'
                ? 'Packed'
                : 'Cancelled'}
            {data.slot
              ? ` · deliver ${data.slot.date}, ${data.slot.label}`
              : ''}
          </p>
        </div>
        <Button variant="secondary" onClick={back}>
          Back to the queue
        </Button>
      </div>

      {data.status === 'packed' ? (
        <Labels client={client} orderId={orderId} />
      ) : data.status === 'cancelled' ? (
        <Alert
          tone="error"
          title="This order was cancelled. Put the items back."
        />
      ) : (
        <>
          <form
            className="flex flex-wrap items-end gap-2 rounded-2xl border-2 border-primary bg-primary-soft p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void scan.run(async () => {
                setCurrent(
                  await client.call((api) =>
                    api.pickItem(orderId, {
                      code: code.trim(),
                      quantity: Number(quantity) || 1,
                    }),
                  ),
                );
                setCode('');
                setQuantity('1');
              });
            }}
          >
            <div className="min-w-56 flex-1">
              <label htmlFor="scan" className="text-sm font-medium">
                Scan a barcode, or type a barcode or SKU
              </label>
              <input
                id="scan"
                ref={input}
                dir="ltr"
                autoComplete="off"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="mt-1.5 min-h-12 w-full rounded-xl border border-border bg-surface px-3.5 text-lg"
              />
            </div>
            <div className="w-24">
              <TextField
                label="How many"
                inputMode="numeric"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </div>
            <Button
              type="submit"
              size="lg"
              disabled={scan.busy || !code.trim()}
            >
              Pick
            </Button>
            {scan.error ? (
              <div className="w-full">
                <Alert tone="error" title={scan.error} />
              </div>
            ) : null}
          </form>

          <ul className="flex flex-col gap-3">
            {data.lines.map((line) => (
              <Line
                key={line.productId}
                client={client}
                orderId={orderId}
                line={line}
                country={data.countryCode}
                currency={data.currency}
                done={setCurrent}
              />
            ))}
          </ul>

          <Card className="flex flex-wrap items-end gap-3">
            <div className="w-40">
              <TextField
                label="Parcels"
                inputMode="numeric"
                value={parcels}
                onChange={(e) => setParcels(e.target.value)}
              />
            </div>
            <Button
              size="lg"
              disabled={pack.busy || !data.canPack || !Number(parcels)}
              onClick={() =>
                void pack.run(async () => {
                  setCurrent(
                    await client.call((api) =>
                      api.packOrder(orderId, { parcels: Number(parcels) }),
                    ),
                  );
                })
              }
            >
              Pack the order
            </Button>
            {!data.canPack ? (
              <p className="text-sm text-muted">
                Every item must be picked, reported short, or waiting for
                nothing more from the buyer.
              </p>
            ) : null}
            {pack.error ? (
              <div className="w-full">
                <Alert tone="error" title={pack.error} />
              </div>
            ) : null}
          </Card>
        </>
      )}
    </div>
  );
}

/** The warehouse: orders to pick, the picking screen, and packing. */
export function FulfilmentView({
  client,
  user,
  scope,
  initialOrderId,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
  initialOrderId?: string;
}) {
  const [orderId, setOrderId] = useState<string | undefined>(initialOrderId);
  const [tab, setTab] = useState<'queue' | 'returns'>('queue');
  if (orderId) {
    return (
      <PickScreen
        client={client}
        orderId={orderId}
        user={user}
        back={() => setOrderId(undefined)}
      />
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <div
        role="tablist"
        aria-label="Fulfilment"
        className="flex gap-6 overflow-x-auto border-b border-border"
      >
        {(
          [
            ['queue', 'Queue'],
            ['returns', 'Returned parcels'],
          ] as const
        ).map(([id, label]) => (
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
      {tab === 'queue' ? (
        <QueueView
          client={client}
          user={user}
          scope={scope}
          open={setOrderId}
        />
      ) : (
        <ReturnsView client={client} user={user} scope={scope} />
      )}
    </div>
  );
}
