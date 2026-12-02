'use client';

import type { BuyerOrder } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  formatMoney,
  formatTime,
  Icon,
  OrderProgress,
  Spinner,
  statusLabels,
  useAction,
  useLoad,
} from '@mst/ui';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTrackOnce } from './analytics';
import { PaymentPanel } from './payment-panel';
import { ShareLink } from './share-link';
import { SubstitutionPanel } from './substitution-panel';
import { Page } from './parts';
import { useStore } from './store';

/** The buyer's orders, refreshed every few seconds so progress shows up. */
export function useMyOrders() {
  const { client, user } = useStore();
  return useLoad(
    `my-orders-${user?.id}`,
    () => client.call((api) => api.myOrders()),
    4_000,
  );
}

const tone = (status: BuyerOrder['status']) =>
  status === 'delivered'
    ? 'success'
    : status === 'cancelled' ||
        status === 'delivery_failed' ||
        status === 'returned'
      ? 'error'
      : 'neutral';

/** Puts an order's items back in the cart, as far as the shop still sells them. */
function useOrderAgain() {
  const { products, setCart, destination } = useStore();
  const router = useRouter();
  return (order: BuyerOrder) => {
    if (destination?.country !== order.countryCode) return false;
    setCart((latest) => {
      const next = { ...latest };
      for (const line of order.lines) {
        const product = products.find((p) => p.id === line.productId);
        if (!product || product.inStock === 0) continue;
        next[line.productId] = Math.min(
          (next[line.productId] ?? 0) + line.quantity,
          product.inStock,
          99,
        );
      }
      return next;
    });
    router.push('/cart');
    return true;
  };
}

export function OrderPanel({
  order,
  busy,
  cancel,
  reload,
}: {
  order: BuyerOrder;
  busy: boolean;
  cancel: () => void;
  reload: () => void;
}) {
  const money = (amount: number) => formatMoney(amount, order.currency);
  const active =
    order.status !== 'delivered' &&
    order.status !== 'cancelled' &&
    order.status !== 'returned' &&
    order.status !== 'pending_payment';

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
        <Badge tone={tone(order.status)}>{statusLabels[order.status]}</Badge>
      </header>

      <OrderProgress status={order.status} />
      <PaymentPanel order={order} reload={reload} />
      <SubstitutionPanel order={order} reload={reload} />
      {active ? <ShareLink order={order} /> : null}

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
            {order.totals.discount > 0 ? (
              <li className="flex justify-between gap-3 text-success">
                <span>
                  Discount{' '}
                  {order.couponCode ? (
                    <bdi dir="ltr">({order.couponCode})</bdi>
                  ) : null}
                </span>
                <span>-{money(order.totals.discount)}</span>
              </li>
            ) : null}
            <li className="flex justify-between gap-3 text-muted">
              <span>Delivery</span>
              <span>{money(order.totals.deliveryFee)}</span>
            </li>
            <li className="flex justify-between gap-3 border-t border-border pt-1 font-bold">
              <span>Total</span>
              <span>{money(order.totals.grandTotal)}</span>
            </li>
            {order.refundedAmount > 0 ? (
              <li className="flex justify-between gap-3 text-success">
                <span>
                  Refunded{order.refundStatus === 'partial' ? ' (part)' : ''}
                </span>
                <span>{money(order.refundedAmount)}</span>
              </li>
            ) : order.refundStatus === 'pending' ? (
              <li className="text-sm text-muted">A refund is on its way.</li>
            ) : null}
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

      {order.status === 'confirmed' || order.status === 'pending_payment' ? (
        <div>
          <Button variant="danger" disabled={busy} onClick={cancel}>
            Cancel order
          </Button>
        </div>
      ) : null}
    </article>
  );
}

const TABS = [
  ['all', 'All orders'],
  ['active', 'On the way'],
  ['delivered', 'Delivered'],
  ['cancelled', 'Cancelled'],
] as const;
type Tab = (typeof TABS)[number][0];

const inTab = (order: BuyerOrder, tab: Tab) =>
  tab === 'all' ||
  (tab === 'active'
    ? order.status !== 'delivered' && order.status !== 'cancelled'
    : tab === 'cancelled'
      ? order.status === 'cancelled'
      : order.status === 'delivered');

