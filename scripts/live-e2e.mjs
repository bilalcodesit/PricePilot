/**
 * Runs the real price server and extension together, in a temporary
 * Chrome with no internet. Only the shops are pretend: their pages are written
 * by hand, and any request nobody planned for fails the run. The 10-second wait
 * between requests to a shop is real, so this takes about a minute. The extension
 * is built, and prices kept, in a temporary folder: .env, data/ and your own
 * build aren't touched.
 *
 *   npm run test:live
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPriceServer } from '../backend/src/server/app.ts';
import { allowedOrigins, readExtensionId } from '../backend/src/server/config.ts';
import {
  CURRYS_URL,
  OVERCLOCKERS_URL,
  SCAN_URL,
  createStandInShops,
  currysPage,
  html,
  overclockersPage,
  refusal,
  refuseInternet,
  scanPage,
} from '../backend/src/testing/standInShops.ts';
import { buildExtension } from './e2e/builds.mjs';
import { startChrome, until } from './e2e/chrome.mjs';
import { listen } from './e2e/http.mjs';

const TIME_LIMIT_MS = 300_000;
/** Long enough for robots.txt, the 10-second wait, the page, and the screen asking again. */
const CHECK_MS = 40_000;
/** For everything else. Opening a page can take several seconds on a busy computer. */
const PAGE_MS = 20_000;
const SERVER = 'http://127.0.0.1:4317';
const NAME = 'Examplecorp Stand-In 2TB SSD';
/** Has no product on it. */
const CURRYS_HOME = 'https://www.currys.co.uk/';
/** A second product at Currys, asked about only after Currys has refused us. */
const CURRYS_OTHER_URL = CURRYS_URL.replace('10999999', '10888888');

const started = Date.now();
const temp = mkdtempSync(join(tmpdir(), 'pricepilot-live-'));
const dataDir = join(temp, 'data');
const envFile = join(temp, 'env');
const building = new Set();
let chrome = null;
let server = null;
let webs = [];
let failures = 0;

const shops = createStandInShops({
  [SCAN_URL]: html(scanPage('149.99')),
  [OVERCLOCKERS_URL]: html(overclockersPage('139.50')),
  [CURRYS_URL]: refusal,
});
refuseInternet(shops.unexpected);

