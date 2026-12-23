import type { DataMode, PriceSource } from './types';

export const DEFAULT_DATA_MODE: DataMode = 'demo';

/** Safely interpret a mode setting. Anything unrecognised falls back to demo. */
export function resolveDataMode(value: unknown): DataMode {
  return value === 'live' ? 'live' : DEFAULT_DATA_MODE;
}

/**
 * Which price sources are allowed to be shown in a given mode.
 * This is the rule that keeps demo data and real data apart.
 */
export function allowedSources(mode: DataMode): readonly PriceSource[] {
  return mode === 'demo' ? ['demo'] : ['live', 'user_observed', 'scraped'];
}

/** True if a price from `source` may be displayed in `mode`. */
export function isSourceAllowed(mode: DataMode, source: PriceSource): boolean {
  return allowedSources(mode).includes(source);
}
