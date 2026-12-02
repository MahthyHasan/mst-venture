'use client';

import type { CashDue, HandoverView } from '@mst/contracts';
import {
  Alert,
  Button,
  EmptyState,
  formatMoney,
  moneyInput,
  parseMoney,
  TextField,
  useAction,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import type { Outbox } from './use-outbox';

/** Cash collected at doors and not yet counted by the warehouse. */
export function CashView({
  due,
  error,
  client,
  outbox,
  reload,
}: {
  due: CashDue | undefined;
  error: string | undefined;
  client: SessionClient;
  outbox: Outbox;
  reload: () => void;
}) {
  const [declared, setDeclared] = useState<string>();
  const [note, setNote] = useState('');
  const [result, setResult] = useState<HandoverView>();
  const action = useAction();

  if (!due) {
    return error ? (
      <Alert tone="error" title={error} />
    ) : (
      <p role="status" className="text-muted">
        Loading your cash…
      </p>
    );
  }
  const currency = due.currency;
  // Deliveries still on the phone are not on the server: their cash is not counted yet.
  const unsent = outbox.pending.some((a) => a.type === 'complete');
  const value = declared ?? moneyInput(due.total);
  const amount = parseMoney(value);
  const differs = amount !== due.total;

  const submit = () =>
    void action.run(async () => {
      if (amount === undefined) throw new Error('bad amount');
      const handover = await client.call((api) =>
        api.submitHandover({
          declaredAmount: amount,
          ...(note.trim() && { note: note.trim() }),
        }),
      );
      setResult(handover);
      setDeclared(undefined);
      setNote('');
      reload();
    });

  return (
    <div className="flex flex-col gap-4" data-testid="cash">
      <h1 className="text-xl font-bold">Cash in hand</h1>

      {result ? (
        <Alert
          tone={result.status === 'flagged' ? 'warning' : 'success'}
          title={
            result.status === 'flagged'
              ? 'Handed over, with a difference to check'
              : 'Handed over. The warehouse will count it.'
          }
        >
          {result.orderNumbers.length} orders ·{' '}
          {formatMoney(result.declaredAmount, result.currency)}
        </Alert>
      ) : null}

      {due.orders.length === 0 ? (
        <EmptyState title="You have no cash to hand over">
          Cash you collect at doors appears here.
        </EmptyState>
      ) : (
        <>
          <div className="flex items-center justify-between rounded-xl bg-warning-soft px-4 py-3">
            <span className="text-sm font-medium text-warning">Total</span>
            <span className="text-xl font-bold" data-testid="cash-total">
              {currency ? formatMoney(due.total, currency) : due.total}
            </span>
          </div>
          <ul className="flex flex-col gap-2">
            {due.orders.map((line) => (
              <li
                key={line.orderId}
                className="flex justify-between rounded-lg border border-border px-3 py-2 text-sm"
              >
                <bdi dir="ltr">{line.orderNumber}</bdi>
                <span>
                  {currency ? formatMoney(line.amount, currency) : line.amount}
                </span>
              </li>
            ))}
          </ul>

          {unsent ? (
            <Alert tone="warning" title="Some deliveries are not sent yet">
              Wait until they are sent before handing the cash over.
            </Alert>
          ) : null}
          {!outbox.online ? (
            <p className="text-sm text-muted">
              You need a connection to hand over cash.
            </p>
          ) : null}
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <TextField
              label={`Amount you are handing over (${currency ?? ''})`}
              inputMode="decimal"
              value={value}
              onChange={(event) => setDeclared(event.target.value)}
            />
            {differs ? (
              <TextField
                label="Why is it different?"
                hint="A difference is recorded and checked. It is never hidden."
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            ) : null}
            {action.error ? <Alert tone="error" title={action.error} /> : null}
            <Button
              type="submit"
              size="lg"
              disabled={
                action.busy ||
                unsent ||
                !outbox.online ||
                amount === undefined ||
                (differs && note.trim().length < 3)
              }
            >
              Hand over cash
            </Button>
          </form>
        </>
      )}
    </div>
  );
}
