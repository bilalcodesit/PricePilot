/**
 * Builds the extension twice (demo and live) into a temporary folder, loads each
 * into a throwaway Chrome profile and checks it end to end. extension/dist and
 * .env are left alone. The shop page is a local stand-in served at a Currys
 * address inside this browser only, and live prices come from a stand-in for the
 * local server; nothing is requested from any shop.
 *
 *   npm run test:extension
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const chrome = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => p && existsSync(p));
if (!chrome) throw new Error('Chrome not found. Set CHROME_PATH.');

const temp = mkdtempSync(join(tmpdir(), 'pricepilot-smoke-'));
const removeTemp = () => {
  try { rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.log(`  (left a temporary folder behind: ${temp}: ${e.code})`); }
};
const profile = join(temp, 'profile');

/** Builds the extension in one mode, without accounts, and returns its folder. */
async function build(mode) {
  const dir = join(temp, mode);
  // Values set here win over any .env file.
  const env = { ...process.env, VITE_PRICEPILOT_MODE: mode, VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_DASHBOARD_URL: 'http://localhost:5173', NODE_ENV: 'production' };
  for (const args of [['--emptyOutDir'], ['-c', 'vite.content.config.ts']]) {
    await new Promise((done, fail) => {
      let output = '';
      const vite = spawn(process.execPath, [join(root, 'scripts/run.mjs'), 'vite', 'build', '--logLevel', 'warn', '--outDir', dir, ...args], { cwd: join(root, 'extension'), env });
      for (const s of [vite.stdout, vite.stderr]) s.on('data', (d) => (output += d));
      vite.once('error', fail);
      vite.once('close', (code) => (code === 0 ? done() : fail(new Error(`The ${mode} build failed:\n${output}`))));
    });
  }
  return dir;
}

// ── A stand-in for the local price server (packages/shared/src/live.ts) ──
const price = {
  requests: [],
  /** The only extension it answers, like PRICEPILOT_EXTENSION_ID. */
  extensionId: null,
  products: [],
};
const now = () => new Date().toISOString();
const listing = (id, retailer, url, over) => ({ id, retailer, url, addedAt: now(), latest: null, problem: null, match: 'unknown', stale: false, checking: false, ...over });
const read = (pence, mpn) => ({
  title: 'Sony WH-1000XM5 (made up for this check)', brand: 'Sony', identifiers: { mpn }, price: { amount: pence, currency: 'GBP' },
  deliveryCost: null, availability: 'in_stock', confidence: 'high', source: 'scraped', checkedAt: now(),
});
const priceServer = createServer(async (req, res) => {
  const { origin } = req.headers;
  price.requests.push({ method: req.method, path: req.url, origin, header: req.headers['x-pricepilot'] });
  const answer = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(body && JSON.stringify(body));
  if (!price.extensionId || origin !== `chrome-extension://${price.extensionId}`) return answer(403, { error: { code: 'forbidden', message: 'Not allowed.' } });
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') {
    return res.writeHead(204, { 'Access-Control-Allow-Headers': 'X-PricePilot, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE' }).end();
  }
  if (req.headers['x-pricepilot'] !== '1') return answer(403, { error: { code: 'forbidden', message: 'Not allowed.' } });
  let body = '';
  for await (const chunk of req) body += chunk;
  const [product] = price.products;
  if (req.method === 'GET' && req.url === '/api/products') return answer(200, { products: price.products });
  if (req.method === 'POST' && req.url === '/api/products') {
    price.products = [{ id: 'p1', name: null, brand: null, addedAt: now(), ranked: [], beforeDelivery: false, history: [], listings: [listing('own', 'currys', JSON.parse(body).url, { match: 'reference', checking: true })] }];
    return answer(201, price.products[0]);
  }
  if (product && req.method === 'POST' && req.url === '/api/products/p1/refresh') {
    product.listings.forEach((l) => (l.checking = true));
    return answer(202, product);
  }
  if (product && req.method === 'GET' && req.url === '/api/products/p1') {
    // The check has finished: Currys refuses, Scan has dropped its price.
    for (const l of product.listings) {
      if (l.checking && l.retailer === 'currys') l.problem = { kind: 'blocked', until: new Date(Date.now() + 86_400_000).toISOString() };
      if (l.checking && l.retailer === 'scan') l.latest = read(26900, 'WH1000XM5B.CE7');
      l.checking = false;
    }
    return answer(200, product);
  }
  answer(404, { error: { code: 'not_found', message: 'Not found.' } });
});

