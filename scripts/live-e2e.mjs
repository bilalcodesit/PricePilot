/**
 * Runs the real price server, dashboard and extension together, in a temporary
 * Chrome with no internet. Only the shops are pretend: their pages are written
 * by hand, and any request nobody planned for fails the run. The 10-second wait
 * between requests to a shop is real, so this takes about a minute. Both apps
 * are built, and prices kept, in a temporary folder: .env, data/ and your own
 * builds aren't touched.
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
import { buildApps, serveDashboard } from './e2e/builds.mjs';
import { startChrome, until } from './e2e/chrome.mjs';
import { listen } from './e2e/http.mjs';

const TIME_LIMIT_MS = 300_000;
/** Long enough for robots.txt, the 10-second wait, the page, and the screen asking again. */
const CHECK_MS = 40_000;
/** For everything else. Opening a page can take several seconds on a busy computer. */
const PAGE_MS = 20_000;
const DASHBOARD = 'http://localhost:5173';
const SERVER = 'http://127.0.0.1:4317';
const NAME = 'Examplecorp Stand-In 2TB SSD';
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

/** As `npm run server` does it, apart from where data is kept and who answers for the shops. */
async function startServer() {
  const { origins, warning } = allowedOrigins(readExtensionId(envFile));
  if (warning) throw new Error(warning);
  const next = createPriceServer({
    dataDir,
    allowedOrigins: origins,
    fetch: shops.fetch,
    warn: (m) => fail('price server warning', m),
    logError: (m) => fail('price server error', m),
  });
  equal((await next.start()).url, SERVER, 'server address');
  server = next;
}

