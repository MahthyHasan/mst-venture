import type { ReactElement } from 'react';
import { cx } from './cx.js';

const glyphs: Record<string, ReactElement> = {
  Staples: (
    <>
      <path d="M32 56V20" />
      <path d="M32 24c-6 0-10-4-10-10 6 0 10 4 10 10Zm0 0c6 0 10-4 10-10-6 0-10 4-10 10Z" />
      <path d="M32 38c-6 0-10-4-10-10 6 0 10 4 10 10Zm0 0c6 0 10-4 10-10-6 0-10 4-10 10Z" />
    </>
  ),
  Dairy: (
    <>
      <path d="M27 12h10v9H27z" />
      <path d="M24 21h16l2 8v23a4 4 0 0 1-4 4H26a4 4 0 0 1-4-4V29z" />
      <path d="M22 36h20" />
    </>
  ),
  Fresh: (
    <>
      <path d="M12 50C12 29 28 14 53 12c0 25-15 41-35 41" />
      <path d="M12 54 38 28" />
    </>
  ),
  Drinks: (
    <>
      <path d="M14 26h28v12a14 14 0 0 1-14 14 14 14 0 0 1-14-14z" />
      <path d="M42 30h4a6 6 0 0 1 0 12h-4" />
      <path d="M22 12c0 4 4 4 4 9M32 12c0 4 4 4 4 9" />
    </>
  ),
  Household: (
    <>
      <path d="M24 28h16v26a3 3 0 0 1-3 3H27a3 3 0 0 1-3-3z" />
      <path d="M28 28v-9h8v9M36 21h9l4-4M47 26h7M47 31h7" />
    </>
  ),
};

const tones: Record<string, string> = {
  Staples: 'from-amber-100 to-orange-50 text-amber-700',
  Dairy: 'from-sky-100 to-blue-50 text-sky-700',
  Fresh: 'from-emerald-100 to-lime-50 text-emerald-700',
  Drinks: 'from-orange-100 to-rose-50 text-orange-700',
  Household: 'from-violet-100 to-fuchsia-50 text-violet-700',
};

/** The line drawing for a category, for use as artwork. */
export function CategoryGlyph({
  category,
  className,
}: {
  category: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {glyphs[category] ?? (
        <>
          <path d="M10 22 32 11l22 11v21L32 54 10 43z" />
          <path d="m10 22 22 11 22-11M32 33v21" />
        </>
      )}
    </svg>
  );
}

/**
 * A product picture. Uses the photo when there is one; otherwise a tidy
 * illustrated tile in the category's colour.
 */
const sizes = {
  fill: 'aspect-square w-full',
  lg: 'size-24 shrink-0',
  md: 'size-16 shrink-0',
  sm: 'size-12 shrink-0',
} as const;

export function ProductImage({
  category,
  name,
  src,
  size = 'fill',
}: {
  category: string;
  name: string;
  src?: string;
  size?: keyof typeof sizes;
}) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- hosted by our own API
      <img
        src={src}
        alt={name}
        loading="lazy"
        className={cx('rounded-xl object-cover', sizes[size])}
      />
    );
  }
  return (
    <div
      role="img"
      aria-label={name}
      className={cx(
        'flex items-center justify-center rounded-xl bg-linear-to-br',
        sizes[size],
        tones[category] ?? 'from-slate-100 to-slate-50 text-slate-600',
      )}
    >
      <svg
        viewBox="0 0 64 64"
        className="size-1/2"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {glyphs[category] ?? (
          <>
            <path d="M10 22 32 11l22 11v21L32 54 10 43z" />
            <path d="m10 22 22 11 22-11M32 33v21" />
          </>
        )}
      </svg>
    </div>
  );
}
