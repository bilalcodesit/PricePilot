import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLY_USER, createTestDatabase, type Caller, type TestDatabase } from './testDatabase';

// A real database can be slow on a busy computer.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const DENIED = /permission denied/;
const RLS = /row-level security/;

let db: TestDatabase;
let alice: { user: string };
let bob: { user: string };

beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(() => db.close());

// New people for every test, so tests share a database but not data.
beforeEach(async () => {
  alice = { user: await db.signUp() };
  bob = { user: await db.signUp() };
});

const save = (who: Caller, productId: string) =>
  db.as(who, 'insert into watchlist_items (product_id) values ($1)', [productId]);
const items = (id: string) =>
  db.admin<Record<string, unknown>>('select * from watchlist_items where user_id = $1 order by product_id', [id]);
/** Saves `count` products, named p-1, p-2… */
const fill = (who: Caller, count: number, from = 1) =>
  db.as(who, `insert into watchlist_items (product_id) select 'p-' || n from generate_series($1::int, $2::int) n`, [
    from,
    from + count - 1,
  ]);

const USER_TABLES = [
  { table: 'watchlist_items', insert: `(user_id, product_id) values ($1, 'sony')`, change: 'added_at = now()' },
  { table: 'comparison_history', insert: `(user_id, product_id) values ($1, 'sony')`, change: 'viewed_at = now()' },
  { table: 'notification_preferences', insert: `(user_id) values ($1)`, change: 'email = true' },
];

describe.each(USER_TABLES)('$table is private', ({ table, insert, change }) => {
  const count = async (id: string) =>
    (await db.admin<{ n: number }>(`select count(*)::int n from ${table} where user_id = $1`, [id]))[0]!.n;

  it('lets the owner add, read, change and delete', async () => {
    await db.as(alice, `insert into ${table} ${insert}`, [alice.user]);
    expect(await db.as(alice, `select * from ${table}`)).toHaveLength(1);
    expect(await db.as(alice, `update ${table} set ${change} returning 1`)).toHaveLength(1);
    expect(await db.as(alice, `delete from ${table} returning 1`)).toHaveLength(1);
  });

  it('hides it from everyone else', async () => {
    await db.as(alice, `insert into ${table} ${insert}`, [alice.user]);
    expect(await db.as(bob, `select * from ${table}`)).toEqual([]);
    expect(await db.as(bob, `update ${table} set ${change} returning 1`)).toEqual([]);
    expect(await db.as(bob, `delete from ${table} returning 1`)).toEqual([]);
    expect(await count(alice.user)).toBe(1);
  });

  it('refuses writing as, or handing a row to, someone else', async () => {
    await expect(db.as(alice, `insert into ${table} ${insert}`, [bob.user])).rejects.toThrow(RLS);
    await db.as(alice, `insert into ${table} ${insert}`, [alice.user]);
    await expect(db.as(alice, `update ${table} set user_id = $1`, [bob.user])).rejects.toThrow(RLS);
    expect(await count(bob.user)).toBe(0);
  });

  it('gives signed-out visitors nothing', async () => {
    await expect(db.as('anon', `select * from ${table}`)).rejects.toThrow(DENIED);
    await expect(db.as('anon', `insert into ${table} ${insert}`, [alice.user])).rejects.toThrow(DENIED);
    await expect(db.as('anon', `update ${table} set ${change}`)).rejects.toThrow(DENIED);
    await expect(db.as('anon', `delete from ${table}`)).rejects.toThrow(DENIED);
  });

  it('cannot be emptied with truncate, which ignores row rules', async () => {
    await expect(db.as(alice, `truncate ${table}`)).rejects.toThrow(DENIED);
  });
});