function fail(what, detail) {
  failures++;
  console.log(`  FAIL  ${what}${detail ? `\n        ${detail}` : ''}`);
}
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (e) {
    fail(name, e.message);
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
    await server?.stop();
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

const DAY_MS = 24 * 60 * 60 * 1000;

/** As `npm run server` does it, apart from where data is kept, who answers for the shops, and what day it is. */
async function startServer(daysAhead = 0) {
  const { origins, warning } = allowedOrigins(readExtensionId(envFile));
  if (warning) throw new Error(warning);
  const next = createPriceServer({
    dataDir,
    allowedOrigins: origins,
    fetch: shops.fetch,
    now: () => Date.now() + daysAhead * DAY_MS,
    warn: (m) => fail('price server warning', m),
    logError: (m) => fail('price server error', m),
  });
  equal((await next.start()).url, SERVER, 'server address');
  server = next;
}

try {
  // Asked first, so a server that's already running is reported before the slow part. Any id will do.
  writeFileSync(envFile, `PRICEPILOT_EXTENSION_ID=${'a'.repeat(32)}\n`);
  await startServer().catch((e) => {
    throw e.code === 'EADDRINUSE' ? new Error('Port 4317 is in use. Stop the PricePilot server (Ctrl+C in its window), then run this again.') : e;
  });
  await server.stop();
  server = null;

  const [site] = (webs = [await listen()]);
  // Plays another website, which the server must not answer.
  site.handle((_req, res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Another site</title>'));
  const extension = await buildExtension(temp, { supabaseUrl: '', publicKey: '', mode: 'live' }, building);
  console.log(`  ok    extension built in live mode (${Math.round((Date.now() - started) / 1000)} seconds)`);

  // What the shopper sees in their own browser, which Currys does allow.
  const shopPages = {
    [CURRYS_HOME]: '<!doctype html><title>Stand-in home page</title>',
    [CURRYS_URL]: currysPage('159.00'),
    [CURRYS_OTHER_URL]: currysPage('75.00', '10888888', { name: 'Examplecorp Stand-In Webcam', mpn: 'EX-WEBCAM', gtin: '4006381333931' }),
  };
  const local = [SERVER, site.url].map((u) => `${u}/`);
  chrome = startChrome(join(temp, 'profile'), {
    onBrowserError: (tab, text) => fail(`browser error in ${tab}`, text.slice(0, 600)),
    onRequest: (tab, url, answered) => {
      // Chrome asks for a shop's icon by itself. The stand-in answers "not found", so it goes nowhere.
      if (tab === 'shop' && new URL(url).pathname === '/favicon.ico') return;
      if (answered || /^(chrome-extension|data|blob|about):/.test(url) || local.some((l) => url.startsWith(l))) return;
      shops.unexpected.push(`${tab}: ${url}`);
    },
  });
  const extensionId = await chrome.loadExtension(extension);
  // What the owner does by hand: copy the id Chrome shows into .env, then start the server.
  writeFileSync(envFile, `PRICEPILOT_EXTENSION_ID=${extensionId}\n`);
  await startServer();

  // The panel reads the tab in front in its own window. A page with no product comes first.
  const shop = await chrome.openTab('shop', CURRYS_HOME, { pages: shopPages });
  const panel = await chrome.openTab('side panel', `chrome-extension://${extensionId}/sidepanel.html`, { background: true, width: 380 });
  await until('side panel to open', () => panel.eval(`!!document.querySelector('header')`), 20_000);
  await panel.activate();
  const asked = () => shops.requests.map((r) => r.url);
  const robotsOf = (url) => `${new URL(url).origin}/robots.txt`;
  let contacted = [];
  /** Compare may still have the last product open. */
  const backToList = () =>
    until('the product list', async () => {
      if ((await panel.text()).includes("Paste a product page's address")) return true;
      await panel.click('button', 'All products');
      return false;
    }, PAGE_MS);

  await check('Compare: connects to the real server, and opening it contacts no shop', async () => {
    await panel.click('tab', 'Compare');
    await panel.shows(['No products yet'], { ms: PAGE_MS });
    equal(asked(), [], 'requests to shops');
  });
  await check('Compare: a pasted link is checked and its price shown', async () => {
    await panel.type("Paste a product page's address", `${SCAN_URL}?utm_source=mail&gclid=abc123#reviews`);
    await panel.click('button', 'Add product');
    await panel.shows(['Product from Scan, not read yet', 'Checking now'], { ms: PAGE_MS });
    await panel.shows([NAME, '£149.99', 'Only confirmed price', 'Read from shop'], { not: ['Checking now'], ms: CHECK_MS });
  });
  await check("Compare: another shop's page is matched and compared", async () => {
    await panel.click('button', NAME);
    await panel.type("Add another shop's page for this product", `${OVERCLOCKERS_URL}?ref=newsletter`);
    await panel.click('button', 'Add shop');
    await panel.shows(['Waiting to be checked'], { ms: PAGE_MS });
    await panel.shows(['£139.50', 'Cheapest', '£10.49 more', 'Same product: the barcode matches'], { not: ['Waiting to be checked'], ms: CHECK_MS });
  });
  await check('Compare: a shop that refuses us is explained, and the others still compared', async () => {
    await panel.type("Add another shop's page for this product", `${CURRYS_URL}?cmpid=email`);
    await panel.click('button', 'Add shop');
    await panel.shows(["Currys doesn't allow PricePilot to read its pages", "We won't try to get round that", '£139.50', '£149.99'], { ms: CHECK_MS });
    contacted = asked();
  });
  await check('Compare: refreshing inside 6 hours says the pages were kept, and asks no shop', async () => {
    await panel.click('button', 'Refresh prices');
    await panel.shows(['2 pages kept as they were', "Currys doesn't allow PricePilot, so we left it alone"], { ms: PAGE_MS });
    equal(asked(), contacted, 'requests to shops');
  });

  await check('This page: compares the open page with what was added', async () => {
    await shop.goto(CURRYS_URL);
    await shop.activate();
    await panel.click('tab', 'This page');
    await panel.shows([
      '£159.00', 'Seen on page', 'Overclockers UK is £19.50 cheaper than this page', '£139.50', '£149.99', 'Best other price',
      "That doesn't affect the Currys price above",
    ], { ms: PAGE_MS });
  });
  await check('This page: refreshing inside 6 hours keeps the prices and asks no shop', async () => {
    await panel.click('button', 'Refresh prices');
    await panel.shows(['Refresh prices', '£139.50', '£149.99'], { not: ['Checking now'], ms: PAGE_MS });
    equal(asked(), contacted, 'requests to shops');
  });
  await check('This page: a product added there appears under Compare, and the blocked shop is left alone', async () => {
    await shop.goto(CURRYS_OTHER_URL);
    await panel.shows(['Compare with other shops', '£75.00'], { ms: PAGE_MS });
    await panel.click('button', 'Compare with other shops');
    await panel.shows(['Nothing to compare yet', "Currys doesn't allow PricePilot"], { ms: PAGE_MS });
    await panel.activate();
    await panel.click('tab', 'Compare (2)');
    await backToList();
    await panel.shows([NAME, 'Product from Currys, not read yet', "so there's no price to show"], { ms: PAGE_MS });
    equal(asked(), contacted, 'requests to shops');
  });
  await check('another website cannot read the server', async () => {
    const other = await chrome.openTab('another site', `${site.url}/`, { newWindow: true });
    const result = await other.eval(`fetch('${SERVER}/api/products', { headers: { 'X-PricePilot': '1' } }).then((r) => 'answered ' + r.status, () => 'refused')`);
    equal(result, 'refused', 'request');
    await other.close();
  });
  await check('without the server, the panel says how to start it', async () => {
    await server.stop();
    server = null;
    await panel.eval('location.reload()');
    await panel.shows(["isn't running", 'npm.cmd run server'], { ms: PAGE_MS });
  });
  await check('after a restart the products and the block are remembered', async () => {
    await startServer();
    await panel.click('button', 'Try again');
    await panel.shows([NAME], { not: ["isn't running"], ms: PAGE_MS });
    await panel.click('button', NAME);
    await panel.shows(['£139.50', '£149.99', "Currys doesn't allow PricePilot"], { ms: PAGE_MS });
    equal(asked(), contacted, 'requests to shops');
  });
  await check('each shop was asked only for robots.txt and then the page, with nothing after a "?"', () => {
    for (const url of [SCAN_URL, OVERCLOCKERS_URL, CURRYS_URL]) {
      const own = shops.requests.filter((r) => new URL(r.url).origin === new URL(url).origin);
      equal(own.map((r) => r.url), [robotsOf(url), url], 'requests');
      const gap = own[1].at - own[0].end;
      if (gap < 10_000) throw new Error(`only ${gap} ms between requests to ${url}`);
    }
    equal(asked().filter((u) => u.includes('?')), [], 'addresses with a query string');
    equal(asked().length, 6, 'number of requests');
  });
  await check("no tracking codes, and no price seen in the browser, were saved by the server", () => {
    const saved = readFileSync(join(dataDir, 'tracked.json'), 'utf8');
    for (const s of ['utm_source', 'gclid', 'newsletter', 'cmpid', '15900', '7500']) if (saved.includes(s)) throw new Error(`found ${s}`);
  });

  // ── Watching prices ──
  const checkTargetsNow = () => panel.eval(`chrome.alarms.create('check-targets', { when: Date.now() })`);
  const shown = () => panel.eval(`chrome.notifications.getAll().then((all) => Object.keys(all))`);
  const restart = async (daysAhead) => {
    await server.stop();
    server = null;
    await startServer(daysAhead);
  };
  await check('a target price can be set, and says how far off it is', async () => {
    await panel.click('button', 'Set target');
    await panel.type(`Target price for ${NAME}`, '130');
    await panel.click('button', 'Save');
    await panel.shows(['Target saved', '£130.00', 'The best price is £9.50 above it'], { ms: PAGE_MS });
    await checkTargetsNow();
    await new Promise((r) => setTimeout(r, 3000));
    equal(await shown(), [], 'notifications before the price falls');
    equal(asked(), contacted, 'requests to shops');
  });
  await check('the next day, starting the server checks prices by itself, but not at the shop that refused', async () => {
    shops.pages[OVERCLOCKERS_URL] = html(overclockersPage('125.00'));
    await restart(1.1);
    await until('both shops to be asked', () => asked().length >= contacted.length + 4, CHECK_MS);
    equal(asked().slice(contacted.length).sort(), [SCAN_URL, OVERCLOCKERS_URL].flatMap((u) => [robotsOf(u), u]).sort(), 'requests the next day');
    contacted = asked();
    // Reopened on the same tab, as the panel remembers it.
    await panel.eval('location.reload()');
    await backToList();
    await panel.shows(['£125.00', 'Your target: £130.00 reached'], { ms: PAGE_MS });
  });
  await check('one notification says the target was reached, and it is not repeated', async () => {
    await checkTargetsNow();
    const [id] = await until('a notification', async () => {
      const ids = await shown();
      return ids.length > 0 && ids;
    }, PAGE_MS);
    equal((await shown()).length, 1, 'notifications');
    await panel.eval(`chrome.notifications.clear(${JSON.stringify(id)})`);
    await checkTargetsNow();
    await new Promise((r) => setTimeout(r, 3000));
    equal(await shown(), [], 'notifications the second time');
  });
  await check('with daily checks switched off, another day passes and no shop is asked', async () => {
    await panel.click('button', 'Settings');
    await panel.click('switch', 'Check prices once a day');
    await until('the switch to be off', () => panel.eval(`document.getElementById('daily-checks')?.getAttribute('aria-checked') === 'false'`), PAGE_MS);
    await restart(2.2);
    await new Promise((r) => setTimeout(r, 3000));
    equal(asked(), contacted, 'requests to shops');
  });
} catch (e) {
  fail(e.message);
} finally {
  clearTimeout(deadline);
  await cleanUp();
}
// Whatever else passed: nothing may have been asked for that wasn't planned.
if (shops.unexpected.length) fail('unexpected outside requests', shops.unexpected.join('\n        '));
else console.log('  ok    nothing tried to reach the internet');
console.log(failures ? `\n${failures} failed` : `\nThe real server and extension work together (${Math.round((Date.now() - started) / 1000)} seconds)`);
process.exit(failures ? 1 : 0);
