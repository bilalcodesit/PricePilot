import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { DetectedProduct, WatchlistItem } from '@pricepilot/shared';
import { MESSAGES, createSupabaseRemote, type Remote } from './remote';
import { createTestServer, createTestStorage, json, session } from './testServer';

const item = (productId: string, extra: Partial<WatchlistItem> = {}): WatchlistItem => ({
  productId,
  addedAt: '2026-12-01T10:00:00.000Z',
  targetPrice: null,
  alertActive: false,
  lastNotifiedAt: '2026-12-02T10:00:00.000Z',
  lastNotifiedPrice: 123,
  detected: null,
  ...extra,
});
const detected: DetectedProduct = {
  retailer: 'currys',
  url: 'https://www.currys.co.uk/products/thing-10239123.html',
  title: 'A thing',
  brand: 'Brand',
  identifiers: { retailerSku: '10239123' },
  price: { amount: 19900, currency: 'GBP' },
  availability: 'in_stock',
  confidence: 'high',
  source: 'user_observed',
  observedAt: '2026-12-01T09:00:00.000Z',
};

let server: ReturnType<typeof createTestServer>;
let saved: Map<string, string>;
function remoteFor(user: string): Remote {
  const s = createTestStorage({ k: JSON.stringify(session('ann')) });
  saved = s.data;
  const client = createClient('https://test.supabase.co', 'sb_publishable_test', {
    auth: { storage: s.storage, storageKey: 'k', flowType: 'pkce', detectSessionInUrl: false },
    db: { retry: false },
    global: { fetch: server.fetch },
  });
  return createSupabaseRemote(client, user);
}
beforeEach(() => void (server = createTestServer()));
afterEach(() => vi.restoreAllMocks());

const WATCHLIST = '/rest/v1/watchlist_items';
const HISTORY = '/rest/v1/comparison_history';
const PREFS = '/rest/v1/notification_preferences';

