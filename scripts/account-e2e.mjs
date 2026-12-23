/**
 * Rehearses accounts in the extension, in a temporary Chrome with no internet.
 * Accounts are kept by a local stand-in running the project's real database
 * rules; the real Supabase project is never contacted. The extension is built
 * into a temporary folder, so your own copy isn't touched.
 *
 * PricePilot has no screen for creating an account, so people here are created
 * directly with the Supabase library. It also plays "the same person in another
 * browser".
 *
 *   npm run test:accounts
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { buildExtension } from './e2e/builds.mjs';
import { startChrome, until } from './e2e/chrome.mjs';
import { listen } from './e2e/http.mjs';
import { PUBLIC_KEY, startSupabase } from './e2e/supabase.mjs';

const TIME_LIMIT_MS = 120_000;
const started = Date.now();
const temp = mkdtempSync(join(tmpdir(), 'pricepilot-accounts-'));
const building = new Set();
let chrome = null;
let supabase = null;
let failures = 0;

function fail(what, detail) {
  failures++;
  console.log(`  FAIL  ${what}${detail ? `\n        ${detail}` : ''}`);
}
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (e) {
    fail(name, `${e.message}\n        last requests: ${supabase.log.slice(-8).join(' | ')}`);
  }
}
function equal(actual, expected, what) {
  const [a, b] = [actual, expected].map((v) => JSON.stringify(v));
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
}

let cleaning = null;
const cleanUp = () =>
  (cleaning ??= (async () => {
    building.forEach((p) => p.kill());
    await chrome?.close();
    await supabase?.close().catch(() => {});
    try {
      rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      console.log(`  note  couldn't remove ${temp}`);
    }
  })());
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void cleanUp().then(() => process.exit(1)));
const deadline = setTimeout(() => {
  fail(`took longer than ${TIME_LIMIT_MS / 1000} seconds`);
  void cleanUp().then(() => process.exit(1));
}, TIME_LIMIT_MS);

const ANN = { email: 'ann@example.test', password: 'purple kettle seventeen' };
const BOB = { email: 'bob@example.test', password: 'a quiet yellow bicycle' };
/** Emailed links need somewhere to return to. Nothing answers here, and nothing has to. */
const SITE = 'http://127.0.0.1:9';

const BOSE = { id: 'bose-quietcomfort-ultra-headphones-black', name: 'Bose QuietComfort Ultra' };
const LG = { id: 'lg-ultragear-27gr95qe-b', name: 'LG UltraGear 27GR95QE-B' };
const CURRYS = {
  id: 'currys-10239123',
  name: 'SONY WH-1000XM5 Wireless Bluetooth',
  url: 'https://www.currys.co.uk/products/sony-wh1000xm5-wireless-headphones-black-10239123.html',
};

