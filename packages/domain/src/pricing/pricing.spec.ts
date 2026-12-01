import { describe, expect, it } from 'vitest';
import { DomainError } from '../errors.js';
import {
  calculateTotals,
  divideRoundHalfUp,
  taxOf,
  type PricedLine,
  type TaxRule,
} from './pricing.js';

const inclusive = (rateBps: number): TaxRule => ({
  rateBps,
  mode: 'inclusive',
});
const exclusive = (rateBps: number): TaxRule => ({
  rateBps,
  mode: 'exclusive',
});

describe('rounding', () => {
  it.each([
    [10, 4, 3], // 2.5 rounds up
    [9, 4, 2], // 2.25 rounds down
    [11, 4, 3], // 2.75 rounds up
    [0, 7, 0],
    [1, 2, 1], // exactly half rounds up
    [3, 2, 2],
  ])('divides %i by %i to %i', (a, b, expected) => {
    expect(divideRoundHalfUp(a, b)).toBe(expected);
  });

  it('refuses fractions, negatives and division by zero', () => {
    expect(() => divideRoundHalfUp(1.5, 2)).toThrow(DomainError);
    expect(() => divideRoundHalfUp(-1, 2)).toThrow(DomainError);
    expect(() => divideRoundHalfUp(1, 0)).toThrow(DomainError);
  });
});

describe('tax of an amount', () => {
  // [amount in minor units, rule, tax in minor units]
  it.each<[string, number, TaxRule, number]>([
    ['LKR 1,150.00 with 15% inside', 115_000, inclusive(1500), 15_000],
    ['LKR 100.00 with 15% inside', 10_000, inclusive(1500), 1_304],
    ['QAR 100.00 with 5% inside', 10_000, inclusive(500), 476],
    ['LKR 1,000.00 with 18% on top', 100_000, exclusive(1800), 18_000],
    ['QAR 19.99 with 5% on top', 1_999, exclusive(500), 100],
    ['no tax at 0%', 5_000, exclusive(0), 0],
    ['nothing to tax', 0, inclusive(1500), 0],
  ])('%s', (_name, amount, rule, expected) => {
    expect(taxOf(amount, rule)).toBe(expected);
  });

  it('refuses a rate outside 0% to 100%', () => {
    expect(() => taxOf(100, exclusive(-1))).toThrow(DomainError);
    expect(() => taxOf(100, exclusive(10_001))).toThrow(DomainError);
    expect(() => taxOf(100, exclusive(12.5))).toThrow(DomainError);
  });
});

describe('order totals', () => {
  const rice: PricedLine = { unitPrice: 165_000, quantity: 1 };
  const eggs: PricedLine = { unitPrice: 55_000, quantity: 2 };

  it('adds items and delivery without tax or discount (Sri Lanka, LKR)', () => {
    expect(
      calculateTotals({ lines: [rice, eggs], deliveryFee: 35_000 }),
    ).toEqual({
      subtotal: 275_000,
      discount: 0,
      tax: 0,
      deliveryFee: 35_000,
      grandTotal: 310_000,
    });
  });

  it('reports inclusive tax without adding it (Qatar, QAR)', () => {
    const dates: PricedLine = {
      unitPrice: 4_500,
      quantity: 3,
      tax: inclusive(500),
    };
    expect(calculateTotals({ lines: [dates], deliveryFee: 1_000 })).toEqual({
      subtotal: 13_500,
      discount: 0,
      tax: 643,
      deliveryFee: 1_000,
      grandTotal: 14_500,
    });
  });

  it('adds exclusive tax to the bill', () => {
    const line: PricedLine = {
      unitPrice: 100_000,
      quantity: 1,
      tax: exclusive(1800),
    };
    expect(calculateTotals({ lines: [line], deliveryFee: 0 })).toMatchObject({
      tax: 18_000,
      grandTotal: 118_000,
    });
  });

  it('works out tax line by line, so lines add up to the total', () => {
    const lines: PricedLine[] = [
      { unitPrice: 333, quantity: 1, tax: exclusive(500) },
      { unitPrice: 333, quantity: 1, tax: exclusive(500) },
      { unitPrice: 333, quantity: 1, tax: exclusive(500) },
    ];
    const totals = calculateTotals({ lines, deliveryFee: 0 });
    // 17 per line (16.65 rounds up), not 50 (49.95) on the sum.
    expect(totals.tax).toBe(51);
    expect(totals.grandTotal).toBe(999 + 51);
  });

  it('takes a discount off the items and taxes what is left', () => {
    const lines: PricedLine[] = [
      { unitPrice: 60_000, quantity: 1, tax: exclusive(1000) },
      { unitPrice: 40_000, quantity: 1, tax: exclusive(1000) },
    ];
    const totals = calculateTotals({
      lines,
      deliveryFee: 5_000,
      discount: 10_000,
    });
    expect(totals).toEqual({
      subtotal: 100_000,
      discount: 10_000,
      tax: 9_000,
      deliveryFee: 5_000,
      grandTotal: 100_000 - 10_000 + 9_000 + 5_000,
    });
  });

  it('shares a discount that does not divide evenly without losing a cent', () => {
    const lines: PricedLine[] = [
      { unitPrice: 100, quantity: 1 },
      { unitPrice: 100, quantity: 1 },
      { unitPrice: 100, quantity: 1 },
    ];
    const totals = calculateTotals({ lines, deliveryFee: 0, discount: 100 });
    expect(totals.grandTotal).toBe(200);
  });

  it('never lets a discount exceed the items', () => {
    expect(() =>
      calculateTotals({ lines: [rice], deliveryFee: 0, discount: 165_001 }),
    ).toThrow(DomainError);
  });

  it('refuses fractions, negatives and empty quantities', () => {
    expect(() =>
      calculateTotals({
        lines: [{ unitPrice: 10.5, quantity: 1 }],
        deliveryFee: 0,
      }),
    ).toThrow(DomainError);
    expect(() =>
      calculateTotals({
        lines: [{ unitPrice: 100, quantity: 0 }],
        deliveryFee: 0,
      }),
    ).toThrow(DomainError);
    expect(() => calculateTotals({ lines: [rice], deliveryFee: -1 })).toThrow(
      DomainError,
    );
  });

  it('gives the delivery fee alone for an empty list', () => {
    expect(calculateTotals({ lines: [], deliveryFee: 500 }).grandTotal).toBe(
      500,
    );
  });
});