let demoBuild, liveBuild;
try {
  await new Promise((ok, fail) => priceServer.once('error', fail).listen(4317, '127.0.0.1', ok));
  demoBuild = await build('demo');
  liveBuild = await build('live');
} catch (e) {
  console.log(e.code === 'EADDRINUSE' ? 'Port 4317 is in use. Stop the PricePilot server (Ctrl+C in its window), then run this again.' : e.message);
  removeTemp();
  process.exit(1);
}

const proc = spawn(
  chrome,
  ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking',
    // Extension pages run in background tabs here; stop Chrome slowing or pausing them.
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
);

// ── Minimal DevTools protocol client over the pipe ──
let failures = 0;
let nextId = 0;
let buffer = '';
const pending = new Map();
const handlers = [];
proc.stdio[4].setEncoding('utf8').on('data', (chunk) => {
  buffer += chunk;
  const parts = buffer.split('\0');
  buffer = parts.pop();
  for (const p of parts) {
    const m = JSON.parse(p);
    if (m.id) {
      const { ok, fail, method } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result);
    } else handlers.forEach((h) => h(m));
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((ok, fail) => {
    const id = ++nextId;
    pending.set(id, { ok, fail, method });
    proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });

async function openTab(url, { background = false, width = 1280, height = 800 } = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', background });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const tab = {
    targetId,
    send: (m, p) => send(m, p, sessionId),
    async eval(expression) {
      const r = await tab.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    text: () => tab.eval('document.body.innerText'),
    goto: (u) => tab.send('Page.navigate', { url: u }),
    close: () => send('Target.closeTarget', { targetId }),
    sessionId,
  };
  await tab.send('Page.enable');
  await tab.send('Runtime.enable');
  await tab.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  handlers.push((m) => {
    if (m.sessionId !== sessionId) return;
    const error = m.method === 'Runtime.exceptionThrown' ? m.params.exceptionDetails.exception?.description
      : m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error' ? m.params.args.map((a) => a.description ?? a.value).join(' ') : null;
    if (error) { failures++; console.log(`  FAIL  browser error: ${error.slice(0, 600)}`); }
  });
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  if (url) await tab.goto(url);
  return tab;
}

async function until(what, fn, ms = 4000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e.message;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what} (last: ${String(last).replace(/\s+/g, ' ').slice(0, 300)})`);
}

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}

const PRODUCT = 'https://www.currys.co.uk/products/sony-wh1000xm5-wireless-headphones-black-10239123.html';
const fixture = readFileSync(join(root, 'extension/src/content/fixtures/currys-product.html'), 'utf8');
const PAGES = {
  '/': '<h1>Home</h1>',
  '/products/sony-wh1000xm5-wireless-headphones-black-10239123.html': fixture,
  '/products/bosch-kettle-10111111.html': fixture
    .replaceAll('SONY WH-1000XM5 Wireless Bluetooth Noise-Cancelling Headphones - Black', 'BOSCH Styline Jug Kettle')
    .replace('10239123', '10111111').replace('"SONY"', '"BOSCH"').replace('279.00', '64.99').replace('InStock', 'OutOfStock'),
  '/products/unreadable-10222222.html': '<h1>Something</h1><p>£10.00</p>',
};

/** A built script plus everything it imports, as one string. */
function bundle(file, seen = new Set()) {
  if (seen.has(file)) return '';
  seen.add(file);
  const code = readFileSync(file, 'utf8');
  const imports = [...code.matchAll(/(?:from|import)\s*\(?\s*["'`](\.[^"'`]+)["'`]/g)].map((m) => resolve(dirname(file), m[1]));
  return code + imports.map((i) => bundle(i, seen)).join('');
}

await check('sign-in code stays out of the background worker and shop pages', () => {
  for (const [file, maxKb] of [['background.js', 60], ['content.js', 60]]) {
    const code = bundle(join(demoBuild, file));
    if (/supabase|auth\/v1/i.test(code)) throw new Error(`${file} contains sign-in code`);
    if (code.length > maxKb * 1024) throw new Error(`${file} is ${Math.round(code.length / 1024)} KB with its imports`);
  }
});

await check('only the side panel can reach the price server, with no extra permission', () => {
  for (const file of ['background.js', 'content.js']) {
    if (/4317|X-PricePilot/i.test(bundle(join(liveBuild, file)))) throw new Error(`${file} contains the price server's address`);
  }
  const m = JSON.parse(readFileSync(join(liveBuild, 'manifest.json'), 'utf8'));
  const asked = JSON.stringify([m.permissions, m.host_permissions, m.optional_permissions, m.optional_host_permissions]);
  if (asked !== '[["storage","sidePanel"],null,null,null]') throw new Error(`permissions: ${asked}`);
});

/** A tab where every address is answered by our stand-in pages, never the internet. */
async function openShop(pages) {
  const shop = await openTab(null);
  handlers.push((m) => {
    if (m.method !== 'Fetch.requestPaused' || m.sessionId !== shop.sessionId) return;
    const body = pages[new URL(m.params.request.url).pathname];
    void shop.send('Fetch.fulfillRequest', {
      requestId: m.params.requestId,
      responseCode: body ? 200 : 404,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
      body: Buffer.from(body ?? '').toString('base64'),
    });
  });
  await shop.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  return shop;
}

const deadline = setTimeout(() => { console.log('  FAIL  took longer than 90 seconds'); proc.kill(); removeTemp(); process.exit(1); }, 90_000);
try {
  const { id } = await send('Extensions.loadUnpacked', { path: demoBuild });
  const shop = await openShop(PAGES);
  // Our content script's own context inside the shop page.
  let contentContext = null;
  handlers.push((m) => {
    if (m.sessionId !== shop.sessionId) return;
    if (m.method === 'Runtime.executionContextsCleared') contentContext = null;
    const c = m.method === 'Runtime.executionContextCreated' && m.params.context;
    if (c && c.auxData?.type === 'isolated' && c.origin === `chrome-extension://${id}`) contentContext = c.uniqueId;
  });
  await shop.goto(PRODUCT);

  const popup = await openTab(`chrome-extension://${id}/popup.html`, { background: true, width: 380, height: 600 });
  await send('Target.activateTarget', { targetId: shop.targetId });
  const panel = await openTab(`chrome-extension://${id}/sidepanel.html`, { background: true, width: 380, height: 900 });
  await send('Target.activateTarget', { targetId: shop.targetId });
  await panel.eval(`chrome.storage.session.set({ panelTab: 'page' })`);
  const shows = (tab, ...bits) => until(`"${bits.join('", "')}" on screen`, async () => {
    const t = await tab.text();
    return bits.every((b) => t.includes(b)) || Promise.reject(new Error(t));
  });
  const badge = () => popup.eval(`chrome.tabs.query({active:true,currentWindow:true}).then(([t]) => chrome.action.getBadgeText({tabId:t.id}))`);

  // A brand-new Chrome profile can take several seconds to open its first
  // extension page. Wait for that here so the checks below time only our code.
  for (const tab of [popup, panel]) {
    await until('extension page to open', () => tab.eval(`!!document.querySelector('header')`), 20_000);
  }

  await check('price is read from the page and shown in the popup', async () => {
    await shows(popup, 'SONY WH-1000XM5', '£279.00', 'Seen on page', 'In stock');
  });
  await check('our own font is used', () => until('Archivo', () =>
    popup.eval(`document.fonts.check('16px "Archivo Variable"') && getComputedStyle(document.querySelector('h2')).fontFamily.includes('Archivo')`)));
  await check('side panel shows the same product', async () => {
    await shows(panel, 'SONY WH-1000XM5', '£279.00');
  });
  const click = (tab, label) => until(`button "${label}"`, () => tab.eval(`(() => {
    const b = [...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith(${JSON.stringify(label)}));
    b?.click(); return !!b; })()`));
  await check('the product can be saved, and appears in the Watchlist tab', async () => {
    await click(popup, 'Save to watchlist');
    await shows(popup, 'Saved · Remove');
    await click(panel, 'Watchlist (1)');
    await shows(panel, 'SONY WH-1000XM5', '£279.00', 'Seen on page', 'just now');
  });
  await check('shop pages cannot read extension storage', async () => {
    await until('content script', () => contentContext);
    const { result } = await shop.send('Runtime.evaluate', {
      uniqueContextId: contentContext, awaitPromise: true, returnByValue: true,
      expression: `chrome.storage.local.get(null).then((s) => 'READ ' + Object.keys(s), (e) => 'blocked: ' + e.message)`,
    });
    if (!String(result.value).startsWith('blocked')) throw new Error(`content script result: ${result.value}`);
    const mine = await panel.eval(`chrome.storage.local.get('watchlist').then((s) => s.watchlist.length)`);
    if (mine !== 1) throw new Error('our own pages cannot read it either');
  });
  await check('toolbar badge is set', () => until('badge', async () => (await badge()) === '£'));
  await check('a price change on the page is picked up', async () => {
    await shop.eval(`(() => { const s = document.querySelectorAll('script[type="application/ld+json"]')[1];
      s.textContent = s.textContent.replace('279.00', '249.00');
      document.querySelector('.price').textContent = '£249.00'; })()`);
    await shows(popup, '£249.00');
  });
  await check('the saved price follows, and saving survives a reload', async () => {
    await shows(panel, '£249.00', 'Seen on page');
    await panel.eval('location.reload()');
    await shows(panel, 'Watchlist (1)', 'SONY WH-1000XM5', '£249.00');
  });
  await check('changing address without reloading never shows the old product', async () => {
    await shop.eval(`history.pushState({}, '', '/products/bosch-kettle-10111111.html'); document.querySelector('h1').textContent = 'BOSCH Kettle'`);
    await shows(popup, "We can't read this price");
  });
  await check('a new page replaces the old product', async () => {
    await shop.goto('https://www.currys.co.uk/products/bosch-kettle-10111111.html');
    await shows(popup, 'BOSCH Styline Jug Kettle', '£64.99', 'Out of stock', 'nothing to compare');
  });
  await check('an unreadable page says so and clears the badge', async () => {
    await shop.goto('https://www.currys.co.uk/products/unreadable-10222222.html');
    await shows(popup, "We can't read this price");
    await until('badge cleared', async () => (await badge()) === '');
  });
  await check('non-product pages show the starting screen', async () => {
    await shop.goto('https://www.currys.co.uk/');
    await shows(popup, 'No product on this page', 'Or try a sample product');
  });
  await check('leaving for another site forgets the product', async () => {
    await shop.goto(PRODUCT);
    await shows(popup, '£279.00');
    await shop.goto('https://example.com/');
    await shows(popup, 'No product on this page');
  });
  await check('sample products still work', async () => {
    await popup.eval(`[...document.querySelectorAll('button')].find((b) => b.innerText.includes('WH-1000XM5')).click()`);
    await shows(popup, 'Sample data', 'Full analysis');
    await panel.eval(`chrome.storage.session.set({ panelTab: 'samples' })`);
    await shows(panel, 'Price comparison', 'Deal Score', 'Price history');
  });
  await check('returning to a product page beats an open sample', async () => {
    await shop.goto(PRODUCT);
    await shows(popup, 'Seen on page', 'See the sample comparison');
  });
  await check('closing the tab removes its stored product', async () => {
    await shop.close();
    await until('storage cleared', () =>
      popup.eval(`chrome.storage.session.get(null).then((s) => !Object.keys(s).some((k) => k.startsWith('detection:')))`));
  });
  await check('demo mode never contacts the price server', () => {
    if (price.requests.length) throw new Error(JSON.stringify(price.requests[0]));
  });

  // ── Live mode ──
  await popup.close();
  await panel.close();
  await send('Extensions.uninstall', { id });
  const live = (await send('Extensions.loadUnpacked', { path: liveBuild })).id;
  price.extensionId = live;
  // The stand-in shop page has no part number, which is what matches it to other shops.
  const liveShop = await openShop({ ...PAGES, [new URL(PRODUCT).pathname]: fixture.replace('"sku": "10239123"', '"sku": "10239123", "mpn": "WH1000XM5B.CE7"') });
  await liveShop.goto(PRODUCT);
  const side = await openTab(`chrome-extension://${live}/sidepanel.html`, { background: true, width: 380, height: 760 });
  await send('Target.activateTarget', { targetId: liveShop.targetId });
  await until('side panel to open', () => side.eval(`!!document.querySelector('header')`), 20_000);

  await check('live: the build decides the mode, whatever an older version stored', async () => {
    await side.eval(`chrome.storage.local.set({ settings: { dataMode: 'demo' } })`);
    await side.goto(`chrome-extension://${live}/sidepanel.html`);
    await shows(side, '£279.00', 'Seen on page', 'Compare with other shops');
    if (/Demo mode|Samples/.test(await side.text())) throw new Error('still in demo mode');
  });
  await check('live: comparing adds this page, and a shop that blocks us does not look broken', async () => {
    await click(side, 'Compare with other shops');
    await shows(side, 'Nothing to compare yet');
    await until('Currys blocked', async () => /leave it alone until/.test(await side.text()), 8000);
    await shows(side, '£279.00', "doesn't affect the Currys price");
  });
  await check("live: other shops' prices are compared, and unconfirmed ones left out", async () => {
    price.products[0].listings.push(
      listing('scan', 'scan', 'https://www.scan.co.uk/products/made-up', { match: 'unconfirmed', latest: read(28500, 'WH1000XM5B.CE7') }),
      listing('oc', 'overclockers', 'https://www.overclockers.co.uk/made-up.html', { match: 'unconfirmed', latest: read(9900, 'SOMETHING-ELSE') }),
    );
    await side.send('Page.reload');
    await shows(side, 'This page is £6.00 cheaper than the best other price', '£285.00', 'Best other price', 'Read from shop', 'Not confirmed as the same product');
  });
  await check('live: refreshing brings in a new price', async () => {
    await click(side, 'Refresh prices');
    await shows(side, 'Checking now');
    await until('new price', async () => (await side.text()).includes('Scan is £10.00 cheaper than this page'), 8000);
    const link = await side.eval(`[...document.querySelectorAll('a')].find((a) => a.innerText === 'Open on the dashboard')?.href`);
    if (link !== 'http://localhost:5173/products/p1') throw new Error(`dashboard link: ${link}`);
  });
  await check('live: every request came from the side panel with our header', () => {
    const wrong = price.requests.find((r) => r.origin !== `chrome-extension://${live}` || (r.method !== 'OPTIONS' && r.header !== '1'));
    if (!price.requests.length || wrong) throw new Error(JSON.stringify(wrong ?? 'no requests'));
  });
  await check('live: without the server it says how to start it, and the page price still shows', async () => {
    priceServer.close();
    priceServer.closeAllConnections();
    await side.send('Page.reload');
    await shows(side, "The price server isn't running", 'npm.cmd run server', '£279.00');
  });
} catch (e) {
  failures++;
  console.log(`  FAIL  ${e.message}`);
} finally {
  clearTimeout(deadline);
  const closed = new Promise((r) => proc.once('exit', r));
  await Promise.race([send('Browser.close').catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
  await Promise.race([closed, new Promise((r) => setTimeout(r, 15_000))]);
  proc.kill();
  removeTemp();
}
console.log(failures ? `\n${failures} failed` : '\nAll extension checks passed');
process.exit(failures ? 1 : 0);
