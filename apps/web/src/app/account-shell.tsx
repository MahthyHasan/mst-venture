'use client';

import { Button, EmptyState, Icon } from '@mst/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Page } from './parts';
import { useStore } from './store';

const links = [
  ['/account', 'Dashboard', Icon.home],
  ['/account/orders', 'Orders', Icon.box],
  ['/wishlist', 'Wishlist', Icon.heart],
  ['/account/addresses', 'Addresses', Icon.pin],
  ['/account/profile', 'My account', Icon.user],
] as const;

const titles: Record<string, string> = {
  '/account': 'Dashboard',
  '/account/orders': 'Orders',
  '/account/addresses': 'Addresses',
  '/account/profile': 'My account',
};

/** The signed-in area: a side menu and a page that needs an account. */
export function AccountShell({ children }: { children: ReactNode }) {
  const store = useStore();
  const router = useRouter();
  const pathname = usePathname();
  const title =
    titles[pathname] ??
    (pathname.startsWith('/account/orders/') ? 'Order' : 'My account');

  if (!store.user) {
    return (
      <Page crumbs={[{ label: 'My account' }]} title="My account">
        <EmptyState title="Sign in to see your account">
          <Button className="mt-3" onClick={() => store.openPanel('account')}>
            Sign in
          </Button>
        </EmptyState>
      </Page>
    );
  }

  return (
    <Page
      crumbs={[{ label: 'My account', href: '/account' }, { label: title }]}
    >
      <div className="grid items-start gap-8 lg:grid-cols-[280px_1fr]">
        <aside
          aria-label="Account"
          className="rounded-2xl border border-border p-3"
        >
          <nav className="flex flex-col">
            {links.map(([href, label, icon]) => {
              const current =
                href === '/account'
                  ? pathname === href
                  : pathname === href || pathname.startsWith(`${href}/`);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={current ? 'page' : undefined}
                  className={`flex items-center gap-3 rounded-lg px-4 py-3 font-medium hover:bg-primary-soft ${current ? 'bg-primary text-accent hover:bg-primary' : ''}`}
                >
                  {icon({ width: 20, height: 20 })}
                  {label}
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => {
                void store.client.signOut();
                router.push('/');
              }}
              className="flex items-center gap-3 rounded-lg px-4 py-3 text-start font-medium text-danger hover:bg-danger-soft"
            >
              {Icon.lock({ width: 20, height: 20 })}
              Logout
            </button>
          </nav>
        </aside>
        <section aria-label={title} className="min-w-0">
          <h1 className="mb-5 text-3xl font-bold tracking-tight">{title}</h1>
          {children}
        </section>
      </div>
    </Page>
  );
}
