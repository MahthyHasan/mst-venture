import type { ReactNode } from 'react';
import { cx } from './cx.js';

export function Logo({ subtitle }: { subtitle?: string }) {
  return (
    <span className="flex items-center gap-2.5 whitespace-nowrap">
      <span
        aria-hidden="true"
        className="flex size-9 items-center justify-center rounded-xl bg-primary text-lg font-bold text-on-primary"
      >
        M
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-base font-bold tracking-tight">MST Venture</span>
        {subtitle ? (
          <span className="text-xs text-muted">{subtitle}</span>
        ) : null}
      </span>
    </span>
  );
}

/** A figure with a label, for dashboards. */
export function StatCard({
  label,
  value,
  note,
  tone = 'neutral',
}: {
  label: string;
  value: ReactNode;
  note?: string;
  tone?: 'neutral' | 'good' | 'attention';
}) {
  return (
    <div
      className={cx(
        'rounded-2xl border p-4 text-start',
        tone === 'attention'
          ? 'border-warning/40 bg-warning-soft'
          : tone === 'good'
            ? 'border-primary/20 bg-primary-soft'
            : 'border-border bg-surface',
      )}
    >
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight">{value}</p>
      {note ? <p className="mt-0.5 text-xs text-muted">{note}</p> : null}
    </div>
  );
}

/** Small round country mark. Flag emoji do not display on Windows. */
export function CountryMark({ code }: { code: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-9 items-center justify-center rounded-full bg-primary-soft text-xs font-bold text-primary"
    >
      {code}
    </span>
  );
}
