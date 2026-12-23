# PricePilot — Technical Architecture

> Status: Milestone 5 in progress (comparing real prices, locally). Sections marked *(planned)* describe the
> target design that later milestones implement.

## 1. System overview

```
┌────────────────────────── User's browser ──────────────────────────┐
│                                                                     │
│  Retailer product page                                              │
│     │  content script (retailer-specific adapter, read-only)        │
│     ▼                                                               │
│  Background service worker ◄────► chrome.storage (settings, cache)  │
│     │   ▲                                                           │
│     │   └── Popup  /  Side panel (React UI)                         │
│     │                                                               │
└─────┼───────────────────────────────────────────────────────────────┘
      │  HTTPS + user's Supabase session token (no secrets)
      ▼
┌──────────────────────────── Supabase ───────────────────────────────┐
│  Auth  ·  Postgres (+ Row Level Security)  ·  Edge Functions         │
│                                                                      │
│  Edge Functions:  compare · watchlist · alerts      (planned)        │
│  Cron jobs:       collect-prices · check-alerts     (planned)        │
│         │                                                            │
│         ▼                                                            │
│  Provider registry ──► Mock provider (demo)                          │
│                    ──► Awin feed provider (live, planned)            │
│                    ──► Amazon product API provider (live, planned)   │
└──────────────────────────────────────────────────────────────────────┘
```

The extension is the only app. There was a web dashboard until 2026-12-23, when
the owner decided PricePilot should be an extension only.

### Live mode today (personal use, one laptop)

The Supabase functions and providers above are the design for a public version.
For now, live mode uses a local server instead:

```
Side panel ──► live client ──► local server (127.0.0.1:4317)
                                   │
                          tracking ──► provider ──► page fetcher ──► shop page
                             │             │
                         data/ (JSON)   page reader (packages/extraction)
```

- `packages/shared/src/live.ts` is the contract between the server and the extension.
- The page fetcher is the only code that contacts a shop, and it enforces every
  rule in `docs/DATA_SOURCES.md` itself.
- Checks run in the background. The panel asks again until `checking` is false.

## 2. Packages (npm workspaces monorepo)

| Package | Path | Responsibility | Can hold secrets? |
|---|---|---|---|
| `@pricepilot/shared` | `packages/shared` | Domain types, money/price parsing, retailer registry, data-mode rules, provider interface. Pure TypeScript, no browser/server APIs. | No |
| `@pricepilot/extraction` | `packages/extraction` | Reads product details from each shop's pages. Used by the extension and the local server. | No |
| `@pricepilot/ui` | `packages/ui` | Design tokens (`theme.css`) and React components. | No |
| `@pricepilot/cloud` | `packages/cloud` | Accounts and syncing between devices, over Supabase. | **No** — public key only |
| `@pricepilot/extension` | `extension` | Chrome MV3 extension. | **No** — shipped to users |
| `@pricepilot/backend` | `backend` | The local price server. Later, provider adapters and scheduled jobs. | Yes (via env vars, server-side only) |
| — | `supabase` | SQL migrations, RLS policies, Edge Function entry points. | Yes (Supabase secrets) |

**Why a monorepo with shared packages?** Price parsing, product matching and
the deal score must give identical answers everywhere. One implementation,
imported everywhere, prevents the copies drifting apart. Shared packages are
consumed as TypeScript source (no separate build step); Vite and Vitest
compile them directly.

## 3. Key design decisions

1. **Money as integer pence.** Avoids floating-point rounding errors.
2. **Every price has a `source`** — `demo`, `live`, `scraped` or `user_observed`.
   `isSourceAllowed(mode, source)` in `packages/shared/src/config.ts` is the
   single rule deciding what may be shown. Demo data is stored separately
   (planned: separate `demo` schema / seeded fixtures) and never written to
   the real `price_observations` table.
3. **Strict over clever.** Parsers and matchers return explicit errors
   (`invalid_format`, `unsupported_currency`, low match confidence) instead of
   guessing. The UI explains missing information rather than hiding it.
4. **A page reader for each retailer** (`packages/extraction`). Each reads the
   structured data that shop publishes (JSON-LD or microdata, plus Open Graph tags
   for Currys), checks that the data belongs to this page, and reports a
   confidence level. One generic selector is never used for all sites.
   The extension wraps the Currys, Scan and Overclockers readers in adapters
   (`extension/src/content/adapters`). Prices it detects are `user_observed`. They
   are shown in both modes and never enter a sample comparison. In live mode they
   are compared with `scraped` prices, but never sent to the server.
5. **MV3 service-worker resilience.** Chrome suspends the background worker
   when idle. All listeners are registered synchronously at top level; no
   important state lives in memory — it lives in `chrome.storage`. Scheduled
   work uses `chrome.alarms`, which survives suspension.
6. **Minimum permissions.** Currently `storage`, `sidePanel`, `alarms`,
   `notifications` and access to the Currys, Scan and Overclockers sites. Anything
   more is added only when a feature needs it (see `docs/SECURITY.md`).

## 4. Data flow — product detection & comparison *(steps 1–3 built for Currys, Scan and Overclockers; the rest planned for a public version)*

