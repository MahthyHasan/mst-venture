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
import { Quantity } from './quantity';
import {
  imageUrl,
  type Cart,
  type Destination,
  type SetCart,
} from './shop-types';

/** The server prices the cart; this screen only shows its answer. */
export function useQuote(
  client: SessionClient,
  destination: Destination,
  cart: Cart,
  /** Where the order goes. A location inside a zone prices delivery by zone. */
  location?: Coordinates,
) {
  const items = Object.entries(cart).map(([productId, quantity]) => ({
    productId,
    quantity,
  }));
  const quote = useLoad(
    `quote-${JSON.stringify([destination, items, location])}`,
    () =>
      items.length
        ? client.api.quote(destination.country, {
            areaCode: destination.area,
            items,
            ...(location && { location }),
          })
        : Promise.resolve(undefined),
  );
  return { items, ...quote };
}

export function Totals({ quote }: { quote: Quote }) {
  const money = (amount: number) => formatMoney(amount, quote.currency);
  return (
    <dl className="flex flex-col gap-1.5 text-sm">
      <div className="flex justify-between">
        <dt className="text-muted">Items</dt>
        <dd>{money(quote.totals.subtotal)}</dd>
      </div>
      <div className="flex justify-between">
        <dt className="text-muted">Delivery</dt>
        <dd>
          {quote.totals.deliveryFee === 0
            ? 'Free'
            : money(quote.totals.deliveryFee)}
        </dd>
      </div>
      {quote.totals.tax > 0 ? (
        <div className="flex justify-between">
          <dt className="text-muted">
            {quote.totals.grandTotal ===
            quote.totals.subtotal + quote.totals.deliveryFee
              ? 'Tax (included in the prices)'
              : 'Tax'}
          </dt>
          <dd>{money(quote.totals.tax)}</dd>
        </div>
      ) : null}
      <div className="mt-1 flex justify-between border-t border-border pt-2 text-lg font-bold">
        <dt>Total</dt>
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
  return (
    <Drawer open={open} onClose={onClose} title="Your cart">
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
        <EmptyState title="Choose a destination first" />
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
  const { items, data, error } = useQuote(client, destination, cart);

  if (items.length === 0) {
    return (
      <EmptyState title="Your cart is empty">
        Add something from the shop to get started.
      </EmptyState>
    );
  }
  return (
    <div className="flex h-full flex-col gap-4">
      {error ? (
        <>
          <Alert tone="error" title={error} />
          <Button variant="secondary" onClick={() => setCart({})}>
            Empty the cart
          </Button>
        </>
      ) : !data ? (
        <Spinner label="Updating prices" />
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
              Go to checkout
            </Button>
            <Button variant="secondary" onClick={viewCart}>
              View cart
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
