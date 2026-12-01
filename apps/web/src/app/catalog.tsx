'use client';

import type { CountryCode, Product } from '@mst/contracts';
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  formatMoney,
  Icon,
  ProductImage,
  Spinner,
  useLoad,
  type SessionClient,
} from '@mst/ui';
import { useMemo, useState } from 'react';

import type { Cart, SetCart } from './shop-types';

/** Add button that turns into a quantity stepper. */
export function Quantity({
  product,
  cart,
  setCart,
  size = 'md',
}: {
  product: Pick<Product, 'id' | 'name' | 'inStock'>;
  cart: Cart;
  setCart: SetCart;
  size?: 'sm' | 'md';
}) {
  const current = cart[product.id] ?? 0;
  /** Changes the quantity by an amount, within what is in stock. */
  const change = (amount: number) =>
    setCart((latest) => {
      const value = Math.min(
        Math.max((latest[product.id] ?? 0) + amount, 0),
        Math.min(product.inStock, 99),
      );
      const next = { ...latest, [product.id]: value };
      if (value <= 0) delete next[product.id];
      return next;
    });

  if (product.inStock === 0) {
    return (
      <Button variant="secondary" size={size} disabled className="w-full">
        Sold out
      </Button>
    );
  }
  if (current === 0) {
    return (
      <Button size={size} className="w-full" onClick={() => change(1)}>
        {Icon.plus({ width: 16, height: 16 })} Add
      </Button>
    );
  }
  return (
    <div
      className={`flex w-full items-center justify-between rounded-xl bg-primary-soft ${size === 'sm' ? 'min-h-9' : 'min-h-11'}`}
    >
      <button
        type="button"
        aria-label={`Remove one ${product.name}`}
        onClick={() => change(-1)}
        className="flex size-10 items-center justify-center rounded-xl text-primary hover:bg-primary/10"
      >
        {Icon.minus()}
      </button>
      <span className="min-w-6 text-center font-bold" aria-live="polite">
        {current}
      </span>
      <button
        type="button"
        aria-label={`Add one ${product.name}`}
        disabled={current >= Math.min(product.inStock, 99)}
        onClick={() => change(1)}
        className="flex size-10 items-center justify-center rounded-xl text-primary hover:bg-primary/10 disabled:opacity-40"
      >
        {Icon.plus()}
      </button>
    </div>
  );
}

export function Catalog({
  client,
  country,
  cart,
  setCart,
  onProducts,
}: {
  client: SessionClient;
  country: CountryCode;
  cart: Cart;
  setCart: SetCart;
  onProducts: (products: Product[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const { data, error } = useLoad(
    `products-${country}`,
    async () => {
      const list = await client.api.products(country);
      onProducts(list.products);
      return list;
    },
    10_000,
  );

  const categories = useMemo(
    () => ['All', ...new Set(data?.products.map((p) => p.category))],
    [data],
  );

  if (!data) {
    return error ? (
      <Alert tone="error" title={error} />
    ) : (
      <Spinner label="Loading products" />
    );
  }

  const term = search.trim().toLowerCase();
  const found = data.products.filter(
    (product) =>
      (category === 'All' || product.category === category) &&
      `${product.name} ${product.nameAr} ${product.category}`
        .toLowerCase()
        .includes(term),
  );

  return (
    <section aria-label="Products" className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <span className="sr-only">Search products</span>
          <span className="pointer-events-none absolute inset-y-0 start-3.5 flex items-center text-muted">
            {Icon.search()}
          </span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search rice, milk, tea…"
            className="min-h-11 w-full rounded-xl border border-border bg-surface ps-11 pe-3 text-base placeholder:text-muted/70"
          />
        </label>
      </div>
      <div
        role="group"
        aria-label="Categories"
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
      >
        {categories.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={category === name}
            onClick={() => setCategory(name)}
            className={`shrink-0 rounded-full border px-4 py-2 text-sm font-medium transition ${
              category === name
                ? 'border-primary bg-primary text-on-primary'
                : 'border-border bg-surface hover:border-primary'
            }`}
          >
            {name}
          </button>
        ))}
      </div>

      {found.length === 0 ? <EmptyState title="No products found" /> : null}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {found.map((product) => (
          <li
            key={product.id}
            className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-3 shadow-sm"
          >
            <div className="relative">
              <ProductImage category={product.category} name={product.name} />
              {product.inStock > 0 && product.inStock <= 5 ? (
                <span className="absolute start-2 top-2">
                  <Badge tone="warning">Only {product.inStock} left</Badge>
                </span>
              ) : null}
            </div>
            <div className="flex-1">
              <p className="font-semibold leading-snug">{product.name}</p>
              <p className="text-sm text-muted">
                {product.unit} ·{' '}
                <bdi lang="ar" dir="rtl">
                  {product.nameAr}
                </bdi>
              </p>
            </div>
            <p className="text-lg font-bold text-primary">
              {formatMoney(product.price, product.currency)}
            </p>
            <Quantity product={product} cart={cart} setCart={setCart} />
          </li>
        ))}
      </ul>
    </section>
  );
}
