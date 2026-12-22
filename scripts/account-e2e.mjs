/**
 * Rehearses accounts across the dashboard and the extension, in a temporary
 * Chrome, with no internet. Accounts are kept by a local stand-in running the
 * project's real database rules; the real Supabase project is never contacted.
 * Both apps are built into temporary folders, so your own copies aren't touched.
 *
 *   npm run test:accounts
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildApps, serveDashboard } from './e2e/builds.mjs';
import { startChrome, until } from './e2e/chrome.mjs';
import { listen } from './e2e/http.mjs';
import { PUBLIC_KEY, startSupabase } from './e2e/supabase.mjs';

const TIME_LIMIT_MS = 120_000;
const started = Date.now();
const temp = mkdtempSync(join(tmpdir(), 'pricepilot-accounts-'));
const building = new Set();
let chrome = null;
let supabase = null;
let webs = [];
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
    await Promise.all(webs.map((w) => w.close().catch(() => {})));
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

const ANN = { email: 'ann@example.test', password: 'purple kettle seventeen', newPassword: 'orange teapot twenty two' };
const BOB = { email: 'bob@example.test', password: 'a quiet yellow bicycle' };

const BOSE = { id: 'bose-quietcomfort-ultra-headphones-black', name: 'Bose QuietComfort Ultra' };
const LG = { id: 'lg-ultragear-27gr95qe-b', name: 'LG UltraGear 27GR95QE-B' };
const AMD = { id: 'amd-ryzen-7-7800x3d', name: 'AMD Ryzen 7 7800X3D' };
const SAMSUNG = { id: 'samsung-odyssey-g7-32-ls32bg700', name: 'Samsung Odyssey G7' };
const CURRYS = {
  id: 'currys-10239123',
  name: 'SONY WH-1000XM5 Wireless Bluetooth',
  url: 'https://www.currys.co.uk/products/sony-wh1000xm5-wireless-headphones-black-10239123.html',
};

try {
  const [api, site] = (webs = await Promise.all([listen(), listen()]));
  const [apps, standIn] = await Promise.all([
    buildApps(temp, { supabaseUrl: api.url, publicKey: PUBLIC_KEY, dashboardUrl: site.url }, building),
    startSupabase({ web: api, siteUrl: site.url }).then((s) => (supabase = s)),
  ]);
  serveDashboard(site, apps.dashboard);
  console.log(`  ok    both apps built to use only the stand-in (${Math.round((Date.now() - started) / 1000)} seconds)`);

  chrome = startChrome(join(temp, 'profile'), { onBrowserError: (tab, text) => fail(`browser error in ${tab}`, text.slice(0, 600)) });
  const extensionId = await chrome.loadExtension(apps.extension);
  const fixture = readFileSync(resolve(import.meta.dirname, '../extension/src/content/fixtures/currys-product.html'), 'utf8');

  // The panel reads the tab in front in its own window, so the shop has to be there for those checks. For the rest
  // the panel is in front, because Chrome draws tabs behind only once a second. The dashboard gets its own window.
  const shop = await chrome.openTab('shop', CURRYS.url, { pages: { [CURRYS.url]: fixture } });
  const panel = await chrome.openTab('side panel', `chrome-extension://${extensionId}/sidepanel.html`, { background: true, width: 380 });
  await shop.activate();
  let dash = await chrome.openTab('dashboard', `${site.url}/products`, { newWindow: true });
  // A new Chrome profile can take several seconds to open its first extension page.
  await until('side panel to open', () => panel.eval(`!!document.querySelector('header')`), 20_000);

  // ── Shorthand ──
  const FORM = `document.querySelector('form')`;
  const HEADER = `document.querySelector('header')`;
  const rows = (email, columns = 'product_id') =>
    supabase.sql(
      `select ${columns} from public.watchlist_items w join auth.users u on u.id = w.user_id where u.email = $1 order by product_id`,
      [email],
    );
  const savedIds = async (email) => (await rows(email)).map((r) => r.product_id);
  const stored = {
    dashboard: (tab = dash) => tab.eval('JSON.stringify(localStorage)'),
    extension: () => panel.eval('Promise.all([chrome.storage.local.get(null), chrome.storage.session.get(null)]).then(([a]) => JSON.stringify(a))'),
  };
  /** Nothing left on the device that says who this was or what they saved. */
  const holdsNothingOf = (where, read, person) =>
    until(`${where} storage to be cleared`, async () => {
      const kept = await read();
      const found = [person.email, BOSE.id, AMD.id, SAMSUNG.id, CURRYS.id, 'refresh_token', 'access_token'].filter((s) => kept.includes(s));
      return found.length === 0 || Promise.reject(new Error(`still holds ${found.join(', ')}`));
    });
  const page = (label) => dash.click('link', label);
  const saveOnDashboard = (p) => dash.click('button', 'Save', dash.rowWith(p.name));
  const emailTo = (person, type) =>
    until(`${type} email to ${person.email}`, () => supabase.outbox.findLast((m) => m.to === person.email && m.type === type)?.link);
  async function fillSignIn(tab, { email }, password) {
    await tab.type('Email', email);
    await tab.type('Password', password);
    await tab.click('button', 'Sign in', FORM);
  }
  async function panelSignIn(person, password = person.password) {
    await panel.click('button', 'Sign in', HEADER);
    await fillSignIn(panel, person, password);
    await panel.shows(['Your account', person.email]);
  }
  async function createAccount(person) {
    await dash.goto(`${site.url}/account`);
    await dash.click('button', 'Create an account');
    await dash.type('Email', person.email);
    await dash.type('Password', person.password);
    await dash.type('Type it again', person.password);
    await dash.click('button', 'Create account');
    await dash.shows(['Check your email', person.email]);
  }
  /** As if an hour had passed since this session was last renewed. */
  const AGE = `s.expires_at = Math.floor(Date.now() / 1000) - 5;`;
  const ageSessions = async () => {
    await dash.eval(`(() => { const s = JSON.parse(localStorage['pricepilot-auth']); ${AGE} localStorage['pricepilot-auth'] = JSON.stringify(s); })()`);
    await panel.eval(`chrome.storage.local.get('pricepilot-auth').then((r) => { const s = JSON.parse(r['pricepilot-auth']); ${AGE}
      return chrome.storage.local.set({ 'pricepilot-auth': JSON.stringify(s) }); })`);
  };

  // ── The story ──
  await check('signed out, products and a target are kept in this browser only', async () => {
    for (const p of [BOSE, LG, AMD]) {
      await saveOnDashboard(p);
      await until(`${p.name} saved`, async () => (await dash.find('button', 'Saved', dash.rowWith(p.name))).length === 1);
    }
    await dash.goto(`${site.url}/products/${BOSE.id}`);
    await dash.type('Target price in pounds', '250');
    await dash.click('button', 'Set alert');
    await dash.shows(['Active', 'Remove alert']);
    await page('Watchlist');
    await dash.shows([BOSE.name, LG.name, AMD.name, '£250.00']);
    equal(supabase.log, [], 'requests sent while signed out');
  });

  await check('creating an account asks for a good password, then for the email to be confirmed', async () => {
    await page('Sign in');
    await dash.click('button', 'Create an account');
    await dash.type('Email', ANN.email);
    await dash.type('Password', 'short');
    await dash.type('Type it again', 'short');
    await dash.click('button', 'Create account');
    await dash.shows(['Use at least 10 characters.']);
    await createAccount(ANN);
    await dash.click('button', 'Back to sign in');
    await fillSignIn(dash, ANN, ANN.password);
    await dash.shows(['Confirm your email address first']);
    equal(await savedIds(ANN.email), [], 'account before confirming');
  });

  await check('the emailed link signs in, and everything saved here moves into the account', async () => {
    const link = await emailTo(ANN, 'signup');
    const fromEmail = await chrome.openTab('dashboard (from email)', link, { newWindow: true });
    await fromEmail.shows(['Your account', `Signed in as ${ANN.email}`]);
    await until('items in the account', async () => (await savedIds(ANN.email)).length === 3);
    equal(await rows(ANN.email, 'product_id, target_price, alert_active'), [
      { product_id: AMD.id, target_price: null, alert_active: false },
      { product_id: BOSE.id, target_price: 25000, alert_active: true },
      { product_id: LG.id, target_price: null, alert_active: false },
    ], 'account');
    equal(await supabase.sql('select product_id from comparison_history'), [{ product_id: BOSE.id }], 'history');
    await until('signed-out list emptied', () =>
      fromEmail.eval(`['watchlist', 'comparisonHistory'].every((k) => (JSON.parse(localStorage['pricepilot:' + k] ?? '[]') ?? []).length === 0)`));

    // The tab they started in catches up when they return to it.
    await dash.refocus();
    await dash.shows([`Signed in as ${ANN.email}`]);
    await page('Watchlist');
    await dash.shows([BOSE.name, LG.name, AMD.name, '£250.00']);

    await fromEmail.goto(link); // links work once
    await fromEmail.shows(["That emailed link didn't work", `Signed in as ${ANN.email}`]);
    await fromEmail.close();
  });

  await check('a wrong password in the extension says so', async () => {
    await panel.activate();
    await panel.click('button', 'Sign in', HEADER);
    await fillSignIn(panel, ANN, 'not my password');
    await panel.shows(["That email and password don't match."]);
  });

  await check('signing in on the extension shows the same watchlist and target', async () => {
    await panel.type('Password', ANN.password);
    await panel.click('button', 'Sign in', FORM);
    await panel.shows([`Signed in as ${ANN.email}`, 'Watchlist (3)']);
    await panel.click('tab', 'Watchlist (3)');
    await panel.shows([BOSE.name, LG.name, AMD.name, 'Target £250.00']);
  });

  await check('a real product saved in the extension appears on the dashboard', async () => {
    await shop.activate();
    await panel.click('tab', 'This page');
    await panel.shows(['£279.00', 'Seen on page']);
    await panel.click('button', 'Save to watchlist');
    await panel.shows(['Saved · Remove', 'Watchlist (4)']);
    equal((await rows(ANN.email, `product_id, detected->'price'->>'amount' as price`)).find((r) => r.product_id === CURRYS.id)?.price, '27900', 'price in the account');
    await dash.refocus();
    await dash.shows([CURRYS.name, '£279.00', 'Seen on page', BOSE.name]);
  });

  await check("removing on the dashboard isn't undone by the extension's older list, or the other way round", async () => {
    await dash.click('button', 'Remove from watchlist', dash.rowWith(LG.name));
    await dash.shows([BOSE.name], { not: [LG.name] });
    await panel.shows(['Watchlist (4)']); // it hasn't heard yet
    await panel.type('Target price in pounds', '199');
    await panel.click('button', 'Set alert');
    await panel.shows(['Active']);
    equal(await rows(ANN.email, 'product_id, target_price'), [
      { product_id: AMD.id, target_price: null },
      { product_id: BOSE.id, target_price: 25000 },
      { product_id: CURRYS.id, target_price: 19900 },
    ], 'account');
    await panel.activate();
    await panel.refocus();
    await panel.shows(['Watchlist (3)']);
    await panel.click('tab', 'Watchlist (3)');
    await panel.shows([BOSE.name, AMD.name, CURRYS.name, 'Target £199.00'], { not: [LG.name] });
    await dash.refocus();
    await dash.shows(['£199.00', '£250.00', AMD.name], { not: [LG.name] });
  });

  await check('with no connection, saving and removing fail honestly', async () => {
    await page('Products');
    await dash.shows([SAMSUNG.name]);
    supabase.setOffline(true);
    await saveOnDashboard(SAMSUNG);
    await dash.shows(["We can't reach your account right now."]);
    equal((await dash.find('button', 'Saved', dash.rowWith(SAMSUNG.name))).length, 0, '"Saved" buttons on that product');
    await panel.click('button', `Remove ${AMD.name} 8-Core AM5 Desktop Processor from watchlist`);
    await panel.shows(["We can't reach your account right now.", AMD.name, 'Watchlist (3)']);
    await dash.goto(`${site.url}/watchlist`);
    await dash.shows([BOSE.name, AMD.name, CURRYS.name, "We can't reach your account right now."], { not: [SAMSUNG.name] });
    equal(await savedIds(ANN.email), [AMD.id, BOSE.id, CURRYS.id], 'account');
  });

  await check('and work again once the connection is back', async () => {
    supabase.setOffline(false);
    await dash.click('button', 'Try again');
    await dash.shows([BOSE.name], { not: ["We can't reach your account"] });
    await page('Products');
    await saveOnDashboard(SAMSUNG);
    await until('saved', async () => (await savedIds(ANN.email)).includes(SAMSUNG.id));
    await panel.refocus();
    await panel.shows(['Watchlist (4)', SAMSUNG.name]);
    await panel.click('button', `Remove ${AMD.name} 8-Core AM5 Desktop Processor from watchlist`);
    await panel.shows(['Watchlist (3)', SAMSUNG.name], { not: [AMD.name, "We can't reach your account"] });
    await dash.refocus();
    await page('Watchlist');
    await dash.shows([SAMSUNG.name, BOSE.name], { not: [AMD.name] });
  });

  await check('a session ended elsewhere ends signed out, with nothing left behind', async () => {
    await supabase.revokeSessions(ANN.email);
    await ageSessions();
    await Promise.all([dash.refocus(), panel.refocus()]);
    await until('dashboard signed out', async () => (await dash.find('link', 'Sign in', HEADER)).length === 1);
    await until('extension signed out', async () => (await panel.find('button', 'Sign in', HEADER)).length === 1);
    await panel.shows(['Your watchlist is empty'], { not: [BOSE.name] });
    await holdsNothingOf('dashboard', stored.dashboard, ANN);
    await holdsNothingOf('extension', stored.extension, ANN);
    equal(await savedIds(ANN.email), [BOSE.id, CURRYS.id, SAMSUNG.id], 'products still in the account');
  });

  await check('signing out clears this device, even with an answer still on its way', async () => {
    await page('Sign in');
    await fillSignIn(dash, ANN, ANN.password);
    await dash.shows([`Signed in as ${ANN.email}`]);
    await panelSignIn(ANN);
    await panel.shows(['Watchlist (3)']);
    await until('copy on this device', async () => (await stored.dashboard()).includes(CURRYS.id));
    supabase.setDelay(500);
    await Promise.all([dash.refocus(), panel.refocus()]);
    await Promise.all([dash.click('button', 'Sign out'), panel.click('button', 'Sign out')]);
    await dash.shows(["You've signed out."]);
    await until('extension signed out', async () => (await panel.find('button', 'Sign in', HEADER)).length === 1);
    await new Promise((r) => setTimeout(r, 1200)); // let the late answers arrive
    supabase.setDelay(0);
    await page('Watchlist');
    await dash.shows(['Your watchlist is empty']);
    await holdsNothingOf('dashboard', stored.dashboard, ANN);
    await holdsNothingOf('extension', stored.extension, ANN);
  });

  await check("a second person on the same computer sees none of the first's", async () => {
    await createAccount(BOB);
    await dash.goto(await emailTo(BOB, 'signup'));
    await dash.shows([`Signed in as ${BOB.email}`]);
    for (const label of ['Watchlist', 'Price alerts', 'History']) {
      await page(label);
      await dash.shows([label === 'Watchlist' ? 'Your watchlist is empty' : label], { not: [BOSE.name, AMD.name, SAMSUNG.name, CURRYS.name] });
    }
    await panelSignIn(BOB);
    await panel.click('tab', 'Watchlist');
    await panel.shows(['Your watchlist is empty']);
    await page('Products');
    await saveOnDashboard(LG);
    await until("the second person's product", async () => (await savedIds(BOB.email)).includes(LG.id));
    equal(await savedIds(BOB.email), [LG.id], "second person's account");
    equal(await savedIds(ANN.email), [BOSE.id, CURRYS.id, SAMSUNG.id], "first person's account");
  });

  await check('a forgotten password can be replaced using the emailed link', async () => {
    await dash.goto(`${site.url}/account`);
    await dash.click('button', 'Sign out');
    await dash.click('button', 'Forgotten your password?');
    await dash.type('Email', ANN.email);
    await dash.click('button', 'Send the link');
    await dash.shows(['Check your email', ANN.email]);
    await dash.goto(await emailTo(ANN, 'recovery'));
    await dash.shows(['Choose a new password', ANN.email]);
    await dash.goto(`${site.url}/account`); // reloading doesn't skip it
    await dash.shows(['Choose a new password']);
    await dash.type('New password', ANN.newPassword);
    await dash.type('Type it again', ANN.newPassword);
    await dash.click('button', 'Save new password');
    await dash.shows(['Your new password is saved', `Signed in as ${ANN.email}`]);
    await page('Watchlist');
    await dash.shows([BOSE.name, SAMSUNG.name, CURRYS.name], { not: [LG.name, AMD.name] });
  });

  await check('only the new password works in the extension', async () => {
    await panel.click('button', 'Account', HEADER);
    await panel.click('button', 'Sign out');
    await until('extension signed out', async () => (await panel.find('button', 'Sign in', HEADER)).length === 1);
    await fillSignIn(panel, ANN, ANN.password);
    await panel.shows(["That email and password don't match."]);
    await panel.type('Password', ANN.newPassword);
    await panel.click('button', 'Sign in', FORM);
    await panel.shows([`Signed in as ${ANN.email}`, 'Watchlist (3)']);
  });

  await check('deleting the account removes every trace of it, and nobody else', async () => {
    const id = await supabase.userId(ANN.email);
    await page(`Your account: ${ANN.email}`);
    await dash.click('button', 'Delete account');
    await dash.type(`Type ${ANN.email} to confirm`, BOB.email);
    await dash.click('button', 'Delete my account for good');
    await dash.shows(["That isn't this account's email address."]);
    equal(await supabase.userId(ANN.email), id, 'account after the wrong address');
    await dash.type(`Type ${ANN.email} to confirm`, ANN.email);
    await dash.click('button', 'Delete my account for good');
    await dash.shows(['Your account and everything saved in it has been deleted.']);
    for (const [table, column] of [['auth.users', 'id'], ['profiles', 'id'], ['watchlist_items', 'user_id'], ['comparison_history', 'user_id'], ['notification_preferences', 'user_id']]) {
      equal(await supabase.sql(`select count(*)::int as n from ${table} where ${column} = $1`, [id]), [{ n: 0 }], `rows left in ${table}`);
    }
    equal(await savedIds(BOB.email), [LG.id], "second person's account");
    await holdsNothingOf('dashboard', stored.dashboard, ANN);
  });

  await check('the extension, still signed in to the deleted account, finds out when next used', async () => {
    await shop.activate();
    await panel.refocus();
    await until('extension signed out', async () => (await panel.find('button', 'Sign in', HEADER)).length === 1);
    await holdsNothingOf('extension', stored.extension, ANN);
  });

  await check('the apps asked the stand-in for nothing it doesn\'t imitate', () => equal(standIn.problems, [], 'problems'));
} catch (e) {
  fail(e.message);
} finally {
  clearTimeout(deadline);
  await cleanUp();
}
console.log(failures ? `\n${failures} failed` : `\nAll account checks passed in ${Math.round((Date.now() - started) / 1000)} seconds`);
process.exit(failures ? 1 : 0);
