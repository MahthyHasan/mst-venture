import type { Order, OrderStatus } from '@mst/contracts';
import type { ReactNode } from 'react';
import { Badge, type Tone } from './feedback.js';
import { formatMoney, formatTime, statusLabels } from './format.js';
import { Card } from './layout.js';

const tones: Record<OrderStatus, Tone> = {
  pending_payment: 'warning',
  confirmed: 'warning',
  picking: 'warning',
  packed: 'warning',
  ready_for_dispatch: 'warning',
  out_for_delivery: 'success',
  delivery_failed: 'error',
  returned: 'error',
  delivered: 'success',
  cancelled: 'neutral',
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={tones[status]}>{statusLabels[status]}</Badge>;
}

const METHODS: Record<Order['paymentMethod'], string> = {
  cash_on_delivery: 'Cash on delivery',
  card: 'Card',
  bank_transfer: 'Bank transfer',
  test_card: 'Test card',
};
const PAYMENT_STATES: Record<Order['paymentStatus'], string> = {
  unpaid: 'unpaid',
  pending: 'waiting for payment',
  under_review: 'being checked',
  paid: 'paid',
  failed: 'payment failed',
};
const REFUNDS: Record<Order['refundStatus'], string> = {
  none: '',
  pending: ' · refund on its way',
  partial: ' · partly refunded',
  full: ' · refunded',
};

/** How the order is paid, its payment state and any refund, in words. */
export const payment = (order: Order) =>
  `${METHODS[order.paymentMethod]} · ${PAYMENT_STATES[order.paymentStatus]}${REFUNDS[order.refundStatus]}`;

export function OrderCard({
  order,
  showHistory = false,
  children,
}: {
  order: Order;
  showHistory?: boolean;
  /** Actions for this order. */
  children?: ReactNode;
}) {
  const money = (amount: number) => formatMoney(amount, order.currency);

  return (
    <Card>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">
            <bdi dir="ltr">{order.orderNumber}</bdi>
          </h3>
          <Badge tone={tones[order.status]}>{statusLabels[order.status]}</Badge>
        </div>
        <p className="text-sm text-muted">
          {order.recipient.name} · {order.recipient.phone}
          <br />
          {order.address.line}, {order.address.areaName}
          {order.recipient.instructions ? (
            <>
              <br />
              {order.recipient.instructions}
            </>
          ) : null}
        </p>
        <ul className="text-sm">
          {order.lines.map((line) => (
            <li key={line.productId} className="flex justify-between gap-3">
              <span>
                {line.quantity} × {line.name} ({line.unit})
              </span>
              <span>{money(line.lineTotal)}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 text-muted">
            <span>Delivery</span>
            <span>{money(order.totals.deliveryFee)}</span>
          </li>
          <li className="flex justify-between gap-3 font-semibold">
            <span>Total</span>
            <span>{money(order.totals.grandTotal)}</span>
          </li>
        </ul>
        <p className="text-sm text-muted">
          {payment(order)} · {formatTime(order.createdAt, order.timeZone)}
          {order.driver ? ` · Driver: ${order.driver.name}` : ''}
        </p>
        {showHistory ? (
          <ol className="border-s-2 border-primary ps-3 text-sm">
            {order.history.map((event) => (
              <li key={`${event.status}-${event.at}`}>
                {statusLabels[event.status]}
                <span className="text-muted">
                  {' '}
                  — {formatTime(event.at, order.timeZone)}
                  {event.note ? ` (${event.note})` : ''}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
        {children}
      </div>
    </Card>
  );
}
