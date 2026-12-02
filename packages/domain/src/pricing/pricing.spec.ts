import { describe, expect, it } from 'vitest';
import { DomainError } from '../errors.js';
import {
  calculateOrder,
  calculateTotals,
  couponDiscount,
  divideRoundHalfUp,
  weighedTotal,
  taxOf,
  type CouponRule,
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

describe('coupon discount', () => {
  // Each row: description, rule, items, expected discount (minor units).
  it.each<[string, CouponRule, number, number]>([
    [
      '10% of Rs 1,500.00 (LKR)',
      { kind: 'percent', value: 1000 },
      150_000,
      15_000,
    ],
    [
      '10% rounds half up: 5 cents of 0.45',
      { kind: 'percent', value: 1000 },
      45,
      5,
    ],
    [
      '10% of QAR 12.34 rounds to 1.23',
      { kind: 'percent', value: 1000 },
      1234,
      123,
    ],
    ['12.5% of QAR 0.04 rounds up', { kind: 'percent', value: 1250 }, 4, 1],
    ['100% takes everything', { kind: 'percent', value: 10_000 }, 7777, 7777],
    [
      'a percentage stays under its highest discount',
      { kind: 'percent', value: 5000, maxDiscount: 20_000 },
      1_000_000,
      20_000,
    ],
    ['QAR 10 off', { kind: 'fixed', value: 1000 }, 5000, 1000],
    [
      'a fixed amount never exceeds the items',
      { kind: 'fixed', value: 99_999 },
      4000,
      4000,
    ],
    ['nothing off nothing', { kind: 'percent', value: 1000 }, 0, 0],
  ])('%s', (_name, rule, items, expected) => {
    expect(couponDiscount(rule, items)).toBe(expected);
  });

  it('flows into the totals for both currencies', () => {
    const lk = calculateTotals({
      lines: [{ unitPrice: 45_000, quantity: 2 }],
      deliveryFee: 35_000,
      discount: couponDiscount({ kind: 'percent', value: 1000 }, 90_000),
    });
    expect(lk).toMatchObject({
      subtotal: 90_000,
      discount: 9000,
      grandTotal: 116_000,
    });

    const qa = calculateTotals({
      lines: [
        {
          unitPrice: 1250,
          quantity: 2,
          tax: { rateBps: 500, mode: 'exclusive' },
        },
      ],
      deliveryFee: 500,
      discount: couponDiscount({ kind: 'fixed', value: 1000 }, 2500),
    });
    // 25.00 - 10.00 = 15.00; 5% added on top is 0.75; plus 5.00 delivery.
    expect(qa).toMatchObject({ discount: 1000, tax: 75, grandTotal: 2075 });
  });
});

describe('goods sold by weight', () => {
  it.each<[string, number, number, number, number]>([
    ['exactly the nominal weight', 30_000, 1000, 1000, 30_000],
    ['lighter: 940 g of a 1 kg unit at 300.00', 30_000, 1000, 940, 28_200],
    ['heavier: 1,060 g', 30_000, 1000, 1060, 31_800],
    ['rounds half up: 333 g at 0.05', 5, 1000, 333, 2],
    ['QAR 12.50 a kilo, 2 units weighing 2,130 g', 1250, 1000, 2130, 2663],
  ])('%s', (_name, price, unit, measured, expected) => {
    expect(weighedTotal(price, unit, measured)).toBe(expected);
  });

  it('refuses a unit with no weight', () => {
    expect(() => weighedTotal(100, 0, 100)).toThrow(DomainError);
  });

  it('uses the weighed total for the line, tax and all', () => {
    const { totals, lineTaxes } = calculateOrderWithTax();
    expect(totals).toMatchObject({
      subtotal: 28_200,
      tax: 1343,
      grandTotal: 28_200 + 500,
    });
    expect(lineTaxes).toEqual([1343]);
  });
});

function calculateOrderWithTax() {
  return calculateOrder({
    lines: [
      {
        unitPrice: 30_000,
        quantity: 1,
        lineTotal: weighedTotal(30_000, 1000, 940),
        tax: { rateBps: 500, mode: 'inclusive' },
      },
    ],
    deliveryFee: 500,
  });
}
