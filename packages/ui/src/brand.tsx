import type { ReactNode } from 'react';
import { cx } from './cx.js';

/** The brand mark: a shopping cart carrying a leaf. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      className={cx('size-9', className)}
      fill="none"
      aria-hidden="true"
    >
      <rect width="48" height="48" rx="12" className="fill-primary" />
      <path
        d="M9 14h4.5l3.4 15.5h15.2L36 19H15.2"
        stroke="#aaf27f"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="19.5" cy="35" r="2.2" fill="#aaf27f" />
      <circle cx="30.5" cy="35" r="2.2" fill="#aaf27f" />
      <path
        d="M22 11.5c0 4.4 3 6.8 7.4 6.8 0-4.4-3-6.8-7.4-6.8Z"
        fill="#aaf27f"
      />
    </svg>
  );
}

export function Logo({
  subtitle,
  size = 'md',
}: {
  subtitle?: string;
  size?: 'md' | 'lg';
}) {
  return (
    <span className="flex items-center gap-2.5 whitespace-nowrap">
      <LogoMark className={size === 'lg' ? 'size-11' : 'size-9'} />
      <span className="flex flex-col leading-tight">
        <span
          className={cx(
            'font-bold tracking-tight text-primary',
            size === 'lg' ? 'text-2xl' : 'text-lg',
          )}
        >
          MST <span className="font-semibold">Venture</span>
        </span>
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
