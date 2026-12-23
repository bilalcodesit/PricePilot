/**
 * Drives a temporary, invisible Chrome over a pipe (as extension-smoke.mjs
 * does), and finds things on screen the way a person or screen reader would: by
 * their role and name.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(what, fn, ms = 5000) {
  const end = Date.now() + ms;
  let last;
  do {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e.message;
    }
    await sleep(50);
  } while (Date.now() < end);
  throw new Error(`Timed out: ${what} (last: ${String(last).replace(/\s+/g, ' ').slice(0, 600)})`);
}

/**
 * `hosts` gives some addresses a home on this computer, such as { 'localhost:5173': '127.0.0.1:50123' }.
 * `onRequest` is told every address each tab asks for, and whether `pages` had an answer for it.
 */
export function startChrome(profile, { onBrowserError, hosts = {}, onRequest }) {
  const chrome = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].find((p) => p && existsSync(p));
  if (!chrome) throw new Error('Chrome not found. Set CHROME_PATH.');

  const proc = spawn(
    chrome,
    ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run',
      '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
      '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
      // No internet: every name except this computer's own address fails to resolve.
      `--host-resolver-rules=${Object.entries(hosts).map(([from, to]) => `MAP ${from} ${to}, `).join('')}MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
      `--user-data-dir=${profile}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );

  let nextId = 0;
  let buffer = '';
  const pending = new Map();
  const handlers = [];
  const exited = new Promise((r) => proc.once('exit', r));
  void exited.then(() => {
    for (const { fail, method } of pending.values()) fail(new Error(`${method}: Chrome closed`));
    pending.clear();
  });
  /** On Windows, ending Chrome alone can leave its helper processes running, holding its files open. */
  function kill() {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    proc.kill();
  }
  proc.stdio[3].on('error', () => {}); // Chrome closed first
  proc.stdio[4].setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split('\0');
    buffer = parts.pop();
    for (const p of parts) {
      const m = JSON.parse(p);
      if (!m.id) {
        handlers.forEach((h) => h(m));
        continue;
      }
      const { ok, fail, method } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result);
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, fail) => {
      const id = ++nextId;
      pending.set(id, { ok, fail, method });
      proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });

  async function openTab(name, url, { background = false, newWindow = false, width = 1280, height = 900, pages } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', background, newWindow });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = (m, p) => send(m, p, sessionId);

    handlers.push((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        onBrowserError(name, d.exception?.description ?? d.text);
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        onBrowserError(name, m.params.args.map((a) => a.description ?? a.value).join(' '));
      }
      if (m.method === 'Network.requestWillBeSent') onRequest?.(name, m.params.request.url, !!pages?.[m.params.request.url]);
      if (m.method === 'Fetch.requestPaused') {
        const { request, requestId } = m.params;
        const body = pages[request.url];
        void page('Fetch.fulfillRequest', {
          requestId,
          responseCode: body ? 200 : 404,
          responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
          body: Buffer.from(body ?? '').toString('base64'),
        }).catch(() => {});
      }
    });

    async function evaluate(expression) {
      const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    }

    /** Elements with this role and exact name, as assistive technology sees them. */
    async function find(role, accessibleName, inside) {
      const { result } = await page('Runtime.evaluate', { expression: inside ?? 'document' });
      if (!result.objectId) return [];
      const { nodes } = await page('Accessibility.queryAXTree', { objectId: result.objectId, role, accessibleName });
      return nodes.filter((n) => !n.ignored);
    }
    /** Call `fn` on the one matching element, waiting for it to appear and be usable. */
    async function act(role, accessibleName, fn, inside) {
      await until(`${role} "${accessibleName}" in ${name}`, async () => {
        const nodes = await find(role, accessibleName, inside);
        if (nodes.length !== 1) throw new Error(`${nodes.length} found on: ${await tab.text()}`);
        const { object } = await page('DOM.resolveNode', { backendNodeId: nodes[0].backendDOMNodeId });
        const { result, exceptionDetails } = await page('Runtime.callFunctionOn', {
          objectId: object.objectId,
          functionDeclaration: `function () { if (this.disabled) return false; (${fn}).call(this); return true; }`,
          returnByValue: true,
        });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
        return result.value;
      });
    }

    const tab = {
      name,
      targetId,
      eval: evaluate,
      text: () => evaluate('document.body?.innerText ?? ""'),
      /** The table row or list item containing this text, for `click`. */
      rowWith: (text) => `[...document.querySelectorAll('tr, li')].find((r) => r.innerText.includes(${JSON.stringify(text)}))`,
      goto: async (to) => {
        const { errorText } = await page('Page.navigate', { url: to });
        if (errorText) throw new Error(`${to}: ${errorText}`);
      },
      click: (role, label, inside) => act(role, label, 'function () { this.click(); }', inside),
      async type(label, value) {
        await act('textbox', label, 'function () { this.focus(); this.select(); }');
        await page('Input.insertText', { text: value });
      },
      find,
      /** Wait until every piece of text is on screen, and none of `not`. */
      shows: (texts, { not = [], ms } = {}) =>
        until(`${name} to show ${JSON.stringify(texts)}${not.length ? ` without ${JSON.stringify(not)}` : ''}`, async () => {
          const t = await tab.text();
          return (texts.every((x) => t.includes(x)) && !not.some((x) => t.includes(x))) || Promise.reject(new Error(t));
        }, ms),
      /** Coming back to the window. Hidden Chrome windows never really gain focus. */
      refocus: () => evaluate(`window.dispatchEvent(new Event('focus'))`),
      activate: () => send('Target.activateTarget', { targetId }),
      close: () => send('Target.closeTarget', { targetId }),
    };

    await Promise.all([page('Page.enable'), page('Runtime.enable'), page('DOM.enable'), page('Accessibility.enable')]);
    if (onRequest) await page('Network.enable');
    await page('Emulation.setFocusEmulationEnabled', { enabled: true });
    await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    if (pages) await page('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    if (url) await tab.goto(url);
    return tab;
  }

  return {
    openTab,
    loadExtension: async (path) => (await send('Extensions.loadUnpacked', { path })).id,
    async close() {
      await Promise.race([send('Browser.close').catch(() => {}), sleep(2000)]);
      await Promise.race([exited, sleep(3000)]);
      kill();
      await Promise.race([exited, sleep(3000)]); // until then its folder can't be removed
    },
    kill,
  };
}
