# PricePilot

**Never overpay for technology again.**

PricePilot is a UK-focused Chrome extension that detects tech products as you
shop, compares prices across retailers, tracks price history, sends price-drop
alerts and gives every deal an explainable score.

> **Current stage:** Milestone 4 built (accounts, and one watchlist across the extension and dashboard; comparisons still use sample data). See
> [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) for progress.

## Requirements

- Node.js 20+ (developed on Node 26) and npm
- Google Chrome 116+

## Quick start

```bash
npm install            # install all workspaces
npm run check          # type-check + tests + build everything
```

### Load the extension in Chrome

1. `npm run build:extension`
2. Open `chrome://extensions`
3. Turn on **Developer mode** (top right)
4. Click **Load unpacked** and choose the `extension/dist` folder
5. Pin PricePilot from the puzzle-piece menu, then click its icon

While developing, `npm run dev:extension` rebuilds on every change; click the
reload ↻ button on the PricePilot card in `chrome://extensions` to pick up
changes.

### Run the dashboard

```bash
npm run dev:dashboard   # http://localhost:5173
```

## Scripts

| Command | What it does |
|---|---|
| `npm run check` | Type-check, test and build everything (run before committing) |
| `npm test` | Run all automated tests |
| `npm run typecheck` | TypeScript checks for every package |
| `npm run build` | Production build of extension and dashboard |
| `npm run dev:extension` | Rebuild extension on change |
| `npm run dev:dashboard` | Dashboard dev server |
| `npm run test:extension` | Check the built extension in real Chrome |
| `npm run test:accounts` | Check accounts across both apps, on a practice database |
| `npm run check:supabase` | Check the real Supabase project is set up safely |
| `npm run icons` | Regenerate extension icons |

## Project structure

```
packages/shared   Core types & logic shared everywhere (prices, retailers, modes, provider contract)
packages/ui       Design system: tokens + React components
packages/cloud    Accounts, and keeping saved products the same on every device
extension/        Chrome MV3 extension (popup, side panel, background, content scripts)
dashboard/        Web dashboard (Vercel)
backend/          Server-only provider adapters & jobs
supabase/         Database migrations & Edge Functions
tests/            Cross-package tests & fixtures
docs/             Architecture, data sources, security, design system
```

## Demo vs live mode

PricePilot runs in **demo mode** by default: clearly-labelled sample data, no
accounts needed. **Live mode** uses only authorised retailer data sources and
never mixes in demo data. Set `VITE_PRICEPILOT_MODE` in `.env` (copy from
`.env.example`).

## Security architecture (summary)

- No secrets ship in the extension or dashboard — only public `VITE_*` values.
- Secrets (provider API keys, Supabase service role, Stripe) live only in
  server-side environment variables.
- Supabase Row Level Security restricts every user table to its owner.
- Data read from web pages is validated and rendered as plain text.
- The extension requests the minimum Chrome permissions, added only when a
  feature needs them.

Full detail: [docs/SECURITY.md](docs/SECURITY.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Data sources & retailer access limitations](docs/DATA_SOURCES.md)
- [Security & privacy](docs/SECURITY.md)
- [Setting up Supabase](docs/SUPABASE_SETUP.md)
- [Design system](docs/DESIGN_SYSTEM.md)
- [Deal Score — how it works](docs/DEAL_SCORE.md)
