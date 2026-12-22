/**
 * A local stand-in for Supabase, for rehearsing accounts with no internet.
 *
 * The database is real Postgres running the project's own migration files, so
 * the real permissions, row rules and triggers decide what is allowed. Only the
 * web server in front of it is imitated, and only the requests PricePilot makes.
 * Anything else is answered with an error and listed in `problems`: guessing
 * would let a check pass here and fail on the real thing.
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createTestDatabase } from '../../backend/src/database/testDatabase.ts';

export const PUBLIC_KEY = 'sb_publishable_stand_in_for_local_checks';

const API_VERSION = '2024-01-01';
const MIN_PASSWORD = 10;
const LINK_LIFETIME_MS = 60 * 60 * 1000;
/** Two windows may renew at the same moment. Supabase allows the old token for this long. */
const REUSE_MS = 10_000;

const token = () => randomBytes(16).toString('hex');
const sha256 = (text) => createHash('sha256').update(text).digest('base64url');
const quote = (name) => `"${name.replaceAll('"', '""')}"`;

/** A refusal the real service would also give. */
class Refusal extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    Object.assign(this, { status, code, extra });
  }
}
/** Something this stand-in doesn't imitate. */
class Unrecognised extends Error {}

const onlyKnown = (what, given, known) => {
  const extra = given.filter((k) => !known.includes(k));
  if (extra.length) throw new Unrecognised(`${what}: ${extra.join(', ')}`);
};

