'use client';

import type {
  CountryCode,
  PaymentMethod,
  Product,
  Quote,
} from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatMoney,
  OrderCard,
  PageShell,
  SignIn,
  Spinner,
  TextField,
  useAction,
  useIsBrowser,
  useLoad,
  useSession,
  useStored,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const DEMO =
  process.env.NODE_ENV === 'production'
    ? []
    : [{ label: 'Buyer', email: 'buyer@demo.test' }];

interface Destination {
  country: CountryCode;
  area: string;
}
/** One cart per market: items never move between countries. */
type Carts = Partial<Record<CountryCode, Record<string, number>>>;
type View = 'shop' | 'checkout' | 'orders';

export function Shop() {
  const isBrowser = useIsBrowser();
  const { client, user } = useSession(API_URL, 'mst-web-session');
  const [destination, setDestination] =
    useStored<Destination>('mst-destination');
  const [carts, setCarts] = useStored<Carts>('mst-carts');
  const [view, setView] = useState<View>('shop');

  if (!isBrowser) {
    return (
      <PageShell title="MST Venture">
        <Spinner label="Loading" />
      </PageShell>
    );
  }

  const cart = (destination && carts?.[destination.country]) || {};
  const setCart = (next: Record<string, number>) => {
    if (destination) setCarts({ ...carts, [destination.country]: next });
  };
  const count = Object.values(cart).reduce((sum, n) => sum + n, 0);

  return (
    <PageShell
      title="MST Venture"
      subtitle="Shop where the delivery goes, from anywhere"
    >
      <nav className="flex flex-wrap items-center gap-2">
        <Button
          variant={view === 'shop' ? 'primary' : 'secondary'}
          onClick={() => setView('shop')}
        >
          Shop
        </Button>
        <Button
          variant={view === 'checkout' ? 'primary' : 'secondary'}
          onClick={() => setView('checkout')}
        >
          Cart ({count})
        </Button>
        <Button
          variant={view === 'orders' ? 'primary' : 'secondary'}
          onClick={() => setView('orders')}
        >
          My orders
        </Button>
        {user ? (
          <span className="ms-auto flex items-center gap-2 text-sm text-muted">
            {user.name}
            <Button variant="secondary" onClick={() => void client.signOut()}>
              Sign out
            </Button>
          </span>
        ) : null}
      </nav>

      <DestinationPicker
        client={client}
        destination={destination}
        onChange={setDestination}
      />

      {view === 'orders' ? (
        user ? (
          <MyOrders key={user.id} client={client} userId={user.id} />
        ) : (
          <SignIn client={client} canRegister demoAccounts={DEMO} />
        )
      ) : !destination?.area ? (
        <EmptyState title="Choose where to deliver">
          The destination decides the products, prices and currency.
        </EmptyState>
      ) : view === 'shop' ? (
        <Products
          client={client}
          country={destination.country}
          cart={cart}
          setCart={setCart}
          goToCart={() => setView('checkout')}
        />
      ) : (
        <Checkout
          key={`${destination.country}-${destination.area}`}
          client={client}
          signedIn={Boolean(user)}
          destination={destination}
          cart={cart}
          setCart={setCart}
          done={() => {
            setCart({});
            setView('orders');
          }}
        />
      )}
    </PageShell>
  );
}