try {
  // Asked first, so a server that's already running is reported before the slow part.
  await startServer().catch((e) => {
    throw e.code === 'EADDRINUSE' ? new Error('Port 4317 is in use. Stop the PricePilot server (Ctrl+C in its window), then run this again.') : e;
  });
  await server.stop();
  server = null;

  const [site] = (webs = [await listen()]);
  const apps = await buildApps(temp, { supabaseUrl: '', publicKey: '', dashboardUrl: DASHBOARD, mode: 'live' }, building);
  serveDashboard(site, apps.dashboard);
  console.log(`  ok    both apps built in live mode (${Math.round((Date.now() - started) / 1000)} seconds)`);

  // What the shopper sees in their own browser, which Currys does allow.
  const shopPages = {
    [CURRYS_URL]: currysPage('159.00'),
    [CURRYS_OTHER_URL]: currysPage('75.00', '10888888', { name: 'Examplecorp Stand-In Webcam', mpn: 'EX-WEBCAM', gtin: '4006381333931' }),
  };
  const local = [DASHBOARD, SERVER, site.url].map((u) => `${u}/`);
  chrome = startChrome(join(temp, 'profile'), {
    onBrowserError: (tab, text) => fail(`browser error in ${tab}`, text.slice(0, 600)),
    // The dashboard keeps its real address, so the server's own list of who may use it is what's tested.
    hosts: { 'localhost:5173': new URL(site.url).host },
    onRequest: (tab, url, answered) => {
      if (answered || /^(chrome-extension|data|blob|about):/.test(url) || local.some((l) => url.startsWith(l))) return;
      shops.unexpected.push(`${tab}: ${url}`);
    },
  });
  const extensionId = await chrome.loadExtension(apps.extension);
  // What the owner does by hand: copy the id Chrome shows into .env, then start the server.
  writeFileSync(envFile, `PRICEPILOT_EXTENSION_ID=${extensionId}\n`);
  await startServer();

  const dash = await chrome.openTab('dashboard', `${DASHBOARD}/products`, { newWindow: true });
  const asked = () => shops.requests.map((r) => r.url);
  const robotsOf = (url) => `${new URL(url).origin}/robots.txt`;
  let contacted = [];
  let productPath = '';

  await check('dashboard: connects to the real server, and opening it contacts no shop', async () => {
    await dash.shows(['No products yet'], { ms: PAGE_MS });
    equal(asked(), [], 'requests to shops');
  });
  await check('dashboard: a pasted link is checked and its price shown', async () => {
    await dash.type("Paste a product page's address", `${SCAN_URL}?utm_source=mail&gclid=abc123#reviews`);
    await dash.click('button', 'Add product');
    await dash.shows(['Product from Scan, not read yet', 'Checking now'], { ms: PAGE_MS });
    await dash.shows([NAME, '£149.99', 'Only confirmed price', 'Read from shop'], { not: ['Checking now'], ms: CHECK_MS });
  });
  await check("dashboard: another shop's page is matched and compared", async () => {
    await dash.click('link', NAME);
    await dash.type("Add another shop's page for this product", `${OVERCLOCKERS_URL}?ref=newsletter`);
    await dash.click('button', 'Add shop');
    await dash.shows(['Waiting to be checked'], { ms: PAGE_MS });
    await dash.shows(['£139.50', 'Cheapest', '£10.49 more', 'Same product: the barcode matches'], { not: ['Waiting to be checked'], ms: CHECK_MS });
    productPath = await dash.eval('location.pathname');
  });
  await check('dashboard: a shop that refuses us is explained, and the others still compared', async () => {
    await dash.type("Add another shop's page for this product", `${CURRYS_URL}?cmpid=email`);
    await dash.click('button', 'Add shop');
    await dash.shows(["Currys doesn't allow PricePilot to read its pages", "We won't try to get round that", '£139.50', '£149.99'], { ms: CHECK_MS });
    contacted = asked();
  });

  // The panel reads the tab in front in its own window.
  const shop = await chrome.openTab('shop', CURRYS_URL, { pages: shopPages });
  const panel = await chrome.openTab('side panel', `chrome-extension://${extensionId}/sidepanel.html`, { background: true, width: 380 });
  await shop.activate();
  await until('side panel to open', () => panel.eval(`!!document.querySelector('header')`), 20_000);

  await check('extension: compares the open page with what the dashboard tracked', async () => {
    await panel.shows([
      '£159.00', 'Seen on page', 'Overclockers UK is £19.50 cheaper than this page', '£139.50', '£149.99', 'Best other price',
      "That doesn't affect the Currys price above",
    ], { ms: PAGE_MS });
  });
  await check('extension: refreshing inside 6 hours keeps the prices and asks no shop', async () => {
    await panel.click('button', 'Refresh prices');
    await panel.shows(['Refresh prices', '£139.50', '£149.99'], { not: ['Checking now'], ms: PAGE_MS });
    equal(asked(), contacted, 'requests to shops');
  });
  await check('extension: its dashboard link opens the same product', async () => {
    const link = await panel.eval(`[...document.querySelectorAll('a')].find((a) => a.innerText === 'Open on the dashboard')?.href`);
    equal(link, DASHBOARD + productPath, 'link');
    await dash.goto(link);
    await dash.shows([NAME, '£139.50', '£149.99'], { ms: PAGE_MS });
  });
  await check('dashboard: refreshing says the pages were kept as they were', async () => {
    await dash.click('button', 'Refresh prices');
    await dash.shows(['2 pages kept as they were', "Currys doesn't allow PricePilot, so we left it alone"], { ms: PAGE_MS });
    equal(asked(), contacted, 'requests to shops');
  });
  await check('extension: a product added there appears on the dashboard, and the blocked shop is left alone', async () => {
    await shop.goto(CURRYS_OTHER_URL);
    await panel.shows(['Compare with other shops', '£75.00'], { ms: PAGE_MS });
    await panel.click('button', 'Compare with other shops');
    await panel.shows(['Nothing to compare yet', "Currys doesn't allow PricePilot"], { ms: PAGE_MS });
    await dash.goto(`${DASHBOARD}/products`);
    await dash.shows([NAME, 'Product from Currys, not read yet', "so there's no price to show"], { ms: PAGE_MS });
    equal(asked(), contacted, 'requests to shops');
  });
  await check('another website cannot read the server', async () => {
    const other = await chrome.openTab('another site', `${site.url}/`, { newWindow: true });
    const result = await other.eval(`fetch('${SERVER}/api/products', { headers: { 'X-PricePilot': '1' } }).then((r) => 'answered ' + r.status, () => 'refused')`);
    equal(result, 'refused', 'request');
    await other.close();
  });
  await check('without the server, both apps say how to start it', async () => {
    await server.stop();
    server = null;
    for (const tab of [dash, panel]) {
      await tab.eval('location.reload()');
      await tab.shows(["isn't running", 'npm.cmd run server'], { ms: PAGE_MS });
    }
  });
  await check('after a restart the products and the block are remembered', async () => {
    await startServer();
    await dash.goto(DASHBOARD + productPath);
    await dash.shows([NAME, '£139.50', '£149.99', "Currys doesn't allow PricePilot"], { ms: PAGE_MS });
    await panel.click('button', 'Try again');
    await panel.shows(["Currys doesn't allow PricePilot"], { not: ["isn't running"], ms: PAGE_MS });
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
} catch (e) {
  fail(e.message);
} finally {
  clearTimeout(deadline);
  await cleanUp();
}
// Whatever else passed: nothing may have been asked for that wasn't planned.
if (shops.unexpected.length) fail('unexpected outside requests', shops.unexpected.join('\n        '));
else console.log('  ok    nothing tried to reach the internet');
console.log(failures ? `\n${failures} failed` : `\nThe real server, dashboard and extension work together (${Math.round((Date.now() - started) / 1000)} seconds)`);
process.exit(failures ? 1 : 0);
