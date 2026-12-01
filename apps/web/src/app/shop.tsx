'use client';

import type { Product } from '@mst/contracts';
import {
  Button,
  Drawer,
  EmptyState,
  Icon,
  Logo,
  SignIn,
  Spinner,
  useIsBrowser,
  useLoad,
  useSession,
  useStored,
} from '@mst/ui';
import { useState } from 'react';
import { CartDrawer } from './cart';
import { Catalog } from './catalog';
import { Checkout } from './checkout';
import { DestinationPicker } from './destination';
import { MyOrders } from './orders';
import {
  API_URL,
  COUNTRY_NAMES,
  DEMO_BUYER,
  type Carts,
  type Destination,
  type SetCart,
  type View,
} from './shop-types';

export function Shop() {
  const isBrowser = useIsBrowser();
  const { client, user } = useSession(API_URL, 'mst-web-session');
  const [destination, setDestination] =
    useStored<Destination>('mst-destination');
  const [carts, setCarts] = useStored<Carts>('mst-carts');
  const [view, setView] = useState<View>('shop');
  const [panel, setPanel] = useState<'cart' | 'destination' | 'account'>();
  const [products, setProducts] = useState<Product[]>([]);
  const areas = useLoad(`areas-${destination?.country}`, async () =>
    destination ? client.api.areas(destination.country) : { areas: [] },
  );

  if (!isBrowser) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner label="Loading" />
      </div>
    );
  }

  const cart = (destination && carts?.[destination.country]) || {};
  const setCart: SetCart = (next) => {
    if (!destination) return;
    const { country } = destination;
    setCarts((all) => {
      const current = all?.[country] ?? {};
      return {
        ...all,
        [country]: typeof next === 'function' ? next(current) : next,
      };
    });
  };
  const count = Object.values(cart).reduce((sum, n) => sum + n, 0);
  const areaName =
    areas.data?.areas.find((a) => a.code === destination?.area)?.name ?? '';
  const ready = Boolean(destination?.area);
  const close = () => setPanel(undefined);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 sm:h-16 sm:flex-nowrap sm:py-0">
          <button
            type="button"
            onClick={() => setView('shop')}
            aria-label="MST Venture home"
          >
            <Logo />
          </button>
          <button
            type="button"
            onClick={() => setPanel('destination')}
            className="order-3 flex w-full min-w-0 items-center gap-2 rounded-xl border border-border px-3 py-1.5 text-start hover:border-primary sm:order-none sm:ms-2 sm:w-auto"
          >
            {Icon.pin({ className: 'shrink-0 text-primary' })}
            <span className="min-w-0 leading-tight">
              <span className="block text-xs text-muted">Deliver to</span>
              <span className="block truncate text-sm font-semibold">
                {ready && destination
                  ? `${areaName || '…'}, ${COUNTRY_NAMES[destination.country]}`
                  : 'Choose destination'}
              </span>
            </span>
            {Icon.chevronDown({ className: 'shrink-0 text-muted' })}
          </button>
          <nav
            aria-label="Main"
            className="ms-auto flex items-center gap-1 sm:gap-2"
          >
            <Button
              variant={view === 'orders' ? 'secondary' : 'ghost'}
              size="sm"
              aria-label="My orders"
              onClick={() => setView('orders')}
            >
              <span className="hidden sm:inline">My orders</span>
              <span className="sm:hidden">{Icon.list()}</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={user ? `Account of ${user.name}` : 'Sign in'}
              onClick={() => setPanel('account')}
            >
              {Icon.user()}
              <span className="hidden max-w-28 truncate sm:inline">
                {user ? user.name : 'Sign in'}
              </span>
            </Button>
            <Button
              size="sm"
              aria-label={`Cart, ${count} items`}
              disabled={!ready}
              onClick={() => setPanel('cart')}
            >
              {Icon.cart()}
              <span>{count}</span>
            </Button>
          </nav>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-6">
        {view === 'orders' ? (
          <>
            <h1 className="text-2xl font-bold">Your orders</h1>
            {user ? (
              <MyOrders key={user.id} client={client} userId={user.id} />
            ) : (
              <EmptyState title="Sign in to see your orders">
                <Button className="mt-3" onClick={() => setPanel('account')}>
                  Sign in
                </Button>
              </EmptyState>
            )}
          </>
        ) : !ready || !destination ? (
          <Welcome
            client={client}
            destination={destination}
            onChange={setDestination}
          />
        ) : view === 'checkout' ? (
          <>
            <h1 className="text-2xl font-bold">Checkout</h1>
            <Checkout
              key={`${destination.country}-${destination.area}`}
              client={client}
              user={user}
              destination={destination}
              areaName={areaName}
              cart={cart}
              setCart={setCart}
              products={products}
              needSignIn={() => setPanel('account')}
              done={() => {
                setCart({});
                setView('orders');
              }}
            />
          </>
        ) : (
          <>
            <div className="rounded-2xl bg-primary px-5 py-4 text-on-primary sm:flex sm:items-center sm:justify-between">
              <div>
                <h1 className="text-xl font-bold">
                  Shopping for {areaName || 'your destination'},{' '}
                  {COUNTRY_NAMES[destination.country]}
                </h1>
                <p className="text-sm opacity-90">
                  Local stock, local prices, delivered by a local driver.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3 sm:mt-0"
                onClick={() => setPanel('destination')}
              >
                Change destination
              </Button>
            </div>
            <Catalog
              client={client}
              country={destination.country}
              cart={cart}
              setCart={setCart}
              onProducts={setProducts}
            />
          </>
        )}
      </main>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted">
          <Logo subtitle="Groceries for home, from anywhere" />
          <p>Delivering in Sri Lanka and Qatar · © MST Venture</p>
        </div>
      </footer>

      <Drawer
        open={panel === 'destination'}
        onClose={close}
        title="Where should we deliver?"
        side="center"
      >
        <DestinationPicker
          client={client}
          destination={destination}
          onChange={(next) => {
            setDestination(next);
            close();
          }}
        />
      </Drawer>

      <CartDrawer
        open={panel === 'cart'}
        onClose={close}
        client={client}
        destination={ready ? destination : undefined}
        cart={cart}
        setCart={setCart}
        products={products}
        checkout={() => setView('checkout')}
      />

      <Drawer
        open={panel === 'account'}
        onClose={close}
        title={user ? 'Your account' : 'Sign in'}
        side="center"
      >
        {user ? (
          <div className="flex flex-col gap-4">
            <div>
              <p className="text-lg font-semibold">{user.name}</p>
              <p className="text-sm text-muted">{user.email ?? user.phone}</p>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                setView('orders');
                close();
              }}
            >
              My orders
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                void client.signOut();
                close();
              }}
            >
              Sign out
            </Button>
          </div>
        ) : (
          <SignIn client={client} canRegister demoAccounts={DEMO_BUYER} />
        )}
      </Drawer>
    </>
  );
}

