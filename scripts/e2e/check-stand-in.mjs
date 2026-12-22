/**
 * Checks the stand-in itself with the real Supabase library, without a browser.
 *
 *   node scripts/e2e/check-stand-in.mjs
 */
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { listen } from './http.mjs';
import { PUBLIC_KEY, startSupabase } from './supabase.mjs';

const SITE = 'http://127.0.0.1:9';
const supabase = await startSupabase({ web: await listen(), siteUrl: SITE });
let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL  ${name}\n        ${e.stack}`);
  }
}

function device() {
  const saved = new Map();
  return createClient(supabase.url, PUBLIC_KEY, {
    auth: {
      flowType: 'pkce',
      autoRefreshToken: false,
      storage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) },
    },
    db: { retry: false },
  });
}
const follow = async (link) => new URL((await fetch(link, { redirect: 'manual' })).headers.get('location'));
const PASSWORD = 'correct horse battery';
const ok = ({ data, error }) => {
  assert.equal(error, null);
  return data;
};
async function join(email) {
  const c = device();
  ok(await c.auth.signUp({ email, password: PASSWORD, options: { emailRedirectTo: `${SITE}/account` } }));
  const back = await follow(supabase.outbox.at(-1).link);
  ok(await c.auth.exchangeCodeForSession(back.searchParams.get('code')));
  return { c, id: (await c.auth.getUser()).data.user.id };
}
const PER_PRODUCT = { onConflict: 'user_id,product_id' };

try {
  const ann = await join('ann@example.test');
  const bob = await join('bob@example.test');
  const table = (who = ann) => who.c.from('watchlist_items');
  const row = (product_id, more = {}) => ({ product_id, added_at: '2026-12-01T00:00:00.000Z', detected: null, ...more });

  await check('an unconfirmed address cannot sign in, and codes need the browser that asked', async () => {
    const c = device();
    ok(await c.auth.signUp({ email: 'cat@example.test', password: PASSWORD, options: { emailRedirectTo: 'https://elsewhere.test/x' } }));
    assert.equal((await c.auth.signInWithPassword({ email: 'cat@example.test', password: PASSWORD })).error.code, 'email_not_confirmed');
    const { link } = supabase.outbox.at(-1);
    const back = await follow(link);
    assert.equal(back.origin, SITE); // never to an address that isn't on the list
    const other = device();
    ok(await other.auth.resetPasswordForEmail('ann@example.test')); // has a verifier, but for something else
    assert.equal((await other.auth.exchangeCodeForSession(back.searchParams.get('code'))).error.code, 'bad_code_verifier');
    assert.equal((await follow(link)).searchParams.get('error_code'), 'otp_expired'); // links work once
  });
  await check('signing up twice looks the same but sends nothing', async () => {
    const sent = supabase.outbox.length;
    const { user, session } = ok(await device().auth.signUp({ email: 'ann@example.test', password: PASSWORD }));
    assert.deepEqual([user.identities, session, supabase.outbox.length], [[], null, sent]);
  });
  await check('adding again updates it, and leaving out columns keeps them', async () => {
    ok(await table().upsert([row('sony', { target_price: 5000, alert_active: true })], PER_PRODUCT));
    ok(await table().upsert([row('sony'), row('dell')], PER_PRODUCT));
    ok(await table().upsert([row('sony', { target_price: 1 })], { ...PER_PRODUCT, ignoreDuplicates: true }));
    const saved = ok(await table().select('product_id,target_price,alert_active,added_at').eq('user_id', ann.id).order('added_at', { ascending: false }).limit(100));
    assert.deepEqual(saved.find((r) => r.product_id === 'sony'), { product_id: 'sony', target_price: 5000, alert_active: true, added_at: '2026-12-01T00:00:00+00:00' });
    assert.equal(saved.length, 2);
  });
  await check('nobody can read, change, remove or plant rows for someone else', async () => {
    assert.deepEqual(ok(await table(bob).select('product_id').eq('user_id', ann.id)), []);
    assert.deepEqual(ok(await table(bob).update({ target_price: 1 }).eq('user_id', ann.id).select('product_id')), []);
    ok(await table(bob).delete().eq('user_id', ann.id).in('product_id', ['sony', 'dell']));
    const planted = await table(bob).upsert([{ ...row('planted'), user_id: ann.id }], PER_PRODUCT);
    assert.deepEqual([planted.status, planted.error.code], [403, '42501']);
    const stranger = await device().from('watchlist_items').select('product_id');
    assert.deepEqual([stranger.status, stranger.error.code], [401, '42501']);
    assert.equal(ok(await table().select('product_id').eq('user_id', ann.id)).length, 2);
  });
  await check("the database's own limits and column rules reach the caller", async () => {
    const many = await table(bob).upsert(Array.from({ length: 101 }, (_, i) => row(`p${i}`)), PER_PRODUCT);
    assert.match(many.error.message, /watchlist_limit/);
    assert.equal(many.status, 400);
    assert.equal((await table().update({ last_notified_price: 1 }).eq('user_id', ann.id).select('product_id')).status, 403);
    assert.equal((await ann.c.from('profiles').update({ subscription_status: 'paid' }).eq('id', ann.id).select('id')).status, 403);
  });
  await check('updating returns the row, removing takes only what was named', async () => {
    assert.deepEqual(ok(await table().update({ target_price: 900, alert_active: true }).eq('user_id', ann.id).eq('product_id', 'dell').select('product_id')), [{ product_id: 'dell' }]);
    ok(await table().delete().eq('user_id', ann.id).in('product_id', ['sony']));
    assert.deepEqual(ok(await table().select('product_id').eq('user_id', ann.id)), [{ product_id: 'dell' }]);
  });
  await check('a session renews, both at once if need be, and ends when revoked', async () => {
    const { refresh_token } = (await ann.c.auth.getSession()).data.session;
    const twice = await Promise.all([device(), device()].map((c) => c.auth.refreshSession({ refresh_token })));
    twice.forEach(ok);
    await supabase.revokeSessions('ann@example.test');
    assert.equal((await device().auth.refreshSession({ refresh_token })).error.code, 'refresh_token_not_found');
    assert.equal((await table().select('product_id').eq('user_id', ann.id)).status, 200); // until the token expires
    assert.equal((await ann.c.auth.getUser()).error.name, 'AuthSessionMissingError');
  });
  await check('a new password signs other devices out and replaces the old one', async () => {
    const [a, b] = [device(), device()];
    for (const c of [a, b]) ok(await c.auth.signInWithPassword({ email: 'ann@example.test', password: PASSWORD }));
    assert.equal((await a.auth.updateUser({ password: PASSWORD })).error.code, 'same_password');
    assert.equal((await a.auth.updateUser({ password: 'short' })).error.code, 'weak_password');
    ok(await a.auth.updateUser({ password: 'a different password' }));
    ok(await a.auth.getUser());
    assert.ok((await b.auth.getUser()).error);
    assert.equal((await b.auth.signInWithPassword({ email: 'ann@example.test', password: PASSWORD })).error.code, 'invalid_credentials');
    ann.c = a;
  });
  await check('going offline and coming back', async () => {
    supabase.setOffline(true);
    assert.equal((await table().select('product_id').eq('user_id', ann.id)).status, 0);
    assert.equal((await ann.c.auth.getUser()).error.name, 'AuthRetryableFetchError');
    supabase.setOffline(false);
    ok(await table().select('product_id').eq('user_id', ann.id));
  });
  await check('deleting an account removes everything in it, and only that', async () => {
    const stranger = await device().rpc('delete_my_account');
    assert.equal(stranger.status, 401);
    ok(await table(bob).upsert([row('mine')], PER_PRODUCT));
    ok(await ann.c.rpc('delete_my_account'));
    const left = await supabase.sql('select distinct user_id from watchlist_items');
    assert.deepEqual(left, [{ user_id: bob.id }]);
    assert.equal((await table().upsert([row('late')], PER_PRODUCT)).error.code, '23503');
  });
  await check('anything not imitated is refused and noted', async () => {
    assert.deepEqual(supabase.problems, []);
    assert.equal((await table(bob).select('product_id').gt('target_price', 1)).status, 501);
    assert.equal(supabase.problems.length, 1);
  });
} finally {
  await supabase.close();
}
process.exit(failures ? 1 : 0);
