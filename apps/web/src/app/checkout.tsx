'use client';

import type { PaymentMethod, Product, User } from '@mst/contracts';
import {
  Alert,
  Button,
  EmptyState,
  formatMoney,
  Icon,
  ProductImage,
  Spinner,
  TextField,
  useAction,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { Totals, useQuote } from './cart';
import {
  COUNTRY_NAMES,
  type Cart,
  type Destination,
  type SetCart,
} from './shop-types';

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

export function Checkout({
  client,
  user,
  destination,
  areaName,
  cart,
  setCart,
  products,
  needSignIn,
  done,
}: {
  client: SessionClient;
  user: User | undefined;
  destination: Destination;
  areaName: string;
  cart: Cart;
  setCart: SetCart;
  products: Product[];
  needSignIn: () => void;
  done: () => void;
}) {
  const { items, data: quote, error } = useQuote(client, destination, cart);
  const [form, setForm] = useState({
    name: '',
    phone: destination.country === 'LK' ? '+94' : '+974',
    address: '',
    instructions: '',
  });
  const [payment, setPayment] = useState<PaymentMethod>('cash_on_delivery');
  // The same key for every attempt at this order, so it is created once.
  const [attempt] = useState(() => crypto.randomUUID());
  const action = useAction();
  const field = (name: keyof typeof form) => ({
    value: form[name],
    onChange: (event: { target: { value: string } }) =>
      setForm({ ...form, [name]: event.target.value }),
  });

  if (items.length === 0) {
    return (
      <EmptyState title="Your cart is empty">
        Add products from the shop, then come back to check out.
      </EmptyState>
    );
  }

  const place = () => {
    if (!user) return needSignIn();
    if (!quote) return;
    void action.run(async () => {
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
          expectedTotal: quote.totals.grandTotal,
          idempotencyKey: attempt,
        }),
      );
      done();
    });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <form
        id="checkout-form"
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          place();
        }}
      >
        <Section step={1} title="Who receives the order?">
          <p className="text-sm text-muted">
            Delivered in {areaName}, {COUNTRY_NAMES[destination.country]}. The
            recipient can be someone other than you.
          </p>
          <TextField label="Recipient name" required {...field('name')} />
          <TextField
            label="Recipient phone"
            type="tel"
            hint="With the country code, so the driver can call"
            required
            {...field('phone')}
          />
        </Section>
        <Section step={2} title="Delivery address">
          <TextField
            label="Street address"
            autoComplete="street-address"
            required
            {...field('address')}
          />
          <TextField
            label="Delivery instructions (optional)"
            placeholder="Gate colour, landmark, best time"
            {...field('instructions')}
          />
        </Section>
        <Section step={3} title="Payment">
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
                  className="mt-1 accent-[var(--mst-primary)]"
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

      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <h2 className="text-lg font-semibold">Order summary</h2>
          {error ? (
            <>
              <Alert tone="error" title={error} />
              <Button variant="secondary" onClick={() => setCart({})}>
                Empty the cart
              </Button>
            </>
          ) : !quote ? (
            <Spinner label="Calculating the total" />
          ) : (
            <>
              <ul className="flex flex-col gap-3">
                {quote.lines.map((line) => (
                  <li key={line.productId} className="flex items-center gap-3">
                    <ProductImage
                      category={
                        products.find((p) => p.id === line.productId)
                          ?.category ?? ''
                      }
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
                ))}
              </ul>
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
            {action.busy
              ? 'Placing your order…'
              : user
                ? 'Place order'
                : 'Sign in to place your order'}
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