function Welcome({
  client,
  destination,
  onChange,
}: {
  client: Parameters<typeof DestinationPicker>[0]['client'];
  destination: Destination | undefined;
  onChange: (next: Destination) => void;
}) {
  return (
    <div className="flex flex-col gap-8">
      <section className="rounded-3xl bg-linear-to-br from-primary to-emerald-800 px-6 py-10 text-on-primary sm:px-10 sm:py-14">
        <h1 className="max-w-2xl text-3xl font-bold tracking-tight sm:text-5xl">
          Send groceries home, from anywhere.
        </h1>
        <p className="mt-3 max-w-xl text-base opacity-90 sm:text-lg">
          Choose where the delivery goes. We show that country&rsquo;s products
          and prices, and a local team delivers to the door.
        </p>
      </section>

      <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 text-xl font-bold">Start with the destination</h2>
        <DestinationPicker
          client={client}
          destination={destination}
          onChange={onChange}
        />
      </section>

      <ul className="grid gap-4 sm:grid-cols-3">
        {[
          [
            Icon.tag,
            'Local stock, local prices',
            'Products and currency match the country you deliver to.',
          ],
          [
            Icon.truck,
            'Delivered by local drivers',
            'Our own team in each country brings it to the door.',
          ],
          [
            Icon.shield,
            'Order with confidence',
            'Pay on delivery, and track every step of the order.',
          ],
        ].map(([icon, title, text]) => (
          <li
            key={title as string}
            className="flex gap-3 rounded-2xl border border-border bg-surface p-4"
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
              {(icon as typeof Icon.tag)()}
            </span>
            <span>
              <span className="block font-semibold">{title as string}</span>
              <span className="block text-sm text-muted">{text as string}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
