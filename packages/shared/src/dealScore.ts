import { formatMoney } from './money';
import type { HistoryStats } from './history';
import { hasSufficientHistory } from './history';
import type { Availability, MinorUnits } from './types';

/**
 * Deal Score (0–100) — an explainable judgement of how good a price is
 * *right now*, based only on data we have actually recorded.
 *
 * It deliberately does NOT use the retailer's "was" price or claimed
 * discount, and it is NOT a prediction of future prices.
 *
 * Components (weights):
 *   history      45  where the price sits within its recorded range
 *   market       40  how it compares with other retailers' verified offers
 *   availability 15  whether it can actually be bought
 *
 * The raw score is pulled towards 50 when data confidence is lower, so thin
 * data can never produce an extreme score.
 */

export type DealClassification = 'excellent' | 'good' | 'fair' | 'below_average' | 'poor' | 'insufficient_data';
export type Confidence = 'high' | 'medium' | 'low';

export interface DealReason {
  tone: 'positive' | 'negative' | 'neutral';
  text: string;
}

export interface DealScore {
  score: number | null;
  classification: DealClassification;
  label: string;
  confidence: Confidence;
  reasons: DealReason[];
}

export interface DealAlternative {
  amount: MinorUnits;
  retailerName: string;
}

export interface DealScoreInput {
  /** The price being judged (total incl. delivery when known). Used for the market comparison. */
  current: MinorUnits | null;
  /**
   * The item price excluding delivery, compared against history (which is
   * recorded excluding delivery), so like is compared with like.
   * Defaults to `current`.
   */
  historyCurrent?: MinorUnits | null;
  availability: Availability;
  history: HistoryStats | null;
  /** Other *buyable* offers for the exact same product. */
  alternatives: readonly DealAlternative[];
  /** 0–1: how complete the product/offer data is. */
  completeness: number;
}

export const WEIGHTS = { history: 45, market: 40, availability: 15 } as const;
/** Being this much more expensive than the cheapest alternative scores 0 on market. */
export const MARKET_ZERO_AT = 0.1;
const CONFIDENCE_FACTOR: Record<Confidence, number> = { high: 1, medium: 0.85, low: 0.65 };
const OUT_OF_STOCK_CAP = 40;
/** Highest score possible without sufficient price history (top of "Good"). */
export const THIN_HISTORY_CAP = 79;

const LABELS: Record<DealClassification, string> = {
  excellent: 'Excellent deal',
  good: 'Good deal',
  fair: 'Fair price',
  below_average: 'Below average',
  poor: 'Poor deal',
  insufficient_data: 'Not enough data',
};

export function classify(score: number): Exclude<DealClassification, 'insufficient_data'> {
  if (score >= 80) return 'excellent';
  if (score >= 65) return 'good';
  if (score >= 45) return 'fair';
  if (score >= 30) return 'below_average';
  return 'poor';
}

const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;
const gbp = (p: MinorUnits) => formatMoney(p);
const formatDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const AVAILABILITY: Record<Availability, { value: number; reason: DealReason }> = {
  in_stock: { value: 1, reason: { tone: 'positive', text: 'In stock' } },
  limited_stock: { value: 0.8, reason: { tone: 'neutral', text: 'Limited stock' } },
  preorder: { value: 0.5, reason: { tone: 'neutral', text: 'Available to pre-order only' } },
  unknown: { value: 0.5, reason: { tone: 'neutral', text: 'Stock status unknown' } },
  out_of_stock: { value: 0, reason: { tone: 'negative', text: 'Currently out of stock' } },
};

