/**
 * Exact money arithmetic in integer micro-units (1 USD = 1_000_000 micros).
 * Floating point is never used for amounts (docs/ARCHITECTURE.md §6.4).
 */
export const MICROS_PER_UNIT = 1_000_000n;
const MICRO_DIGITS = 6;

export interface Money {
  readonly micros: bigint;
  /** ISO 4217 alphabetic code, e.g. "USD". */
  readonly currency: string;
}

const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const DECIMAL_PATTERN = /^(-)?(\d+)(?:\.(\d{1,6}))?$/;

export function money(micros: bigint, currency: string): Money {
  if (!CURRENCY_PATTERN.test(currency)) {
    throw new TypeError(`Invalid ISO 4217 currency code: ${currency}`);
  }
  return Object.freeze({ micros, currency });
}

/** Parses a decimal string such as "12.50". More than six decimal places is rejected, never rounded. */
export function moneyFromDecimal(value: string, currency: string): Money {
  const match = DECIMAL_PATTERN.exec(value);
  if (!match) {
    throw new TypeError(`Invalid decimal amount: ${value}`);
  }
  const [, sign, whole = '0', fraction = ''] = match;
  const micros = BigInt(whole) * MICROS_PER_UNIT + BigInt(fraction.padEnd(MICRO_DIGITS, '0'));
  return money(sign ? -micros : micros, currency);
}

export function moneyToDecimal({ micros }: Money): string {
  const negative = micros < 0n;
  const absolute = negative ? -micros : micros;
  const whole = absolute / MICROS_PER_UNIT;
  const fraction = (absolute % MICROS_PER_UNIT)
    .toString()
    .padStart(MICRO_DIGITS, '0')
    .replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${fraction ? `.${fraction}` : ''}`;
}

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new TypeError(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export function addMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.micros + b.micros, a.currency);
}

export function subtractMoney(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.micros - b.micros, a.currency);
}

export function compareMoney(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  if (a.micros === b.micros) return 0;
  return a.micros < b.micros ? -1 : 1;
}

/**
 * Cost of `quantity` units priced per million units (how LLM tokens are priced).
 * Rounds up to the next micro so budgets are never under-counted.
 */
export function costPerMillion(quantity: number, pricePerMillionMicros: bigint): bigint {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RangeError(`Quantity must be a non-negative safe integer: ${String(quantity)}`);
  }
  if (pricePerMillionMicros < 0n) {
    throw new RangeError('Price must not be negative');
  }
  const total = BigInt(quantity) * pricePerMillionMicros;
  return (total + 999_999n) / 1_000_000n;
}
