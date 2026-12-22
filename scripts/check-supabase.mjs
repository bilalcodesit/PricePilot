/**
 * Checks that the Supabase project in .env is set up correctly. Run it after
 * following docs/SUPABASE_SETUP.md:
 *
 *   npm.cmd run check:supabase
 *
 * It acts as a signed-out visitor with only the public key, so it sees what
 * any stranger would. Every write it tries is deliberately invalid, so even a
 * badly set up project would not store anything. The key is never printed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const PRIVATE_TABLES = ['watchlist_items', 'comparison_history', 'notification_preferences', 'profiles'];
const CATALOGUE_TABLES = ['products', 'product_identifiers', 'retailer_listings', 'price_observations'];
const RUN_SQL = 'Run the database file in the SQL Editor (step 2 of docs/SUPABASE_SETUP.md).';
const RESTORE_RULES =
  'The access rules are missing or were changed. Do not use this project yet: ask your developer to check it, or start again with a new project.';

// Another file can be given for testing: node scripts/check-supabase.mjs path/to/.env
const envPath = resolve(process.argv[2] ?? resolve(import.meta.dirname, '../.env'));

/** A problem that makes the remaining checks pointless. */
class Stop extends Error {
  constructor(message, fix) {
    super(message);
    this.fix = fix;
  }
}

let failures = 0;
const pass = (message) => console.log(`PASS  ${message}`);
const fail = (message, fix) => {
  failures++;
  console.log(`FAIL  ${message}\n      What to do: ${fix}`);
};

function readSettings() {
  if (!existsSync(envPath)) {
    throw new Stop(
      'There is no .env file.',
      existsSync(`${envPath}.txt`)
        ? 'There is a file called ".env.txt". Rename it to ".env" (Windows added the .txt).'
        : 'Create it by copying .env.example (step 5 of docs/SUPABASE_SETUP.md).',
    );
  }
  // Notepad can add an invisible mark at the start, which would hide the first setting.
  const env = parseEnv(readFileSync(envPath, 'utf8').replace(/^\uFEFF/, ''));
  const url = env.VITE_SUPABASE_URL?.trim();
  const key = env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!url) throw new Stop('VITE_SUPABASE_URL is empty in .env.', 'Paste in the Project URL, then save the file.');
  if (!key) throw new Stop('VITE_SUPABASE_ANON_KEY is empty in .env.', 'Paste in the public key, then save the file.');
  checkKeyIsPublic(key);
  return { origin: checkUrl(url), key };
}

function checkUrl(raw) {
  const fix = 'It should look like https://abcdefgh.supabase.co with nothing after ".co".';
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Stop('VITE_SUPABASE_URL is not a web address.', fix);
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !isLocal) throw new Stop('VITE_SUPABASE_URL must start with https://', fix);
  if (url.hostname === 'supabase.com' || url.pathname !== '/' || url.search || url.hash) {
    throw new Stop('VITE_SUPABASE_URL is not the Project URL.', fix);
  }
  return url.origin;
}

/** The role written inside an older-style key, or null if it isn't one. */
function jwtRole(key) {
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role ?? null;
  } catch {
    return null;
  }
}

function checkKeyIsPublic(key) {
  const role = jwtRole(key);
  if (key.startsWith('sb_secret_') || role === 'service_role') {
    throw new Stop(
      'VITE_SUPABASE_ANON_KEY holds the SECRET key. Nothing was sent.',
      'Replace it in .env with the public key ("publishable" or "anon"). If you have already built or shared the app with ' +
        'the secret key in it, also replace the secret key in Supabase, under Project Settings > API Keys.',
    );
  }
  if (!key.startsWith('sb_publishable_') && role !== 'anon') {
    throw new Stop(
      'VITE_SUPABASE_ANON_KEY is not a Supabase public key.',
      'Copy it again. It starts with "sb_publishable_", or is a long "anon" key starting with "eyJ". Copy all of it.',
    );
  }
}

