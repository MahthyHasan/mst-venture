'use client';

import type {
  CountryCode,
  PaymentView,
  ReconciliationReportView,
  RefundView,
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
  parseMoney,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES } from './portal-shared';

const TIME_ZONE: Record<CountryCode, string> = {
  LK: 'Asia/Colombo',
  QA: 'Asia/Qatar',
};

const TABS = [
  ['transfers', 'Bank transfers'],
  ['refunds', 'Refunds'],
  ['daily', 'Daily check'],
] as const;
type Tab = (typeof TABS)[number][0];

// ---- Bank transfers ----------------------------------------------------------

function Proof({
  client,
  payment,
}: {
  client: SessionClient;
  payment: PaymentView;
}) {
  const [shown, setShown] = useState<string>();
  const action = useAction();
  if (!payment.proofPath) return null;
  return (
    <div className="flex flex-col gap-2">
      {shown ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={shown}
          alt={`Proof of the transfer for ${payment.orderNumber}`}
          className="max-h-96 rounded-lg border border-border"
        />
      ) : (
        <Button
          size="sm"
          variant="secondary"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              const proof = await client.call((api) =>
                api.paymentProof(payment.id),
              );
              setShown(`data:${proof.contentType};base64,${proof.data}`);
            })
          }
        >
          Show the receipt
        </Button>
      )}
      {action.error ? <Alert tone="error" title={action.error} /> : null}
    </div>
  );
}

function PaymentRow({
  client,
  payment,
  reload,
}: {
  client: SessionClient;
  payment: PaymentView;
  reload: () => void;
}) {
  const { busy, error, run } = useAction();
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const money = formatMoney(payment.amount, payment.currency);

  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">
            <bdi dir="ltr">{payment.orderNumber}</bdi> · {money}
          </p>
          <p className="text-sm text-muted">
            {COUNTRY_NAMES[payment.countryCode]} ·{' '}
            {formatTime(payment.createdAt, TIME_ZONE[payment.countryCode])}
            {payment.bankReference
              ? ` · reference ${payment.bankReference}`
              : ''}
          </p>
          {payment.needsReview && payment.reviewNote ? (
            <p className="text-sm text-danger">{payment.reviewNote}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            tone={
              payment.needsReview
                ? 'error'
                : payment.status === 'under_review'
                  ? 'warning'
                  : payment.status === 'succeeded'
                    ? 'success'
                    : 'neutral'
            }
          >
            {payment.needsReview
              ? 'Does not match'
              : payment.status.replaceAll('_', ' ')}
          </Badge>
          {payment.status === 'under_review' ? (
            <>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      `Accept ${money}? Do this only after you have found the money in the bank account (reference ${payment.bankReference}).`,
                    )
                  ) {
                    void run(async () => {
                      await client.call((api) => api.verifyPayment(payment.id));
                      reload();
                    });
                  }
                }}
              >
                Money received
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => setRejecting(!rejecting)}
              >
                Reject
              </Button>
            </>
          ) : null}
        </div>
      </div>
      <Proof client={client} payment={payment} />
      {rejecting ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await client.call((api) =>
                api.rejectPayment(payment.id, { note }),
              );
              reload();
            });
          }}
        >
          <div className="min-w-56 flex-1">
            <TextField
              label="Why"
              required
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            variant="danger"
            disabled={busy || note.trim().length < 3}
          >
            Send back
          </Button>
        </form>
      ) : null}
      {error ? <Alert tone="error" title={error} /> : null}
    </li>
  );
}

