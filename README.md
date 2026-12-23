# PricePilot

**Never overpay for technology again.**

PricePilot is a Chrome extension for UK tech shoppers. Open a product at one shop
and it shows what the same product costs at others, in a panel beside the page.

It's a personal project that runs on your own computer. It isn't in the Chrome
Web Store.

| On a shop's page | Comparing shops |
|---|---|
| <img src="docs/images/this-page.png" width="300" alt="The side panel on a Currys page, showing that Overclockers UK is £19.50 cheaper"> | <img src="docs/images/compare.png" width="300" alt="The Compare tab, listing Overclockers UK as cheapest, then Scan, with the reason Currys is left out"> |

_The screenshots show a made-up test product and prices._

## What it does

- **Reads the product page you have open** at Currys, Scan or Overclockers UK: name, price and stock.
- **Compares real prices** at Scan and Overclockers UK, from product pages you add.
- **Keeps a price history** for each product, with a new point on each day it's checked.
- **Checks your products once a day** by itself, but only while the price server is open. You can switch this off.
- **Tells you with a Chrome notification** when a product you're comparing falls to your target price.
- **Saves products to a watchlist**, with the price you saw. Those prices aren't checked by themselves.
- **Has a demo mode**, on by default, with clearly labelled sample prices. It also shows a [Deal Score](docs/DEAL_SCORE.md) that explains how good a price is.

## How it works

1. **The extension** reads the open page in your browser and shows everything in Chrome's side panel.
2. **A small server on your own computer** reads the other shops' pages when you ask, and once a day while it's open. Nothing runs once you close it. It isn't hosted online, and it answers only your copy of the extension.
3. **Matching** decides whether two pages sell the same product. The barcode must match, or the brand and part number. Similar names aren't enough, and anything unconfirmed is never ranked.
4. **Doubtful prices are left out.** Used items, bundles, "from" prices and conflicting prices are refused, with a reason.

The server follows each shop's rules for automated tools, waits at least 10
seconds between requests to a shop, reuses a page for 6 hours, and leaves a shop
alone for at least a day if it refuses. After that, it asks again only when you
press Refresh.

**Built with:** TypeScript, React, Tailwind CSS, Vite, Node.js, the Chrome
Extensions API (Manifest V3) and Vitest, with over 1,200 automated tests.

**Known limits:** Currys refuses automated visits, so its price is only read from
a page you have open. Argos can't be read yet, and Amazon is left out on purpose.
Accounts and syncing are partly built and switched off. [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md)
has the full picture.

## Requirements

- Node.js 26 (what it's developed on), 24.15+ or 22.22.2+, and npm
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

### See real prices (live mode)

Real prices come from a small server on your own computer. It reads the shop
pages you add, and nothing else.

1. Load the extension first, as described above.
2. In `.env` (copied from `.env.example`), set `VITE_PRICEPILOT_MODE=live`, and set
   `PRICEPILOT_EXTENSION_ID` to the 32 letters shown as PricePilot's ID at
   `chrome://extensions`. Without the ID, the server answers nobody.
3. Run `npm.cmd run build:extension`, then click ↻ on PricePilot's card.
4. In PowerShell, in the PricePilot folder, run `npm.cmd run server`. Leave that window open.
5. Open a product at Scan or Overclockers, then click PricePilot and choose
   **Keep open beside the page**. Press **Compare with other shops**, or open the
   side panel's **Compare** tab and paste a product page's address.

The server can read Scan and Overclockers pages. Currys has refused automated
visits, so only a Currys page you have open can be read. Argos can't be read yet. See [Data sources](docs/DATA_SOURCES.md).

## Scripts

| Command | What it does |
|---|---|
| `npm run check` | Type-check, test and build everything (run before committing) |
| `npm test` | Run all automated tests |
| `npm run typecheck` | TypeScript checks for every package |
| `npm run build` | Production build of the extension |
| `npm run dev:extension` | Rebuild extension on change |
| `npm run server` | The local price server that live mode needs |
| `npm run test:extension` | Check the built extension in real Chrome |
| `npm run test:live` | Check live mode in real Chrome: server and extension together, with pretend shops |
| `npm run test:accounts` | Check the extension's sign-in and syncing, on a practice database |
| `npm run check:supabase` | Check the real Supabase project is set up safely |
| `npm run icons` | Regenerate extension icons |

## Project structure

```
packages/shared   Core types & logic shared everywhere (prices, retailers, modes, provider contract)
packages/extraction  Reads product details from shop pages
packages/ui       Design system: tokens + React components
packages/cloud    Accounts, and keeping saved products the same on every device
extension/        Chrome MV3 extension (popup, side panel, background, content scripts)
backend/          Local price server, and server-only provider adapters
supabase/         Database migrations & Edge Functions
tests/            Cross-package tests & fixtures
docs/             Architecture, data sources, security, design system
```

## Demo vs live mode

PricePilot runs in **demo mode** by default: clearly-labelled sample data, no
accounts needed. **Live mode** shows real prices read from shop pages you add,
for personal use only, and never mixes in demo data. A public launch would need
authorised price feeds instead. Set `VITE_PRICEPILOT_MODE` in `.env` (copy from
`.env.example`).

## Security architecture (summary)

- No secrets ship in the extension — only public `VITE_*` values.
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