describe('watchlist', () => {
  it('fills in the owner when it is left out', async () => {
    await save(alice, 'sony');
    expect(await items(alice.user)).toMatchObject([
      { product_id: 'sony', target_price: null, alert_active: false, last_notified_at: null, detected: null },
    ]);
  });

  it.each(['last_notified_at = now()', 'last_notified_price = 100'])('refuses a shopper setting %s', async (set) => {
    await save(alice, 'sony');
    await expect(db.as(alice, `update watchlist_items set ${set}`)).rejects.toThrow(DENIED);
    const column = set.split(' ')[0];
    await expect(
      db.as(alice, `insert into watchlist_items (product_id, ${column}) values ('other', null)`),
    ).rejects.toThrow(DENIED);
  });

  // The statement Supabase's API builds for an upsert: every supplied column is set.
  it.each([true, false])('upserts (user_id supplied: %s)', async (withUser) => {
    const cols = ['product_id', 'added_at', 'target_price', 'alert_active', 'detected', ...(withUser ? ['user_id'] : [])];
    const upsert = (target: number) =>
      db.as(
        alice,
        `insert into watchlist_items (${cols}) values ($1, $2, $3, true, $4${withUser ? ', $5' : ''})
         on conflict (user_id, product_id) do update set ${cols.map((c) => `${c} = excluded.${c}`)}`,
        ['sony', '2026-01-02T03:04:05Z', target, { title: 'Sony' }, ...(withUser ? [alice.user] : [])],
      );
    await upsert(100);
    await upsert(200);
    expect(await items(alice.user)).toMatchObject([
      { target_price: 200, alert_active: true, detected: { title: 'Sony' }, added_at: new Date('2026-01-02T03:04:05Z') },
    ]);
  });

  it('an upsert aimed at someone else changes nothing', async () => {
    await save(alice, 'sony');
    await expect(
      db.as(
        bob,
        `insert into watchlist_items (user_id, product_id, target_price) values ($1, 'sony', 5)
         on conflict (user_id, product_id) do update set target_price = excluded.target_price`,
        [alice.user],
      ),
    ).rejects.toThrow(RLS);
    expect(await items(alice.user)).toMatchObject([{ target_price: null }]);
  });

  it('forgets sent notifications only when the target changes', async () => {
    await db.as(alice, `insert into watchlist_items (product_id, target_price, alert_active) values ('sony', 100, true)`);
    await db.as('service_role', `update watchlist_items set last_notified_at = now(), last_notified_price = 90 where user_id = $1`, [alice.user]);

    await db.as(alice, 'update watchlist_items set target_price = 100, alert_active = false');
    expect(await items(alice.user)).toMatchObject([{ last_notified_price: 90, last_notified_at: expect.any(Date) }]);

    await db.as(alice, 'update watchlist_items set target_price = null');
    expect(await items(alice.user)).toMatchObject([{ last_notified_price: null, last_notified_at: null }]);
  });

  it('allows 100 products and refuses the next', async () => {
    await fill(alice, 100);
    await expect(save(alice, 'one-more')).rejects.toThrow(/watchlist_limit/);
    expect(await items(alice.user)).toHaveLength(100);
    await save(bob, 'one-more');
  });

  it('refuses a batch that goes over, keeping none of it', async () => {
    await fill(alice, 99);
    await expect(fill(alice, 2, 200)).rejects.toThrow(/watchlist_limit/);
    expect(await items(alice.user)).toHaveLength(99);
  });

  it('still lets a full list be re-saved, or swapped after a removal', async () => {
    await fill(alice, 100);
    await db.as(
      alice,
      `insert into watchlist_items (product_id, target_price) values ('p-1', 500)
       on conflict (user_id, product_id) do update set target_price = excluded.target_price`,
    );
    await db.as(alice, `delete from watchlist_items where product_id = 'p-2'`);
    await save(alice, 'replacement');
    expect(await items(alice.user)).toHaveLength(100);
  });

  const insertRow = (row: Record<string, unknown>) => {
    const all = { product_id: 'ok', ...row };
    const cols = Object.keys(all);
    return db.as(
      alice,
      `insert into watchlist_items (${cols}) values (${cols.map((_, i) => `$${i + 1}`)})`,
      Object.values(all),
    );
  };

  it.each([
    ['capital letters in the id', { product_id: 'Sony' }],
    ['an empty id', { product_id: '' }],
    ['an id starting with a dash', { product_id: '-a' }],
    ['an id with a line break', { product_id: 'sony\n' }],
    ['a 101 character id', { product_id: 'a'.repeat(101) }],
    ['a zero target', { target_price: 0 }],
    ['a target over £50,000', { target_price: 5_000_001 }],
    ['an alert with no target', { alert_active: true }],
    ['details that are a list', { detected: '[]' }],
    ['details that are JSON null', { detected: 'null' }],
    ['details that are too big', { detected: JSON.stringify({ a: 'x'.repeat(4096) }) }],
    ['too many bytes in few characters', { detected: JSON.stringify({ a: '€'.repeat(1400) }) }],
  ])('refuses %s', async (_, row) => {
    // PGlite would JSON-encode the text again, so send jsonb through a cast.
    if ('detected' in row) {
      await expect(
        db.as(alice, `insert into watchlist_items (product_id, detected) values ('ok', ($1::text)::jsonb)`, [row.detected]),
      ).rejects.toThrow(/check constraint/);
    } else {
      await expect(insertRow(row)).rejects.toThrow(/check constraint/);
    }
  });

  it('accepts the largest allowed values', async () => {
    await insertRow({ product_id: 'a'.repeat(100), target_price: 5_000_000, alert_active: true });
    // {"a": "…"} is 9 bytes plus the text.
    await insertRow({ product_id: 'big', detected: { a: 'x'.repeat(4087) } });
    expect(await items(alice.user)).toHaveLength(2);
  });
});

