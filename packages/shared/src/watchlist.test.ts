import { describe, expect, it } from 'vitest';
import {
  MAX_COMPARISON_HISTORY,
  addToWatchlist,
  isTargetReached,
  normaliseComparisonHistory,
  normaliseWatchlist,
  recordComparison,
  removeFromWatchlist,
  setAlertActive,
  setTargetPrice,
  validateTargetPriceInput,
} from './watchlist';

const now = new Date('2026-12-09T10:00:00Z');

describe('watchlist operations', () => {
  it('adds products newest-first without duplicates', () => {
    let list = addToWatchlist([], 'sony-wh-1000xm5-black', now);
    list = addToWatchlist(list, 'amd-ryzen-7-7800x3d', now);
    list = addToWatchlist(list, 'sony-wh-1000xm5-black', now);
    expect(list.map((i) => i.productId)).toEqual(['amd-ryzen-7-7800x3d', 'sony-wh-1000xm5-black']);
  });

  it('rejects invalid product ids', () => {
    expect(() => addToWatchlist([], '<script>', now)).toThrow();
  });

  it('removes products', () => {
    const list = addToWatchlist([], 'a1', now);
    expect(removeFromWatchlist(list, 'a1')).toEqual([]);
  });

  it('setting a target saves the product and activates the alert', () => {
    const list = setTargetPrice([], 'a1', 24900, now);
    expect(list[0]).toMatchObject({ productId: 'a1', targetPrice: 24900, alertActive: true });
  });

  it('editing the target resets duplicate-notification state', () => {
    let list = setTargetPrice([], 'a1', 24900, now);
    list = list.map((i) => ({ ...i, lastNotifiedAt: now.toISOString(), lastNotifiedPrice: 24500 }));
    list = setTargetPrice(list, 'a1', 22900, now);
    expect(list[0]).toMatchObject({ targetPrice: 22900, lastNotifiedAt: null, lastNotifiedPrice: null });
  });

  it('clearing the target deactivates the alert', () => {
    let list = setTargetPrice([], 'a1', 24900, now);
    list = setTargetPrice(list, 'a1', null, now);
    expect(list[0]).toMatchObject({ targetPrice: null, alertActive: false });
  });

  it('cannot activate an alert without a target', () => {
    const list = setAlertActive(addToWatchlist([], 'a1', now), 'a1', true);
    expect(list[0]!.alertActive).toBe(false);
  });

  it('rejects invalid target amounts', () => {
    expect(() => setTargetPrice([], 'a1', -100, now)).toThrow();
    expect(() => setTargetPrice([], 'a1', 12.5, now)).toThrow();
  });
});

describe('alert conditions', () => {
  it('triggers when price is at or below target', () => {
    expect(isTargetReached({ targetPrice: 25000 }, 24999)).toBe(true);
    expect(isTargetReached({ targetPrice: 25000 }, 25000)).toBe(true);
    expect(isTargetReached({ targetPrice: 25000 }, 25001)).toBe(false);
  });

  it('never triggers without a target or a known price', () => {
    expect(isTargetReached({ targetPrice: null }, 100)).toBe(false);
    expect(isTargetReached({ targetPrice: 25000 }, null)).toBe(false);
  });
});

describe('validateTargetPriceInput', () => {
  it.each([
    ['249.99', 24999],
    ['£249.99', 24999],
    ['1,299', 129900],
    [' 50 ', 5000],
  ])('accepts %j', (input, pence) => {
    expect(validateTargetPriceInput(input)).toEqual({ ok: true, value: pence });
  });

  it.each(['', 'abc', '0', '-5', '12.5', '$40', '£1,000,000'])('rejects %j with a message', (input) => {
    const r = validateTargetPriceInput(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message.length).toBeGreaterThan(0);
  });
});

describe('normaliseWatchlist (untrusted storage)', () => {
  it('drops malformed and duplicate entries', () => {
    const list = normaliseWatchlist([
      { productId: 'ok-1', addedAt: '2026-12-01T00:00:00Z', targetPrice: 1000, alertActive: true },
      { productId: 'ok-1', addedAt: '2026-12-01T00:00:00Z' },
      { productId: 'BAD ID', addedAt: '2026-12-01T00:00:00Z' },
      { productId: 'ok-2', addedAt: 'yesterday' },
      { productId: 'ok-3', addedAt: '2026-12-01T00:00:00Z', targetPrice: 'cheap', alertActive: true },
      null,
      42,
    ]);
    expect(list.map((i) => i.productId)).toEqual(['ok-1', 'ok-3']);
    expect(list[1]).toMatchObject({ targetPrice: null, alertActive: false });
  });

  it('returns an empty list for non-arrays', () => {
    expect(normaliseWatchlist({ evil: true })).toEqual([]);
    expect(normaliseWatchlist(undefined)).toEqual([]);
  });
});

describe('comparison history', () => {
  it('moves a re-viewed product to the top', () => {
    let h = recordComparison([], 'a', now);
    h = recordComparison(h, 'b', now);
    h = recordComparison(h, 'a', now);
    expect(h.map((r) => r.productId)).toEqual(['a', 'b']);
  });

  it(`keeps at most ${MAX_COMPARISON_HISTORY} records`, () => {
    let h = normaliseComparisonHistory([]);
    for (let i = 0; i < 60; i++) h = recordComparison(h, `p${i}`, now);
    expect(h).toHaveLength(MAX_COMPARISON_HISTORY);
    expect(h[0]!.productId).toBe('p59');
  });
});
