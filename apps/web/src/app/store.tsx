'use client';

import type { CountryCode, Product, User } from '@mst/contracts';
import {
  Button,
  Drawer,
  SignIn,
  useLoad,
  useSession,
  useStored,
  type SessionClient,
} from '@mst/ui';
import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { CartDrawer } from './cart';
import { DestinationPicker } from './destination';
import {
  API_URL,
  DEMO_BUYER,
  type Cart,
  type Carts,
  type Destination,
  type SetCart,
} from './shop-types';

type PanelName = 'cart' | 'destination' | 'account';
type Marked = Partial<Record<CountryCode, string[]>>;

export interface StoreValue {
  client: SessionClient;
  user: User | undefined;
  destination: Destination | undefined;
  setDestination: (next: Destination) => void;
  /** True once a country and an area are chosen. */
  ready: boolean;
  areaName: string;
  cart: Cart;
  setCart: SetCart;
  cartCount: number;
  /** Products sold at the chosen destination. */
  /** Names of the categories this destination sells from, in order. */
  categoryNames: string[];
  products: Product[];
  productsLoaded: boolean;
  productsError: string | undefined;
  wishlist: string[];
  toggleWishlist: (productId: string) => void;
  compare: string[];
  toggleCompare: (productId: string) => void;
  clearCompare: () => void;
  search: string;
  setSearch: (value: string) => void;
  openPanel: (name: PanelName, options?: { country?: CountryCode }) => void;
}

const StoreContext = createContext<StoreValue | null>(null);

export function useStore(): StoreValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error('useStore needs a StoreProvider above it.');
  return value;
}

export const MAX_COMPARE = 4;

/** Shown until the categories of a destination have loaded. */
export const STARTER_CATEGORIES = [
  'Staples',
  'Dairy',
  'Fresh',
  'Drinks',
  'Household',
];

/** Everything the shop pages share: who is signed in, where to, the cart. */
export function StoreProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { client, user } = useSession(API_URL, 'mst-web-session');
  const [destination, setDestination] =
    useStored<Destination>('mst-destination');
  const [carts, setCarts] = useStored<Carts>('mst-carts');
  const [wished, setWished] = useStored<Marked>('mst-wishlist');
  const [compared, setCompared] = useStored<Marked>('mst-compare');
  const [panel, setPanel] = useState<PanelName>();
  const [preselect, setPreselect] = useState<CountryCode>();
  const [search, setSearch] = useState('');

  const country = destination?.country;
  const ready = Boolean(destination?.area);

  const areas = useLoad(`areas-${country}`, async () =>
    country ? client.api.areas(country) : { areas: [] },
  );
  const products = useLoad(
    `products-${country}-${ready}`,
    async () =>
      country && ready ? client.api.products(country) : { products: [] },
    10_000,
  );

  const categories = useLoad(`categories-${country}-${ready}`, async () =>
    country && ready ? client.api.categories(country) : { categories: [] },
  );

  const cart = (country && carts?.[country]) || {};
  const setCart: SetCart = useCallback(
    (next) => {
      if (!country) return;
      setCarts((all) => {
        const current = all?.[country] ?? {};
        return {
          ...all,
          [country]: typeof next === 'function' ? next(current) : next,
        };
      });
    },
    [country, setCarts],
  );

  const toggle = useCallback(
    (setMarked: typeof setWished) => (productId: string, max?: number) => {
      if (!country) return;
      setMarked((all) => {
        const current = all?.[country] ?? [];
        const next = current.includes(productId)
          ? current.filter((id) => id !== productId)
          : [...current, productId].slice(-(max ?? 500));
        return { ...all, [country]: next };
      });
    },
    [country],
  );

  const value: StoreValue = useMemo(
    () => ({
      client,
      user,
      destination,
      setDestination,
      ready,
      areaName:
        areas.data?.areas.find((a) => a.code === destination?.area)?.name ?? '',
      cart,
      setCart,
      cartCount: Object.values(cart).reduce((sum, n) => sum + n, 0),
      categoryNames:
        categories.data && categories.data.categories.length > 0
          ? categories.data.categories.map((c) => c.name)
          : STARTER_CATEGORIES,
      products: products.data?.products ?? [],
      productsLoaded: Boolean(products.data),
      productsError: products.error,
      wishlist: (country && wished?.[country]) || [],
      toggleWishlist: (id) => toggle(setWished)(id),
      compare: (country && compared?.[country]) || [],
      toggleCompare: (id) => toggle(setCompared)(id, MAX_COMPARE),
      clearCompare: () => {
        if (!country) return;
        setCompared((all) => ({ ...all, [country]: [] }));
      },
      search,
      setSearch,
      openPanel: (name, options) => {
        setPreselect(options?.country);
        setPanel(name);
      },
    }),
    // The values below are what a page can react to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      client,
      user,
      destination,
      ready,
      areas.data,
      carts,
      products.data,
      products.error,
      categories.data,
      wished,
      compared,
      search,
    ],
  );

  const close = () => setPanel(undefined);

  return (
    <StoreContext.Provider value={value}>
      {children}

      <Drawer
        open={panel === 'destination'}
        onClose={close}
        title="Where should we deliver?"
        side="center"
      >
        <DestinationPicker
          client={client}
          destination={destination}
          initialCountry={preselect ?? destination?.country}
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
        products={value.products}
        checkout={() => router.push('/checkout')}
        viewCart={() => router.push('/cart')}
      />

      <Drawer
        open={panel === 'account'}
        onClose={close}
        title={user ? 'Your account' : 'Sign in'}
        side="center"
      >
        {user ? (
          <div className="flex flex-col gap-3">
            <div>
              <p className="text-lg font-semibold">{user.name}</p>
              <p className="text-sm text-muted">{user.email ?? user.phone}</p>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                close();
                router.push('/account');
              }}
            >
              My account
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                close();
                router.push('/account/orders');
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
          <div className="flex flex-col gap-3">
            <SignIn client={client} canRegister demoAccounts={DEMO_BUYER} />
            <button
              type="button"
              className="text-sm text-primary underline"
              onClick={() => {
                close();
                router.push('/forgot-password');
              }}
            >
              Forgot your password?
            </button>
          </div>
        )}
      </Drawer>
    </StoreContext.Provider>
  );
}
