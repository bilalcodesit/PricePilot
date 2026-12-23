import { describe, expect, it } from 'vitest';
import {
  computeHistoryStats,
  dailyLowest,
  filterLastDays,
  hasSufficientHistory,
  type HistoryPoint,
  type ObservationLike,
} from './history';

const obs = (observedAt: string, pounds: number, availability: ObservationLike['availability'] = 'in_stock'): ObservationLike => ({
  observedAt,
  price: { amount: Math.round(pounds * 100), currency: 'GBP' },
  availability,
});

describe('dailyLowest', () => {
  it('keeps the lowest price per day across retailers, sorted by date', () => {
    const points = dailyLowest([
      obs('2026-12-02T10:00:00Z', 300),
      obs('2026-12-01T10:00:00Z', 310),
      obs('2026-12-01T15:00:00Z', 299), // second retailer, same day, cheaper
      obs('2026-12-02T18:00:00Z', 305),
    ]);
    expect(points).toEqual([
      { date: '2026-12-01', price: 29900 },
      { date: '2026-12-02', price: 30000 },
    ]);
  });

  it('ignores out-of-stock observations, invalid prices and bad timestamps', () => {
    const points = dailyLowest([
      obs('2026-12-01T10:00:00Z', 100, 'out_of_stock'),
      obs('2026-12-01T10:00:00Z', 250),
      obs('not-a-date', 1),
      { observedAt: '2026-12-01T11:00:00Z', price: { amount: -5, currency: 'GBP' }, availability: 'in_stock' },
    ]);
    expect(points).toEqual([{ date: '2026-12-01', price: 25000 }]);
  });

  it('returns nothing for no data', () => {
    expect(dailyLowest([])).toEqual([]);
  });
});

describe('computeHistoryStats', () => {
  const points: HistoryPoint[] = [
    { date: '2026-11-01', price: 30000 },
    { date: '2026-11-08', price: 27000 },
    { date: '2026-11-15', price: 33000 },
    { date: '2026-11-22', price: 28500 },
  ];

  it('computes lowest, highest, average, current and movement', () => {
    const s = computeHistoryStats(points)!;
    expect(s.lowest).toBe(27000);
    expect(s.lowestDate).toBe('2026-11-08');
    expect(s.highest).toBe(33000);
    expect(s.highestDate).toBe('2026-11-15');
    expect(s.average).toBe(29625);
    expect(s.current).toBe(28500);
    expect(s.change).toBe(-1500);
    expect(s.changePct).toBeCloseTo(-0.05);
    expect(s.spanDays).toBe(21);
    expect(s.count).toBe(4);
  });

  it('handles unsorted input', () => {
    expect(computeHistoryStats([...points].reverse())!.current).toBe(28500);
  });

  it('handles a single point', () => {
    const s = computeHistoryStats([{ date: '2026-12-01', price: 5000 }])!;
    expect(s).toMatchObject({ lowest: 5000, highest: 5000, average: 5000, change: 0, spanDays: 0 });
  });

  it('returns null with no data — never invents history', () => {
    expect(computeHistoryStats([])).toBeNull();
  });

  it('rounds the average to whole pence', () => {
    const s = computeHistoryStats([
      { date: '2026-12-01', price: 100 },
      { date: '2026-12-02', price: 101 },
      { date: '2026-12-03', price: 101 },
    ])!;
    expect(Number.isInteger(s.average)).toBe(true);
    expect(s.average).toBe(101);
  });
});

describe('hasSufficientHistory', () => {
  const series = (days: number): HistoryPoint[] =>
    Array.from({ length: days }, (_, i) => ({
      date: new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10),
      price: 10000,
    }));

  it('needs at least 14 days span and 7 points', () => {
    expect(hasSufficientHistory(computeHistoryStats(series(5)))).toBe(false);
    expect(hasSufficientHistory(computeHistoryStats(series(14)))).toBe(false); // span 13
    expect(hasSufficientHistory(computeHistoryStats(series(15)))).toBe(true);
    expect(hasSufficientHistory(null)).toBe(false);
  });
});

describe('filterLastDays', () => {
  it('keeps points within the window', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    const pts = [
      { date: '2026-11-01', price: 1 },
      { date: '2026-11-09', price: 2 },
      { date: '2026-12-09', price: 3 },
    ];
    expect(filterLastDays(pts, 30, now).map((p) => p.price)).toEqual([2, 3]);
  });
});

it('files a price under the UK day, in summer and winter', () => {
  const on = (observedAt: string) => dailyLowest([{ price: { amount: 100, currency: 'GBP' }, observedAt, availability: 'in_stock' }])[0]!.date;
  expect(on('2026-07-01T23:30:00.000Z')).toBe('2026-07-02');
  expect(on('2026-12-01T23:30:00.000Z')).toBe('2026-12-01');
});
