import type { CurrencyCode, MinorUnits, Money } from './types';

/**
 * Money utilities.
 *
 * Why pence (integers)? Floating-point numbers can't represent most decimal
 * fractions exactly (0.1 + 0.2 !== 0.3). Storing integer pence keeps totals,
 * averages and comparisons exact.
 */

export type PriceParseError =
  | 'empty'
  | 'unsupported_currency'
  | 'invalid_format'
  | 'out_of_range';

export type PriceParseResult =
  | { ok: true; value: Money }
  | { ok: false; error: PriceParseError };

/** Prices outside this range are treated as extraction mistakes. */
export const MIN_PLAUSIBLE_PRICE: MinorUnits = 1; // 1p
export const MAX_PLAUSIBLE_PRICE: MinorUnits = 50_000_00; // £50,000

const FOREIGN_CURRENCY = /(\$|€|¥|₹|\bUSD\b|\bEUR\b|\bJPY\b|\bAUD\b|\bCAD\b)/i;

/**
 * Parse a single UK price string into pence.
 *
 * Accepts: "£1,299.99", "1299.99", "£ 49", "GBP 12.50", "£1,299.99 inc. VAT".
 * Rejects: other currencies, ranges ("£10 - £20"), multiple prices, garbage.
 *
 * This is deliberately strict: if a string is ambiguous we return an error
 * rather than guess, because showing a wrong price is worse than none.
 */
export function parseGbpPrice(input: string | number | null | undefined): PriceParseResult {
  if (input === null || input === undefined) return { ok: false, error: 'empty' };

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { ok: false, error: 'invalid_format' };
    return fromPounds(input);
  }

  // Normalise whitespace (incl. non-breaking spaces common in retailer HTML).
  const text = input.replace(/[\s  ]+/g, ' ').trim();
  if (text === '') return { ok: false, error: 'empty' };
  if (FOREIGN_CURRENCY.test(text)) return { ok: false, error: 'unsupported_currency' };
  // Negative amounts ("-£5", "£-5", "- 5") are never valid prices.
  if (/-\s*£?\s*\d/.test(text)) return { ok: false, error: 'invalid_format' };

  // Find every number-looking token. More than one means ambiguity
  // (e.g. "£10 - £20" or "was £50 now £40") — refuse to guess.
  const tokens = text.match(/\d[\d,]*(?:\.\d+)?/g);
  if (!tokens || tokens.length === 0) return { ok: false, error: 'invalid_format' };
  if (tokens.length > 1) return { ok: false, error: 'invalid_format' };

  const token = tokens[0]!;
  // Commas must be valid thousands separators: 1,299 or 12,345,678.
  if (token.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(token)) {
    return { ok: false, error: 'invalid_format' };
  }
  const [whole, fraction] = token.replace(/,/g, '').split('.');
  if (fraction !== undefined && fraction.length !== 2) {
    return { ok: false, error: 'invalid_format' };
  }
  const pence = Number(whole) * 100 + (fraction ? Number(fraction) : 0);
  return validateRange(pence);
}

function fromPounds(pounds: number): PriceParseResult {
  return validateRange(Math.round(pounds * 100));
}

function validateRange(pence: number): PriceParseResult {
  if (!Number.isSafeInteger(pence)) return { ok: false, error: 'invalid_format' };
  if (pence < MIN_PLAUSIBLE_PRICE || pence > MAX_PLAUSIBLE_PRICE) {
    return { ok: false, error: 'out_of_range' };
  }
  return { ok: true, value: { amount: pence, currency: 'GBP' } };
}

const formatters = new Map<string, Intl.NumberFormat>();

/** Format pence as a localised currency string, e.g. 129999 → "£1,299.99". */
export function formatMoney(
  amount: MinorUnits,
  currency: CurrencyCode = 'GBP',
  opts: { hidePenceWhenWhole?: boolean } = {},
): string {
  const whole = amount % 100 === 0;
  const key = `${currency}:${opts.hidePenceWhenWhole && whole ? 0 : 2}`;
  let f = formatters.get(key);
  if (!f) {
    const digits = opts.hidePenceWhenWhole && whole ? 0 : 2;
    f = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formatters.set(key, f);
  }
  return f.format(amount / 100);
}