export function OrdersList() {
  const orders = useMyOrders();
  const again = useOrderAgain();
  const [tab, setTab] = useState<Tab>('all');
  const [notice, setNotice] = useState<string>();

  if (!orders.data) {
    return orders.error ? (
      <Alert tone="error" title={orders.error} />
    ) : (
      <Spinner label="Loading your orders" />
    );
  }
  const all = orders.data.orders;
  const shown = all.filter((order) => inTab(order, tab));

  return (
    <div className="flex flex-col gap-5">
      <div
        role="tablist"
        aria-label="Order status"
        className="flex gap-6 overflow-x-auto border-b border-border"
      >
        {TABS.map(([value, label]) => (
          <button
            key={value}
            role="tab"
            type="button"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={`-mb-px shrink-0 border-b-2 py-3 font-medium whitespace-nowrap ${tab === value ? 'border-primary text-primary' : 'border-transparent hover:text-primary'}`}
          >
            {label} ({all.filter((order) => inTab(order, value)).length})
          </button>
        ))}
      </div>
      {notice ? <Alert tone="warning" title={notice} /> : null}
      {shown.length === 0 ? (
        <EmptyState title="No orders here">
          {all.length === 0 ? (
            <>
              Your orders and their delivery progress appear here.{' '}
              <Link href="/shop" className="text-primary underline">
                Start shopping
              </Link>
            </>
          ) : (
            'Nothing in this list yet.'
          )}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-4">
          {shown.map((order) => (
            <li
              key={order.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border p-4"
            >
              <div className="min-w-0">
                <p className="font-bold">
                  Order <bdi dir="ltr">{order.orderNumber}</bdi>
                </p>
                <p className="text-sm text-muted">
                  {formatTime(order.createdAt, order.timeZone)} ·{' '}
                  {order.lines.length}{' '}
                  {order.lines.length === 1 ? 'item' : 'items'}
                </p>
                <p className="mt-1 truncate text-sm">
                  {order.lines.map((line) => line.name).join(', ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Badge tone={tone(order.status)}>
                  {statusLabels[order.status]}
                </Badge>
                <p className="font-bold">
                  {formatMoney(order.totals.grandTotal, order.currency)}
                </p>
                <Link
                  href={`/account/orders/${order.id}`}
                  className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-primary px-4 font-semibold text-accent"
                >
                  View details {Icon.arrowUpRight({ width: 16, height: 16 })}
                </Link>
                <Button
                  variant="secondary"
                  onClick={() =>
                    setNotice(
                      again(order)
                        ? undefined
                        : `This order was for ${order.countryCode === 'LK' ? 'Sri Lanka' : 'Qatar'}. Switch your destination to order it again.`,
                    )
                  }
                >
                  Order again
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function OrderDetail() {
  const { id } = useParams<{ id: string }>();
  const { client } = useStore();
  const orders = useMyOrders();
  const action = useAction();
  const again = useOrderAgain();
  const order = orders.data?.orders.find((o) => o.id === id);

  if (!orders.data) {
    return orders.error ? (
      <Alert tone="error" title={orders.error} />
    ) : (
      <Spinner label="Loading the order" />
    );
  }
  if (!order) {
    return (
      <EmptyState title="Order not found">
        <Link href="/account/orders" className="text-primary underline">
          Back to your orders
        </Link>
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      <OrderPanel
        order={order}
        busy={action.busy}
        reload={orders.reload}
        cancel={() =>
          void action.run(async () => {
            await client.call((api) => api.cancelOrder(order.id));
            orders.reload();
          })
        }
      />
      <div>
        <Button variant="secondary" onClick={() => again(order)}>
          Order again
        </Button>
      </div>
    </div>
  );
}

/**
 * Where a buyer lands after placing an order or returning from a payment page.
 * It says only what the server reports: a payment is "paid" when the server
 * has a verified report, never because the buyer came back.
 */
export function OrderSuccess() {
  const { id } = useParams<{ id: string }>();
  const orders = useMyOrders();
  const order = orders.data?.orders.find((o) => o.id === id);
  const waiting = order?.status === 'pending_payment';
  const cancelled = order?.status === 'cancelled';
  // One purchase event, once the money has arrived.
  useTrackOnce(
    order &&
      !waiting &&
      !cancelled &&
      order.paymentMethod !== 'cash_on_delivery'
      ? {
          name: 'purchase',
          orderNumber: order.orderNumber,
          value: order.totals.grandTotal,
          currency: order.currency,
          country: order.countryCode,
        }
      : undefined,
    order && !waiting ? order.id : '',
  );

  return (
    <Page
      crumbs={[{ label: waiting ? 'Waiting for payment' : 'Order placed' }]}
    >
      <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 rounded-3xl border border-border p-8 text-center">
        <span
          className={`flex size-20 items-center justify-center rounded-full ${waiting ? 'bg-warning-soft text-warning' : cancelled ? 'bg-surface-muted text-muted' : 'bg-primary text-accent'}`}
        >
          {waiting
            ? Icon.clock({ width: 40, height: 40 })
            : Icon.check({ width: 40, height: 40 })}
        </span>
        <h1 className="text-3xl font-bold">
          {waiting
            ? 'Your order is waiting for payment'
            : cancelled
              ? 'This order was cancelled'
              : 'Thank you, your order is placed'}
        </h1>
        {!orders.data ? (
          orders.error ? (
            <Alert tone="error" title={orders.error} />
          ) : (
            <Spinner label="Loading the order" />
          )
        ) : order ? (
          <>
            <p>
              Order <bdi dir="ltr">{order.orderNumber}</bdi> ·{' '}
              {formatMoney(order.totals.grandTotal, order.currency)}
            </p>
            {waiting ? (
              <div className="w-full text-start">
                <PaymentPanel order={order} reload={orders.reload} />
              </div>
            ) : cancelled ? (
              <p className="text-sm text-muted">
                {order.paymentStatus === 'failed'
                  ? 'The payment was not received in time, so the order was released. You have not been charged.'
                  : order.refundStatus === 'none'
                    ? 'Nothing was charged.'
                    : 'Your payment is being returned to you.'}
              </p>
            ) : (
              <div className="w-full rounded-xl bg-primary-soft p-4">
                <p className="text-sm text-muted">
                  Give this code to the driver on delivery
                </p>
                <p
                  dir="ltr"
                  className="font-mono text-3xl font-bold tracking-[0.25em]"
                >
                  {order.deliveryCode}
                </p>
              </div>
            )}
          </>
        ) : (
          <p>We could not find this order in your account.</p>
        )}
        <div className="flex flex-wrap justify-center gap-3">
          {order ? (
            <Link
              href={`/account/orders/${order.id}`}
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-5 font-semibold text-accent"
            >
              Track this order
            </Link>
          ) : null}
          <Link
            href="/shop"
            className="inline-flex min-h-11 items-center rounded-lg border border-border px-5 font-semibold hover:border-primary"
          >
            Continue shopping
          </Link>
        </div>
      </div>
    </Page>
  );
}
