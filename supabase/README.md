# Supabase

The database behind PricePilot accounts. To set up a project, follow
[docs/SUPABASE_SETUP.md](../docs/SUPABASE_SETUP.md).

- `migrations/`: the database, as SQL files run in name order. Never edit one
  that has been run on a real project; add a new file instead.
- `functions/`: empty for now. Server jobs (price collection, alert checks) come later.

## Tables

| Table | Who can use it |
|---|---|
| `watchlist_items` | Its owner. `last_notified_*` can only be set by the server. Up to 100 each (`watchlist_limit` error). |
| `comparison_history` | Its owner. Keeps the newest 50. |
| `notification_preferences` | Its owner |
| `profiles` | Its owner, read only. Created automatically at sign-up. |
| `products`, `product_identifiers`, `retailer_listings`, `price_observations` | Everyone can read, only the server can write. Live prices only. |

`delete_my_account()` deletes the signed-in person and everything they own.

## Rules for new tables

1. `revoke all` from `public`, `anon` and `authenticated`, then grant only what's needed.
   Some projects open new tables to everyone by default.
2. Turn on Row Level Security and add policies.
3. Functions need `set search_path = ''` and their `execute` permission revoked.
4. Add tests.

## Tests

`npm test -- backend/src/database` runs the real migration files in a throwaway
database on your computer. No Supabase account or internet is needed.
`npm.cmd run check:supabase` checks a real project from the outside.
