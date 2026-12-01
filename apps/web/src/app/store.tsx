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
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CartDrawer } from './cart';
import { DestinationPicker } from './destination';
import { useLocale } from './i18n';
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
  /** The discount code typed for this country, if any. */
  coupon: string | undefined;
  setCoupon: (code: string | undefined) => void;
  /** What changed in a signed-in cart when it was checked again. */
  cartNotice: string | undefined;
  dismissCartNotice: () => void;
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
  const { t } = useLocale();
  const { client, user } = useSession(API_URL, 'mst-web-session');
  const [destination, setDestination] =
    useStored<Destination>('mst-destination');
  const [carts, setCarts] = useStored<Carts>('mst-carts');
  const [wished, setWished] = useStored<Marked>('mst-wishlist');
  const [compared, setCompared] = useStored<Marked>('mst-compare');
  const [panel, setPanel] = useState<PanelName>();
  const [preselect, setPreselect] = useState<CountryCode>();
  const [search, setSearch] = useState('');
  const [coupons, setCoupons] =
    useStored<Partial<Record<CountryCode, string>>>('mst-coupons');
  const [cartNotice, setCartNotice] = useState<string>();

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

  // ---- The cart of a signed-in customer is kept on the server ----------------
  // At sign-in the cart built as a guest is merged into the saved one; after
  // that the server's copy is the truth and local changes are saved to it.
  const userId = user?.id;
  const [synced, setSynced] = useState<string>();
  const lastSaved = useRef<Record<string, string>>({});
  const hadUser = useRef(false);
  /** Counts sign-ins, so a finished sync of an earlier one is not trusted. */
  const epoch = useRef(0);

  useEffect(() => {
    if (!userId) {
      lastSaved.current = {};
      // Whoever uses this device next must not inherit the cart.
      if (hadUser.current) {
        hadUser.current = false;
        setCarts({});
        setCoupons({});
      }
      return;
    }
    hadUser.current = true;
    const mine = ++epoch.current;
    let active = true;
    void (async () => {
      const next: Carts = {};
      for (const code of ['LK', 'QA'] as const) {
        try {
          const guest = Object.entries(carts?.[code] ?? {}).map(
            ([productId, quantity]) => ({ productId, quantity }),
          );
          const saved = guest.length
            ? await client.call((api) => api.mergeCart(code, { items: guest }))
            : await client.call((api) => api.myCart(code));
          next[code] = Object.fromEntries(
            saved.items.map((i) => [i.productId, i.quantity]),
          );
          lastSaved.current[code] = JSON.stringify(sortCart(next[code]));
        } catch {
          // Offline or a market that is closed: keep what is on this device.
          next[code] = carts?.[code] ?? {};
        }
      }
      if (!active) return;
      setCarts(next);
      setSynced(`${userId}:${mine}`);
    })();
    return () => {
      active = false;
    };
    // Runs when the person changes, not when the cart does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    if (!userId || synced !== `${userId}:${epoch.current}`) return;
    const timers = (['LK', 'QA'] as const).flatMap((code) => {
      const current = carts?.[code] ?? {};
      const key = JSON.stringify(sortCart(current));
      if ((lastSaved.current[code] ?? '[]') === key) return [];
      return [
        setTimeout(() => {
          lastSaved.current[code] = key;
          void client
            .call((api) =>
              api.saveCart(code, {
                items: Object.entries(current).map(([productId, quantity]) => ({
                  productId,
                  quantity,
                })),
              }),
            )
            .catch(() => {
              // Try again at the next change.
              delete lastSaved.current[code];
            });
        }, 600),
      ];
    });
    return () => timers.forEach(clearTimeout);
  }, [carts, userId, synced, client]);

  // The saved cart is checked again whenever the destination changes: items
  // that cannot go there, or are no longer in stock, are corrected.
  useEffect(() => {
    if (
      !userId ||
      synced !== `${userId}:${epoch.current}` ||
      !destination?.area
    ) {
      return;
    }
    const { country, area } = destination;
    let active = true;
    void client
      .call((api) => api.reviewCart(country, { areaCode: area }))
      .then((review) => {
        if (!active || !review.changed) return;
        const kept = Object.fromEntries(
          review.items
            .filter((i) => i.quantity > 0)
            .map((i) => [i.productId, i.quantity]),
        );
        lastSaved.current[country] = JSON.stringify(sortCart(kept));
        setCarts((all) => ({ ...all, [country]: kept }));
        setCartNotice(
          review.items
            .filter((i) => i.status !== 'ok')
            .map((i) =>
              i.status === 'removed'
                ? `${i.name} is not available and was removed.`
                : `Only ${i.quantity} of ${i.name} left; your cart was updated.`,
            )
            .join(' '),
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [userId, synced, destination, client, setCarts]);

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
      coupon: country ? coupons?.[country] : undefined,
      setCoupon: (code) => {
        if (!country) return;
        setCoupons((all) => {
          const next = { ...all };
          if (code) next[country] = code;
          else delete next[country];
          return next;
        });
      },
      cartNotice,
      dismissCartNotice: () => setCartNotice(undefined),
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
      coupons,
      cartNotice,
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
        title={t('Where should we deliver?')}
        side="center"
      >
        <DestinationPicker
          client={client}
          destination={destination}
          initialCountry={preselect ?? destination?.country}
          signedIn={Boolean(user)}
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
        title={user ? t('Your account') : t('Sign in')}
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
              {t('My account')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                close();
                router.push('/account/orders');
              }}
            >
              {t('My orders')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                void client.signOut();
                close();
              }}
            >
              {t('Sign out')}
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
              {t('Forgot your password?')}
            </button>
          </div>
        )}
      </Drawer>
    </StoreContext.Provider>
  );
}

/** A cart in a fixed order, to tell whether it changed. */
const sortCart = (cart: Cart) =>
  Object.entries(cart).sort(([a], [b]) => a.localeCompare(b));
