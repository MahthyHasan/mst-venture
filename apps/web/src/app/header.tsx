'use client';

import { CategoryGlyph, Icon, Logo } from '@mst/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useRef, type ReactNode } from 'react';
import { LanguageSwitch, useLocale } from './i18n';
import { COUNTRY_NAMES } from './shop-types';
import { useStore } from './store';

const navLinks = [
  ['/', 'Home'],
  ['/shop', 'Shop'],
  ['/about', 'About'],
  ['/blog', 'Blog'],
  ['/faq', 'FAQ'],
  ['/contact', 'Contact'],
] as const;

function Circle({ children }: { children: ReactNode }) {
  return (
    <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-accent">
      {children}
    </span>
  );
}

/** A round icon with a small count, for the wishlist and compare links. */
function CountLink({
  href,
  label,
  count,
  children,
}: {
  href: string;
  label: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-label={`${label}, ${count} ${count === 1 ? 'item' : 'items'}`}
      className="relative hidden size-11 items-center justify-center rounded-full border border-border hover:border-primary sm:flex"
    >
      {children}
      {count > 0 ? (
        <span className="absolute -end-1 -top-1 flex min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-bold text-accent">
          {count}
        </span>
      ) : null}
    </Link>
  );
}

/** The main menu, with the page you are on marked. */
function MainNav({ pathname }: { pathname: string }) {
  const { t } = useLocale();
  return (
    <nav
      aria-label="Main"
      className="order-last flex w-full items-center overflow-x-auto lg:order-none lg:w-auto"
    >
      {navLinks.map(([href, label]) => {
        const current =
          href === '/' ? pathname === '/' : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? 'page' : undefined}
            className={`px-4 py-2 font-medium whitespace-nowrap hover:text-primary ${current ? 'text-primary' : ''}`}
          >
            {t(label)}
          </Link>
        );
      })}
    </nav>
  );
}

/** Reads the address, which is only known when the page is requested. */
function CurrentNav() {
  return <MainNav pathname={usePathname()} />;
}

export function StoreHeader() {
  const store = useStore();
  const { t } = useLocale();
  const router = useRouter();
  const menu = useRef<HTMLDetailsElement>(null);

  // The categories menu closes when the page is clicked anywhere else.
  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node)) {
        menu.current.open = false;
      }
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  const destinationLabel =
    store.ready && store.destination
      ? `${store.areaName || '…'}, ${t(COUNTRY_NAMES[store.destination.country])}`
      : '';

  return (
    <header className="sticky top-0 z-30 bg-surface">
      <div className="bg-primary text-sm text-accent">
        <p className="mx-auto w-full max-w-360 px-4 py-1.5 text-center lg:px-8">
          {t(
            'Cash on delivery in Sri Lanka and Qatar. Prices and stock are set by the local team.',
          )}
        </p>
      </div>
      <div className="border-b border-border">
        <div className="mx-auto flex w-full max-w-360 flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 lg:px-8 lg:py-4">
          <Link href="/" aria-label="MST Venture home" className="lg:w-72">
            <Logo size="lg" />
          </Link>

          <form
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              router.push('/shop');
            }}
            className="order-3 w-full lg:order-none lg:max-w-2xl lg:flex-1"
          >
            <label className="relative block">
              <span className="sr-only">{t('Search for items')}</span>
              <span className="pointer-events-none absolute inset-y-0 start-4 flex items-center text-muted">
                {Icon.search({ width: 22, height: 22 })}
              </span>
              <input
                type="search"
                value={store.search}
                onChange={(event) => store.setSearch(event.target.value)}
                placeholder={t('Search for the items')}
                className="h-12 w-full rounded-full border border-border bg-surface ps-12 pe-4 text-base placeholder:text-muted/70 hover:border-muted"
              />
            </label>
          </form>

          <div className="ms-auto flex items-center gap-3 lg:ms-0">
            <LanguageSwitch />
            <CountLink
              href="/wishlist"
              label="Wishlist"
              count={store.wishlist.length}
            >
              {Icon.heart({ width: 22, height: 22 })}
            </CountLink>
            <CountLink
              href="/compare"
              label="Compare"
              count={store.compare.length}
            >
              {Icon.compare({ width: 22, height: 22 })}
            </CountLink>
            <button
              type="button"
              onClick={() => store.openPanel('account')}
              aria-label={
                store.user ? `Account of ${store.user.name}` : 'Sign in'
              }
              className="flex items-center gap-3 text-start"
            >
              <Circle>{Icon.user({ width: 22, height: 22 })}</Circle>
              <span className="hidden leading-tight xl:block">
                <span className="block text-sm text-muted">{t('Account')}</span>
                <span className="block max-w-32 truncate text-sm font-medium">
                  {store.user ? store.user.name : t('Sign in / Sign up')}
                </span>
              </span>
            </button>
            <button
              type="button"
              aria-label={`Cart, ${store.cartCount} items`}
              disabled={!store.ready}
              onClick={() => store.openPanel('cart')}
              className="flex items-center gap-3 text-start disabled:opacity-60"
            >
              <span className="relative">
                <Circle>{Icon.cart({ width: 22, height: 22 })}</Circle>
                {store.cartCount > 0 ? (
                  <span
                    aria-hidden="true"
                    className="absolute -end-1 -top-1 flex min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-bold text-primary xl:hidden"
                  >
                    {store.cartCount}
                  </span>
                ) : null}
              </span>
              <span className="hidden leading-tight xl:block">
                <span className="block text-sm text-muted">{t('Cart')}</span>
                <span className="block text-sm font-medium">
                  {store.cartCount}{' '}
                  {t(store.cartCount === 1 ? 'item' : 'items')}
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <div className="border-b border-border">
        <div className="mx-auto flex w-full max-w-360 flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5 lg:px-8">
          <details ref={menu} className="group relative">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg bg-primary px-4 font-semibold text-accent [&::-webkit-details-marker]:hidden">
              {Icon.grid()}
              <span>{t('Explore All Categories')}</span>
              {Icon.chevronDown({
                width: 16,
                height: 16,
                className: 'transition group-open:rotate-180',
              })}
            </summary>
            <div className="absolute start-0 top-full z-40 mt-2 w-64 rounded-xl border border-border bg-surface p-2 shadow-xl">
              {store.categoryNames.map((name) => (
                <Link
                  key={name}
                  href={`/category/${encodeURIComponent(name)}`}
                  onClick={() => {
                    if (menu.current) menu.current.open = false;
                  }}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start hover:bg-primary-soft"
                >
                  <CategoryGlyph
                    category={name}
                    className="size-7 text-primary"
                  />
                  <span className="font-medium">{name}</span>
                </Link>
              ))}
            </div>
          </details>
          <Suspense fallback={<MainNav pathname="" />}>
            <CurrentNav />
          </Suspense>
          <button
            type="button"
            onClick={() =>
              store.openPanel('destination', {
                country: store.destination?.country,
              })
            }
            className="ms-auto flex min-w-0 items-center gap-3 rounded-lg border border-border px-3 py-1.5 text-start hover:border-primary"
          >
            {Icon.pin({ className: 'shrink-0 text-primary' })}
            <span className="min-w-0 leading-tight">
              <span className="block text-xs text-muted">
                {t('Deliver to')}
              </span>
              <span className="block truncate text-sm font-semibold">
                {destinationLabel || t('Choose destination')}
              </span>
            </span>
            {Icon.chevronDown({ className: 'shrink-0 text-muted' })}
          </button>
        </div>
      </div>
    </header>
  );
}
