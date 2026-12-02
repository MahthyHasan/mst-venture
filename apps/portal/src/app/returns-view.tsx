'use client';

import type { ReturnItem, User } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Spinner,
  TextField,
  useAction,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { COUNTRY_NAMES, type Scope } from './portal-shared';

/** Parcels that could not be delivered and came back to be checked into stock. */
export function ReturnsView({
  client,
  user,
  scope,
}: {
  client: SessionClient;
  user: User;
  scope: Scope;
}) {
  const returns = useLoad(
    `returns-${user.id}`,
    () => client.call((api) => api.returnedParcels()),
    10_000,
  );
  if (!returns.data) {
    return returns.error ? (
      <Alert tone="error" title={returns.error} />
    ) : (
      <Spinner label="Loading returned parcels" />
    );
  }
  const shown = returns.data.returns.filter(
    (r) => scope === 'all' || r.countryCode === scope,
  );
  if (shown.length === 0) {
    return (
      <EmptyState title="No parcels to check">
        Parcels that could not be delivered appear here when dispatch brings
        them back.
      </EmptyState>
    );
  }
  return (
    <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      {shown.map((parcel) => (
        <ReturnedParcel
          key={parcel.orderId}
          parcel={parcel}
          client={client}
          done={returns.reload}
        />
      ))}
    </ul>
  );
}

function ReturnedParcel({
  parcel,
  client,
  done,
}: {
  parcel: ReturnItem;
  client: SessionClient;
  done: () => void;
}) {
  const [back, setBack] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      parcel.lines.map((l) => [l.productId, String(l.quantity)]),
    ),
  );
  const [lost, setLost] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  const num = (v: string | undefined) => Number.parseInt(v || '0', 10) || 0;
  const rows = parcel.lines.map((line) => ({
    line,
    resellable: num(back[line.productId]),
    discarded: num(lost[line.productId]),
    note: (notes[line.productId] ?? '').trim(),
  }));
  const valid = rows.every(
    (r) =>
      r.resellable >= 0 &&
      r.discarded >= 0 &&
      r.resellable + r.discarded === r.line.quantity &&
      (r.discarded === 0 || r.note.length >= 3),
  );
  const checked = parcel.status === 'done';
  return (
    <li className="flex flex-col gap-3 border-b border-border p-4 last:border-b-0">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        <bdi dir="ltr">{parcel.orderNumber}</bdi>
        <Badge>{COUNTRY_NAMES[parcel.countryCode]}</Badge>
        <Badge tone={checked ? 'success' : 'warning'}>
          {checked ? 'Checked in' : 'To check'}
        </Badge>
        {parcel.reason ? (
          <span className="text-sm font-normal text-muted">
            {parcel.reason}
          </span>
        ) : null}
      </p>
      {error ? <Alert tone="error" title={error} /> : null}
      <ul className="flex flex-col gap-2">
        {rows.map(({ line, resellable, discarded }) => (
          <li
            key={line.productId}
            className="flex flex-wrap items-end gap-3 text-sm"
          >
            <span className="min-w-52 flex-1">
              {line.quantity} × {line.name} ({line.unit})
            </span>
            {checked ? (
              <span className="text-muted">
                {line.resellable ?? 0} back on the shelf, {line.discarded ?? 0}{' '}
                written off
              </span>
            ) : (
              <>
                <TextField
                  label="Back on the shelf"
                  inputMode="numeric"
                  value={back[line.productId] ?? ''}
                  onChange={(event) =>
                    setBack({ ...back, [line.productId]: event.target.value })
                  }
                />
                <TextField
                  label="Written off"
                  inputMode="numeric"
                  value={lost[line.productId] ?? ''}
                  onChange={(event) =>
                    setLost({ ...lost, [line.productId]: event.target.value })
                  }
                />
                {discarded > 0 ? (
                  <TextField
                    label="Why written off"
                    value={notes[line.productId] ?? ''}
                    onChange={(event) =>
                      setNotes({
                        ...notes,
                        [line.productId]: event.target.value,
                      })
                    }
                  />
                ) : null}
                {resellable + discarded !== line.quantity ? (
                  <span className="pb-3 text-danger">
                    Must add up to {line.quantity}
                  </span>
                ) : null}
              </>
            )}
          </li>
        ))}
      </ul>
      {checked ? null : (
        <div>
          <Button
            disabled={busy || !valid}
            onClick={() =>
              void run(async () => {
                await client.call((api) =>
                  api.inspectReturn(parcel.orderId, {
                    lines: rows.map((r) => ({
                      productId: r.line.productId,
                      resellable: r.resellable,
                      discarded: r.discarded,
                      ...(r.note && { note: r.note }),
                    })),
                  }),
                );
                done();
              })
            }
          >
            Check into stock
          </Button>
        </div>
      )}
    </li>
  );
}
