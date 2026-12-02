import { DomainError } from '../errors.js';

/** How a price relates to tax. Rates are basis points: 1500 means 15%. */
export type TaxMode = 'inclusive' | 'exclusive';

export interface TaxRule {
  /** In basis points, from 0 to 10000. */
  rateBps: number;
  mode: TaxMode;
}

export interface PricedLine {
  /** Price of one unit, in minor units. */
  unitPrice: number;
  quantity: number;
  /**
   * What the line costs when it is not unit price times quantity, such as goods
   * sold by weight and charged for what was weighed.
   */
  lineTotal?: number;
  /** Tax rule of the product, if it is taxed. */
  tax?: TaxRule;
}

export interface Totals {
  /** Sum of the line prices as listed (inclusive prices contain their tax). */
  subtotal: number;
  /** Taken off the items, in minor units. */
  discount: number;
  /** Tax contained in, or added to, the items. */
  tax: number;
  deliveryFee: number;
  /** What the customer pays. */
  grandTotal: number;
}

const BPS = 10_000;

const wholeNumber = (value: number, what: string) => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DomainError(
      'INVALID',
      `${what} must be a whole number of at least 0.`,
    );
  }
};

/**
 * Divides and rounds half up, with integers only. This is the one rounding
 * rule for money: every tax figure goes through it.
 */
export function divideRoundHalfUp(numerator: number, denominator: number) {
  if (!Number.isSafeInteger(numerator) || numerator < 0) {
    throw new DomainError(
      'INVALID',
      'Money must be a whole number of at least 0.',
    );
  }
  if (!Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new DomainError('INVALID', 'Cannot divide by this amount.');
  }
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/**
 * The tax of an amount. Inclusive amounts already contain it, so it is taken
 * out; exclusive amounts have it added on top.
 */
export function taxOf(amount: number, rule: TaxRule): number {
  if (
    !Number.isSafeInteger(rule.rateBps) ||
    rule.rateBps < 0 ||
    rule.rateBps > BPS
  ) {
    throw new DomainError('INVALID', 'A tax rate must be from 0% to 100%.');
  }
  if (rule.mode === 'inclusive') {
    return divideRoundHalfUp(amount * rule.rateBps, BPS + rule.rateBps);
  }
  return divideRoundHalfUp(amount * rule.rateBps, BPS);
}

/**
 * The one calculation of what an order costs. Tax is worked out line by line
 * and then added up, so the lines always add up to the total. The discount is
 * taken off the items and can never exceed them; tax is on the discounted
 * amount, shared between lines in proportion to their price.
 */
export function calculateTotals(input: {
  lines: readonly PricedLine[];
  deliveryFee: number;
  discount?: number;
}): Totals {
  return calculateOrder(input).totals;
}

/** Like `calculateTotals`, and also gives the tax in each line, in order. */
export function calculateOrder(input: {
  lines: readonly PricedLine[];
  deliveryFee: number;
  discount?: number;
}): { totals: Totals; lineTaxes: number[] } {
  wholeNumber(input.deliveryFee, 'The delivery fee');
  const discount = input.discount ?? 0;
  wholeNumber(discount, 'The discount');

  const listed = input.lines.map((line) => {
    wholeNumber(line.unitPrice, 'A price');
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) {
      throw new DomainError('INVALID', 'A quantity must be at least 1.');
    }
    if (line.lineTotal !== undefined)
      wholeNumber(line.lineTotal, 'A line total');
    return {
      ...line,
      total: line.lineTotal ?? line.unitPrice * line.quantity,
    };
  });
  const subtotal = listed.reduce((sum, line) => sum + line.total, 0);
  if (discount > subtotal) {
    throw new DomainError(
      'INVALID',
      'A discount cannot be more than the items.',
    );
  }

  // Share the discount between lines; the last line takes what is left so the
  // shares always add up to the whole discount.
  let shared = 0;
  let tax = 0;
  let addedTax = 0;
  const lineTaxes: number[] = [];
  listed.forEach((line, index) => {
    const share =
      index === listed.length - 1
        ? discount - shared
        : subtotal === 0
          ? 0
          : divideRoundHalfUp(discount * line.total, subtotal);
    shared += share;
    if (!line.tax) {
      lineTaxes.push(0);
      return;
    }
    const lineTax = taxOf(Math.max(line.total - share, 0), line.tax);
    lineTaxes.push(lineTax);
    tax += lineTax;
    // Exclusive tax is added to the bill; inclusive tax is only reported.
    if (line.tax.mode === 'exclusive') addedTax += lineTax;
  });

  return {
    totals: {
      subtotal,
      discount,
      tax,
      deliveryFee: input.deliveryFee,
      grandTotal: subtotal - discount + addedTax + input.deliveryFee,
    },
    lineTaxes,
  };
}

/** The part of a coupon that decides what it takes off. */
export interface CouponRule {
  kind: 'percent' | 'fixed';
  /** Basis points for a percentage, minor units for a fixed amount. */
  value: number;
  maxDiscount?: number | null;
}

/**
 * What a coupon takes off the items. A percentage is rounded half up and kept
 * under the code's highest discount; no coupon takes off more than the items.
 */
export function couponDiscount(rule: CouponRule, subtotal: number): number {
  const raw =
    rule.kind === 'percent'
      ? divideRoundHalfUp(subtotal * rule.value, BPS)
      : rule.value;
  const capped = rule.maxDiscount ? Math.min(raw, rule.maxDiscount) : raw;
  return Math.min(capped, subtotal);
}

/**
 * What goods sold by weight cost for the weight measured, rounded half up.
 * `unitPrice` is the price of one unit, which nominally weighs `unitGrams`.
 */
export function weighedTotal(
  unitPrice: number,
  unitGrams: number,
  measuredGrams: number,
): number {
  if (!Number.isSafeInteger(unitGrams) || unitGrams < 1) {
    throw new DomainError(
      'INVALID',
      'The unit weight must be at least 1 gram.',
    );
  }
  return divideRoundHalfUp(unitPrice * measuredGrams, unitGrams);
}