export function calculateDealScore(input: DealScoreInput): DealScore {
  const reasons: DealReason[] = [];

  if (input.current === null || input.current <= 0) {
    return {
      score: null,
      classification: 'insufficient_data',
      label: LABELS.insufficient_data,
      confidence: 'low',
      reasons: [{ tone: 'neutral', text: "We couldn't confirm the current price, so we can't score this deal." }],
    };
  }
  const cur = input.current;
  let weighted = 0;
  let totalWeight = 0;
  let confidencePoints = 0;

  // ── History ───────────────────────────────────────────────────────────
  const h = input.history;
  const sufficient = hasSufficientHistory(h);
  const hc = input.historyCurrent ?? cur;
  if (h && h.count >= 2 && h.highest > 0 && hc > 0) {
    const weight = sufficient ? WEIGHTS.history : WEIGHTS.history / 2;
    let value: number;
    if (hc <= h.lowest) value = 1;
    else if (hc >= h.highest) value = 0;
    else value = (h.highest - hc) / (h.highest - h.lowest);
    weighted += weight * value;
    totalWeight += weight;
    confidencePoints += sufficient ? 2 : 1;

    if (hc < h.lowest) {
      reasons.push({ tone: 'positive', text: `Below the lowest price we've recorded since ${formatDate(h.firstDate)} (${gbp(h.lowest)})` });
    } else if (hc === h.lowest) {
      reasons.push({ tone: 'positive', text: `Matches the lowest price we've recorded since ${formatDate(h.firstDate)}` });
    } else if (hc > h.highest) {
      reasons.push({ tone: 'negative', text: `Above the highest best price we've recorded (${gbp(h.highest)})` });
    } else if (hc === h.highest && h.highest > h.lowest) {
      reasons.push({ tone: 'negative', text: `At the highest best price we've recorded (${gbp(h.highest)})` });
    } else {
      const vsAvg = (hc - h.average) / h.average;
      if (Math.abs(vsAvg) < 0.02) {
        reasons.push({ tone: 'neutral', text: `In line with the average best price we've recorded (${gbp(h.average)})` });
      } else if (vsAvg < 0) {
        reasons.push({ tone: 'positive', text: `${pct(vsAvg)} below the average best price we've recorded (${gbp(h.average)})` });
      } else {
        reasons.push({ tone: 'negative', text: `${pct(vsAvg)} above the average best price we've recorded (${gbp(h.average)})` });
      }
    }
    if (!sufficient) {
      reasons.push({ tone: 'neutral', text: 'Price tracking started recently, so history carries less weight' });
    }
  } else {
    reasons.push({ tone: 'neutral', text: 'No price history recorded yet' });
  }

  // ── Market comparison ─────────────────────────────────────────────────
  const alts = input.alternatives.filter((a) => a.amount > 0);
  if (alts.length > 0) {
    const cheapest = alts.reduce((m, a) => (a.amount < m.amount ? a : m));
    let value: number;
    if (cur < cheapest.amount) {
      value = 1;
      reasons.push({
        tone: 'positive',
        text: `Cheapest of ${alts.length + 1} retailers compared — ${gbp(cheapest.amount - cur)} less than ${cheapest.retailerName}`,
      });
    } else if (cur === cheapest.amount) {
      value = 1;
      reasons.push({ tone: 'positive', text: `Matches the lowest price from ${alts.length + 1} retailers compared` });
    } else {
      const over = (cur - cheapest.amount) / cheapest.amount;
      value = Math.max(0, 1 - over / MARKET_ZERO_AT);
      reasons.push({
        tone: 'negative',
        text: `${gbp(cur - cheapest.amount)} more than ${cheapest.retailerName} (${gbp(cheapest.amount)})`,
      });
    }
    weighted += WEIGHTS.market * value;
    totalWeight += WEIGHTS.market;
    confidencePoints += alts.length >= 2 ? 2 : 1;
  } else {
    reasons.push({ tone: 'neutral', text: 'No other verified retailer offers to compare against' });
  }

  // Without either price signal, there is nothing meaningful to score.
  if (totalWeight === 0) {
    return {
      score: null,
      classification: 'insufficient_data',
      label: LABELS.insufficient_data,
      confidence: 'low',
      reasons,
    };
  }

  // ── Availability ──────────────────────────────────────────────────────
  const av = AVAILABILITY[input.availability];
  weighted += WEIGHTS.availability * av.value;
  totalWeight += WEIGHTS.availability;
  reasons.push(av.reason);

  // ── Confidence ────────────────────────────────────────────────────────
  if (input.completeness >= 0.75) confidencePoints += 1;
  let confidence: Confidence = confidencePoints >= 4 ? 'high' : confidencePoints >= 2 ? 'medium' : 'low';
  // Confidence is never "high" without enough price history behind it.
  if (!sufficient && confidence === 'high') confidence = 'medium';

  const raw = (weighted / totalWeight) * 100;
  let score = Math.round(50 + (raw - 50) * CONFIDENCE_FACTOR[confidence]);
  if (input.availability === 'out_of_stock') score = Math.min(score, OUT_OF_STOCK_CAP);
  // "Excellent" requires evidence: without enough history, cap below it.
  if (!sufficient) score = Math.min(score, THIN_HISTORY_CAP);
  score = Math.max(0, Math.min(100, score));

  const classification = classify(score);
  return { score, classification, label: LABELS[classification], confidence, reasons };
}
