'use client';

import type { CashReport, HandoverView, User } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  formatMoney,
  formatTime,
  moneyInput,
  parseMoney,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES, type Scope } from './portal-shared';

const tz = (country: 'LK' | 'QA') =>
  country === 'LK' ? 'Asia/Colombo' : 'Asia/Qatar';

/** Cash drivers hold, handovers to count, and differences found. */
export function CashView({
  client,
  user,
  scope,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
}) {
  const report = useLoad(
    `cash-${user.id}`,
    () => client.call((api) => api.cashReport()),
    10_000,
  );
  if (!report.data) {
    return report.error ? (
      <Alert tone="error" title={report.error} />
    ) : (
      <Spinner label="Loading cash" />
    );
  }
  const data: CashReport = report.data;
  const inScope = <T extends { countryCode: 'LK' | 'QA' }>(list: T[]) =>
    list.filter((x) => scope === 'all' || x.countryCode === scope);
  const outstanding = inScope(data.outstanding);
  const handovers = inScope(data.handovers);
  const toCount = handovers.filter((h) => h.receivedAmount === undefined);
  const counted = handovers.filter((h) => h.receivedAmount !== undefined);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2" aria-label="With drivers">
        <h2 className="text-lg font-semibold">With drivers</h2>
        {outstanding.length === 0 ? (
          <p className="text-sm text-muted">No driver holds uncounted cash.</p>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
            {outstanding.map((row) => (
              <li
                key={`${row.driverId}-${row.currency}`}
                className="flex flex-wrap items-center gap-3 border-b border-border p-3 last:border-b-0"
              >
                <span className="min-w-48 font-medium">{row.driverName}</span>
                <Badge>{COUNTRY_NAMES[row.countryCode]}</Badge>
                <span className="font-semibold">
                  {formatMoney(row.amount, row.currency)}
                </span>
                <span className="flex-1 text-sm text-muted">
                  {row.orders} {row.orders === 1 ? 'order' : 'orders'} · since{' '}
                  {formatTime(row.oldestAt, tz(row.countryCode))}
                </span>
                {row.overdue ? (
                  <Badge tone="error">Overdue: over a day</Badge>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-label="To count">
        <h2 className="text-lg font-semibold">To count</h2>
        {toCount.length === 0 ? (
          <EmptyState title="Nothing to count">
            Cash handed over by drivers appears here.
          </EmptyState>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
            {toCount.map((h) => (
              <Count
                key={h.id}
                handover={h}
                client={client}
                done={report.reload}
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-label="Recent">
        <h2 className="text-lg font-semibold">Counted recently</h2>
        {counted.length === 0 ? (
          <p className="text-sm text-muted">Nothing counted yet.</p>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
            {counted.map((h) => (
              <li
                key={h.id}
                className="flex flex-wrap items-center gap-3 border-b border-border p-3 last:border-b-0"
              >
                <span className="min-w-48 font-medium">{h.driverName}</span>
                <Badge tone={h.status === 'reconciled' ? 'success' : 'error'}>
                  {h.status === 'reconciled' ? 'Matches' : 'Flagged'}
                </Badge>
                <span className="text-sm">
                  Counted {formatMoney(h.receivedAmount!, h.currency)} of{' '}
                  {formatMoney(h.expectedAmount, h.currency)}
                  {h.difference
                    ? ` (difference ${formatMoney(h.difference, h.currency)})`
                    : ''}
                </span>
                <span className="flex-1 text-sm text-muted">
                  {[h.driverNote, h.receiverNote].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Count({
  handover,
  client,
  done,
}: {
  handover: HandoverView;
  client: SessionClient;
  done: () => void;
}) {
  const [amount, setAmount] = useState(moneyInput(handover.declaredAmount));
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const counted = parseMoney(amount);
  const difference =
    counted === undefined ? undefined : counted - handover.expectedAmount;
  return (
    <li className="flex flex-col gap-3 border-b border-border p-4 last:border-b-0">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        {handover.driverName}
        <Badge>{COUNTRY_NAMES[handover.countryCode]}</Badge>
        {handover.status === 'flagged' ? (
          <Badge tone="error">Driver reports a difference</Badge>
        ) : null}
      </p>
      <p className="text-sm text-muted">
        Expected {formatMoney(handover.expectedAmount, handover.currency)} · the
        driver hands over{' '}
        {formatMoney(handover.declaredAmount, handover.currency)} ·{' '}
        {handover.orderNumbers.join(', ')}
        {handover.driverNote ? ` · “${handover.driverNote}”` : ''}
      </p>
      {error ? <Alert tone="error" title={error} /> : null}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (counted === undefined) return;
          void run(async () => {
            await client.call((api) =>
              api.receiveHandover(handover.id, {
                receivedAmount: counted,
                ...(note.trim() && { note: note.trim() }),
              }),
            );
            done();
          });
        }}
      >
        <TextField
          label={`Cash counted (${handover.currency})`}
          inputMode="decimal"
          required
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <TextField
          label="Note"
          hint={difference ? 'Needed when the count differs' : undefined}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        {difference !== undefined && difference !== 0 ? (
          <span className="pb-3 text-sm font-semibold text-danger">
            Difference {difference > 0 ? '+' : ''}
            {formatMoney(difference, handover.currency)}
          </span>
        ) : null}
        <Button
          type="submit"
          disabled={
            busy ||
            counted === undefined ||
            (difference !== 0 && note.trim().length < 3)
          }
        >
          Record the count
        </Button>
      </form>
    </li>
  );
}
