'use client';

import {
  Badge,
  Button,
  EmptyState,
  formatMoney,
  Icon,
  ProductImage,
} from '@mst/ui';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  Benefits,
  NeedsDestination,
  Page,
  ProductCard,
  ProductsLoading,
} from './parts';
import { track, useTrackOnce } from './analytics';
import { Stepper } from './quantity';
import { imageUrl } from './shop-types';
import { useStore } from './store';

export function ProductView() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const store = useStore();
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);

  const product = store.products.find((p) => p.id === id);
  // One view per product, once it is known.
  useTrackOnce(
    product && store.destination
      ? {
          name: 'view_item',
          productId: product.id,
          country: store.destination.country,
        }
      : undefined,
    product?.id ?? '',
  );
  const crumbs = [
    { label: 'Shop', href: '/shop' },
    { label: product?.name ?? 'Product' },
  ];

  if (!store.ready) {
    return (
      <Page crumbs={crumbs}>
        <NeedsDestination text="A product's price and stock depend on where it is delivered." />
      </Page>
    );
  }
  if (!store.productsLoaded) {
    return (
      <Page crumbs={crumbs}>
        <ProductsLoading error={store.productsError} />
      </Page>
    );
  }
  if (!product) {
    return (
      <Page crumbs={crumbs}>
        <EmptyState title="This product is not sold here">
          It may be sold out, or not available at your destination.{' '}
          <Link href="/shop" className="text-primary underline">
            Back to the shop
          </Link>
        </EmptyState>
      </Page>
    );
  }

  const inCart = store.cart[product.id] ?? 0;
  const room = Math.max(0, Math.min(product.inStock, 99) - inCart);
  const liked = store.wishlist.includes(product.id);
  const compared = store.compare.includes(product.id);
  // Products with the same group are choices of one item, such as sizes.
  const variants = product.variantGroup
    ? store.products
        .filter((p) => p.variantGroup === product.variantGroup)
        .sort((a, b) => a.price - b.price)
    : [];
  const related = store.products
    .filter((p) => p.category === product.category && p.id !== product.id)
    .slice(0, 4);

  const addToCart = () => {
    const wanted = Math.min(quantity, room);
    if (wanted <= 0) return false;
    track({
      name: 'add_to_cart',
      productId: product.id,
      quantity: wanted,
      country: store.destination?.country ?? '',
    });
    store.setCart((latest) => ({
      ...latest,
      [product.id]: Math.min(
        (latest[product.id] ?? 0) + wanted,
        Math.min(product.inStock, 99),
      ),
    }));
    return true;
  };

  return (
    <Page crumbs={crumbs}>
      <script
        type="application/ld+json"
        // Search engines read this; `<` is escaped so the text cannot end the tag.
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: product.name,
            sku: product.sku,
            ...(product.description && { description: product.description }),
            ...(product.imagePath && { image: imageUrl(product.imagePath) }),
            offers: {
              '@type': 'Offer',
              price: (product.price / 100).toFixed(2),
              priceCurrency: product.currency,
              availability:
                product.inStock > 0
                  ? 'https://schema.org/InStock'
                  : 'https://schema.org/OutOfStock',
            },
          }).replaceAll('<', '\\u003c'),
        }}
      />
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="rounded-2xl border border-border p-4">
          <ProductImage
            category={product.category}
            name={product.name}
            src={imageUrl(product.imagePath)}
            size="fill"
          />
        </div>

        <div className="flex flex-col gap-5">
          <div>
            <p className="text-sm text-muted">
              {product.category}
              {product.brand ? ` · ${product.brand}` : ''}
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">
              {product.name}
            </h1>
            <p className="mt-1 text-muted">
              <bdi lang="ar" dir="rtl">
                {product.nameAr}
              </bdi>
            </p>
          </div>

          {product.description ? (
            <p className="max-w-prose text-muted">{product.description}</p>
          ) : null}

          {variants.length > 1 ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">Choose an option</p>
              <ul className="flex flex-wrap gap-2">
                {variants.map((variant) => (
                  <li key={variant.id}>
                    <Link
                      href={`/product/${variant.id}`}
                      aria-current={
                        variant.id === product.id ? 'true' : undefined
                      }
                      className={`inline-flex min-h-10 items-center rounded-lg border px-4 font-medium ${variant.id === product.id ? 'border-primary bg-primary text-accent' : 'border-border hover:border-primary'}`}
                    >
                      {variant.variantLabel}
                      {variant.inStock === 0 ? (
                        <span className="ms-2 text-xs opacity-75">
                          (sold out)
                        </span>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <p className="text-3xl font-bold text-primary">
            {formatMoney(product.price, product.currency)}
            <span className="ms-2 text-base font-normal text-muted">
              per {product.unit}
            </span>
          </p>

          <div className="flex flex-wrap items-center gap-3">
            {product.inStock === 0 ? (
              <Badge tone="error">Sold out</Badge>
            ) : product.inStock <= 5 ? (
              <Badge tone="warning">Only {product.inStock} left</Badge>
            ) : (
              <Badge tone="success">In stock: {product.inStock}</Badge>
            )}
            {product.isPerishable ? (
              <Badge tone="warning">Perishable</Badge>
            ) : null}
            <span className="text-sm text-muted">SKU {product.sku}</span>
          </div>

          {product.inStock > 0 ? (
            <div className="flex flex-col gap-4 border-y border-border py-5">
              <div className="flex flex-wrap items-end gap-4">
                <div className="w-40">
                  <p className="mb-1 text-sm font-medium">Quantity</p>
                  <Stepper
                    label={product.name}
                    value={Math.min(quantity, Math.max(room, 1))}
                    min={1}
                    max={Math.max(room, 1)}
                    onChange={setQuantity}
                  />
                </div>
                <Button
                  size="lg"
                  disabled={room === 0}
                  onClick={() => setAdded(addToCart())}
                >
                  {Icon.cart({ width: 18, height: 18 })} Add to Cart
                </Button>
                <Button
                  size="lg"
                  variant="accent"
                  onClick={() => {
                    if (inCart === 0) addToCart();
                    router.push('/checkout');
                  }}
                >
                  Buy Now
                </Button>
              </div>
              {added ? (
                <p role="status" className="text-sm text-success">
                  Added. You have {inCart} in your cart.{' '}
                  <Link href="/cart" className="underline">
                    View cart
                  </Link>
                </p>
              ) : inCart > 0 ? (
                <p className="text-sm text-muted">
                  {inCart} already in your cart.
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              aria-pressed={liked}
              onClick={() => store.toggleWishlist(product.id)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 font-medium hover:border-primary"
            >
              {Icon.heart({
                width: 18,
                height: 18,
                fill: liked ? 'currentColor' : 'none',
              })}
              {liked ? 'In your wishlist' : 'Add to wishlist'}
            </button>
            <button
              type="button"
              aria-pressed={compared}
              onClick={() => store.toggleCompare(product.id)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 font-medium hover:border-primary"
            >
              {Icon.compare({ width: 18, height: 18 })}
              {compared ? 'In compare' : 'Compare'}
            </button>
          </div>
        </div>
      </div>

      <Benefits />

      {related.length > 0 ? (
        <section aria-label="Related products" className="flex flex-col gap-4">
          <h2 className="text-2xl font-bold">More in {product.category}</h2>
          <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </ul>
        </section>
      ) : null}
    </Page>
  );
}
