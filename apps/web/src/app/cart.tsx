'use client';

import type { Coordinates, Product, Quote } from '@mst/contracts';
import {
  Alert,
  Button,
  Drawer,
  EmptyState,
  formatMoney,
  ProductImage,
  Spinner,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useState } from 'react';
import { useLocale } from './i18n';
import { Quantity } from './quantity';
import {
  imageUrl,
  type Cart,
  type Destination,
  type SetCart,
} from './shop-types';

/**
 * The server prices the cart; this screen only shows its answer. With a
 * discount code the quote is asked for twice: with the code, to show the
 * discount, and without it, so a bad code never hides the cart.
 */
export function useQuote(
  client: SessionClient,
  destination: Destination,
  cart: Cart,
  /** Where the order goes. A location inside a zone prices delivery by zone. */
  location?: Coordinates,
  couponCode?: string,
) {
  const items = Object.entries(cart).map(([productId, quantity]) => ({
    productId,
    quantity,
  }));
  const ask = (code?: string) =>
    items.length
      ? client.api.quote(destination.country, {
          areaCode: destination.area,
          items,
          ...(location && { location }),
          ...(code && { couponCode: code }),
        })
      : Promise.resolve(undefined);
  const plain = useLoad(
    `quote-${JSON.stringify([destination, items, location])}`,
    () => ask(),
  );
  const discounted = useLoad(
    `quote-${JSON.stringify([destination, items, location, couponCode])}`,
    () => (couponCode ? ask(couponCode) : Promise.resolve(undefined)),
  );
  return {
    items,
    data: couponCode && discounted.data ? discounted.data : plain.data,
    error: plain.error,
    /** Why the code cannot be used, when it cannot. */
    couponError: couponCode ? discounted.error : undefined,
    /** The code that is applied to `data`. */
    appliedCode: couponCode && discounted.data ? couponCode : undefined,
  };
}

export function Totals({ quote }: { quote: Quote }) {
  const { t } = useLocale();
  const money = (amount: number) => formatMoney(amount, quote.currency);
  return (
    <dl className="flex flex-col gap-1.5 text-sm">
      <div className="flex justify-between">
        <dt className="text-muted">{t('Items')}</dt>
        <dd>{money(quote.totals.subtotal)}</dd>
      </div>
      {quote.totals.discount > 0 ? (
        <div className="flex justify-between text-success">
          <dt>{t('Discount')}</dt>
          <dd>-{money(quote.totals.discount)}</dd>
        </div>
      ) : null}
      <div className="flex justify-between">
        <dt className="text-muted">{t('Delivery')}</dt>
        <dd>
          {quote.totals.deliveryFee === 0
            ? t('Free')
            : money(quote.totals.deliveryFee)}
        </dd>
      </div>
      {quote.totals.tax > 0 ? (
        <div className="flex justify-between">
          <dt className="text-muted">
            {quote.totals.grandTotal ===
            quote.totals.subtotal -
              quote.totals.discount +
              quote.totals.deliveryFee
              ? t('Tax (included in the prices)')
              : t('Tax')}
          </dt>
          <dd>{money(quote.totals.tax)}</dd>
        </div>
      ) : null}
      <div className="mt-1 flex justify-between border-t border-border pt-2 text-lg font-bold">
        <dt>{t('Total')}</dt>
        <dd>{money(quote.totals.grandTotal)}</dd>
      </div>
    </dl>
  );
}

export function CartDrawer({
  open,
  onClose,
  client,
  destination,
  cart,
  setCart,
  products,
  checkout,
  viewCart,
}: {
  open: boolean;
  onClose: () => void;
  client: SessionClient;
  destination: Destination | undefined;
  cart: Cart;
  setCart: SetCart;
  products: Product[];
  checkout: () => void;
  viewCart: () => void;
}) {
  const { t } = useLocale();
  return (
    <Drawer open={open} onClose={onClose} title={t('Your cart')}>
      {destination ? (
        <CartContents
          client={client}
          destination={destination}
          cart={cart}
          setCart={setCart}
          products={products}
          checkout={() => {
            onClose();
            checkout();
          }}
          viewCart={() => {
            onClose();
            viewCart();
          }}
        />
      ) : (
        <EmptyState title={t('Choose a destination first')} />
      )}
    </Drawer>
  );
}

