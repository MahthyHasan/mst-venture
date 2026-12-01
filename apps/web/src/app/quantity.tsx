'use client';

import type { Product } from '@mst/contracts';
import { Button, Icon } from '@mst/ui';
import type { Cart, SetCart } from './shop-types';

/** Add button that turns into a quantity stepper tied to the cart. */
export function Quantity({
  product,
  cart,
  setCart,
  size = 'md',
  addLabel = 'Add',
}: {
  product: Pick<Product, 'id' | 'name' | 'inStock'>;
  cart: Cart;
  setCart: SetCart;
  size?: 'sm' | 'md';
  addLabel?: string;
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
        {Icon.cart({ width: 18, height: 18 })} {addLabel}
      </Button>
    );
  }
  return (
    <Stepper
      label={product.name}
      value={current}
      max={Math.min(product.inStock, 99)}
      size={size}
      onChange={(value) => change(value - current)}
    />
  );
}

/** A plain quantity control: minus, number, plus. */
export function Stepper({
  label,
  value,
  min = 0,
  max,
  size = 'md',
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  size?: 'sm' | 'md';
  onChange: (value: number) => void;
}) {
  return (
    <div
      className={`flex w-full items-center justify-between rounded-lg border border-border bg-surface ${size === 'sm' ? 'min-h-9' : 'min-h-11'}`}
    >
      <button
        type="button"
        aria-label={`Remove one ${label}`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
        className="flex size-10 items-center justify-center rounded-lg text-primary hover:bg-primary-soft disabled:opacity-40"
      >
        {Icon.minus()}
      </button>
      <span className="min-w-6 text-center font-bold" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        aria-label={`Add one ${label}`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
        className="flex size-10 items-center justify-center rounded-lg text-primary hover:bg-primary-soft disabled:opacity-40"
      >
        {Icon.plus()}
      </button>
    </div>
  );
}
