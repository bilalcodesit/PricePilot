import { describe, expect, it } from 'vitest';
import { formatMoney, parseGbpPrice } from './money';

const pence = (input: Parameters<typeof parseGbpPrice>[0]) => {
  const r = parseGbpPrice(input);
  return r.ok ? r.value.amount : r.error;
};

describe('parseGbpPrice', () => {
  it.each([
    ['£1,299.99', 129999],
    ['1299.99', 129999],
    ['£49', 4900],
    ['£ 49.00', 4900],
    ['GBP 12.50', 1250],
    ['£1,299.99 inc. VAT', 129999],
    ['£ 249.00', 24900], // non-breaking space as seen in retailer HTML
    ['  £12,345.67  ', 1234567],
  ])('parses %j → %i pence', (input, expected) => {
    expect(pence(input)).toBe(expected);
  });

  it('accepts numeric pound values and rounds to whole pence', () => {
    expect(pence(19.99)).toBe(1999);
    expect(pence(0.1 + 0.2)).toBe(30);
  });

  it.each([
    [null, 'empty'],
    [undefined, 'empty'],
    ['', 'empty'],
    ['   ', 'empty'],
  ])('reports missing price %j as %s', (input, error) => {
    expect(pence(input)).toBe(error);
  });

  it.each(['$49.99', '€49,99', '49.99 USD', 'EUR 10'])(
    'rejects foreign currency %j',
    (input) => {
      expect(pence(input)).toBe('unsupported_currency');
    },
  );

  it.each([
    'Price unavailable',
    '£12.5',          // ambiguous: 12.50 or a typo?
    '£12.999',        // too many decimal places
    '£1,29.99',       // invalid thousands grouping
    'NaN',
    '-5',             // negative
    '-£5.00',
    '£-5.00',
  ])('rejects badly formatted %j', (input) => {
    expect(pence(input)).toBe('invalid_format');
  });

  it('refuses to guess when a string contains multiple prices', () => {
    expect(pence('£10 - £20')).toBe('invalid_format');
    expect(pence('Was £349.99 Now £279.99')).toBe('invalid_format');
    expect(pence('£279.99 + £4.99 delivery')).toBe('invalid_format');
  });

  it('rejects implausible amounts', () => {
    expect(pence('£0.00')).toBe('out_of_range');
    expect(pence('£999,999.00')).toBe('out_of_range');
    expect(pence(Number.POSITIVE_INFINITY)).toBe('invalid_format');
  });
});

describe('formatMoney', () => {
  it('formats pence as GBP', () => {
    expect(formatMoney(129999)).toBe('£1,299.99');
    expect(formatMoney(5)).toBe('£0.05');
  });

  it('can hide pence for whole-pound amounts only', () => {
    expect(formatMoney(4900, 'GBP', { hidePenceWhenWhole: true })).toBe('£49');
    expect(formatMoney(4950, 'GBP', { hidePenceWhenWhole: true })).toBe('£49.50');
  });
});
