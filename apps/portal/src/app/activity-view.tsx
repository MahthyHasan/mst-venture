'use client';

import type { AuditEntry, CountryCode, CurrencyCode } from '@mst/contracts';
import {
  Alert,
  Badge,
  EmptyState,
  formatMoney,
  formatTime,
  Spinner,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { COUNTRY_NAMES, type Scope } from './portal-shared';

const CURRENCY: Record<CountryCode, CurrencyCode> = { LK: 'LKR', QA: 'QAR' };
const TIME_ZONE: Record<CountryCode, string> = {
  LK: 'Asia/Colombo',
  QA: 'Asia/Qatar',
};

/** Shows a value the way a person reads it. Prices are stored in cents. */
function show(key: string, value: unknown, country?: CountryCode): string {
  if (key === 'price' && typeof value === 'number' && country) {
    return formatMoney(value, CURRENCY[country]);
  }
  if (typeof value === 'boolean') return value ? 'on sale' : 'hidden';
  return String(value);
}

function Changes({ entry }: { entry: AuditEntry }) {
  const keys = Object.keys(entry.after ?? {});
  if (keys.length === 0) return null;
  return (
    <ul className="mt-1 text-sm text-muted">
      {keys.map((key) => (
        <li key={key}>
          {key}:{' '}
          {entry.before && key in entry.before
            ? `${show(key, entry.before[key], entry.countryCode)} → `
            : ''}
          <span className="font-medium text-text">
            {show(key, entry.after?.[key], entry.countryCode)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ActivityView({
  client,
  userId,
  scope,
}: {
  client: SessionClient;
  userId: string;
  scope: Scope;
}) {
  const log = useLoad(
    `audit-${userId}`,
    () => client.call((api) => api.audit()),
    8_000,
  );

  if (!log.data) {
    return log.error ? (
      <Alert tone="error" title={log.error} />
    ) : (
      <Spinner label="Loading activity" />
    );
  }
  const entries = log.data.entries.filter(
    (e) => scope === 'all' || !e.countryCode || e.countryCode === scope,
  );
  if (entries.length === 0) return <EmptyState title="No activity yet" />;

  return (
    <ul className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      {entries.map((entry) => (
        <li
          key={entry.id}
          className="border-b border-border p-4 last:border-b-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium">{entry.summary}</p>
            {entry.countryCode ? (
              <Badge>{COUNTRY_NAMES[entry.countryCode]}</Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted">
            {entry.actorName ?? 'System'} ·{' '}
            {formatTime(
              entry.at,
              entry.countryCode ? TIME_ZONE[entry.countryCode] : 'UTC',
            )}
          </p>
          <Changes entry={entry} />
        </li>
      ))}
    </ul>
  );
}
