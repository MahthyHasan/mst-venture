'use client';

import type { Product } from '@mst/contracts';
import {
  Badge,
  EmptyState,
  formatMoney,
  Icon,
  ProductImage,
  Spinner,
} from '@mst/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Quantity } from './quantity';
import { imageUrl } from './shop-types';
import { useStore } from './store';

/** Home > Section, as at the top of every inner page. */
export function Breadcrumbs({
  items,
}: {
  items: { label: string; href?: string }[];
}) {
  return (
    <nav aria-label="Breadcrumb" className="text-sm">
      <ol className="flex flex-wrap items-center gap-2">
        <li className="flex items-center gap-2">
          {Icon.home({ width: 18, height: 18 })}
          <Link href="/" className="font-medium hover:text-primary">
            Home
          </Link>
        </li>
        {items.map((item, index) => (
          <li
            key={`${index}-${item.label}`}
            className="flex items-center gap-2"
          >
            <span aria-hidden="true" className="text-muted">
              •
            </span>
            {item.href ? (
              <Link href={item.href} className="hover:text-primary">
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-muted">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The width and spacing every inner page shares. */
export function Page({
  crumbs,
  title,
  actions,
  children,
}: {
  crumbs?: { label: string; href?: string }[];
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-360 flex-1 flex-col gap-8 px-4 py-8 lg:px-8">
      {crumbs ? <Breadcrumbs items={crumbs} /> : null}
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
          {actions}
        </div>
      ) : null}
      {children}
    </div>
  );
}

const benefits = [
  [
    Icon.truck,
    'Local delivery',
    'A driver from the country you order for brings it to the door.',
  ],
  [
    Icon.wallet,
    'Cash on delivery',
    'The recipient pays in cash when the order arrives.',
  ],
  [
    Icon.clock,
    'Track every step',
    'See it confirmed, prepared, on the way and delivered.',
  ],
  [
    Icon.lock,
    'Delivery code',
    'Only the person with the code can receive the parcel.',
  ],
] as const;

export function Benefits() {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {benefits.map(([icon, title, text]) => (
        <li
          key={title}
          className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-surface p-6 text-center"
        >
          <span className="flex size-14 items-center justify-center rounded-full bg-primary text-accent">
            {icon({ width: 26, height: 26 })}
          </span>
          <h3 className="mt-2 font-bold">{title}</h3>
          <p className="text-sm text-muted">{text}</p>
        </li>
      ))}
    </ul>
  );
}

/** Heart and compare buttons that sit over a product picture. */
function Marks({ product }: { product: Product }) {
  const { wishlist, toggleWishlist, compare, toggleCompare } = useStore();
  const liked = wishlist.includes(product.id);
  const compared = compare.includes(product.id);
  const base =
    'flex size-9 items-center justify-center rounded-full border border-border bg-surface shadow-sm hover:border-primary';
  return (
    <div className="absolute end-2 top-2 flex flex-col gap-2">
      <button
        type="button"
        aria-label={
          liked
            ? `Remove ${product.name} from wishlist`
            : `Add ${product.name} to wishlist`
        }
        aria-pressed={liked}
        onClick={() => toggleWishlist(product.id)}
        className={`${base} ${liked ? 'text-danger' : 'text-text'}`}
      >
        {Icon.heart({
          fill: liked ? 'currentColor' : 'none',
          width: 18,
          height: 18,
        })}
      </button>
      <button
        type="button"
        aria-label={
          compared
            ? `Remove ${product.name} from compare`
            : `Compare ${product.name}`
        }
        aria-pressed={compared}
        onClick={() => toggleCompare(product.id)}
        className={`${base} ${compared ? 'bg-primary text-accent' : ''}`}
      >
        {Icon.compare({ width: 18, height: 18 })}
      </button>
    </div>
  );
}

export function ProductCard({
  product,
  list = false,
}: {
  product: Product;
  /** A wide row instead of a tall card. */
  list?: boolean;
}) {
  const { cart, setCart } = useStore();
  return (
    <li
      className={`rounded-2xl border border-border bg-surface p-3.5 ${list ? 'grid gap-4 sm:grid-cols-[200px_1fr]' : 'flex flex-col gap-3'}`}
    >
      <div className="relative">
        <Link href={`/product/${product.id}`} aria-label={product.name}>
          <ProductImage
            category={product.category}
            name={product.name}
            src={imageUrl(product.imagePath)}
          />
        </Link>
        {product.inStock > 0 && product.inStock <= 5 ? (
          <span className="absolute start-2 top-2">
            <Badge tone="warning">Only {product.inStock} left</Badge>
          </span>
        ) : null}
        <Marks product={product} />
      </div>
      <div className="flex flex-1 flex-col gap-3">
        <div className="flex-1">
          <p className="text-xs text-muted">{product.category}</p>
          <h3 className="mt-1 leading-snug font-semibold">
            <Link
              href={`/product/${product.id}`}
              className="hover:text-primary"
            >
              {product.name}
            </Link>
          </h3>
          <p className="text-sm text-muted">
            {product.unit} ·{' '}
            <bdi lang="ar" dir="rtl">
              {product.nameAr}
            </bdi>
          </p>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-lg font-bold text-primary">
            {formatMoney(product.price, product.currency)}
          </p>
          <p className="hidden text-xs text-muted sm:block">
            Available: {product.inStock}
          </p>
        </div>
        <Quantity
          product={product}
          cart={cart}
          setCart={setCart}
          addLabel="Add to Cart"
        />
      </div>
    </li>
  );
}

/** Shown by pages that need a destination before they can show anything. */
export function NeedsDestination({ text }: { text: string }) {
  const { openPanel } = useStore();
  return (
    <EmptyState title="Choose where to deliver first">
      <p>{text}</p>
      <button
        type="button"
        onClick={() => openPanel('destination')}
        className="mt-3 rounded-lg bg-primary px-4 py-2 font-semibold text-accent"
      >
        Choose destination
      </button>
    </EmptyState>
  );
}

export function ProductsLoading({ error }: { error?: string }) {
  return error ? (
    <EmptyState title="Products could not be loaded">{error}</EmptyState>
  ) : (
    <Spinner label="Loading products" />
  );
}