function DestinationPicker({
  client,
  destination,
  onChange,
}: {
  client: SessionClient;
  destination: Destination | undefined;
  onChange: (next: Destination) => void;
}) {
  const markets = useLoad('markets', () => client.api.markets());
  const areas = useLoad(`areas-${destination?.country}`, async () =>
    destination ? client.api.areas(destination.country) : { areas: [] },
  );

  if (markets.error) return <Alert tone="error" title={markets.error} />;
  if (!markets.data) return <Spinner label="Loading destinations" />;

  return (
    <Card>
      <div className="flex flex-col gap-3">
        <h2 className="font-semibold">Deliver to</h2>
        <div className="flex flex-wrap gap-2">
          {markets.data.markets
            .filter((market) => market.isEnabled)
            .map((market) => (
              <Button
                key={market.countryCode}
                variant={
                  destination?.country === market.countryCode
                    ? 'primary'
                    : 'secondary'
                }
                aria-pressed={destination?.country === market.countryCode}
                onClick={() =>
                  onChange({ country: market.countryCode, area: '' })
                }
              >
                {market.name} ({market.currency})
              </Button>
            ))}
        </div>
        {destination ? (
          <label className="flex flex-col gap-1 text-sm font-medium">
            Delivery area
            <select
              className="min-h-11 rounded-lg border border-border bg-surface px-3 text-base"
              value={destination.area}
              onChange={(event) =>
                onChange({ ...destination, area: event.target.value })
              }
            >
              <option value="">Choose an area</option>
              {areas.data?.areas.map((area) => (
                <option key={area.code} value={area.code}>
                  {area.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </Card>
  );
}

function Quantity({
  product,
  cart,
  setCart,
}: {
  product: Product;
  cart: Record<string, number>;
  setCart: (next: Record<string, number>) => void;
}) {
  const current = cart[product.id] ?? 0;
  const set = (value: number) => {
    const next = { ...cart, [product.id]: value };
    if (value <= 0) delete next[product.id];
    setCart(next);
  };

  if (product.inStock === 0) return <Badge>Sold out</Badge>;
  if (current === 0) return <Button onClick={() => set(1)}>Add</Button>;
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="secondary"
        aria-label={`Remove one ${product.name}`}
        onClick={() => set(current - 1)}
      >
        −
      </Button>
      <span className="min-w-6 text-center font-semibold">{current}</span>
      <Button
        variant="secondary"
        aria-label={`Add one ${product.name}`}
        disabled={current >= Math.min(product.inStock, 99)}
        onClick={() => set(current + 1)}
      >
        +
      </Button>
    </div>
  );
}

function Products({
  client,
  country,
  cart,
  setCart,
  goToCart,
}: {
  client: SessionClient;
  country: CountryCode;
  cart: Record<string, number>;
  setCart: (next: Record<string, number>) => void;
  goToCart: () => void;
}) {
  const [search, setSearch] = useState('');
  const { data, error } = useLoad(
    `products-${country}`,
    () => client.api.products(country),
    10_000,
  );

  if (!data) {
    return error ? (
      <Alert tone="error" title={error} />
    ) : (
      <Spinner label="Loading products" />
    );
  }
  const term = search.trim().toLowerCase();
  const found = data.products.filter((product) =>
    `${product.name} ${product.nameAr} ${product.category}`
      .toLowerCase()
      .includes(term),
  );

  return (
    <div className="flex flex-col gap-3">
      <TextField
        label="Search products"
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {found.length === 0 ? <EmptyState title="No products found" /> : null}
      <ul className="grid gap-3 sm:grid-cols-2">
        {found.map((product) => (
          <li key={product.id}>
            <Card>
              <div className="flex items-center gap-3">
                <span aria-hidden="true" className="text-4xl">
                  {product.icon}
                </span>
                <div className="flex-1">
                  <p className="font-semibold">{product.name}</p>
                  <p lang="ar" dir="rtl" className="text-sm text-muted">
                    {product.nameAr}
                  </p>
                  <p className="text-sm text-muted">
                    {product.unit} · {product.category}
                  </p>
                  <p className="font-semibold text-primary">
                    {formatMoney(product.price, product.currency)}
                  </p>
                  {product.inStock > 0 && product.inStock <= 5 ? (
                    <Badge tone="warning">Only {product.inStock} left</Badge>
                  ) : null}
                </div>
                <Quantity product={product} cart={cart} setCart={setCart} />
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {Object.keys(cart).length > 0 ? (
        <Button onClick={goToCart}>Review cart</Button>
      ) : null}
    </div>
  );
}

function Totals({ quote }: { quote: Quote }) {
  const money = (amount: number) => formatMoney(amount, quote.currency);
  return (
    <Card>
      <ul>
        {quote.lines.map((line) => (
          <li key={line.productId} className="flex justify-between gap-3">
            <span>
              {line.quantity} × {line.name}
            </span>
            <span>{money(line.lineTotal)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-3 text-muted">
          <span>Delivery</span>
          <span>{money(quote.totals.deliveryFee)}</span>
        </li>
        <li className="flex justify-between gap-3 text-lg font-semibold">
          <span>Total</span>
          <span>{money(quote.totals.grandTotal)}</span>
        </li>
      </ul>
    </Card>
  );
}

function Checkout({
  client,
  signedIn,
  destination,
  cart,
  setCart,
  done,
}: {
  client: SessionClient;
  signedIn: boolean;
  destination: Destination;
  cart: Record<string, number>;
  setCart: (next: Record<string, number>) => void;
  done: () => void;
}) {
  const items = Object.entries(cart).map(([productId, quantity]) => ({
    productId,
    quantity,
  }));
  const quote = useLoad(`quote-${JSON.stringify([destination, items])}`, () =>
    items.length
      ? client.api.quote(destination.country, {
          areaCode: destination.area,
          items,
        })
      : Promise.resolve(undefined),
  );
  const [form, setForm] = useState({
    name: '',
    phone: destination.country === 'LK' ? '+94' : '+974',
    address: '',
    instructions: '',
  });
  const [payment, setPayment] = useState<PaymentMethod>('cash_on_delivery');
  // The same key for every attempt at this order, so it is created once.
  const [attempt] = useState(() => crypto.randomUUID());
  const { busy, error, run } = useAction();
  const field = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [name]: event.target.value }),
  });

  if (items.length === 0) return <EmptyState title="Your cart is empty" />;

  return (
    <div className="flex flex-col gap-3">
      {quote.error ? (
        <>
          <Alert tone="error" title={quote.error} />
          <Button variant="secondary" onClick={() => setCart({})}>
            Empty the cart
          </Button>
        </>
      ) : quote.data ? (
        <Totals quote={quote.data} />
      ) : (
        <Spinner label="Calculating the total" />
      )}

      {!signedIn ? (
        <SignIn client={client} canRegister demoAccounts={DEMO} />
      ) : (
        <Card>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const total = quote.data?.totals.grandTotal;
              if (total === undefined) return;
              void run(async () => {
                await client.call((api) =>
                  api.checkout({
                    countryCode: destination.country,
                    areaCode: destination.area,
                    items,
                    recipient: {
                      name: form.name,
                      phone: form.phone,
                      instructions: form.instructions || undefined,
                    },
                    addressLine: form.address,
                    paymentMethod: payment,
                    expectedTotal: total,
                    idempotencyKey: attempt,
                  }),
                );
                done();
              });
            }}
          >
            <h2 className="font-semibold">Who receives it?</h2>
            <TextField label="Recipient name" required {...field('name')} />
            <TextField
              label="Recipient phone"
              type="tel"
              hint="With the country code"
              required
              {...field('phone')}
            />
            <TextField label="Street address" required {...field('address')} />
            <TextField
              label="Delivery instructions (optional)"
              {...field('instructions')}
            />
            <fieldset className="flex flex-col gap-2">
              <legend className="font-semibold">Payment</legend>
              {(
                [
                  ['cash_on_delivery', 'Cash on delivery'],
                  [
                    'test_card',
                    'Test card (demonstration: nothing is charged)',
                  ],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex min-h-11 items-center gap-2">
                  <input
                    type="radio"
                    name="payment"
                    checked={payment === value}
                    onChange={() => setPayment(value)}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            {error ? <Alert tone="error" title={error} /> : null}
            <Button type="submit" disabled={busy || !quote.data}>
              {busy ? 'Placing the order' : 'Place order'}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}

function MyOrders({
  client,
  userId,
}: {
  client: SessionClient;
  userId: string;
}) {
  const orders = useLoad(
    `my-orders-${userId}`,
    () => client.call((api) => api.myOrders()),
    4_000,
  );
  const action = useAction();

  if (!orders.data) {
    return orders.error ? (
      <Alert tone="error" title={orders.error} />
    ) : (
      <Spinner label="Loading your orders" />
    );
  }
  if (orders.data.orders.length === 0) {
    return <EmptyState title="No orders yet" />;
  }

  return (
    <div className="flex flex-col gap-3">
      {action.error ? <Alert tone="error" title={action.error} /> : null}
      {orders.data.orders.map((order) => (
        <OrderCard key={order.id} order={order} showHistory>
          {order.status !== 'delivered' && order.status !== 'cancelled' ? (
            <Alert
              tone="success"
              title={`Delivery code: ${order.deliveryCode}`}
            >
              The recipient gives this code to the driver.
            </Alert>
          ) : null}
          {order.status === 'confirmed' ? (
            <Button
              variant="danger"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await client.call((api) => api.cancelOrder(order.id));
                  orders.reload();
                })
              }
            >
              Cancel order
            </Button>
          ) : null}
        </OrderCard>
      ))}
    </div>
  );
}
