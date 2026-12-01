'use client';

import type { Coordinates, PaymentMethod, SavedAddress } from '@mst/contracts';
import {
  Alert,
  Button,
  EmptyState,
  formatMoney,
  Icon,
  ProductImage,
  SignIn,
  Spinner,
  TextField,
  useAction,
  useLoad,
} from '@mst/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  composeLine,
  CountryAddressFields,
  emptyParts,
  partsToInput,
  type AddressParts,
} from './address-fields';
import { track, useTrackOnce } from './analytics';
import { CouponBox, Totals, useQuote } from './cart';
import { PlacePicker } from './place-picker';
import { NeedsDestination, Page } from './parts';
import { COUNTRY_NAMES, DEMO_BUYER, imageUrl } from './shop-types';
import { useStore } from './store';

const PAYMENTS: { value: PaymentMethod; title: string; text: string }[] = [
  {
    value: 'cash_on_delivery',
    title: 'Cash on delivery',
    text: 'The recipient pays the driver when the order arrives.',
  },
  {
    value: 'test_card',
    title: 'Test card',
    text: 'Demonstration only: marks the order as paid and charges nothing.',
  },
];

function Section({
  step,
  title,
  children,
}: {
  step: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
      <h2 className="mb-4 flex items-center gap-3 text-lg font-semibold">
        <span className="flex size-7 items-center justify-center rounded-full bg-primary text-sm font-bold text-on-primary">
          {step}
        </span>
        {title}
      </h2>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

export function CheckoutView() {
  const store = useStore();
  const crumbs = [{ label: 'Cart', href: '/cart' }, { label: 'Checkout' }];

  if (!store.ready || !store.destination) {
    return (
      <Page crumbs={crumbs} title="Checkout">
        <NeedsDestination text="Choose where the order is going before you check out." />
      </Page>
    );
  }
  if (Object.keys(store.cart).length === 0) {
    return (
      <Page crumbs={crumbs} title="Checkout">
        <EmptyState title="Your cart is empty">
          Add products from the shop, then come back to check out.{' '}
          <Link href="/shop" className="text-primary underline">
            Go to the shop
          </Link>
        </EmptyState>
      </Page>
    );
  }
  if (!store.user) {
    return (
      <Page crumbs={crumbs} title="Checkout">
        <div className="mx-auto w-full max-w-md">
          <p className="mb-4 text-muted">
            Sign in or create an account to place your order. Your cart is kept.
          </p>
          <SignIn
            client={store.client}
            canRegister
            demoAccounts={DEMO_BUYER}
            footer={
              <Link
                href="/forgot-password"
                className="text-sm text-primary underline"
              >
                Forgot your password?
              </Link>
            }
          />
        </div>
      </Page>
    );
  }
  return (
    <Page crumbs={crumbs} title="Checkout">
      <CheckoutForm
        // A new form for another destination, so nothing leaks across.
        key={`${store.destination.country}-${store.destination.area}-${store.user.id}`}
      />
    </Page>
  );
}

function CheckoutForm() {
  const store = useStore();
  const router = useRouter();
  const { client, user, cart, products } = store;
  // The parent shows this form only once there is a destination.
  const destination = store.destination!;
  const [location, setLocation] = useState<Coordinates>();
  const {
    items,
    data: quote,
    error,
    couponError,
    appliedCode,
  } = useQuote(client, destination, cart, location, store.coupon);
  useTrackOnce(
    quote
      ? {
          name: 'begin_checkout',
          value: quote.totals.grandTotal,
          currency: quote.currency,
          country: destination.country,
        }
      : undefined,
    quote ? 'quote' : '',
  );
  const saved = useLoad(`addresses-${user?.id}`, () =>
    client.call((api) => api.addresses()),
  );
  const addresses: SavedAddress[] = (saved.data?.addresses ?? []).filter(
    (a) =>
      a.countryCode === destination.country && a.areaCode === destination.area,
  );

  const [chosen, setChosen] = useState<string>();
  const [form, setForm] = useState({
    name: user?.name ?? '',
    phone: destination.country === 'LK' ? '+94' : '+974',
    address: '',
    instructions: '',
  });
  const [parts, setParts] = useState<AddressParts>(emptyParts);
  const [saveIt, setSaveIt] = useState(false);
  const [payment, setPayment] = useState<PaymentMethod>('cash_on_delivery');
  // The same key for every attempt at this order, so it is created once.
  const [attempt] = useState(() => crypto.randomUUID());
  const action = useAction();

  const field = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (event: { target: { value: string } }) => {
      setChosen(undefined);
      setForm({ ...form, [name]: event.target.value });
    },
  });
  const pick = (address: SavedAddress) => {
    setChosen(address.id);
    setForm({
      name: address.recipientName,
      phone: address.recipientPhone,
      address: address.line,
      instructions: address.instructions ?? '',
    });
    setParts({
      postalCode: address.postalCode ?? '',
      zone: address.zone ?? '',
      street: address.street ?? '',
      building: address.building ?? '',
      unit: address.unit ?? '',
    });
    setLocation(address.coordinates);
  };
  /** What the driver reads: the typed address, or one made from the parts. */
  const addressLine = () =>
    form.address.trim() || composeLine(destination.country, parts);

  const place = () => {
    if (!quote) return;
    void action.run(async () => {
      const order = await client.call((api) =>
        api.checkout({
          countryCode: destination.country,
          areaCode: destination.area,
          items,
          recipient: {
            name: form.name,
            phone: form.phone,
            instructions: form.instructions || undefined,
          },
          addressLine: addressLine(),
          ...(location && { location }),
          ...(appliedCode && { couponCode: appliedCode }),
          paymentMethod: payment,
          expectedTotal: quote.totals.grandTotal,
          idempotencyKey: attempt,
        }),
      );
      const known = (saved.data?.addresses ?? []).some(
        (a) =>
          a.areaCode === destination.area &&
          a.line.trim().toLowerCase() === addressLine().trim().toLowerCase() &&
          a.recipientPhone === form.phone,
      );
      if (saveIt && !chosen && !known && location) {
        // The order is placed either way; a failed save only means no shortcut.
        await client
          .call((api) =>
            api.createAddress({
              label: 'Home',
              recipientName: form.name,
              recipientPhone: form.phone,
              countryCode: destination.country,
              areaCode: destination.area,
              line: addressLine(),
              ...partsToInput(destination.country, parts),
              coordinates: location,
              instructions: form.instructions || undefined,
              isDefault: addresses.length === 0,
            }),
          )
          .catch(() => undefined);
      }
      track({
        name: 'purchase',
        orderNumber: order.orderNumber,
        value: order.totals.grandTotal,
        currency: order.currency,
        country: order.countryCode,
      });
      store.setCart({});
      store.setCoupon(undefined);
      router.push(`/order-success/${order.id}`);
    });
  };

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[1fr_380px]">
      <form
        id="checkout-form"
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          place();
        }}
      >
        <Section step={1} title="Delivery details">
          <p className="text-sm text-muted">
            Delivered in {store.areaName}, {COUNTRY_NAMES[destination.country]}.
            The recipient can be someone other than you.
          </p>
          {addresses.length > 0 ? (
            <div
              role="radiogroup"
              aria-label="Saved addresses"
              className="grid gap-3 sm:grid-cols-2"
            >
              {addresses.map((address) => (
                <button
                  key={address.id}
                  type="button"
                  role="radio"
                  aria-checked={chosen === address.id}
                  onClick={() => pick(address)}
                  className={`rounded-xl border-2 p-3 text-start ${chosen === address.id ? 'border-primary bg-primary-soft' : 'border-border hover:border-primary/50'}`}
                >
                  <span className="block font-semibold">{address.label}</span>
                  <span className="block text-sm">{address.recipientName}</span>
                  <span className="block text-sm text-muted">
                    {address.line}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          <TextField label="Recipient name" required {...field('name')} />
          <TextField
            label="Recipient phone"
            type="tel"
            hint="With the country code, so the driver can call"
            required
            {...field('phone')}
          />
          <CountryAddressFields
            country={destination.country}
            parts={parts}
            onChange={(next) => {
              setChosen(undefined);
              setParts(next);
            }}
          />
          <TextField
            label={
              destination.country === 'QA'
                ? 'Address details (optional)'
                : 'Street address'
            }
            autoComplete="street-address"
            required={destination.country === 'LK'}
            {...field('address')}
          />
          <PlacePicker
            client={client}
            country={destination.country}
            value={location}
            onChange={(point) => {
              setChosen(undefined);
              setLocation(point);
            }}
          />
          <TextField
            label="Delivery instructions (optional)"
            placeholder="Gate colour, landmark, best time"
            {...field('instructions')}
          />
          {!chosen && location ? (
            <label className="flex items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={saveIt}
                onChange={(e) => setSaveIt(e.target.checked)}
                className="size-5 accent-primary"
              />
              Save this address for next time
            </label>
          ) : null}
        </Section>
        <Section step={2} title="Payment">
          <div
            role="radiogroup"
            aria-label="Payment method"
            className="grid gap-3 sm:grid-cols-2"
          >
            {PAYMENTS.map((option) => (
              <label
                key={option.value}
                className={`flex cursor-pointer gap-3 rounded-xl border-2 p-4 ${
                  payment === option.value
                    ? 'border-primary bg-primary-soft'
                    : 'border-border hover:border-primary/50'
                }`}
              >
                <input
                  type="radio"
                  name="payment"
                  className="mt-1 accent-primary"
                  checked={payment === option.value}
                  onChange={() => setPayment(option.value)}
                />
                <span>
                  <span className="block font-semibold">{option.title}</span>
                  <span className="block text-sm text-muted">
                    {option.text}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </Section>
      </form>

      <aside className="lg:sticky lg:top-40 lg:self-start">
        <div className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <h2 className="text-lg font-semibold">Order summary</h2>
          {error ? (
            <>
              <Alert tone="error" title={error} />
              {location ? (
                <Button
                  variant="secondary"
                  onClick={() => setLocation(undefined)}
                >
                  Remove the location
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => store.setCart({})}>
                  Empty the cart
                </Button>
              )}
            </>
          ) : !quote ? (
            <Spinner label="Calculating the total" />
          ) : (
            <>
              <ul className="flex flex-col gap-3">
                {quote.lines.map((line) => {
                  const product = products.find((p) => p.id === line.productId);
                  return (
                    <li
                      key={line.productId}
                      className="flex items-center gap-3"
                    >
                      <ProductImage
                        category={product?.category ?? ''}
                        src={imageUrl(product?.imagePath)}
                        name={line.name}
                        size="sm"
                      />
                      <span className="flex-1 text-sm">
                        {line.quantity} × {line.name}
                      </span>
                      <span className="text-sm font-medium">
                        {formatMoney(line.lineTotal, quote.currency)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <CouponBox
                code={store.coupon}
                applied={appliedCode}
                error={couponError}
                onChange={store.setCoupon}
              />
              <Totals quote={quote} />
            </>
          )}
          {action.error ? <Alert tone="error" title={action.error} /> : null}
          <Button
            size="lg"
            type="submit"
            form="checkout-form"
            disabled={action.busy || !quote}
          >
            {action.busy ? 'Placing your order…' : 'Place order'}
          </Button>
          <ul className="flex flex-col gap-2 text-xs text-muted">
            <li className="flex items-center gap-2">
              {Icon.shield({ width: 16, height: 16 })} Priced and confirmed in{' '}
              {quote?.currency ?? 'local currency'} by our{' '}
              {COUNTRY_NAMES[destination.country]} team
            </li>
            <li className="flex items-center gap-2">
              {Icon.truck({ width: 16, height: 16 })} Delivered by a local
              driver to the door
            </li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
