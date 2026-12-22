import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { WatchlistItem } from '@pricepilot/shared';
import { createTestDatabase, type TestDatabase } from '../../../backend/src/database/testDatabase';
import { createSupabaseRemote } from './remote';
import { createTestStorage, session } from './testServer';

/**
 * Runs our real requests against the real migration, so the two can't drift
 * apart. `asSql` stands in for the Supabase service that turns web requests into
 * SQL. It covers only the kinds of request we send.
 */
let db: TestDatabase;
beforeAll(async () => void (db = await createTestDatabase()), 60_000);
afterAll(() => db.close());
afterEach(() => vi.restoreAllMocks());

function asSql(user: string): typeof fetch {
  return (async (input: RequestInfo | URL, init: RequestInit) => {
    const url = new URL(String(input));
    const table = `public.${url.pathname.split('/').pop()}`;
    const query = url.searchParams;
    const params: unknown[] = [];
    const where = ['user_id', 'product_id']
      .filter((column) => query.has(column))
      .map((column) => {
        const filter = query.get(column)!;
        const list = filter.startsWith('in.');
        params.push(list ? filter.slice(4, -1).split(',') : filter.slice(3));
        return `t.${column}::text = ${list ? `any($${params.length}::text[])` : `$${params.length}::text`}`;
      })
      .join(' and ');

    let sql: string;
    if (init.method === 'GET') {
      const order = query.get('order') ? `order by ${query.get('order')!.replace('.', ' ')}` : '';
      sql = `select ${query.get('select')} from ${table} t where ${where} ${order} limit ${query.get('limit')}`;
    } else if (init.method === 'DELETE') {
      sql = `delete from ${table} t where ${where}`;
    } else {
      const body = [JSON.parse(String(init.body))].flat() as object[];
      const columns = Object.keys(body[0]!);
      params.push(JSON.stringify(body));
      const rows = `(select * from jsonb_populate_recordset(null::${table}, $${params.length}::jsonb)) r`;
      if (init.method === 'PATCH') {
        const set = columns.map((c) => `${c} = r.${c}`).join(', ');
        sql = `update ${table} t set ${set} from ${rows} where ${where} returning t.product_id`;
      } else {
        const merge = new Headers(init.headers).get('prefer')!.includes('merge-duplicates');
        const action = merge ? `update set ${columns.map((c) => `${c} = excluded.${c}`).join(', ')}` : 'nothing';
        sql = `insert into ${table} (${columns}) select ${columns} from ${rows} on conflict (${query.get('on_conflict')}) do ${action}`;
      }
    }
    try {
      return new Response(JSON.stringify(await db.as({ user }, sql, params)));
    } catch (e) {
      const { code, message } = e as { code: string; message: string };
      return new Response(JSON.stringify({ code, message }), { status: 400 });
    }
  }) as typeof fetch;
}

async function signedUp() {
  const id = await db.signUp();
  const { storage } = createTestStorage({ k: JSON.stringify(session(id)) });
  const client = createClient('https://test.supabase.co', 'sb_publishable_test', {
    auth: { storage, storageKey: 'k' },
    db: { retry: false },
    global: { fetch: asSql(id) },
  });
  return { id, remote: createSupabaseRemote(client, id) };
}

const item = (productId: string, extra: Partial<WatchlistItem> = {}): WatchlistItem => ({
  productId,
  addedAt: '2026-12-01T10:00:00.000Z',
  targetPrice: null,
  alertActive: false,
  lastNotifiedAt: null,
  lastNotifiedPrice: null,
  detected: null,
  ...extra,
});
const alert = (targetPrice: number) => ({ targetPrice, alertActive: true });

it('saves, changes and removes products', async () => {
  const { remote } = await signedUp();
  await remote.addItems([item('a'), item('b', alert(500))]);
  await remote.addItems([item('b')]); // saved again elsewhere: the alert stays
  await remote.addMissingItems([item('b', alert(9)), item('c')]);
  expect(await remote.patchItem('a', alert(700))).toBe(true);
  expect(await remote.patchItem('not-saved', { alertActive: false })).toBe(false);
  await remote.removeItems(['c']);
  const list = await remote.loadWatchlist();
  expect(list.map((i) => [i.productId, i.targetPrice, i.alertActive]).sort()).toEqual([
    ['a', 700, true],
    ['b', 500, true],
  ]);
});

it('recognises a full list', async () => {
  const { remote } = await signedUp();
  await remote.addMissingItems(Array.from({ length: 100 }, (_, i) => item(`p${i}`)));
  await remote.addMissingItems([item('p1')]);
  await remote.addItems([item('p2', alert(100))]);
  await expect(remote.addItems([item('one-more')])).rejects.toMatchObject({ kind: 'limit' });
});

it('records and clears history', async () => {
  const { remote } = await signedUp();
  await remote.recordViews([{ productId: 'a', viewedAt: '2026-12-01T10:00:00.000Z' }]);
  await remote.addMissingViews([{ productId: 'b', viewedAt: '2026-12-01T11:00:00.000Z' }]);
  await remote.recordViews([{ productId: 'a', viewedAt: '2026-12-01T12:00:00.000Z' }]);
  expect((await remote.loadHistory()).map((r) => r.productId)).toEqual(['a', 'b']);
  await remote.removeViews(['a']);
  expect((await remote.loadHistory()).map((r) => r.productId)).toEqual(['b']);
  await remote.clearHistory();
  expect(await remote.loadHistory()).toEqual([]);
});

it('saves one preference without disturbing the other', async () => {
  const { remote } = await signedUp();
  expect(await remote.loadPrefs()).toBeNull();
  await remote.savePrefs({ browser: false });
  await remote.savePrefs({ email: true });
  await remote.addMissingPrefs({ browser: true, email: false });
  expect(await remote.loadPrefs()).toEqual({ browser: false, email: true });
});

it('recognises that the account has been deleted', async () => {
  const { id, remote } = await signedUp();
  await db.admin('delete from auth.users where id = $1', [id]);
  await expect(remote.addItems([item('a')])).rejects.toMatchObject({ kind: 'signed_out' });
});
