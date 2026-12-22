import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite, type Transaction } from '@electric-sql/pglite';

/**
 * A throwaway Postgres running the real migration files, for tests only.
 *
 * The setup copies the parts of Supabase the migrations rely on. As on the
 * real thing, migrations run as an ordinary (non-superuser) role and the auth
 * tables belong to someone else, so a missing permission fails here too.
 */
const SUPABASE_SHIM = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create role supabase_auth_admin nologin;
  create role migrator nologin bypassrls;

  create schema auth authorization supabase_auth_admin;
  grant usage on schema auth to anon, authenticated, service_role, migrator;
  create table auth.users (id uuid primary key, email text);
  alter table auth.users owner to supabase_auth_admin;
  grant all on auth.users to migrator;
  create function auth.uid() returns uuid language sql stable as
    $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;

  grant usage, create on schema public to migrator;
`;

/**
 * The default grants on PricePilot's real project: everything new in "public" is
 * open to all three roles, by name, so revoking from "public" alone isn't enough.
 */
const PERMISSIVE_DEFAULTS = `
  alter default privileges for role migrator in schema public
    grant all on tables to anon, authenticated, service_role;
  alter default privileges for role migrator in schema public
    grant all on sequences to anon, authenticated, service_role;
  alter default privileges for role migrator in schema public
    grant execute on functions to anon, authenticated, service_role;
`;

export type Caller = 'anon' | 'service_role' | { user: string };

export interface TestDatabase {
  /** Run one statement the way a request from this caller would. Returns its rows. */
  as<T = Record<string, unknown>>(caller: Caller, sql: string, params?: unknown[]): Promise<T[]>;
  /** Run a statement with full access, for setup and for checking results. */
  admin<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Sign someone up, as Supabase's own sign-up service would. */
  signUp(): Promise<string>;
  close(): Promise<void>;
}

const MIGRATIONS = new URL('../../../supabase/migrations/', import.meta.url);

export async function createTestDatabase({ permissiveDefaults = true } = {}): Promise<TestDatabase> {
  const db = await PGlite.create();
  await db.exec(SUPABASE_SHIM + (permissiveDefaults ? PERMISSIVE_DEFAULTS : ''));

  // Someone who joined before the migrations ran.
  await db.query('insert into auth.users (id) values ($1)', [EARLY_USER]);

  await db.exec('set role migrator');
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }
  await db.exec('reset role');

  const withRole = <T>(role: string, sub: string | null, sql: string, params?: unknown[]) =>
    db.transaction(async (tx: Transaction) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [sub ? JSON.stringify({ sub }) : '']);
      await tx.exec(`set local role ${role}`);
      return (await tx.query<T>(sql, params)).rows;
    });

  return {
    as: (caller, sql, params) =>
      typeof caller === 'string'
        ? withRole(caller, null, sql, params)
        : withRole('authenticated', caller.user, sql, params),
    admin: async <T>(sql: string, params?: unknown[]) => (await db.query<T>(sql, params)).rows,
    async signUp() {
      const id = randomUUID();
      await withRole('supabase_auth_admin', null, 'insert into auth.users (id, email) values ($1, $2)', [
        id,
        `${id}@example.test`,
      ]);
      return id;
    },
    close: () => db.close(),
  };
}

export const EARLY_USER = '00000000-0000-4000-8000-000000000001';
