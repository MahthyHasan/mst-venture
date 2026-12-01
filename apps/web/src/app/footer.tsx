'use client';

import { Logo } from '@mst/ui';
import Link from 'next/link';
import { COUNTRY_NAMES } from './shop-types';
import { useStore } from './store';

const columns = [
  [
    'Menu',
    [
      ['/', 'Home'],
      ['/shop', 'Shop'],
      ['/about', 'About us'],
      ['/blog', 'Blog'],
      ['/contact', 'Contact'],
    ],
  ],
  [
    'Help',
    [
      ['/faq', 'Questions and answers'],
      ['/return-policy', 'Returns and refunds'],
      ['/privacy-policy', 'Privacy policy'],
      ['/terms', 'Terms of use'],
    ],
  ],
  [
    'Account',
    [
      ['/account', 'My account'],
      ['/account/orders', 'My orders'],
      ['/wishlist', 'Wishlist'],
      ['/compare', 'Compare'],
    ],
  ],
] as const;

export function StoreFooter() {
  const { openPanel } = useStore();
  const link =
    'text-start text-muted hover:text-primary hover:underline underline-offset-4';
  return (
    <footer className="bg-surface">
      <div className="mx-auto grid w-full max-w-360 gap-10 px-4 py-12 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] lg:px-8">
        <div className="flex max-w-xs flex-col gap-4">
          <Logo size="lg" />
          <p>
            From our trusted local stores to your family&rsquo;s door,
            delivering quality with convenience.
          </p>
        </div>
        {columns.map(([title, links]) => (
          <nav
            key={title}
            aria-label={title}
            className="flex flex-col items-start gap-3"
          >
            <h2 className="text-lg font-semibold">{title}</h2>
            {links.map(([href, label]) => (
              <Link key={href} href={href} className={link}>
                {label}
              </Link>
            ))}
          </nav>
        ))}
        <nav aria-label="Countries" className="flex flex-col items-start gap-3">
          <h2 className="text-lg font-semibold">Deliver to</h2>
          {(['LK', 'QA'] as const).map((code) => (
            <button
              key={code}
              type="button"
              className={link}
              onClick={() => openPanel('destination', { country: code })}
            >
              {COUNTRY_NAMES[code]}
            </button>
          ))}
          <button
            type="button"
            className={link}
            onClick={() => openPanel('destination')}
          >
            Change destination
          </button>
        </nav>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex w-full max-w-360 flex-wrap items-center justify-between gap-3 px-4 py-5 text-sm lg:px-8">
          <p>© 2026 MST Venture. All rights reserved.</p>
          <p className="text-muted">Delivering in Sri Lanka and Qatar</p>
        </div>
      </div>
    </footer>
  );
}
