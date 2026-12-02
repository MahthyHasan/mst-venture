'use client';

import { FAILURE_CODES } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  formatMoney,
  formatTime,
  Icon,
  moneyInput,
  parseMoney,
  StatusBadge,
  TextField,
  useAction,
  type SessionClient,
} from '@mst/ui';
import { useEffect, useState } from 'react';
import { shrinkPhoto } from './photo';
import { lastPosition } from './use-location';
import type { JobView, Outbox } from './use-outbox';

type FailureCode = (typeof FAILURE_CODES)[number];

const FAILURE_LABELS: Record<FailureCode, string> = {
  no_one_home: 'Nobody at home',
  wrong_address: 'Wrong or missing address',
  refused: 'Recipient refused the parcel',
  cannot_pay: 'Recipient cannot pay',
  unreachable: 'Recipient cannot be reached',
  access_problem: 'Cannot get to the door',
  other: 'Something else',
};

const STEPS = ['Accept', 'Collect parcel', 'Start', 'Deliver'] as const;

const stepOf = (job: JobView) => {
  if (job.status === 'out_for_delivery' || job.status === 'delivered') return 3;
  switch (job.delivery?.stage) {
    case 'accepted':
      return 1;
    case 'picked_up':
      return 2;
    default:
      return 0;
  }
};

export function JobsView({
  jobs,
  loading,
  error,
  offlineNotice,
  client,
  outbox,
  reload,
}: {
  jobs: JobView[] | undefined;
  loading: boolean;
  error: string | undefined;
  /** True when what is shown is the last answer the server gave. */
  offlineNotice: boolean;
  client: SessionClient;
  outbox: Outbox;
  reload: () => void;
}) {
  if (!jobs) {
    return error ? (
      <Alert tone="error" title={error} />
    ) : (
      <p role="status" className="text-muted">
        {loading ? 'Loading your deliveries…' : ''}
      </p>
    );
  }
  const sorted = [...jobs].sort(
    (a, b) =>
      (a.slot ? Date.parse(a.slot.startsAt) : Infinity) -
      (b.slot ? Date.parse(b.slot.startsAt) : Infinity),
  );
  return (
    <div className="flex flex-col gap-4" data-testid="jobs">
      {offlineNotice ? (
        <Alert
          tone="warning"
          title="No connection. Showing the last known list."
        >
          What you do is saved on this phone and sent when you are back online.
        </Alert>
      ) : null}
      {sorted.length === 0 ? (
        <EmptyState title="No deliveries assigned">
          New jobs appear here automatically.
        </EmptyState>
      ) : (
        <>
          <h1 className="text-xl font-bold">
            {sorted.length} {sorted.length === 1 ? 'delivery' : 'deliveries'}{' '}
            for you
          </h1>
          {sorted.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              client={client}
              outbox={outbox}
              reload={reload}
            />
          ))}
        </>
      )}
    </div>
  );
}

function Stepper({ step }: { step: number }) {
  return (
    <ol className="flex gap-1" aria-label="Progress">
      {STEPS.map((label, index) => (
        <li
          key={label}
          aria-current={index === step ? 'step' : undefined}
          className={`flex-1 rounded-full px-2 py-1 text-center text-xs font-medium ${
            index < step
              ? 'bg-primary text-on-primary'
              : index === step
                ? 'border border-primary bg-primary-soft text-primary'
                : 'bg-surface-muted text-muted'
          }`}
        >
          {label}
        </li>
      ))}
    </ol>
  );
}