describe('comparison history', () => {
  const record = (who: Caller, from: number, to: number) =>
    db.as(
      who,
      `insert into comparison_history (product_id, viewed_at)
       select 'p-' || n, timestamptz '2026-01-01' + n * interval '1 minute' from generate_series($1::int, $2::int) n
       on conflict (user_id, product_id) do update set product_id = excluded.product_id, viewed_at = excluded.viewed_at`,
      [from, to],
    );
  const ids = async (id: string) =>
    (
      await db.admin<{ product_id: string }>(
        'select product_id from comparison_history where user_id = $1 order by viewed_at desc',
        [id],
      )
    ).map((r) => r.product_id);

  it('keeps the newest 50, per person', async () => {
    await record(bob, 1, 3);
    await record(alice, 1, 60);
    expect(await ids(alice.user)).toEqual(Array.from({ length: 50 }, (_, i) => `p-${60 - i}`));
    await record(alice, 61, 61);
    const now = await ids(alice.user);
    expect(now).toHaveLength(50);
    expect(now[0]).toBe('p-61');
    expect(now).not.toContain('p-11');
    expect(await ids(bob.user)).toHaveLength(3);
  });

  it('viewing something again moves it up without removing anything', async () => {
    await record(alice, 1, 50);
    await db.as(
      alice,
      `insert into comparison_history (product_id, viewed_at) values ('p-1', '2026-06-01')
       on conflict (user_id, product_id) do update set viewed_at = excluded.viewed_at`,
    );
    const now = await ids(alice.user);
    expect(now).toHaveLength(50);
    expect(now[0]).toBe('p-1');
  });
});

describe('notification preferences', () => {
  it('starts with browser on and email off, and can be upserted', async () => {
    const upsert = (cols: string, values: string) =>
      db.as(
        alice,
        `insert into notification_preferences (${cols}) values (${values}) on conflict (user_id) do update set ${cols
          .split(', ')
          .map((c) => `${c} = excluded.${c}`)} returning browser, email`,
      );
    expect(await db.as(alice, 'insert into notification_preferences default values returning browser, email')).toEqual([
      { browser: true, email: false },
    ]);
    expect(await upsert('browser, email', 'false, true')).toEqual([{ browser: false, email: true }]);
  });
});

describe('profiles', () => {
  it('is created on sign-up, and for people who joined earlier', async () => {
    expect(await db.as(alice, 'select id, subscription_status from profiles')).toEqual([
      { id: alice.user, subscription_status: 'free' },
    ]);
    expect(await db.admin('select id from profiles where id = $1', [EARLY_USER])).toHaveLength(1);
  });

  it('cannot be changed by its owner', async () => {
    await expect(db.as(alice, `update profiles set subscription_status = 'premium'`)).rejects.toThrow(DENIED);
    await expect(db.as(alice, 'delete from profiles')).rejects.toThrow(DENIED);
    await expect(db.as(alice, 'insert into profiles (id) values ($1)', [alice.user])).rejects.toThrow(DENIED);
  });

  it('is hidden from signed-out visitors and changeable by the server', async () => {
    await expect(db.as('anon', 'select * from profiles')).rejects.toThrow(DENIED);
    await db.as('service_role', `update profiles set subscription_status = 'premium' where id = $1`, [alice.user]);
    expect(await db.as(alice, 'select subscription_status s from profiles')).toEqual([{ s: 'premium' }]);
  });
});

