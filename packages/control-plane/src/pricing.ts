// What model calls cost (docs/COST_MODEL.md §1, §2). Prices are configuration in
// one place, each with its provenance. Amounts are micro-USD per million tokens.
import type { Usage } from '@growthpilot/agent-sdk';
import type { PRICE_SOURCES, USAGE_UNITS } from '@growthpilot/contracts';

type PriceSource = (typeof PRICE_SOURCES)[number];
type Unit = (typeof USAGE_UNITS)[number];

export interface Rates {
  readonly input: bigint;
  readonly output: bigint;
  /** Writing to the 5-minute prompt cache, which is the one used. */
  readonly cacheWrite: bigint;
  readonly cacheRead: bigint;
}

export interface ModelPrice {
  readonly rates: Rates;
  /** Higher rates for prompts longer than `overTokens`. */
  readonly longPrompt?: { readonly overTokens: number; readonly rates: Rates };
  readonly source: PriceSource;
  /** When the price was read from the provider's price list. */
  readonly verifiedAt?: string;
}

export type PriceBook = Readonly<Record<string, ModelPrice>>;

/** Dollars per million tokens, as published, to micro-USD. */
const rates = (input: number, cacheWrite: number, cacheRead: number, output: number): Rates => {
  const micros = (dollars: number) => BigInt(Math.round(dollars * 1_000_000));
  return {
    input: micros(input),
    cacheWrite: micros(cacheWrite),
    cacheRead: micros(cacheRead),
    output: micros(output),
  };
};

const verified = (value: Rates, longPrompt?: ModelPrice['longPrompt']): ModelPrice => ({
  rates: value,
  ...(longPrompt ? { longPrompt } : {}),
  source: 'VERIFIED',
  verifiedAt: '2026-11-30',
});

/**
 * Claude API list prices, global routing, standard speed. VERIFIED 2026-11-30
 * from https://platform.claude.com/docs/en/about-claude/pricing. Includes models
 * a server-side refusal fallback may choose. `simulated` makes no call at all.
 */
export const PRICE_BOOK: PriceBook = {
  'claude-haiku-5-5': verified(rates(0.1, 0.125, 0.01, 0.5), {
    overTokens: 100_000,
    rates: rates(0.5, 0.625, 0.05, 2.5),
  }),
  'claude-sonnet-5-5': verified(rates(2, 2.5, 0.1, 10)),
  'claude-opus-5-5': verified(rates(4, 5, 0.2, 20)),
  'claude-fable-5-2': verified(rates(8, 10, 0.2, 40)),
  'claude-fable-5-1': verified(rates(10, 12.5, 0.25, 50)),
  'claude-opus-5': verified(rates(5, 6.25, 0.5, 25)),
  'claude-opus-4-8': verified(rates(5, 6.25, 0.5, 25)),
  'claude-sonnet-5': verified(rates(2, 2.5, 0.2, 10)),
  'claude-haiku-4-5': verified(rates(1, 1.25, 0.1, 5)),
  simulated: verified(rates(0, 0, 0, 0)),
};

export interface CostLine {
  readonly unit: Unit;
  readonly quantity: number;
  readonly pricePerMillionMicros: bigint;
  readonly costMicros: bigint;
}

export interface Cost {
  readonly lines: readonly CostLine[];
  readonly totalMicros: bigint;
  readonly source: PriceSource;
}

const MILLION = 1_000_000n;
/** Rounded up: a budget must never be exceeded by rounding. */
export const tokensCost = (quantity: number, pricePerMillion: bigint): bigint =>
  (BigInt(quantity) * pricePerMillion + MILLION - 1n) / MILLION;

const ratesFor = (price: ModelPrice, promptTokens: number): Rates =>
  price.longPrompt && promptTokens > price.longPrompt.overTokens
    ? price.longPrompt.rates
    : price.rates;

/**
 * A model without a price is charged at the highest rates known and marked as an
 * estimate, so that it can never look cheap.
 */
function priceOf(book: PriceBook, model: string): ModelPrice {
  const known = Object.hasOwn(book, model) ? book[model] : undefined;
  if (known) return known;
  const highest = (pick: (value: Rates) => bigint) =>
    Object.values(book)
      .flatMap((price) => [price.rates, price.longPrompt?.rates ?? price.rates])
      .reduce((most, value) => (pick(value) > most ? pick(value) : most), 0n);
  return {
    source: 'ESTIMATED',
    rates: {
      input: highest((value) => value.input),
      output: highest((value) => value.output),
      cacheWrite: highest((value) => value.cacheWrite),
      cacheRead: highest((value) => value.cacheRead),
    },
  };
}

export const hasPrice = (book: PriceBook, model: string): boolean => Object.hasOwn(book, model);

/** The cost of one model call. */
export function costOf(book: PriceBook, model: string, usage: Usage): Cost {
  const price = priceOf(book, model);
  const applied = ratesFor(
    price,
    usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
  );
  const line = (unit: Unit, quantity: number, pricePerMillionMicros: bigint): CostLine => ({
    unit,
    quantity,
    pricePerMillionMicros,
    costMicros: tokensCost(quantity, pricePerMillionMicros),
  });
  const lines = [
    line('input_token', usage.inputTokens, applied.input),
    line('output_token', usage.outputTokens, applied.output),
    line('cache_read_token', usage.cacheReadTokens, applied.cacheRead),
    line('cache_write_token', usage.cacheWriteTokens, applied.cacheWrite),
  ].filter(({ quantity }) => quantity > 0);
  return {
    lines,
    totalMicros: lines.reduce((total, { costMicros }) => total + costMicros, 0n),
    source: price.source,
  };
}

/** The most a call could cost: every input token written to the cache, all output used. */
export function worstCaseCost(
  book: PriceBook,
  model: string,
  { inputTokens, maxOutputTokens }: { inputTokens: number; maxOutputTokens: number },
): bigint {
  const applied = ratesFor(priceOf(book, model), inputTokens);
  const input = applied.cacheWrite > applied.input ? applied.cacheWrite : applied.input;
  return tokensCost(inputTokens, input) + tokensCost(maxOutputTokens, applied.output);
}