/** `web` comes from `listen()`, so its address can be built into the apps while the database starts. */
export async function startSupabase({ web, siteUrl }) {
  const { url } = web;
  const db = await createTestDatabase();
  await db.admin("set time zone 'UTC'");

  const types = new Map();
  for (const c of await db.admin(`
    select c.relname as table, a.attname as column, format_type(a.atttypid, a.atttypmod) as type
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped`)) {
    if (!types.has(c.table)) types.set(c.table, new Map());
    types.get(c.table).set(c.column, c.type);
  }

  const jwtSecret = token();
  /** id → { id, email, password, confirmedAt, createdAt }. Whether they exist is up to auth.users. */
  const people = new Map();
  const sessions = new Map(); // id → { userId }
  const refreshTokens = new Map(); // token → { sessionId, usedAt, next }
  const links = new Map(); // emailed token → { userId, type, challenge, at }
  const codes = new Map(); // code → { userId, challenge, at }
  const outbox = [];
  const problems = [];
  const log = [];
  const settings = { offline: false, delayMs: 0 };

  // ── Accounts (/auth/v1) ────────────────────────────────────────────────────

  function signJwt(claims) {
    const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const body = `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}`;
    return `${body}.${createHmac('sha256', jwtSecret).update(body).digest('base64url')}`;
  }
  /** The claims inside a token, or null if we didn't sign it. */
  function readJwt(jwt) {
    const [head, body, signature] = jwt.split('.');
    if (!signature || createHmac('sha256', jwtSecret).update(`${head}.${body}`).digest('base64url') !== signature) return null;
    return JSON.parse(Buffer.from(body, 'base64url').toString());
  }

  async function exists(userId) {
    return (await db.admin('select 1 from auth.users where id = $1', [userId])).length > 0;
  }
  async function findByEmail(email) {
    const [row] = await db.admin('select id from auth.users where email = $1', [String(email).toLowerCase()]);
    return row ? people.get(row.id) : undefined;
  }
  const describe = (p, identities = true) => ({
    id: p.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: p.email,
    phone: '',
    ...(p.confirmedAt ? { email_confirmed_at: p.confirmedAt, confirmed_at: p.confirmedAt } : { confirmation_sent_at: new Date().toISOString() }),
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
    identities: identities ? [{ id: p.id, user_id: p.id, provider: 'email' }] : [],
    created_at: p.createdAt,
    updated_at: new Date().toISOString(),
    is_anonymous: false,
  });

  function issue(person, sessionId, refreshToken) {
    const now = Math.floor(Date.now() / 1000);
    return {
      access_token: signJwt({ sub: person.id, role: 'authenticated', aud: 'authenticated', email: person.email, session_id: sessionId, iat: now, exp: now + 3600 }),
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: now + 3600,
      refresh_token: refreshToken,
      user: describe(person),
    };
  }
  function startSession(person) {
    const id = randomUUID();
    const refresh = token();
    sessions.set(id, { userId: person.id });
    refreshTokens.set(refresh, { sessionId: id, usedAt: null, next: null });
    return issue(person, id, refresh);
  }
  function endSessions(match) {
    for (const [id, s] of sessions) if (match(id, s)) sessions.delete(id);
    for (const [t, r] of refreshTokens) if (!sessions.has(r.sessionId)) refreshTokens.delete(t);
  }

  function sendEmail(person, type, query, body) {
    if (body.code_challenge_method !== 's256' || !body.code_challenge) throw new Unrecognised(`${type} without a PKCE challenge`);
    // Supabase only returns to addresses on its list, and otherwise uses the site's own.
    const wanted = query.get('redirect_to');
    const returnTo = wanted?.startsWith(`${siteUrl}/`) ? wanted : siteUrl;
    const id = `pkce_${token()}`;
    links.set(id, { userId: person.id, type, challenge: body.code_challenge, at: Date.now() });
    outbox.push({ to: person.email, type, link: `${url}/auth/v1/verify?${new URLSearchParams({ token: id, type, redirect_to: returnTo })}` });
  }

  function checkPassword(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
      throw new Refusal(422, 'weak_password', `Password should be at least ${MIN_PASSWORD} characters.`, { weak_password: { reasons: ['length'] } });
    }
  }

  /** Unlike the database, this looks up the session, so a revoked one is noticed at once. */
  async function signedInPerson(bearer) {
    const claims = bearer && readJwt(bearer);
    if (!claims) throw new Refusal(bearer ? 403 : 401, bearer ? 'bad_jwt' : 'no_authorization', 'invalid JWT');
    if (claims.exp * 1000 < Date.now()) throw new Refusal(403, 'bad_jwt', 'token is expired');
    if (!(await exists(claims.sub))) throw new Refusal(403, 'user_not_found', 'User from sub claim in JWT does not exist');
    if (!sessions.has(claims.session_id)) throw new Refusal(403, 'session_not_found', 'Session from session_id claim in JWT does not exist');
    return { person: people.get(claims.sub), sessionId: claims.session_id };
  }

  const META = 'gotrue_meta_security';
  const PKCE = ['code_challenge', 'code_challenge_method'];
  const authRoutes = {
    async 'POST signup'({ query, body }) {
      onlyKnown('sign-up query', [...query.keys()], ['redirect_to']);
      onlyKnown('sign-up body', Object.keys(body), ['email', 'password', 'data', META, ...PKCE]);
      const email = String(body.email).toLowerCase();
      checkPassword(body.password);
      const already = await findByEmail(email);
      // Looks just like a new account, so nobody can find out who has one.
      if (already?.confirmedAt) return [200, describe({ ...already, id: randomUUID(), confirmedAt: null }, false)];
      let person = already;
      if (!person) {
        const id = await db.signUp();
        await db.admin('update auth.users set email = $2 where id = $1', [id, email]);
        person = { id, email, password: body.password, confirmedAt: null, createdAt: new Date().toISOString() };
        people.set(id, person);
      }
      sendEmail(person, 'signup', query, body);
      return [200, describe(person)];
    },

    async 'POST recover'({ query, body }) {
      onlyKnown('recover query', [...query.keys()], ['redirect_to']);
      onlyKnown('recover body', Object.keys(body), ['email', META, ...PKCE]);
      const person = await findByEmail(body.email);
      if (person) sendEmail(person, 'recovery', query, body);
      return [200, {}];
    },

    /** The emailed link itself, opened by the browser. */
    async 'GET verify'({ query }) {
      onlyKnown('verify query', [...query.keys()], ['token', 'type', 'redirect_to']);
      const wanted = query.get('redirect_to') ?? siteUrl;
      const back = new URL(wanted.startsWith(`${siteUrl}/`) ? wanted : siteUrl);
      const link = links.get(query.get('token'));
      links.delete(query.get('token')); // works once
      if (!link || link.type !== query.get('type') || Date.now() - link.at > LINK_LIFETIME_MS || !(await exists(link.userId))) {
        const why = { error: 'access_denied', error_code: 'otp_expired', error_description: 'Email link is invalid or has expired' };
        for (const [k, v] of Object.entries(why)) back.searchParams.set(k, v);
        back.hash = new URLSearchParams(why).toString();
        return [303, null, { Location: back.href }];
      }
      people.get(link.userId).confirmedAt ??= new Date().toISOString();
      const code = randomUUID();
      codes.set(code, { userId: link.userId, challenge: link.challenge, at: Date.now() });
      back.searchParams.set('code', code);
      return [303, null, { Location: back.href }];
    },

    async 'POST token'({ query, body }) {
      onlyKnown('token query', [...query.keys()], ['grant_type']);
      const grant = query.get('grant_type');
      if (grant === 'password') {
        onlyKnown('sign-in body', Object.keys(body), ['email', 'password', META]);
        const person = await findByEmail(body.email);
        if (!person || person.password !== body.password) throw new Refusal(400, 'invalid_credentials', 'Invalid login credentials');
        if (!person.confirmedAt) throw new Refusal(400, 'email_not_confirmed', 'Email not confirmed');
        return [200, startSession(person)];
      }
      if (grant === 'pkce') {
        onlyKnown('code exchange body', Object.keys(body), ['auth_code', 'code_verifier']);
        const code = codes.get(body.auth_code);
        if (!code) throw new Refusal(404, 'flow_state_not_found', 'invalid flow state, no valid flow state found');
        if (sha256(body.code_verifier) !== code.challenge) {
          throw new Refusal(400, 'bad_code_verifier', 'code challenge does not match previously saved code verifier');
        }
        codes.delete(body.auth_code);
        return [200, startSession(people.get(code.userId))];
      }
      if (grant === 'refresh_token') {
        onlyKnown('renewal body', Object.keys(body), ['refresh_token']);
        const old = refreshTokens.get(body.refresh_token);
        const session = old && sessions.get(old.sessionId);
        if (!session || !(await exists(session.userId))) {
          throw new Refusal(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
        }
        if (old.usedAt && Date.now() - old.usedAt > REUSE_MS) {
          endSessions((id) => id === old.sessionId);
          throw new Refusal(400, 'refresh_token_already_used', 'Invalid Refresh Token: Already Used');
        }
        if (!old.next) {
          Object.assign(old, { usedAt: Date.now(), next: token() });
          refreshTokens.set(old.next, { sessionId: old.sessionId, usedAt: null, next: null });
        }
        return [200, issue(people.get(session.userId), old.sessionId, old.next)];
      }
      throw new Unrecognised(`grant_type ${grant}`);
    },

    async 'GET user'({ query, bearer }) {
      onlyKnown('user query', [...query.keys()], []);
      return [200, describe((await signedInPerson(bearer)).person)];
    },

    async 'PUT user'({ query, body, bearer }) {
      onlyKnown('user query', [...query.keys()], []);
      onlyKnown('user body', Object.keys(body), ['password', ...PKCE]);
      const { person, sessionId } = await signedInPerson(bearer);
      checkPassword(body.password);
      if (body.password === person.password) {
        throw new Refusal(422, 'same_password', 'New password should be different from the old password.');
      }
      person.password = body.password;
      endSessions((id, s) => s.userId === person.id && id !== sessionId); // other devices must sign in again
      return [200, describe(person)];
    },

    async 'POST logout'({ query, bearer }) {
      onlyKnown('logout query', [...query.keys()], ['scope']);
      const { person, sessionId } = await signedInPerson(bearer);
      const scope = query.get('scope') ?? 'global';
      if (scope === 'local') endSessions((id) => id === sessionId);
      else if (scope === 'global') endSessions((_, s) => s.userId === person.id);
      else throw new Unrecognised(`logout scope ${scope}`);
      return [204, null];
    },
  };

  // ── Data (/rest/v1) ────────────────────────────────────────────────────────

  /** Same choices as PostgREST for the codes our migration can produce. */
  function statusFor(code, signedIn) {
    if (code === '42501') return signedIn ? 403 : 401;
    if (code === '23503' || code === '23505') return 409;
    if (code === '42P01' || code === '42883') return 404;
    return /^(08|53)/.test(code) ? 503 : /^(XX|40|57)/.test(code) ? 500 : 400;
  }

  function readPrefer(header) {
    const prefer = Object.fromEntries((header ?? '').split(',').map((p) => p.trim()).filter(Boolean).map((p) => p.split('=')));
    onlyKnown('Prefer', Object.keys(prefer), ['resolution', 'return']);
    if (prefer.return && !['minimal', 'representation'].includes(prefer.return)) throw new Unrecognised(`return=${prefer.return}`);
    return prefer;
  }

  /** One request as one transaction, as whoever the token belongs to. */
  async function rest({ method, path, query, body, bearer, headers }) {
    let caller = 'anon';
    if (bearer && bearer !== PUBLIC_KEY) {
      // Only the signature and expiry are checked, as on the real thing: a
      // revoked session's token keeps working here until it expires.
      const claims = readJwt(bearer);
      if (!claims) throw new Refusal(401, 'PGRST301', 'No suitable key or wrong key type');
      if (claims.exp * 1000 < Date.now()) throw new Refusal(401, 'PGRST303', 'JWT expired');
      caller = { user: claims.sub };
    }
    const run = async (sql, params) => {
      try {
        return await db.as(caller, sql, params);
      } catch (e) {
        if (!e.code) throw e;
        throw new Refusal(statusFor(e.code, caller !== 'anon'), e.code, e.message, { details: e.detail ?? null, hint: e.hint ?? null });
      }
    };
    const prefer = readPrefer(headers.prefer);
    if (headers.accept && !['*/*', 'application/json'].includes(headers.accept)) throw new Unrecognised(`Accept ${headers.accept}`);

    if (path.startsWith('rpc/')) {
      const name = path.slice(4);
      if (method !== 'POST' || !/^[a-z_]+$/.test(name) || Object.keys(body ?? {}).length || [...query.keys()].length) {
        throw new Unrecognised(`${method} ${path} with arguments`);
      }
      const [fn] = await db.admin(`select prorettype = 'void'::regtype as void from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [name]);
      if (!fn) throw new Refusal(404, 'PGRST202', `Could not find the function public.${name} without parameters in the schema cache`);
      if (!fn.void) throw new Unrecognised(`rpc ${name} returns something`);
      await run(`select public.${quote(name)}()`);
      return [204, null];
    }

    const columns = types.get(path);
    if (!columns) throw new Refusal(404, 'PGRST205', `Could not find the table 'public.${path}' in the schema cache`);
    const table = `public.${quote(path)}`;
    const column = (name) => {
      const bare = name.replace(/^"(.*)"$/, '$1');
      if (!columns.has(bare)) throw new Refusal(400, 'PGRST204', `Could not find the '${bare}' column of '${path}' in the schema cache`);
      return bare;
    };
    const list = (text) => text.split(',').map(column);

    const params = [];
    const where = [];
    const RESERVED = ['select', 'order', 'limit', 'on_conflict', 'columns'];
    for (const [key, value] of query) {
      if (RESERVED.includes(key)) continue;
      const name = quote(column(key));
      const [, operator, operand] = /^(eq|in)\.(.*)$/s.exec(value) ?? [];
      if (operator === 'eq') where.push(`${name} = $${params.push(operand)}`);
      else if (operator === 'in' && /^\([a-z0-9,-]*\)$/.test(operand)) where.push(`${name} = any($${params.push(operand.slice(1, -1).split(',').filter(Boolean))})`);
      else throw new Unrecognised(`filter ${key}=${value}`);
    }
    const filter = where.length ? ` where ${where.join(' and ')}` : '';
    const wanted = query.has('select') ? list(query.get('select')).map(quote).join(', ') : null;
    const asJson = (sql) => `with r as (${sql}) select coalesce(json_agg(r), '[]')::text as body from r`;
    const allow = (...names) => onlyKnown(`${method} ${path} query`, RESERVED.filter((k) => query.has(k)), names);

    if (method === 'GET') {
      allow('select', 'order', 'limit');
      if (!wanted) throw new Unrecognised('select without columns');
      let sql = `select ${wanted} from ${table}${filter}`;
      if (query.has('order')) {
        const [, name, direction] = /^([a-z_]+)\.(asc|desc)$/.exec(query.get('order')) ?? [];
        if (!name) throw new Unrecognised(`order ${query.get('order')}`);
        sql += ` order by ${quote(column(name))} ${direction}`;
      }
      if (query.has('limit')) sql += ` limit ${Number.parseInt(query.get('limit'), 10)}`;
      return [200, (await run(asJson(sql), params))[0].body];
    }

    if (method === 'DELETE') {
      allow();
      if (!where.length) throw new Refusal(400, '21000', 'DELETE requires a WHERE clause');
      if (prefer.return === 'representation') throw new Unrecognised('delete returning rows');
      await run(`delete from ${table}${filter}`, params);
      return [204, null];
    }

    if (method !== 'POST' && method !== 'PATCH') throw new Unrecognised(`${method} ${path}`);
    const rows = Array.isArray(body) ? body : [body];
    const keys = Object.keys(rows[0] ?? {}).sort().join();
    if (!query.has('columns') && rows.some((r) => Object.keys(r).sort().join() !== keys)) {
      throw new Refusal(400, 'PGRST102', 'All object keys must match');
    }
    const names = query.has('columns') ? list(query.get('columns')) : Object.keys(rows[0] ?? {}).map(column);
    if (!names.length) throw new Unrecognised('nothing to write');
    const quoted = names.map(quote).join(', ');
    const payload = `json_to_recordset($${params.push(JSON.stringify(rows))}::json) as body(${names.map((n) => `${quote(n)} ${columns.get(n)}`).join(', ')})`;
    const back = prefer.return === 'representation';
    if (back !== !!wanted) throw new Unrecognised('returning rows without naming columns');

    let sql;
    if (method === 'PATCH') {
      allow('select');
      if (Array.isArray(body)) throw new Unrecognised('update with a list');
      if (!where.length) throw new Refusal(400, '21000', 'UPDATE requires a WHERE clause');
      const mine = where.map((w) => `${table}.${w}`).join(' and ');
      sql = `update ${table} set ${names.map((n) => `${quote(n)} = body.${quote(n)}`).join(', ')} from ${payload} where ${mine}`;
      const returning = back ? list(query.get('select')).map((n) => `${table}.${quote(n)}`).join(', ') : '1';
      const result = await run(asJson(`${sql} returning ${returning}`), params);
      return back ? [200, result[0].body] : [204, null];
    }

    allow('columns', 'on_conflict');
    if (where.length || back) throw new Unrecognised('insert with a filter or returning rows');
    sql = `insert into ${table} (${quoted}) select ${quoted} from ${payload}`;
    if (prefer.resolution) {
      if (!query.has('on_conflict')) throw new Unrecognised('upsert without on_conflict');
      const target = list(query.get('on_conflict')).map(quote).join(', ');
      if (prefer.resolution === 'ignore-duplicates') sql += ` on conflict (${target}) do nothing`;
      else if (prefer.resolution === 'merge-duplicates') {
        sql += ` on conflict (${target}) do update set ${names.map((n) => `${quote(n)} = excluded.${quote(n)}`).join(', ')}`;
      } else throw new Unrecognised(`resolution=${prefer.resolution}`);
    } else if (query.has('on_conflict')) throw new Unrecognised('on_conflict without a resolution');
    await run(sql, params);
    return [201, null];
  }

  // ── Web server ─────────────────────────────────────────────────────────────

  async function answer(req) {
    const { pathname, searchParams: query } = new URL(req.url, 'http://stand-in');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString();
    const [, service, path] = /^\/(auth|rest)\/v1\/(.+)$/.exec(pathname) ?? [];
    const request = {
      method: req.method,
      path,
      query,
      body: text ? JSON.parse(text) : undefined,
      bearer: /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1],
      headers: req.headers,
    };
    if (!service) throw new Unrecognised(`${req.method} ${pathname}`);
    // The emailed link is opened by the browser itself, so it carries no key.
    if (path !== 'verify' && req.headers.apikey !== PUBLIC_KEY) throw new Refusal(401, 'no_api_key', 'Invalid API key');
    if (service === 'rest') return rest(request);
    const route = authRoutes[`${req.method} ${path}`];
    if (!route) throw new Unrecognised(`${req.method} ${pathname}`);
    if (request.bearer === PUBLIC_KEY) request.bearer = undefined;
    return route(request);
  }

  web.handle(async (req, res) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*',
      'Access-Control-Expose-Headers': 'X-Total-Count, Link, X-Supabase-Api-Version',
      'Access-Control-Max-Age': '3600',
    };
    const drop = () => req.socket.destroy();
    if (settings.offline) return drop();
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end();
    if (settings.delayMs) await new Promise((r) => setTimeout(r, settings.delayMs));
    let status, body, headers;
    try {
      [status, body, headers = {}] = await answer(req);
    } catch (e) {
      const isAuth = req.url.startsWith('/auth/');
      if (e instanceof Refusal) {
        status = e.status;
        body = { code: e.code, message: e.message, ...e.extra };
      } else {
        problems.push(e instanceof Unrecognised ? `not imitated: ${e.message}` : `stand-in error: ${e.stack}`);
        status = 501;
        body = { code: 'stand_in', message: e.message };
      }
      headers = isAuth ? { 'X-Supabase-Api-Version': API_VERSION } : {};
    }
    log.push(`${req.method} ${req.url.split('?')[0]} ${status}${status >= 400 ? ` ${body.code}` : ''}`);
    if (settings.offline) return drop();
    res.writeHead(status, { ...cors, ...(body === null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), ...headers });
    res.end(body === null ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });

  return {
    url,
    outbox,
    problems,
    log,
    /** Look at or change the database directly, skipping every rule. */
    sql: db.admin,
    setOffline: (offline) => void (settings.offline = offline),
    setDelay: (ms) => void (settings.delayMs = ms),
    /** End someone's sessions everywhere, as "sign out all devices" or a ban would. */
    async revokeSessions(email) {
      const person = await findByEmail(email);
      if (!person) throw new Error(`nobody has the address ${email}`);
      endSessions((_, s) => s.userId === person.id);
    },
    async userId(email) {
      return (await findByEmail(email))?.id ?? null;
    },
    async close() {
      await web.close();
      await db.close();
    },
  };
}