describe('deleting an account', () => {
  const traces = async (id: string) =>
    (
      await db.admin<{ n: number }>(
        `select ((select count(*) from auth.users where id = $1) + (select count(*) from profiles where id = $1)
          + (select count(*) from watchlist_items where user_id = $1)
          + (select count(*) from comparison_history where user_id = $1)
          + (select count(*) from notification_preferences where user_id = $1))::int n`,
        [id],
      )
    )[0]!.n;

  it('removes everything belonging to the caller, and nobody else', async () => {
    for (const who of [alice, bob]) {
      await save(who, 'sony');
      await db.as(who, `insert into comparison_history (product_id) values ('sony')`);
      await db.as(who, 'insert into notification_preferences default values');
    }
    expect(await traces(alice.user)).toBe(5);
    await db.as(alice, 'select delete_my_account()');
    expect(await traces(alice.user)).toBe(0);
    expect(await traces(bob.user)).toBe(5);

    // Their sign-in pass stays valid for a while, but can no longer save anything.
    await expect(save(alice, 'sony')).rejects.toThrow(/foreign key/);
  });

  it('is refused for anyone not signed in', async () => {
    await expect(db.as('anon', 'select delete_my_account()')).rejects.toThrow(DENIED);
    await expect(db.as('service_role', 'select delete_my_account()')).rejects.toThrow(DENIED);
  });

  it('cannot be done directly', async () => {
    await expect(db.as(alice, 'delete from auth.users')).rejects.toThrow(DENIED);
  });
});

