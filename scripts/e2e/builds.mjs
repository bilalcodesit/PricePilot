import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');

function vite(env, args, running) {
  return new Promise((done, fail) => {
    let output = '';
    const proc = spawn(process.execPath, [join(root, 'scripts/run.mjs'), 'vite', 'build', '--logLevel', 'warn', ...args], {
      cwd: join(root, 'extension'),
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(proc);
    for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => (output += d));
    proc.once('error', fail);
    proc.once('close', (code) => {
      running.delete(proc);
      code === 0 ? done() : fail(new Error(`Building the extension failed:\n${output}`));
    });
  });
}

const filesIn = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));

/** The real project's address and key, if this computer has them, so we can be sure they aren't in the builds. */
function realSettings() {
  const found = [];
  for (const dir of ['.', 'extension']) {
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
function assertOnlyStandIn(dir, supabaseUrl, forbidden = realSettings()) {
  // Source maps quote example addresses from the library's own comments, and nothing runs them.
  const code = filesIn(dir).filter((f) => /\.(js|html|json)$/.test(f)).map((f) => readFileSync(f, 'utf8')).join('\n');
  if (!code.includes(supabaseUrl)) throw new Error(`REFUSING TO RUN: the build doesn't contain the stand-in's address.`);
  const project = /[a-z0-9-]+\.supabase\.(co|in|red)\b/i.exec(code);
  if (project) throw new Error(`REFUSING TO RUN: the build contains a real Supabase address.`);
  if (forbidden.some((v) => code.includes(v))) throw new Error(`REFUSING TO RUN: the build contains a setting from .env.`);
}

/** Build the extension into `temp` and return its folder. Never touches extension/dist. Empty Supabase settings leave accounts out. */
export async function buildExtension(temp, { supabaseUrl, publicKey, mode = 'demo' }, running) {
  const env = {
    // Values set here win over any .env file.
    VITE_SUPABASE_URL: supabaseUrl,
    VITE_SUPABASE_ANON_KEY: publicKey,
    VITE_PRICEPILOT_MODE: mode,
    NODE_ENV: 'production',
  };
  const [extension, content] = ['extension', 'content'].map((d) => join(temp, d));
  await Promise.all([
    vite(env, ['--outDir', extension, '--emptyOutDir'], running),
    vite(env, ['-c', 'vite.content.config.ts', '--outDir', content], running),
  ]);
  copyFileSync(join(content, 'content.js'), join(extension, 'content.js'));
  assertOnlyStandIn(extension, supabaseUrl);
  return extension;
}
