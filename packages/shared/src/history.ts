import type { Availability, MinorUnits, Money } from './types';

/**
 * Price-history calculations.
 *
 * History is reduced to one point per day: the lowest *buyable* price seen
 * that day. Out-of-stock observations are excluded, because a price you
 * can't pay isn't a real price.
 */

export interface HistoryPoint {
  /** Calendar date in the UK, YYYY-MM-DD. */
  date: string;
  price: MinorUnits;
}

export interface HistoryStats {
  count: number;
  firstDate: string;
  lastDate: string;
  /** Days between first and last point (0 when only one day). */
  spanDays: number;
  lowest: MinorUnits;
  lowestDate: string;
  highest: MinorUnits;
  highestDate: string;
  /** Mean of daily prices, rounded to the nearest penny. */
  average: MinorUnits;
  current: MinorUnits;
  /** current − first point. Negative means the price has fallen. */
  change: MinorUnits;
  /** change as a fraction of the first price, e.g. -0.12 for −12%. */
  changePct: number;
}

/** Minimum data before history is used for judgements (deal score etc.). */
export const MIN_HISTORY_SPAN_DAYS = 14;
export const MIN_HISTORY_POINTS = 7;

export interface ObservationLike {
  price: Money;
  observedAt: string;
  availability: Availability;
}

const DAY_MS = 86_400_000;

const UK_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The day it was in the UK, so a check just after midnight in summer isn't filed under the day before. */
export function toUkDate(iso: string): string | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const parts = Object.fromEntries(UK_DAY.formatToParts(t).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Collapse observations (any number of retailers) into daily lowest prices. */
export function dailyLowest(observations: readonly ObservationLike[]): HistoryPoint[] {
  const byDay = new Map<string, MinorUnits>();
  for (const o of observations) {
    if (o.availability === 'out_of_stock') continue;
    if (!Number.isSafeInteger(o.price.amount) || o.price.amount <= 0) continue;
    const day = toUkDate(o.observedAt);
    if (!day) continue;
    const prev = byDay.get(day);
    if (prev === undefined || o.price.amount < prev) byDay.set(day, o.price.amount);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, price]) => ({ date, price }));
}

/** Keep only points within the last `days` days of `now` (inclusive). */
export function filterLastDays(points: readonly HistoryPoint[], days: number, now: Date): HistoryPoint[] {
  const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
  return points.filter((p) => p.date >= cutoff);
}

/** Summary statistics, or null when there is no data at all. */
export function computeHistoryStats(points: readonly HistoryPoint[]): HistoryStats | null {
  if (points.length === 0) return null;
  const sorted = [...points].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;

  let lowest = first;
  let highest = first;
  let sum = 0;
  for (const p of sorted) {
    if (p.price < lowest.price) lowest = p;
    if (p.price > highest.price) highest = p;
    sum += p.price;
  }

  const spanDays = Math.round((Date.parse(last.date) - Date.parse(first.date)) / DAY_MS);
  const change = last.price - first.price;
  return {
    count: sorted.length,
    firstDate: first.date,
    lastDate: last.date,
    spanDays,
    lowest: lowest.price,
    lowestDate: lowest.date,
    highest: highest.price,
    highestDate: highest.date,
    average: Math.round(sum / sorted.length),
    current: last.price,
    change,
    changePct: change / first.price,
  };
}

/**
 * Price change over the last `days` days (current − first point in window).
 * Null when fewer than two points fall in the window.
 */
export function recentChange(
  points: readonly HistoryPoint[],
  days: number,
  now: Date,
): { change: MinorUnits; changePct: number } | null {
  const stats = computeHistoryStats(filterLastDays(points, days, now));
  if (!stats || stats.count < 2) return null;
  return { change: stats.change, changePct: stats.changePct };
}

/** True when there is enough history to support comparisons and scoring. */
export function hasSufficientHistory(stats: HistoryStats | null): boolean {
  return !!stats && stats.spanDays >= MIN_HISTORY_SPAN_DAYS && stats.count >= MIN_HISTORY_POINTS;
}
