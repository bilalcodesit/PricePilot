import { describe, expect, it } from 'vitest';
import { getProduct, listBrowsableProducts } from './productSource';
import { normaliseNotificationPrefs } from './preferences';
import { recentChange } from './history';
import { createMemoryStore } from './storage';

describe('getProduct', () => {
  it('serves demo products in demo mode', () => {
    const r = getProduct('amd-ryzen-7-7800x3d', 'demo');
    expect(r.status).toBe('ok');
  });

  it('never falls back to demo data in live mode', () => {
    expect(getProduct('amd-ryzen-7-7800x3d', 'live')).toEqual({ status: 'live_unavailable' });
    expect(listBrowsableProducts('live')).toEqual([]);
  });

  it('rejects malformed ids and unknown products', () => {
    expect(getProduct('../../etc/passwd', 'demo').status).toBe('not_found');
    expect(getProduct('no-such-product', 'demo').status).toBe('not_found');
  });
});

describe('normaliseNotificationPrefs', () => {
  it('applies defaults and ignores bad values', () => {
    expect(normaliseNotificationPrefs(undefined)).toEqual({ browser: true, email: false });
    expect(normaliseNotificationPrefs({ browser: 'yes', email: true })).toEqual({ browser: true, email: true });
  });
});

describe('recentChange', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  it('reports change over the window', () => {
    const pts = [
      { date: '2026-10-01', price: 50000 },
      { date: '2026-11-20', price: 30000 },
      { date: '2026-12-09', price: 27000 },
    ];
    expect(recentChange(pts, 30, now)).toEqual({ change: -3000, changePct: -0.1 });
  });
  it('is null with fewer than two points in the window', () => {
    expect(recentChange([{ date: '2026-12-09', price: 1 }], 30, now)).toBeNull();
  });
});

describe('createMemoryStore', () => {
  it('notifies subscribers on change and supports unsubscribe', async () => {
    const store = createMemoryStore();
    const seen: unknown[] = [];
    const off = store.subscribe('k', (v) => seen.push(v));
    await store.set('k', 1);
    off();
    await store.set('k', 2);
    expect(seen).toEqual([1]);
    expect(await store.get('k')).toBe(2);
  });
});