async function main() {
  const { origin, key } = readSettings();
  pass('.env has a project address and a public key');

  async function call(path, body) {
    let res;
    try {
      res = await fetch(origin + path, {
        method: body ? 'POST' : 'GET',
        headers: { apikey: key, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new Stop(
        'The project could not be reached.',
        'Check your internet connection and the Project URL. Free projects pause when unused: open the project on supabase.com and choose Restore if offered.',
      );
    }
    const data = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, data, code: data?.code };
  }

  const settings = await call('/auth/v1/settings');
  if (settings.status === 401 || settings.status === 403) {
    throw new Stop('The project did not accept the public key.', 'Copy the Project URL and the public key again, both from the same project.');
  }
  if (!settings.ok || typeof settings.data?.mailer_autoconfirm !== 'boolean') {
    throw new Stop(
      `The project answered, but not as expected (code ${settings.status}).`,
      'Open the project on supabase.com. If it is paused or still being created, restore it or wait a few minutes, then try again.',
    );
  }
  pass('The project is reachable and accepts the key');

  if (settings.data.external?.email === false || settings.data.disable_signup) {
    fail('New accounts with email and password are switched off', 'Switch on email sign-ups (step 3 of docs/SUPABASE_SETUP.md).');
  } else pass('People can create an account with email and password');
  if (settings.data.mailer_autoconfirm) {
    fail('New accounts are not asked to confirm their email', 'Switch on "Confirm email" (step 3 of docs/SUPABASE_SETUP.md).');
  } else pass('New accounts must confirm their email');

  // Postgres says 42501 when access is refused. PGRST205/202 mean "no such table/function".
  const refused = (r) => r.code === '42501';
  const missing = (r) => ['PGRST205', 'PGRST202', '42P01', '42883'].includes(r.code);
  const unexpected = (r) => `Try again in a minute. If it keeps happening, send this to your developer: status ${r.status}, code ${r.code ?? 'none'}.`;

  for (const table of [...PRIVATE_TABLES, ...CATALOGUE_TABLES]) {
    const isPrivate = PRIVATE_TABLES.includes(table);
    const read = await call(`/rest/v1/${table}?select=*&limit=1`);
    if (missing(read)) {
      fail(`${table}: the table does not exist`, RUN_SQL);
      continue;
    }
    if (isPrivate) {
      if (refused(read)) pass(`${table}: a signed-out visitor cannot read it`);
      else if (read.ok) fail(`${table}: a signed-out visitor is allowed to read it`, RESTORE_RULES);
      else fail(`${table}: could not be checked`, unexpected(read));
    } else if (read.ok) pass(`${table}: anyone can read it`);
    else if (refused(read)) fail(`${table}: visitors cannot read the catalogue`, RESTORE_RULES);
    else fail(`${table}: could not be checked`, unexpected(read));

    // An empty row breaks every table's own rules, so it can never be stored.
    // Permission is checked first, so only "refused" proves writing is blocked.
    const write = await call(`/rest/v1/${table}`, table === 'notification_preferences' ? { browser: null } : {});
    if (refused(write)) pass(`${table}: a signed-out visitor cannot write to it`);
    else if (write.ok || /^23/.test(write.code ?? '')) fail(`${table}: a signed-out visitor is allowed to write to it`, RESTORE_RULES);
    else fail(`${table}: writing could not be checked`, unexpected(write));
  }

  // Harmless: with only the public key there is no account to delete.
  const del = await call('/rest/v1/rpc/delete_my_account', {});
  if (refused(del)) pass('Account deletion is only for signed-in people');
  else if (missing(del)) fail('The account deletion function does not exist', RUN_SQL);
  else if (del.ok) fail('Account deletion can be called by signed-out visitors', RESTORE_RULES);
  else fail('Account deletion could not be checked', unexpected(del));
}

try {
  await main();
} catch (error) {
  if (!(error instanceof Stop)) throw error;
  fail(error.message, error.fix);
}

console.log(
  failures === 0
    ? '\nAll good. Now rebuild PricePilot (step 7 of docs/SUPABASE_SETUP.md).'
    : `\n${failures} ${failures === 1 ? 'problem' : 'problems'} found. Fix the first one, then run this again.`,
);
// Not process.exit(): on Windows that can cut off the text above.
process.exitCode = failures === 0 ? 0 : 1;
