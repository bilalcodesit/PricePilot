import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '../..');

function vite(app, env, args, running) {
  return new Promise((done, fail) => {
    let output = '';
    const proc = spawn(process.execPath, [join(root, 'scripts/run.mjs'), 'vite', 'build', '--logLevel', 'warn', ...args], {
      cwd: join(root, app),
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(proc);
    for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => (output += d));
    proc.once('error', fail);
    proc.once('close', (code) => {
      running.delete(proc);
      code === 0 ? done() : fail(new Error(`Building ${app} failed:\n${output}`));
    });
  });
}

const filesIn = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));

/** The real project's address and key, if this computer has them, so we can be sure they aren't in the builds. */
function realSettings() {
  const found = [];
  for (const dir of ['.', 'extension', 'dashboard']) {
    for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
      const file = join(root, dir, name);
      if (!existsSync(file)) continue;
      for (const [, key, value] of readFileSync(file, 'utf8').matchAll(/^\s*(VITE_SUPABASE_\w+)\s*=\s*["']?([^\s"'#]+)/gm)) {
        found.push(key === 'VITE_SUPABASE_URL' ? value.replace(/^https?:\/\//, '').replace(/\/.*$/, '') : value);
      }
    }
  }
  return found.filter((v) => v.length > 8);
}

/** Refuse to go on unless a build talks to the stand-in and only to the stand-in. */
export function assertOnlyStandIn(name, dir, supabaseUrl, forbidden = realSettings()) {
  // Source maps quote example addresses from the library's own comments, and nothing runs them.
  const code = filesIn(dir).filter((f) => /\.(js|html|json)$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
  if (!code.includes(supabaseUrl)) throw new Error(`REFUSING TO RUN: the ${name} build doesn't contain the stand-in's address.`);
  const project = /[a-z0-9-]+\.supabase\.(co|in|red)\b/i.exec(code);
  if (project) throw new Error(`REFUSING TO RUN: the ${name} build contains a real Supabase address.`);
  if (forbidden.some((v) => code.includes(v))) throw new Error(`REFUSING TO RUN: the ${name} build contains a setting from .env.`);
}

/** Build both apps into `temp`. Never touches extension/dist or dashboard/dist. Empty Supabase settings leave accounts out. */
export async function buildApps(temp, { supabaseUrl, publicKey, dashboardUrl, mode = 'demo' }, running) {
  const env = {
    // Values set here win over any .env file.
    VITE_SUPABASE_URL: supabaseUrl,
    VITE_SUPABASE_ANON_KEY: publicKey,
    VITE_DASHBOARD_URL: dashboardUrl,
    VITE_PRICEPILOT_MODE: mode,
    NODE_ENV: 'production',
  };
  const [extension, content, dashboard] = ['extension', 'content', 'dashboard'].map((d) => join(temp, d));
  await Promise.all([
    vite('extension', env, ['--outDir', extension, '--emptyOutDir'], running),
    vite('extension', env, ['-c', 'vite.content.config.ts', '--outDir', content], running),
    vite('dashboard', env, ['--outDir', dashboard, '--emptyOutDir'], running),
  ]);
  copyFileSync(join(content, 'content.js'), join(extension, 'content.js'));
  assertOnlyStandIn('extension', extension, supabaseUrl);
  assertOnlyStandIn('dashboard', dashboard, supabaseUrl);
  return { extension, dashboard };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

/** Serves the built dashboard. */
export function serveDashboard(web, dir) {
  web.handle((req, res) => {
    const { pathname } = new URL(req.url, web.url);
    const file = resolve(dir, `.${pathname}`);
    const isFile = file.startsWith(dir + sep) && existsSync(file) && extname(file);
    if (!isFile && extname(pathname)) return res.writeHead(404).end();
    const send = isFile ? file : join(dir, 'index.html'); // the app works out its own pages
    res.writeHead(200, { 'Content-Type': TYPES[extname(send)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(readFileSync(send));
  });
}