Live mode does the comparison through the local server today (see section 1).
The panel sends it the page's address, never the price on the page.

1. User opens e.g. a Currys product page.
2. Content script picks the Currys adapter → extracts name, brand, model,
   GTIN/MPN, price, availability → sanitises & validates → sends to the
   background worker.
3. Background worker checks the message and keeps the detection per tab in
   `chrome.storage.session` (never written to disk). *Planned:* it then asks the backend
   `compare` function for offers (with the user's session token, or
   anonymously in demo mode).
4. Backend queries active providers via the registry, runs exact matching
   (identifier match → model normalisation → variant attribute checks:
   capacity, size, colour, generation), assigns a confidence score, and
   returns only exact matches above threshold; near-misses are returned
   separately and labelled "similar, not identical".
5. Side panel shows cheapest verified offer, comparison table, price history
   and deal score with reasons.

## 5. Data flow — price tracking & alerts

**On one laptop, as built:**

1. While the local server is open, it looks for pages due their once-a-day check:
   when it starts, and about every hour. They join the same queue as a refresh, so
   every rule about visiting shops still applies.
2. After each check, `updateTarget` (`packages/shared/src/liveCompare.ts`) compares the
   best confirmed price with the owner's target. `reachedAt` is set when it falls to the
   target and cleared when it goes back above, so one value means one notification.
3. Every 5 minutes, the background worker asks the local server for the products
   (`extension/src/alerts`). It shows a notification for each new `reachedAt` and
   remembers which it has shown.

If the server or Chrome is closed, nothing runs.

**For a public version *(not built)*:**

1. Supabase Cron runs `collect-prices` on a schedule (e.g. every 6 hours,
   bounded by provider rate limits and feed refresh frequency).
2. For each tracked listing, the job asks its provider for the current price,
   updates `retailer_listings`, and inserts a `price_observations` row.
3. `check-alerts` compares latest prices with active alerts on `watchlist_items`; when a
   target is met and the alert hasn't fired for this price drop
   (deduplication via `last_notified_at` + last notified price), it records it
   (table not designed yet) and dispatches notifications per user preferences.
4. The extension polls for new alert events via `chrome.alarms` and shows a
   Chrome notification (production could add email / web push).

## 6. Database

Tables: `profiles` (1:1 with `auth.users`; subscription status), `products`,
`product_identifiers`, `retailer_listings`, `price_observations`,
`watchlist_items`, `comparison_history`, `notification_preferences`.
Source: `supabase/migrations`. Setup: `docs/SUPABASE_SETUP.md`.

- Catalogue tables (`products`, `retailer_listings`, `price_observations`):
  readable by everyone, writable only by the service role (backend jobs).
- User tables: RLS policy `user_id = auth.uid()` for every operation. `profiles`
  is read-only to its owner, so nobody can change their own plan.
- A price alert is a target on its `watchlist_items` row, not a separate table.
- A real product saved from a shop page is stored privately on that shopper's
  row (`detected`). It never enters the shared catalogue or price history.
- Indexes on foreign keys, `(listing_id, observed_at desc)` for history
  queries, GTIN/MPN lookups, and active alerts by product.

### Accounts and syncing

- Accounts are optional. Signed out, or with no Supabase settings, everything
  stays on the device.
- `createCloud()` returns an account API and a `KeyValueStore`. Screens use the
  same store either way and don't know where data lives.
- The watchlist, comparison history and notification preferences sync. Edits are
  sent per item, so two devices changing different items don't undo each other.
- An offline copy, kept per account, is removed on sign-out. Saving needs a
  connection: a failed save is reported, never queued silently.
- The extension signs in from its side panel. Creating an account and resetting a
  password need a web page to receive the emailed links. There hasn't been one since
  the dashboard was removed, so `createCloud()` refuses both unless it is given an
  `accountPageUrl`.

## 7. Operating modes

| | Demo | Live |
|---|---|---|
| Provider(s) | Mock provider only | Local server reading pages the owner adds; authorised providers before any public launch |
| Labels | "Sample data" on every price | "Read from shop" / "Seen on page" |
| Writes to real history | Never | Yes, in `data/` on this laptop, when a price is added, refreshed or checked for the day |
| Accounts needed | None | None |

Mode is set by `VITE_PRICEPILOT_MODE` (default `demo`) when the extension is built. It
isn't stored, so changing it needs a rebuild. Unknown values fall back to demo.

## 8. Testing strategy

- **Unit tests** (Vitest) next to code: `*.test.ts`.
- **Extraction tests**: the Scan and Overclockers fixtures in
  `packages/extraction/src/fixtures/` are real saved pages, trimmed and with
  visitor details removed. The Currys one in `extension/src/content/fixtures/` is
  a hand-written stand-in.
- **Extension check** (`npm run test:extension`): the built extension in real
  Chrome against that stand-in.
- **Live mode check** (`npm run test:live`): the real server and extension
  together in Chrome, with pretend shops. Takes about a minute, because
  the 10-second wait between requests is real.
- No test contacts a shop.
- **Database tests** (`backend/src/database`): the real migration and its access
  rules run in PGlite, a Postgres that runs inside Node.
- `npm run check` = type-check + tests + build. Must pass before a
  milestone is marked complete.
