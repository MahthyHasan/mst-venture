'use client';

import type { BuyerOrder } from '@mst/contracts';
import { Alert, Button, formatTime, useAction } from '@mst/ui';
import { useRef } from 'react';
import { useStore } from './store';

/**
 * What the buyer can do about the payment of an order, read from the server.
 * Coming back from a payment page changes nothing here: only a report the
 * server has verified moves the order on.
 */
export function PaymentPanel({
  order,
  reload,
}: {
  order: BuyerOrder;
  reload: () => void;
}) {
  const { client } = useStore();
  const action = useAction();
  const file = useRef<HTMLInputElement>(null);
  const payment = order.payment;

  if (order.status !== 'pending_payment' || !payment) return null;

  const due = payment.dueAt ? formatTime(payment.dueAt, order.timeZone) : '';

  if (payment.method === 'card') {
    return (
      <section className="flex flex-col gap-3 rounded-xl border border-warning bg-warning-soft p-4">
        <h3 className="font-semibold">
          {payment.status === 'failed'
            ? 'The payment did not go through'
            : 'Waiting for your payment'}
        </h3>
        <p className="text-sm">
          {payment.status === 'failed'
            ? 'No money was taken. You can try again.'
            : 'This page updates by itself when the bank confirms your payment.'}
          {due ? ` Pay before ${due} or the order is cancelled.` : ''}
        </p>
        {action.error ? <Alert tone="error" title={action.error} /> : null}
        <div>
          <Button
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                const next = await client.call((api) => api.payOrder(order.id));
                if (next.payment?.checkoutUrl) {
                  window.location.href = next.payment.checkoutUrl;
                } else {
                  reload();
                }
              })
            }
          >
            {payment.status === 'failed' ? 'Try again' : 'Pay now'}
          </Button>
        </div>
      </section>
    );
  }

  if (payment.method === 'bank_transfer') {
    const checking = payment.status === 'under_review';
    return (
      <section className="flex flex-col gap-3 rounded-xl border border-warning bg-warning-soft p-4">
        <h3 className="font-semibold">
          {checking
            ? 'We are checking your transfer'
            : 'Send the bank transfer'}
        </h3>
        {payment.bank ? (
          <dl className="grid gap-1 text-sm">
            <div>
              <dt className="font-medium">Send to</dt>
              <dd>{payment.bank.details}</dd>
            </div>
            <div>
              <dt className="font-medium">
                Write this reference on the transfer
              </dt>
              <dd dir="ltr" className="font-mono font-bold">
                {payment.bank.reference}
              </dd>
            </div>
          </dl>
        ) : null}
        <p className="text-sm">
          {checking
            ? 'Our team confirms the order when the money is in our account. You can send another photo if needed.'
            : `Then upload a photo of the receipt. The order is confirmed only when our team finds the money.${due ? ` Send it before ${due}.` : ''}`}
        </p>
        {action.error ? <Alert tone="error" title={action.error} /> : null}
        <input
          ref={file}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="Photo of the transfer receipt"
          className="text-sm"
        />
        <div>
          <Button
            variant={checking ? 'secondary' : 'primary'}
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                const chosen = file.current?.files?.[0];
                if (!chosen) throw new Error('Choose a photo of the receipt.');
                await client.call((api) =>
                  api.uploadPaymentProof(order.id, chosen),
                );
                if (file.current) file.current.value = '';
                reload();
              })
            }
          >
            {checking ? 'Send another photo' : 'Upload the receipt'}
          </Button>
        </div>
      </section>
    );
  }
  return null;
}