function JobCard({
  job,
  client,
  outbox,
  reload,
}: {
  job: JobView;
  client: SessionClient;
  outbox: Outbox;
  reload: () => void;
}) {
  const action = useAction();
  const cash = job.paymentMethod === 'cash_on_delivery';
  const total = formatMoney(job.totals.grandTotal, job.currency);
  const place = `${job.address.line}, ${job.address.areaName}`;
  const stage = stepOf(job);
  const step = (type: 'accept' | 'pickup' | 'start') =>
    void action.run(() => outbox.enqueue(type, job.id));

  return (
    <article
      data-testid="job"
      data-order={job.orderNumber}
      data-status={job.status}
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm"
    >
      <header className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">
            <bdi dir="ltr">{job.orderNumber}</bdi>
          </h2>
          <p className="text-sm text-muted">
            {job.lines.reduce((sum, l) => sum + l.quantity, 0)} items ·{' '}
            {job.address.areaName}
            {job.slot
              ? ` · ${job.slot.label} ${formatTime(job.slot.startsAt, job.timeZone)}`
              : ''}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <StatusBadge status={job.status} />
          {job.waiting > 0 ? (
            <Badge tone="warning">{job.waiting} waiting to send</Badge>
          ) : null}
        </div>
      </header>

      {job.status === 'delivery_failed' ? (
        <Alert tone="warning" title="Waiting for dispatch to decide">
          {job.delivery?.failure?.note
            ? `You reported: ${job.delivery.failure.note}. `
            : ''}
          Keep the parcel safe. Dispatch will send it out again or ask you to
          bring it back.
        </Alert>
      ) : job.handedIn ? (
        <Alert tone="success" title="Delivered">
          This will be sent to the office as soon as you are online.
        </Alert>
      ) : (
        <Stepper step={stage} />
      )}

      <section className="flex flex-col gap-2 rounded-xl bg-surface-muted p-3">
        <p className="font-semibold">{job.recipient.name}</p>
        <p className="text-sm">{place}</p>
        {job.recipient.instructions ? (
          <p className="text-sm text-muted">“{job.recipient.instructions}”</p>
        ) : null}
        <div className="mt-1 grid grid-cols-2 gap-2">
          <a
            href={`tel:${job.recipient.phone}`}
            className="flex min-h-11 items-center justify-center rounded-xl border border-border bg-surface text-sm font-semibold hover:border-primary"
          >
            Call
          </a>
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-surface text-sm font-semibold hover:border-primary"
          >
            {Icon.pin({ width: 16, height: 16 })} Navigate
          </a>
        </div>
      </section>

      {cash ? (
        <div className="flex items-center justify-between rounded-xl bg-warning-soft px-4 py-3">
          <span className="text-sm font-medium text-warning">Collect cash</span>
          <span className="text-xl font-bold">{total}</span>
        </div>
      ) : (
        <p className="rounded-xl bg-primary-soft px-4 py-3 text-sm font-medium text-primary">
          Already paid. Do not collect money.
        </p>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-primary">
          Parcel contents
        </summary>
        <ul className="mt-2">
          {job.lines.map((line) => (
            <li key={line.productId}>
              {line.quantity} × {line.name} ({line.unit})
            </li>
          ))}
        </ul>
      </details>

      {action.error ? <Alert tone="error" title={action.error} /> : null}

      {job.handedIn || job.status === 'delivery_failed' ? null : job.status ===
        'ready_for_dispatch' ? (
        stage === 0 ? (
          <Button
            size="lg"
            disabled={action.busy}
            onClick={() => step('accept')}
          >
            Accept job
          </Button>
        ) : stage === 1 ? (
          <Button
            size="lg"
            disabled={action.busy}
            onClick={() => step('pickup')}
          >
            Collect parcel
          </Button>
        ) : (
          <Button
            size="lg"
            disabled={action.busy}
            onClick={() => step('start')}
          >
            Start delivery
          </Button>
        )
      ) : (
        <Deliver job={job} client={client} outbox={outbox} reload={reload} />
      )}
    </article>
  );
}

function Deliver({
  job,
  client,
  outbox,
  reload,
}: {
  job: JobView;
  client: SessionClient;
  outbox: Outbox;
  reload: () => void;
}) {
  const [code, setCode] = useState('');
  const [cash, setCash] = useState('');
  const [photo, setPhoto] = useState<Blob>();
  const [preview, setPreview] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [failCode, setFailCode] = useState<FailureCode>('no_one_home');
  const [note, setNote] = useState('');
  const [why, setWhy] = useState('');
  const action = useAction();
  const ask = useAction();

  const cashOrder = job.paymentMethod === 'cash_on_delivery';
  const fallback = job.delivery?.fallback;
  const approved = fallback?.status === 'approved';

  useEffect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    // Showing the picture needs an address for it; it is released below.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const take = async (file: File | undefined) => {
    if (!file) return;
    try {
      setPhoto(await shrinkPhoto(file));
      setProblem(undefined);
    } catch {
      setProblem('That photo could not be used. Try again.');
    }
  };

  const complete = () =>
    void action.run(async () => {
      setProblem(undefined);
      if (!approved && !/^\d{6}$/.test(code)) {
        setProblem('Enter the 6-digit code the recipient gives you.');
        return;
      }
      if (approved && !photo) {
        setProblem('Take a photo of the parcel at the door.');
        return;
      }
      let cashCollected: number | undefined;
      if (cashOrder) {
        cashCollected = parseMoney(cash);
        if (cashCollected !== job.totals.grandTotal) {
          setProblem(
            `The cash must be exactly ${formatMoney(job.totals.grandTotal, job.currency)}.`,
          );
          return;
        }
      }
      const photoId = photo ? await outbox.keepPhoto(job.id, photo) : undefined;
      await outbox.enqueue('complete', job.id, {
        ...(code && { code }),
        ...(cashCollected !== undefined && { cashCollected }),
        ...(photoId && { photoId }),
        ...(lastPosition.lat !== undefined && {
          lat: lastPosition.lat,
          lng: lastPosition.lng,
        }),
      });
    });

  const fail = () =>
    void action.run(async () => {
      const text = (note.trim() || FAILURE_LABELS[failCode]).slice(0, 200);
      await outbox.enqueue('fail', job.id, { code: failCode, reason: text });
    });

  const askManager = () =>
    void ask.run(async () => {
      await client.call((api) => api.askFallback(job.id, why.trim()));
      reload();
    });

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          complete();
        }}
      >
        <TextField
          label="Delivery code from the recipient"
          hint={
            approved
              ? 'Not needed: your manager allowed delivery without it.'
              : undefined
          }
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        {cashOrder ? (
          <TextField
            label={`Cash received (${job.currency})`}
            hint={`Collect ${formatMoney(job.totals.grandTotal, job.currency)} (${moneyInput(job.totals.grandTotal)})`}
            inputMode="decimal"
            value={cash}
            onChange={(event) => setCash(event.target.value)}
          />
        ) : null}

        <div className="flex flex-col gap-2">
          <label htmlFor={`photo-${job.id}`} className="text-sm font-medium">
            Photo of the parcel at the door{approved ? ' (required)' : ''}
          </label>
          <input
            id={`photo-${job.id}`}
            type="file"
            accept="image/*"
            capture="environment"
            className="text-sm"
            onChange={(event) => void take(event.target.files?.[0])}
          />
          {preview ? (
            // The photo is on this phone only until it is sent.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={preview}
              alt="The photo you took"
              className="h-24 w-24 rounded-lg border border-border object-cover"
            />
          ) : null}
        </div>

        {problem ? <Alert tone="error" title={problem} /> : null}
        {action.error ? <Alert tone="error" title={action.error} /> : null}
        <Button type="submit" size="lg" disabled={action.busy}>
          Complete delivery
        </Button>
      </form>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-primary">
          No code? Ask your manager
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          {fallback ? (
            <Alert
              tone={
                fallback.status === 'approved'
                  ? 'success'
                  : fallback.status === 'declined'
                    ? 'error'
                    : 'warning'
              }
              title={
                fallback.status === 'approved'
                  ? 'Allowed. Take a photo and complete the delivery.'
                  : fallback.status === 'declined'
                    ? 'Declined'
                    : 'Waiting for your manager'
              }
            >
              {fallback.status === 'declined' && fallback.note
                ? fallback.note
                : `You said: ${fallback.reason}`}
            </Alert>
          ) : (
            <>
              <TextField
                label="Why is there no code?"
                placeholder="Phone is dead, recipient forgot…"
                value={why}
                onChange={(event) => setWhy(event.target.value)}
              />
              {ask.error ? <Alert tone="error" title={ask.error} /> : null}
              {!outbox.online ? (
                <p className="text-muted">You need a connection to ask.</p>
              ) : null}
              <Button
                variant="secondary"
                disabled={ask.busy || !outbox.online || why.trim().length < 3}
                onClick={askManager}
              >
                Ask for permission
              </Button>
            </>
          )}
        </div>
      </details>

      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-danger">
          Could not deliver?
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Reason
            <select
              value={failCode}
              onChange={(event) =>
                setFailCode(event.target.value as FailureCode)
              }
              className="min-h-11 rounded-lg border border-border bg-surface px-3"
            >
              {FAILURE_CODES.map((c) => (
                <option key={c} value={c}>
                  {FAILURE_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <TextField
            label="Note (optional)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <Button variant="danger" disabled={action.busy} onClick={fail}>
            Report failed delivery
          </Button>
        </div>
      </details>
    </div>
  );
}
