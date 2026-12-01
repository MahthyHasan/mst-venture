// Both launch currencies have two decimal places.
const MINOR_PER_MAJOR = 100;

/**
 * Reads an amount typed by a person, such as "12.5", as minor units (1250).
 * Whole numbers only, with no floating-point arithmetic. Returns undefined for
 * anything that is not a plain amount.
 */
export function parseAmount(text: string): number | undefined {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return undefined;
  const [, whole = '0', fraction = ''] = match;
  return Number(whole) * MINOR_PER_MAJOR + Number(fraction.padEnd(2, '0'));
}