function CartContents({
  client,
  destination,
  cart,
  setCart,
  products,
  checkout,
  viewCart,
}: {
  client: SessionClient;
  destination: Destination;
  cart: Cart;
  setCart: SetCart;
  products: Product[];
  checkout: () => void;
  viewCart: () => void;
}) {
  const { t } = useLocale();
  const { items, data, error } = useQuote(client, destination, cart);

  if (items.length === 0) {
    return (
      <EmptyState title={t('Your cart is empty')}>
        {t('Add something from the shop to get started.')}
      </EmptyState>
    );
  }
  return (
    <div className="flex h-full flex-col gap-4">
      {error ? (
        <>
          <Alert tone="error" title={error} />
          <Button variant="secondary" onClick={() => setCart({})}>
            {t('Empty the cart')}
          </Button>
        </>
      ) : !data ? (
        <Spinner label={t('Updating prices')} />
      ) : (
        <>
          <ul className="flex flex-col divide-y divide-border">
            {data.lines.map((line) => {
              const product = products.find((p) => p.id === line.productId);
              return (
                <li key={line.productId} className="flex gap-3 py-3">
                  <ProductImage
                    category={product?.category ?? ''}
                    name={line.name}
                    src={imageUrl(product?.imagePath)}
                    size="md"
                  />
                  <div className="flex flex-1 flex-col gap-2">
                    <div className="flex justify-between gap-2">
                      <div>
                        <p className="font-medium leading-snug">{line.name}</p>
                        <p className="text-sm text-muted">
                          {line.unit} ·{' '}
                          {formatMoney(line.unitPrice, data.currency)}
                        </p>
                      </div>
                      <p className="font-semibold">
                        {formatMoney(line.lineTotal, data.currency)}
                      </p>
                    </div>
                    <div className="w-32">
                      <Quantity
                        size="sm"
                        product={{
                          id: line.productId,
                          name: line.name,
                          inStock: product?.inStock ?? 99,
                        }}
                        cart={cart}
                        setCart={setCart}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-auto flex flex-col gap-3 border-t border-border pt-4">
            <Totals quote={data} />
            <Button size="lg" onClick={checkout}>
              {t('Go to checkout')}
            </Button>
            <Button variant="secondary" onClick={viewCart}>
              {t('View cart')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** Type a discount code; the server says what it is worth, or why not. */
export function CouponBox({
  code,
  applied,
  error,
  onChange,
}: {
  code: string | undefined;
  /** The code the quote used, when it worked. */
  applied: string | undefined;
  error: string | undefined;
  onChange: (code: string | undefined) => void;
}) {
  const { t } = useLocale();
  const [typed, setTyped] = useState('');
  if (code) {
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
          <span>
            {t('Code')} <strong dir="ltr">{code}</strong>
            {applied ? ` ${t('applied')}` : ''}
          </span>
          <button
            type="button"
            className="text-primary underline"
            onClick={() => onChange(undefined)}
          >
            {t('Remove')}
          </button>
        </div>
        {error ? <Alert tone="error" title={error} /> : null}
      </div>
    );
  }
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed.trim()) onChange(typed.trim().toUpperCase());
        setTyped('');
      }}
    >
      <label className="sr-only" htmlFor="coupon-code">
        {t('Discount code')}
      </label>
      <input
        id="coupon-code"
        dir="ltr"
        autoComplete="off"
        placeholder={t('Discount code')}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3.5 text-base"
      />
      <Button type="submit" variant="secondary" disabled={!typed.trim()}>
        {t('Apply')}
      </Button>
    </form>
  );
}
