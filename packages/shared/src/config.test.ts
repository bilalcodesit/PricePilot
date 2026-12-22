import { describe, expect, it } from 'vitest';
import { isSourceAllowed, resolveDataMode } from './config';

describe('resolveDataMode', () => {
  it('defaults to demo for anything unrecognised', () => {
    expect(resolveDataMode(undefined)).toBe('demo');
    expect(resolveDataMode('LIVE')).toBe('demo');
    expect(resolveDataMode('production')).toBe('demo');
    expect(resolveDataMode('live')).toBe('live');
  });
});

describe('isSourceAllowed — demo and real data never mix', () => {
  it('demo mode shows only demo data', () => {
    expect(isSourceAllowed('demo', 'demo')).toBe(true);
    expect(isSourceAllowed('demo', 'live')).toBe(false);
    expect(isSourceAllowed('demo', 'user_observed')).toBe(false);
    expect(isSourceAllowed('demo', 'scraped')).toBe(false);
  });

  it('live mode never shows demo data', () => {
    expect(isSourceAllowed('live', 'demo')).toBe(false);
    expect(isSourceAllowed('live', 'live')).toBe(true);
    expect(isSourceAllowed('live', 'user_observed')).toBe(true);
    expect(isSourceAllowed('live', 'scraped')).toBe(true);
  });
});
