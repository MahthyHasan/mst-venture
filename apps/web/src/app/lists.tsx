'use client';

import { EmptyState, formatMoney, Icon, ProductImage } from '@mst/ui';
import Link from 'next/link';
import { Quantity } from './quantity';
import { NeedsDestination, Page, ProductCard, ProductsLoading } from './parts';
import { imageUrl } from './shop-types';
import { useStore } from './store';

export function Wishlist() {
  const store = useStore();
  const crumbs = [{ label: 'Wishlist' }];
  if (!store.ready) {
    return (
      <Page crumbs={crumbs} title="Your wishlist">
        <NeedsDestination text="Your wishlist is kept for each country." />
      </Page>
    );
  }
  if (!store.productsLoaded) {
    return (
      <Page crumbs={crumbs} title="Your wishlist">
        <ProductsLoading error={store.productsError} />
      </Page>
    );
  }
  const liked = store.products.filter((p) => store.wishlist.includes(p.id));
  return (
    <Page crumbs={crumbs} title="Your wishlist">
      {liked.length === 0 ? (
        <EmptyState title="Your wishlist is empty">
          Tap the heart on a product to keep it here.{' '}
          <Link href="/shop" className="text-primary underline">
            Go to the shop
          </Link>
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {liked.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </ul>
      )}
    </Page>
  );
}

export function Compare() {
  const store = useStore();
  const crumbs = [{ label: 'Compare' }];
  if (!store.ready) {
    return (
      <Page crumbs={crumbs} title="Compare products">
        <NeedsDestination text="Products are compared within one country." />
      </Page>
    );
  }
  if (!store.productsLoaded) {
    return (
      <Page crumbs={crumbs} title="Compare products">
        <ProductsLoading error={store.productsError} />
      </Page>
    );
  }
  const items = store.products.filter((p) => store.compare.includes(p.id));
  const rows: [string, (p: (typeof items)[number]) => React.ReactNode][] = [
    ['Price', (p) => formatMoney(p.price, p.currency)],
    ['Category', (p) => p.category],
    ['Sold as', (p) => p.unit],
    [
      'Availability',
      (p) => (p.inStock === 0 ? 'Sold out' : `${p.inStock} in stock`),
    ],
    ['SKU', (p) => p.sku],
  ];
  return (
    <Page
      crumbs={crumbs}
      title="Compare products"
      actions={
        items.length > 0 ? (
          <button
            type="button"
            onClick={store.clearCompare}
            className="rounded-lg border border-border px-4 py-2 font-medium hover:border-primary"
          >
            Clear all
          </button>
        ) : null
      }
    >
      {items.length === 0 ? (
        <EmptyState title="Nothing to compare yet">
          Use the compare button on up to 4 products.{' '}
          <Link href="/shop" className="text-primary underline">
            Go to the shop
          </Link>
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border">
          <table className="w-full min-w-[40rem] text-start">
            <thead>
              <tr>
                <th scope="col" className="w-36 p-4 text-start">
                  <span className="sr-only">Feature</span>
                </th>
                {items.map((product) => (
                  <th
                    key={product.id}
                    scope="col"
                    className="p-4 align-top font-normal"
                  >
                    <div className="flex flex-col gap-3">
                      <ProductImage
                        category={product.category}
                        name={product.name}
                        src={imageUrl(product.imagePath)}
                        size="lg"
                      />
                      <Link
                        href={`/product/${product.id}`}
                        className="font-semibold hover:text-primary"
                      >
                        {product.name}
                      </Link>
                      <Quantity
                        product={product}
                        cart={store.cart}
                        setCart={store.setCart}
                        addLabel="Add to Cart"
                      />
                      <button
                        type="button"
                        onClick={() => store.toggleCompare(product.id)}
                        className="inline-flex items-center gap-2 text-sm text-danger"
                      >
                        {Icon.close({ width: 16, height: 16 })} Remove
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map(([label, value]) => (
                <tr key={label}>
                  <th scope="row" className="p-4 text-start font-semibold">
                    {label}
                  </th>
                  {items.map((product) => (
                    <td key={product.id} className="p-4">
                      {value(product)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