describe('requests', () => {
  it('reads the watchlist and checks what comes back', async () => {
    server.on(`GET ${WATCHLIST}`, json([
      { product_id: 'currys-10239123', added_at: '2026-12-01T10:00:00+00:00', target_price: 15000, alert_active: true, last_notified_at: null, last_notified_price: null, detected },
      { product_id: 'NOT VALID', added_at: '2026-12-01T10:00:00+00:00' },
      { product_id: 'sample', added_at: '2026-12-01T10:00:00+00:00', target_price: null, alert_active: false, last_notified_at: '2026-12-02T00:00:00+00:00', last_notified_price: 5, detected: { junk: 1 } },
    ]));
    const list = await remoteFor('ann').loadWatchlist();
    expect(list).toEqual([
      item('currys-10239123', { targetPrice: 15000, alertActive: true, lastNotifiedAt: null, lastNotifiedPrice: null, detected }),
      item('sample', { lastNotifiedAt: '2026-12-02T00:00:00.000Z', lastNotifiedPrice: 5 }),
    ]);
    const [request] = server.to(WATCHLIST);
    expect(request!.query).toEqual({
      select: 'product_id,added_at,target_price,alert_active,last_notified_at,last_notified_price,detected',
      user_id: 'eq.ann',
      order: 'added_at.desc',
      limit: '100',
    });
    expect(request!.headers.get('authorization')).toBe('Bearer token-ann');
    expect(request!.headers.get('apikey')).toBe('sb_publishable_test');
  });

  it('adds products with only the columns the app may write', async () => {
    const remote = remoteFor('ann');
    await remote.addItems([item('plain'), item('alert', { targetPrice: 100, alertActive: true })]);
    const [plain, alert] = server.to(WATCHLIST, 'POST');
    expect(plain!.query.on_conflict).toBe('user_id,product_id');
    expect(plain!.headers.get('prefer')).toContain('resolution=merge-duplicates');
    // No target columns, so an alert set on another device survives.
    expect(plain!.body).toEqual([{ product_id: 'plain', added_at: '2026-12-01T10:00:00.000Z', detected: null }]);
    expect(alert!.body).toEqual([
      { product_id: 'alert', added_at: '2026-12-01T10:00:00.000Z', target_price: 100, alert_active: true, detected: null },
    ]);
  });

  it('moving products in never overwrites', async () => {
    await remoteFor('ann').addMissingItems([item('a')]);
    const [request] = server.to(WATCHLIST, 'POST');
    expect(request!.query.on_conflict).toBe('user_id,product_id');
    expect(request!.headers.get('prefer')).toContain('resolution=ignore-duplicates');
    expect(Object.keys((request!.body as object[])[0]!)).not.toContain('user_id');
  });

  it('changes one product and reports whether it was there', async () => {
    const remote = remoteFor('ann');
    server.on(`PATCH ${WATCHLIST}`, json([{ product_id: 'a' }]));
    expect(await remote.patchItem('a', { targetPrice: null, alertActive: false })).toBe(true);
    const [request] = server.to(WATCHLIST, 'PATCH');
    expect(request!.query).toEqual({ user_id: 'eq.ann', product_id: 'eq.a', select: 'product_id' });
    expect(request!.body).toEqual({ target_price: null, alert_active: false });
    server.on(`PATCH ${WATCHLIST}`, json([]));
    expect(await remote.patchItem('a', { detected })).toBe(false);
  });

  it('removes only the named products', async () => {
    await remoteFor('ann').removeItems(['a', 'b']);
    const [request] = server.to(WATCHLIST, 'DELETE');
    expect(request!.query).toEqual({ user_id: 'eq.ann', product_id: 'in.(a,b)' });
  });

  it('reads, records and clears history', async () => {
    const remote = remoteFor('ann');
    server.on(`GET ${HISTORY}`, json([{ product_id: 'a', viewed_at: '2026-12-01T10:00:00+00:00' }]));
    expect(await remote.loadHistory()).toEqual([{ productId: 'a', viewedAt: '2026-12-01T10:00:00.000Z' }]);
    await remote.recordViews([{ productId: 'a', viewedAt: '2026-12-01T10:00:00.000Z' }]);
    await remote.clearHistory();
    const [read, record, clear] = server.to(HISTORY);
    expect(read!.query).toMatchObject({ user_id: 'eq.ann', order: 'viewed_at.desc', limit: '50' });
    expect(record!.query.on_conflict).toBe('user_id,product_id');
    expect(record!.body).toEqual([{ product_id: 'a', viewed_at: '2026-12-01T10:00:00.000Z' }]);
    expect([clear!.method, clear!.query]).toEqual(['DELETE', { user_id: 'eq.ann' }]);
  });

  it('reads and saves preferences', async () => {
    const remote = remoteFor('ann');
    expect(await remote.loadPrefs()).toBeNull();
    server.on(`GET ${PREFS}`, json([{ browser: false, email: true }]));
    expect(await remote.loadPrefs()).toEqual({ browser: false, email: true });
    await remote.savePrefs({ email: false });
    const [request] = server.to(PREFS, 'POST');
    expect(request!.query.on_conflict).toBe('user_id');
    expect(request!.body).toEqual({ email: false });
  });
});

describe('who the request is for', () => {
  it("sends nothing if someone else's session is active", async () => {
    await expect(remoteFor('bob').addItems([item('a')])).rejects.toMatchObject({ kind: 'signed_out' });
    expect(server.to(WATCHLIST)).toEqual([]);
  });

  it('sends nothing when signed out', async () => {
    const remote = remoteFor('ann');
    saved.clear();
    await expect(remote.loadWatchlist()).rejects.toMatchObject({ kind: 'signed_out', message: MESSAGES.signedOut });
    expect(server.requests).toEqual([]);
  });
});

describe('failures', () => {
  it.each([
    ['no connection', 'offline' as const, 'unreachable', MESSAGES.unreachable],
    ['server trouble', json({ message: 'raw' }, 503), 'unreachable', MESSAGES.busy],
    ['too many requests', json({ message: 'raw' }, 429), 'unreachable', MESSAGES.busy],
    ['expired session', json({ code: 'PGRST301', message: 'raw' }, 401), 'signed_out', MESSAGES.signedOut],
    ['deleted account', json({ code: '23503', message: 'raw' }, 409), 'signed_out', MESSAGES.signedOut],
    ['full list', json({ code: '23514', message: 'watchlist_limit: up to 100 products can be saved' }, 400), 'limit', 'You can save up to 100 products.'],
    ['broken rule', json({ code: '23514', message: 'secret details' }, 400), 'refused', MESSAGES.refused],
  ])('%s', async (_name, reply, kind, message) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    server.on(`POST ${WATCHLIST}`, reply);
    await expect(remoteFor('ann').addItems([item('a')])).rejects.toMatchObject({ kind, message });
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret details');
  });
});
