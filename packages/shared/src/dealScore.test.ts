import { describe, expect, it } from 'vitest';
import { calculateDealScore, classify, type DealScoreInput } from './dealScore';
import type { HistoryStats } from './history';

const history = (over: Partial<HistoryStats> = {}): HistoryStats => ({
  count: 90,
  firstDate: '2026-09-10',
  lastDate: '2026-12-08',
  spanDays: 89,
  lowest: 25000,
  lowestDate: '2026-10-01',
  highest: 35000,
  highestDate: '2026-09-15',
  average: 30000,
  current: 30000,
  change: 0,
  changePct: 0,
  ...over,
});

const input = (over: Partial<DealScoreInput> = {}): DealScoreInput => ({
  current: 25000,
  availability: 'in_stock',
  history: history(),
  alternatives: [
    { amount: 27000, retailerName: 'Currys' },
    { amount: 28000, retailerName: 'Argos' },
  ],
  completeness: 1,
  ...over,
});

describe('calculateDealScore', () => {
  it('scores a record-low price that beats every retailer as excellent, with high confidence', () => {
    const s = calculateDealScore(input());
    expect(s.score).toBe(100);
    expect(s.classification).toBe('excellent');
    expect(s.confidence).toBe('high');
    expect(s.reasons.some((r) => r.tone === 'positive' && r.text.includes('lowest price'))).toBe(true);
  });

  it('scores a record-high price that is the most expensive option as poor', () => {
    const s = calculateDealScore(input({ current: 36000 }));
    expect(s.score).toBeLessThan(30);
    expect(s.classification).toBe('poor');
    expect(s.reasons.some((r) => r.tone === 'negative')).toBe(true);
  });

  it('scores a middling price as fair', () => {
    const s = calculateDealScore(input({ current: 30000, alternatives: [{ amount: 29000, retailerName: 'Currys' }, { amount: 31000, retailerName: 'Argos' }] }));
    expect(s.classification).toBe('fair');
  });

  it('caps out-of-stock products at 40 — a price you cannot pay is not a deal', () => {
    const s = calculateDealScore(input({ availability: 'out_of_stock' }));
    expect(s.score).toBeLessThanOrEqual(40);
    expect(s.reasons).toContainEqual({ tone: 'negative', text: 'Currently out of stock' });
  });

  it('refuses to score without a confirmed price', () => {
    const s = calculateDealScore(input({ current: null }));
    expect(s.score).toBeNull();
    expect(s.classification).toBe('insufficient_data');
  });

  it('refuses to score with no history and no alternatives', () => {
    const s = calculateDealScore(input({ history: null, alternatives: [] }));
    expect(s.score).toBeNull();
    expect(s.label).toBe('Not enough data');
  });

  it('pulls scores towards 50 when data is thin (no extreme scores from little data)', () => {
    const thin = calculateDealScore(
      input({
        history: history({ count: 4, spanDays: 3 }),
        alternatives: [],
        completeness: 0.4,
      }),
    );
    expect(thin.confidence).toBe('low');
    expect(thin.score!).toBeLessThan(85);
    expect(thin.score!).toBeGreaterThan(50);
    expect(thin.reasons.some((r) => r.text.includes('started recently'))).toBe(true);
  });

  it('compares history using the item price (history excludes delivery)', () => {
    // £250 item + £5 delivery: item price equals the record low, so history must say so.
    const s = calculateDealScore(input({ current: 25500, historyCurrent: 25000 }));
    expect(s.reasons.some((r) => r.text.startsWith('Matches the lowest price'))).toBe(true);
  });

  it('says "above" (not "at") when the price exceeds the recorded high', () => {
    const s = calculateDealScore(input({ current: 36000 }));
    expect(s.reasons.some((r) => r.text.startsWith('Above the highest'))).toBe(true);
  });

  it('cannot rate a deal "excellent" without sufficient history', () => {
    const s = calculateDealScore(input({ history: history({ count: 5, spanDays: 4 }) }));
    expect(s.score).toBeLessThanOrEqual(79);
    expect(s.classification).not.toBe('excellent');
  });

  it('never reports high confidence without sufficient history', () => {
    const s = calculateDealScore(input({ history: history({ count: 5, spanDays: 4 }) }));
    expect(s.confidence).toBe('medium');
  });

  it('penalises being more expensive than a verified alternative', () => {
    const cheaper = calculateDealScore(input({ current: 27000 }));
    const pricier = calculateDealScore(input({ current: 27000, alternatives: [{ amount: 24000, retailerName: 'Scan' }] }));
    expect(pricier.score!).toBeLessThan(cheaper.score!);
    expect(pricier.reasons.some((r) => r.text.includes('more than Scan'))).toBe(true);
  });

  it('always returns a score within 0–100 and reasons for it', () => {
    for (const current of [1, 10000, 25000, 30000, 99999999]) {
      const s = calculateDealScore(input({ current }));
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(100);
      expect(s.reasons.length).toBeGreaterThan(0);
    }
  });
});

describe('classify', () => {
  it.each([
    [100, 'excellent'],
    [80, 'excellent'],
    [79, 'good'],
    [65, 'good'],
    [64, 'fair'],
    [45, 'fair'],
    [44, 'below_average'],
    [30, 'below_average'],
    [29, 'poor'],
    [0, 'poor'],
  ])('%i → %s', (score, expected) => {
    expect(classify(score)).toBe(expected);
  });
});