describe('catalogue', () => {
  const TABLES = ['products', 'product_identifiers', 'retailer_listings', 'price_observations'];

  beforeAll(async () => {
    await db.as('service_role', `insert into products (id, name, brand, category) values
      ('sony-xm5', 'Sony WH-1000XM5', 'Sony', 'headphones'), ('other', 'Other', 'Other', 'headphones')`);
    await db.as('service_role', `insert into product_identifiers values
      ('sony-xm5', 'gtin', '4548736132580'), ('sony-xm5', 'mpn', 'WH1000XM5B')`);
    await db.as('service_role', `insert into retailer_listings (id, product_id, retailer, url, price, last_verified_at)
      values ('l1', 'sony-xm5', 'currys', 'https://www.currys.co.uk/products/1.html', 24900, now())`);
    await db.as('service_role', `insert into price_observations (listing_id, price) values ('l1', 24900)`);
  });

  it.each(TABLES)('%s: everyone can read, only the server can write', async (table) => {
    for (const who of ['anon', alice] as Caller[]) {
      expect((await db.as(who, `select * from ${table}`)).length).toBeGreaterThan(0);
      await expect(db.as(who, `insert into ${table} default values`)).rejects.toThrow(DENIED);
      await expect(db.as(who, `delete from ${table}`)).rejects.toThrow(DENIED);
      await expect(db.as(who, `truncate ${table} cascade`)).rejects.toThrow(DENIED);
    }
    await expect(db.as(alice, 'update products set name = $1', ['x'])).rejects.toThrow(DENIED);
    await expect(db.as(alice, 'update price_observations set price = 1')).rejects.toThrow(DENIED);
  });

  // Scraped prices are for one person's laptop. The shared catalogue is readable by everyone.
  it.each(['demo', 'user_observed', 'scraped'])('refuses %s prices, even from the server', async (source) => {
    await expect(
      db.as('service_role', `insert into price_observations (listing_id, price, source) values ('l1', 1, $1)`, [source]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.as('service_role', `insert into retailer_listings (id, product_id, retailer, url, price, source, last_verified_at)
        values ('l2', 'sony-xm5', 'argos', 'https://www.argos.co.uk/1', 1, $1, now())`, [source]),
    ).rejects.toThrow(/check constraint/);
  });

  it('gives a barcode to one product only, but lets brands share a part number', async () => {
    const add = (kind: string, value: string) =>
      db.as('service_role', `insert into product_identifiers values ('other', $1, $2)`, [kind, value]);
    await expect(add('gtin', '4548736132580')).rejects.toThrow(/unique/);
    await expect(add('gtin', '123')).rejects.toThrow(/check constraint/);
    await add('mpn', 'WH1000XM5B');
  });

  it('will not delete a product that has price history', async () => {
    await expect(db.as('service_role', `delete from products where id = 'sony-xm5'`)).rejects.toThrow(/foreign key/);
  });
});

describe('every table and function', () => {
  // Proves the stand-in is as open as the real project, so the revokes are what
  // closes things. Without this, the checks below could pass for the wrong reason.
  it('would be wide open without the revokes', async () => {
    const acl = await db.admin<{ kind: string; acl: string }>(
      `select defaclobjtype::text as kind, defaclacl::text as acl from pg_default_acl
       where defaclnamespace = 'public'::regnamespace and defaclrole = 'migrator'::regrole`,
    );
    const grants = Object.fromEntries(acl.map((a) => [a.kind, a.acl]));
    for (const role of ['anon', 'authenticated', 'service_role']) {
      expect(grants.r).toContain(`${role}=arwdDxtm/`);
      expect(grants.S).toContain(`${role}=rwU/`);
      expect(grants.f).toContain(`${role}=X/`);
    }
  });

  it.each(['anon', 'authenticated'])('gives %s no table-wide powers', async (role) => {
    const open = await db.admin(
      `select relname, p from pg_class, unnest(array['truncate', 'references', 'trigger', 'maintain']) p
       where relnamespace = 'public'::regnamespace and relkind = 'r' and has_table_privilege($1::name, oid, p)`,
      [role],
    );
    expect(open).toEqual([]);
  });

  it('has row rules switched on', async () => {
    const tables = await db.admin<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`,
    );
    expect(tables).toHaveLength(8);
    expect(tables.filter((t) => !t.relrowsecurity)).toEqual([]);
  });

  it('fixes the search path, and only delete_my_account can be called', async () => {
    const fns = await db.admin<{ name: string; pinned: boolean; anon: boolean; signed_in: boolean }>(
      `select proname as name, coalesce('search_path=""' = any(proconfig), false) as pinned,
         has_function_privilege('anon', oid, 'execute') as anon,
         has_function_privilege('authenticated', oid, 'execute') as signed_in
       from pg_proc where pronamespace = 'public'::regnamespace`,
    );
    expect(fns).toHaveLength(5);
    expect(fns.filter((f) => !f.pinned || f.anon)).toEqual([]);
    expect(fns.filter((f) => f.signed_in).map((f) => f.name)).toEqual(['delete_my_account']);
  });
});

describe('on a project that grants nothing automatically', () => {
  it('still gives each caller what they need', async () => {
    const strict = await createTestDatabase({ permissiveDefaults: false });
    try {
      const user = { user: await strict.signUp() };
      await strict.as(user, `insert into watchlist_items (product_id) values ('sony')`);
      await strict.as(user, `insert into comparison_history (product_id) values ('sony')`);
      await strict.as(user, 'insert into notification_preferences default values');
      expect(await strict.as(user, 'select * from profiles')).toHaveLength(1);
      await strict.as('service_role', `insert into products (id, name, brand, category) values ('a', 'A', 'A', 'monitors')`);
      expect(await strict.as('anon', 'select id from products')).toEqual([{ id: 'a' }]);
      expect(await strict.as('service_role', 'update watchlist_items set last_notified_at = now() returning 1')).toHaveLength(1);
      await strict.as(user, 'select delete_my_account()');
      expect(await strict.admin('select * from watchlist_items')).toEqual([]);
    } finally {
      await strict.close();
    }
  });
});

describe('the setup check', () => {
  // scripts/check-supabase.mjs sends these. They must never be able to store
  // anything, even where the access rules are missing.
  it('only attempts writes that every table rejects anyway', async () => {
    for (const table of ['watchlist_items', 'comparison_history', 'profiles', 'products', 'product_identifiers', 'retailer_listings', 'price_observations']) {
      await expect(db.admin(`insert into ${table} default values`)).rejects.toThrow(/not-null constraint/);
    }
    await expect(db.admin('insert into notification_preferences (browser) values (null)')).rejects.toThrow(/not-null constraint/);
  });
});
