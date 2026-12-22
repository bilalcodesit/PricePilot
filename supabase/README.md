# Supabase

Populated in **Milestone 4**.

- `migrations/` — SQL migrations: tables, indexes, foreign keys, Row Level
  Security policies. Applied with the Supabase CLI (`supabase db push`).
- `functions/` — Edge Functions (Deno): `compare`, `watchlist`, alert
  checks and scheduled price collection. They import provider and service
  code from `/backend`.

Secrets for Edge Functions are set with `supabase secrets set NAME=value` —
never committed. See `/.env.example` for the list.