/** The Supabase library on its own, as another browser would use it. */
function otherBrowser() {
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
function ok({ data, error }) {
  if (error) throw new Error(`the other browser was refused: ${error.message}`);
  return data;
}

try {
  const api = await listen();
  let extension;
  [extension, supabase] = await Promise.all([
    buildExtension(temp, { supabaseUrl: api.url, publicKey: PUBLIC_KEY }, building),
    startSupabase({ web: api, siteUrl: SITE }),
  ]);
  console.log(`  ok    extension built to use only the stand-in (${Math.round((Date.now() - started) / 1000)} seconds)`);

  chrome = startChrome(join(temp, 'profile'), { onBrowserError: (tab, text) => fail(`browser error in ${tab}`, text.slice(0, 600)) });
  const extensionId = await chrome.loadExtension(extension);
  const fixture = readFileSync(resolve(import.meta.dirname, '../extension/src/content/fixtures/currys-product.html'), 'utf8');

  // The panel reads the tab in front in its own window, so the shop has to be there for those checks. For the rest
  // the panel is in front, because Chrome draws tabs behind only once a second.
  const shop = await chrome.openTab('shop', CURRYS.url, { pages: { [CURRYS.url]: fixture } });
  const panel = await chrome.openTab('side panel', `chrome-extension://${extensionId}/sidepanel.html`, { background: true, width: 380 });
  // A new Chrome profile can take several seconds to open its first extension page.
  await until('side panel to open', () => panel.eval(`!!document.querySelector('header')`), 20_000);
  await panel.activate();

  // ── Shorthand ──
  const FORM = `document.querySelector('form')`;
  const HEADER = `document.querySelector('header')`;
  const rows = (email, columns = 'product_id') =>
    supabase.sql(
      `select ${columns} from public.watchlist_items w join auth.users u on u.id = w.user_id where u.email = $1 order by product_id`,
      [email],
    );
  const savedIds = async (email) => (await rows(email)).map((r) => r.product_id);
  // Which made-up sample was open last says nothing about anyone's account, so it is left out.
  const stored = () => panel.eval('Promise.all([chrome.storage.local.get(null), chrome.storage.session.get(null)]).then(([{ activeProduct, ...a }]) => JSON.stringify(a))');
  /** Nothing left in this browser that says who this was or what they saved. */
  const holdsNothingOf = (person) =>
    until('extension storage to be cleared', async () => {
      const kept = await stored();
      const found = [person.email, BOSE.id, LG.id, CURRYS.id, 'refresh_token', 'access_token'].filter((s) => kept.includes(s));
      return found.length === 0 || Promise.reject(new Error(`still holds ${found.join(', ')}`));
    });
  const signedOut = () => until('extension signed out', async () => (await panel.find('button', 'Sign in', HEADER)).length === 1);
  async function fillSignIn({ email }, password) {
    await panel.type('Email', email);
    await panel.type('Password', password);
    await panel.click('button', 'Sign in', FORM);
  }
  async function signIn(person) {
    await panel.click('button', 'Sign in', HEADER);
    await fillSignIn(person, person.password);
    await panel.shows(['Your account', person.email]);
  }
  /** Create an account and, unless told not to, follow the emailed link. */
  async function createAccount({ email, password }, { confirm = true } = {}) {
    ok(await otherBrowser().auth.signUp({ email, password, options: { emailRedirectTo: SITE } }));
    if (confirm) await confirmEmail(email);
  }
  const confirmEmail = async (email) =>
    void (await fetch(supabase.outbox.findLast((m) => m.to === email && m.type === 'signup').link, { redirect: 'manual' }));
  /** The same person, signed in in another browser. */
  async function elsewhere(person) {
    const c = otherBrowser();
    const { user } = ok(await c.auth.signInWithPassword({ email: person.email, password: person.password }));
    return { client: c, remove: async (id) => ok(await c.from('watchlist_items').delete().eq('user_id', user.id).in('product_id', [id])) };
  }
  async function openSample({ name }) {
    await panel.click('tab', 'Samples');
    // Whichever sample was open last is shown first.
    await until(`${name} in the samples`, () =>
      panel.eval(`(() => {
        const buttons = [...document.querySelectorAll('main button')];
        const sample = buttons.find((b) => b.innerText.includes(${JSON.stringify(name)}));
        (sample ?? buttons.find((b) => b.innerText.includes('All samples')))?.click();
        return !!sample;
      })()`));
  }
  async function saveSample(product) {
    await openSample(product);
    await panel.click('button', 'Save to watchlist');
  }
  /** The button is named after the product's full name, which the samples may change. */
  const clickRemove = ({ name }) =>
    until(`remove button for ${name}`, () =>
      panel.eval(`(() => { const b = ${panel.rowWith(name)}?.querySelector('button[aria-label^="Remove"]'); if (!b || b.disabled) return false; b.click(); return true; })()`));
  /** As if an hour had passed since this session was last renewed. */
  const ageSession = () =>
    panel.eval(`chrome.storage.local.get('pricepilot-auth').then((r) => {
      const s = JSON.parse(r['pricepilot-auth']);
      s.expires_at = Math.floor(Date.now() / 1000) - 5;
      return chrome.storage.local.set({ 'pricepilot-auth': JSON.stringify(s) });
    })`);

  // ── The story ──
  await check('signed out, products and a target are kept in this browser only', async () => {
    await saveSample(BOSE);
    await panel.shows(['Saved · Remove']);
    await panel.type('Target price in pounds', '250');
    await panel.click('button', 'Set alert');
    await panel.shows(['Active', 'Remove alert']);
    await saveSample(LG);
    await panel.shows(['Watchlist (2)']);
    await panel.click('tab', 'Watchlist (2)');
    await panel.shows([BOSE.name, LG.name, 'Target £250.00']);
    equal(supabase.log, [], 'requests sent while signed out');
  });

  await check('the sign-in screen says accounts can\'t be created here, and an unconfirmed one can\'t sign in', async () => {
    await createAccount(ANN, { confirm: false });
    await panel.click('button', 'Sign in', HEADER);
    await panel.shows(['no way to create an account or reset a password']);
    await fillSignIn(ANN, ANN.password);
    await panel.shows(['Confirm your email address first']);
    equal(await savedIds(ANN.email), [], 'account before confirming');
    await confirmEmail(ANN.email);
  });

  await check('a wrong password says so', async () => {
    await fillSignIn(ANN, 'not my password');
    await panel.shows(["That email and password don't match."]);
  });

  await check('signing in moves everything saved here into the account', async () => {
    await panel.type('Password', ANN.password);
    await panel.click('button', 'Sign in', FORM);
    await panel.shows([`Signed in as ${ANN.email}`, 'Watchlist (2)']);
    await until('items in the account', async () => (await savedIds(ANN.email)).length === 2);
    equal(await rows(ANN.email, 'product_id, target_price, alert_active'), [
      { product_id: BOSE.id, target_price: 25000, alert_active: true },
      { product_id: LG.id, target_price: null, alert_active: false },
    ], 'account');
    await until('signed-out list emptied', () =>
      panel.eval(`chrome.storage.local.get('watchlist').then((r) => (r.watchlist ?? []).length === 0)`));
  });

  await check('a real product is saved to the account at the price on the page', async () => {
    await shop.activate();
    await panel.click('tab', 'This page');
    await panel.shows(['£279.00', 'Seen on page']);
    await panel.click('button', 'Save to watchlist');
    await panel.shows(['Saved · Remove', 'Watchlist (3)']);
    equal((await rows(ANN.email, `product_id, detected->'price'->>'amount' as price`)).find((r) => r.product_id === CURRYS.id)?.price, '27900', 'price in the account');
  });

  await check("a removal in another browser isn't undone by this one's older list", async () => {
    const other = await elsewhere(ANN);
    await other.remove(LG.id);
    await panel.shows(['Watchlist (3)']); // it hasn't heard yet
    await panel.type('Target price in pounds', '199');
    await panel.click('button', 'Set alert');
    await panel.shows(['Active']);
    equal(await rows(ANN.email, 'product_id, target_price'), [
      { product_id: BOSE.id, target_price: 25000 },
      { product_id: CURRYS.id, target_price: 19900 },
    ], 'account');
    await panel.activate();
    await panel.refocus();
    await panel.shows(['Watchlist (2)']);
    await panel.click('tab', 'Watchlist (2)');
    await panel.shows([BOSE.name, CURRYS.name, 'Target £199.00'], { not: [LG.name] });
  });

  await check('with no connection, saving and removing fail honestly', async () => {
    supabase.setOffline(true);
    await clickRemove(BOSE);
    await panel.shows(["We can't reach your account right now.", BOSE.name, 'Watchlist (2)']);
    await saveSample(LG);
    await panel.shows(["We can't reach your account right now.", 'Save to watchlist'], { not: ['Saved · Remove'] });
    equal(await savedIds(ANN.email), [BOSE.id, CURRYS.id], 'account');
  });

  await check('and work again once the connection is back', async () => {
    supabase.setOffline(false);
    await panel.click('button', 'Save to watchlist');
    await panel.shows(['Saved · Remove', 'Watchlist (3)'], { not: ["We can't reach your account"] });
    await panel.click('tab', 'Watchlist (3)');
    await clickRemove(LG);
    await panel.shows(['Watchlist (2)', BOSE.name], { not: [LG.name, "We can't reach your account"] });
    equal(await savedIds(ANN.email), [BOSE.id, CURRYS.id], 'account');
  });

  await check('a session ended elsewhere ends signed out, with nothing left behind', async () => {
    await supabase.revokeSessions(ANN.email);
    await ageSession();
    await panel.refocus();
    await signedOut();
    await panel.shows(['Your watchlist is empty'], { not: [BOSE.name] });
    await holdsNothingOf(ANN);
    equal(await savedIds(ANN.email), [BOSE.id, CURRYS.id], 'products still in the account');
  });

  await check('signing out clears this browser, even with an answer still on its way', async () => {
    await signIn(ANN);
    await panel.shows(['Watchlist (2)']);
    await until('copy in this browser', async () => (await stored()).includes(CURRYS.id));
    supabase.setDelay(500);
    await panel.refocus();
    await panel.click('button', 'Sign out');
    await signedOut();
    await new Promise((r) => setTimeout(r, 1200)); // let the late answers arrive
    supabase.setDelay(0);
    await holdsNothingOf(ANN);
  });

  await check("a second person on the same computer sees none of the first's", async () => {
    await createAccount(BOB);
    await signIn(BOB);
    await panel.click('tab', 'Watchlist');
    await panel.shows(['Your watchlist is empty'], { not: [BOSE.name, CURRYS.name] });
    await saveSample(LG);
    await until("the second person's product", async () => (await savedIds(BOB.email)).includes(LG.id));
    equal(await savedIds(BOB.email), [LG.id], "second person's account");
    equal(await savedIds(ANN.email), [BOSE.id, CURRYS.id], "first person's account");
    await panel.click('button', 'Account', HEADER);
    await panel.click('button', 'Sign out');
    await signedOut();
  });

  await check('an account deleted elsewhere is gone, and this browser finds out when next used', async () => {
    await signIn(ANN);
    await panel.shows(['Watchlist (2)']);
    const id = await supabase.userId(ANN.email);
    const other = await elsewhere(ANN);
    ok(await other.client.rpc('delete_my_account'));
    for (const [table, column] of [['auth.users', 'id'], ['profiles', 'id'], ['watchlist_items', 'user_id'], ['comparison_history', 'user_id'], ['notification_preferences', 'user_id']]) {
      equal(await supabase.sql(`select count(*)::int as n from ${table} where ${column} = $1`, [id]), [{ n: 0 }], `rows left in ${table}`);
    }
    await panel.refocus();
    await signedOut();
    await holdsNothingOf(ANN);
    equal(await savedIds(BOB.email), [LG.id], "second person's account");
  });

  await check('the extension asked the stand-in for nothing it doesn\'t imitate', () => equal(supabase.problems, [], 'problems'));
} catch (e) {
  fail(e.message);
} finally {
  clearTimeout(deadline);
  await cleanUp();
}
console.log(failures ? `\n${failures} failed` : `\nAll account checks passed in ${Math.round((Date.now() - started) / 1000)} seconds`);
process.exit(failures ? 1 : 0);
