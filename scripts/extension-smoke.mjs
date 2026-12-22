/**
 * Loads the built extension into a throwaway Chrome profile and checks product
 * detection and saving end to end. The shop page is a local stand-in served at a Currys
 * address inside this browser only; nothing is requested from Currys.
 *
 *   npm run build:extension && npm run test:extension
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

const profile = mkdtempSync(join(tmpdir(), 'pricepilot-smoke-'));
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
    const code = bundle(join(root, 'extension/dist', file));
    if (/supabase|auth\/v1/i.test(code)) throw new Error(`${file} contains sign-in code`);
    if (code.length > maxKb * 1024) throw new Error(`${file} is ${Math.round(code.length / 1024)} KB with its imports`);
  }
});

const deadline = setTimeout(() => { console.log('  FAIL  took longer than 60 seconds'); proc.kill(); process.exit(1); }, 60_000);
try {
  const { id } = await send('Extensions.loadUnpacked', { path: join(root, 'extension/dist') });
  const shop = await openTab(null);
  // Our content script's own context inside the shop page.
  let contentContext = null;
  handlers.push((m) => {
    if (m.sessionId !== shop.sessionId) return;
    if (m.method === 'Runtime.executionContextsCleared') contentContext = null;
    const c = m.method === 'Runtime.executionContextCreated' && m.params.context;
    if (c && c.auxData?.type === 'isolated' && c.origin === `chrome-extension://${id}`) contentContext = c.uniqueId;
  });
  handlers.push((m) => {
    if (m.method !== 'Fetch.requestPaused' || m.sessionId !== shop.sessionId) return;
    const body = PAGES[new URL(m.params.request.url).pathname];
    void shop.send('Fetch.fulfillRequest', {
      requestId: m.params.requestId,
      responseCode: body ? 200 : 404,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
      body: Buffer.from(body ?? '').toString('base64'),
    });
  });
  await shop.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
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
} catch (e) {
  failures++;
  console.log(`  FAIL  ${e.message}`);
} finally {
  clearTimeout(deadline);
  const closed = new Promise((r) => proc.once('exit', r));
  await Promise.race([send('Browser.close').catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
  await Promise.race([closed, new Promise((r) => setTimeout(r, 3000))]);
  proc.kill();
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.log(`  (left a temporary folder behind: ${profile}: ${e.code})`); }
}
console.log(failures ? `\n${failures} failed` : '\nAll extension checks passed');
process.exit(failures ? 1 : 0);