function Transfers({
  client,
  userId,
}: {
  client: SessionClient;
  userId: string;
}) {
  const [all, setAll] = useState(false);
  const list = useLoad(
    `payments-${userId}-${all}`,
    () => client.call((api) => api.payments(all ? 'all' : 'attention')),
    10_000,
  );
  return (
    <div className="flex flex-col gap-4">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => setAll(e.target.checked)}
          className="size-5 accent-primary"
        />
        Show every payment, not only those waiting for a check
      </label>
      {!list.data ? (
        list.error ? (
          <Alert tone="error" title={list.error} />
        ) : (
          <Spinner label="Loading payments" />
        )
      ) : list.data.payments.length === 0 ? (
        <EmptyState title="Nothing is waiting for a check" />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {list.data.payments.map((payment) => (
            <PaymentRow
              key={payment.id}
              client={client}
              payment={payment}
              reload={list.reload}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- Refunds ------------------------------------------------------------------

const REFUND_STATUS: Record<RefundView['status'], string> = {
  requested: 'Waiting for approval',
  approved: 'Being sent',
  rejected: 'Rejected',
  processed: 'Sent',
  failed: 'Failed',
};

function RefundRow({
  client,
  refund,
  reload,
}: {
  client: SessionClient;
  refund: RefundView;
  reload: () => void;
}) {
  const { busy, error, run } = useAction();
  return (
    <li className="flex flex-col gap-2 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">
            <bdi dir="ltr">{refund.orderNumber}</bdi> ·{' '}
            {formatMoney(refund.amount, refund.currency)}
          </p>
          <p className="text-sm text-muted">
            {refund.reason} · asked by {refund.requestedByName ?? 'the system'}
            {refund.decidedByName ? `, decided by ${refund.decidedByName}` : ''}
          </p>
          {refund.failureReason ? (
            <p className="text-sm text-danger">{refund.failureReason}</p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Badge
            tone={
              refund.status === 'processed'
                ? 'success'
                : refund.status === 'rejected' || refund.status === 'failed'
                  ? 'error'
                  : 'warning'
            }
          >
            {REFUND_STATUS[refund.status]}
          </Badge>
          {refund.status === 'requested' ? (
            <>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      `Send ${formatMoney(refund.amount, refund.currency)} back to the buyer? You cannot approve a refund you asked for.`,
                    )
                  ) {
                    void run(async () => {
                      await client.call((api) => api.approveRefund(refund.id));
                      reload();
                    });
                  }
                }}
              >
                Approve
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await client.call((api) => api.rejectRefund(refund.id));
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

function Refunds({
  client,
  userId,
}: {
  client: SessionClient;
  userId: string;
}) {
  const list = useLoad(
    `refunds-${userId}`,
    () => client.call((api) => api.refunds()),
    10_000,
  );
  if (!list.data) {
    return list.error ? (
      <Alert tone="error" title={list.error} />
    ) : (
      <Spinner label="Loading refunds" />
    );
  }
  return list.data.refunds.length === 0 ? (
    <EmptyState title="No refunds yet">
      Ask for one from an order in Orders.
    </EmptyState>
  ) : (
    <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      {list.data.refunds.map((refund) => (
        <RefundRow
          key={refund.id}
          client={client}
          refund={refund}
          reload={list.reload}
        />
      ))}
    </ul>
  );
}

// ---- Daily check --------------------------------------------------------------

function ReportRow({ report }: { report: ReconciliationReportView }) {
  return (
    <li className="flex flex-col gap-1 border-b border-border p-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          {report.date} · {COUNTRY_NAMES[report.countryCode]} ·{' '}
          {report.provider}
        </p>
        <Badge tone={report.mismatches.length === 0 ? 'success' : 'error'}>
          {report.mismatches.length === 0
            ? `${report.checked} payments agree`
            : `${report.mismatches.length} differences`}
        </Badge>
      </div>
      {report.mismatches.map((m, index) => (
        <p key={index} className="text-sm text-danger">
          {m.kind.replaceAll('_', ' ')}
          {m.providerRef ? ` (${m.providerRef})` : ''}: {m.detail}
        </p>
      ))}
    </li>
  );
}

function Daily({
  client,
  user,
  countries,
}: {
  client: SessionClient;
  user: User;
  countries: CountryCode[];
}) {
  const list = useLoad(`recon-${user.id}`, () =>
    client.call((api) => api.reconciliationReports()),
  );
  const { busy, error, run } = useAction();
  const [country, setCountry] = useState<CountryCode>(countries[0]!);
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-end gap-3">
        <p className="w-full text-sm text-muted">
          Every day the payment provider&rsquo;s records are compared with ours.
          Any difference is listed here so a person can look into it.
        </p>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Country
          <select
            className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base"
            value={country}
            onChange={(e) => setCountry(e.target.value as CountryCode)}
          >
            {countries.map((c) => (
              <option key={c} value={c}>
                {COUNTRY_NAMES[c]}
              </option>
            ))}
          </select>
        </label>
        <Button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await client.call((api) =>
                api.runReconciliation({ countryCode: country }),
              );
              list.reload();
            })
          }
        >
          Check yesterday now
        </Button>
        {error ? (
          <div className="w-full">
            <Alert tone="error" title={error} />
          </div>
        ) : null}
      </Card>
      {!list.data ? (
        list.error ? (
          <Alert tone="error" title={list.error} />
        ) : (
          <Spinner label="Loading" />
        )
      ) : list.data.reports.length === 0 ? (
        <EmptyState title="No checks yet" />
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
          {list.data.reports.map((report) => (
            <ReportRow key={report.id} report={report} />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- The page -------------------------------------------------------------------

/** Bank transfers to check, refunds to approve, and the daily comparison. */
export function PaymentsView({
  client,
  user,
  countries,
}: {
  client: SessionClient;
  user: User;
  countries: CountryCode[];
}) {
  const [tab, setTab] = useState<Tab>('transfers');
  return (
    <div className="flex flex-col gap-5">
      <div
        role="tablist"
        aria-label="Payments"
        className="flex gap-6 overflow-x-auto border-b border-border"
      >
        {TABS.map(([id, label]) => (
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
      {tab === 'transfers' ? (
        <Transfers client={client} userId={user.id} />
      ) : tab === 'refunds' ? (
        <Refunds client={client} userId={user.id} />
      ) : (
        <Daily client={client} user={user} countries={countries} />
      )}
    </div>
  );
}

/** Ask for a refund of a paid order. A second person approves it. */
export function RefundAsk({
  client,
  order,
  done,
}: {
  client: SessionClient;
  order: {
    id: string;
    currency: 'LKR' | 'QAR';
    totals: { grandTotal: number };
    refundedAmount: number;
  };
  done: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const left = order.totals.grandTotal - order.refundedAmount;
  if (!open) {
    return (
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Refund…
      </Button>
    );
  }
  const minor = parseMoney(amount);
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          if (!minor)
            throw new Error('Enter the amount to refund, such as 12.50.');
          await client.call((api) =>
            api.requestRefund(order.id, { amount: minor, reason }),
          );
          setOpen(false);
          setAmount('');
          setReason('');
          done();
        });
      }}
    >
      <div className="w-40">
        <TextField
          label={`Amount (up to ${formatMoney(left, order.currency)})`}
          inputMode="decimal"
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      <div className="min-w-56 flex-1">
        <TextField
          label="Why"
          required
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <Button
        type="submit"
        size="sm"
        disabled={busy || reason.trim().length < 3}
      >
        Ask for the refund
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => setOpen(false)}
      >
        Close
      </Button>
      {error ? (
        <div className="w-full">
          <Alert tone="error" title={error} />
        </div>
      ) : null}
    </form>
  );
}
