'use client';

import {
  Alert,
  Button,
  EmptyState,
  formatMoney,
  Icon,
  ProductImage,
  Spinner,
} from '@mst/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Totals, useQuote } from './cart';
import { NeedsDestination, Page } from './parts';
import { Stepper } from './quantity';
import { imageUrl } from './shop-types';
import { useStore } from './store';

export function CartView() {
  const store = useStore();
  const router = useRouter();
  const [agreed, setAgreed] = useState(false);
  const crumbs = [{ label: 'Cart' }];

  if (!store.ready || !store.destination) {
    return (
      <Page crumbs={crumbs} title="Your cart">
        <NeedsDestination text="Each country has its own cart, so choose a destination first." />
      </Page>
    );
  }
  return (
    <CartContent
      crumbs={crumbs}
      agreed={agreed}
      setAgreed={setAgreed}
      checkout={() => router.push('/checkout')}
    />
  );
}

function CartContent({
  crumbs,
  agreed,
  setAgreed,
  checkout,
}: {
  crumbs: { label: string }[];
  agreed: boolean;
  setAgreed: (value: boolean) => void;
  checkout: () => void;
}) {
  const store = useStore();
  const { items, data, error } = useQuote(
    store.client,
    // Safe: the parent only renders this with a destination.
    store.destination!,
    store.cart,
  );

  if (items.length === 0) {
    return (
      <Page crumbs={crumbs} title="Your cart">
        <EmptyState title="Your cart is empty">
          Add something from the shop to get started.{' '}
          <Link href="/shop" className="text-primary underline">
            Go to the shop
          </Link>
        </EmptyState>
      </Page>
    );
  }

  return (
    <Page crumbs={crumbs} title="Your cart">
      {error ? (
        <div className="flex flex-col items-start gap-3">
          <Alert tone="error" title={error} />
          <Button variant="secondary" onClick={() => store.setCart({})}>
            Empty the cart
          </Button>
        </div>
      ) : !data ? (
        <Spinner label="Updating prices" />
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[1fr_380px]">
          <div className="overflow-x-auto rounded-2xl border border-border">
            <table className="w-full min-w-[34rem] text-start">
              <thead className="bg-primary-soft text-sm">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start">
                    Product
                  </th>
                  <th scope="col" className="px-4 py-3 text-start">
                    Price
                  </th>
                  <th scope="col" className="px-4 py-3 text-start">
                    Quantity
                  </th>
                  <th scope="col" className="px-4 py-3 text-end">
                    Total
                  </th>
                  <th scope="col" className="px-2 py-3">
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.lines.map((line) => {
                  const product = store.products.find(
                    (p) => p.id === line.productId,
                  );
                  const max = Math.min(product?.inStock ?? 99, 99);
                  return (
                    <tr key={line.productId}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <ProductImage
                            category={product?.category ?? ''}
                            name={line.name}
                            src={imageUrl(product?.imagePath)}
                            size="md"
                          />
                          <div>
                            <Link
                              href={`/product/${line.productId}`}
                              className="font-medium hover:text-primary"
                            >
                              {line.name}
                            </Link>
                            <p className="text-sm text-muted">{line.unit}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {formatMoney(line.unitPrice, data.currency)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="w-32">
                          <Stepper
                            label={line.name}
                            value={line.quantity}
                            min={1}
                            max={max}
                            onChange={(value) =>
                              store.setCart((latest) => ({
                                ...latest,
                                [line.productId]: value,
                              }))
                            }
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-end font-semibold whitespace-nowrap">
                        {formatMoney(line.lineTotal, data.currency)}
                      </td>
                      <td className="px-2 py-3">
                        <button
                          type="button"
                          aria-label={`Remove ${line.name} from the cart`}
                          onClick={() =>
                            store.setCart((latest) => {
                              const next = { ...latest };
                              delete next[line.productId];
                              return next;
                            })
                          }
                          className="flex size-10 items-center justify-center rounded-lg text-danger hover:bg-danger-soft"
                        >
                          {Icon.trash({ width: 20, height: 20 })}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <aside className="flex flex-col gap-4 rounded-2xl border border-border p-5 lg:sticky lg:top-40">
            <h2 className="text-lg font-bold">Cart totals</h2>
            <Totals quote={data} />
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-0.5 size-5 shrink-0 accent-primary"
              />
              <span>
                I agree to the{' '}
                <Link href="/terms" className="text-primary underline">
                  terms
                </Link>{' '}
                and the{' '}
                <Link href="/return-policy" className="text-primary underline">
                  returns policy
                </Link>
                .
              </span>
            </label>
            <Button size="lg" disabled={!agreed} onClick={checkout}>
              Proceed to checkout
            </Button>
            <Link
              href="/shop"
              className="text-center font-medium text-primary underline"
            >
              Continue shopping
            </Link>
          </aside>
        </div>
      )}
    </Page>
  );
}
