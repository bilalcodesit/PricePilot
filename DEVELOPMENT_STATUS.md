# PricePilot — Development Status

_Last updated: 2026-12-22_

## Milestones

| # | Milestone | Status |
|---|---|---|
| 1 | Foundation | ✅ Complete |
| 2 | Frontend (popup, side panel, comparison, history chart, watchlist, dashboard — sample data) | ✅ Complete |
| 3 | Chrome functionality (content scripts, first retailer extraction adapter) + visual redesign | ✅ Built — needs your check on the real Currys site, below |
| 4 | Backend (Supabase, migrations, auth, RLS, watchlist persistence) | ⏭️ Next |
| 5 | Product intelligence (providers, exact matching, comparison, deal score) | Not started — deal score v1 already built in M2 |
| 6 | Price tracking (scheduled collection, alerts, notifications) | Not started |
| 7 | Final polish (bugs, security review, Chrome Web Store prep) | Not started |

## Milestone 3 — Reading real shop pages ✅ (Currys)

### Built
- **Product detection on Currys**: reads name, brand, price, stock and product code from the page the shopper has open. It never changes the page or makes extra requests.
- **Refuses to guess**: if prices conflict, aren't in pounds, or belong to another product, it says why instead of showing a number. If the price can't be double-checked against the page text, it tells the shopper to compare.
- **Follows changes**: price updates, moving between products, switching tabs. A £ badge appears on the toolbar icon when a price is found.
- **Popup and side panel** show the detected product first. Sample products moved to their own "Samples" tab. A real price is never compared with a made-up one.
- **Cautious matching** to sample products (brand + model + colour; rejects bundles, refurbished, other colours).
- **Redesign** based on UK shelf-edge price tickets. See `docs/DESIGN_SYSTEM.md`.

### Verified
- **199 tests**, type-checks and both builds pass.
- `npm run test:extension` loads the built extension in real Chrome and passes 13 checks, using a **stand-in page** at a Currys address.

### Not yet verified
- **The real Currys website.** Currys blocks automated visits, so the reader follows the standard product data format (schema.org) and has not been tried on a live page. See the check below.

### Bugs found and fixed
- Building from a folder opened as `c:\` (lowercase, common in VS Code) put two copies of React in the extension and crashed it. All commands now go through `scripts/run.mjs`.
- Chrome's own font was overriding ours inside the extension, since Milestone 1.

## Milestone 2 — Frontend ✅

### Built
- **Sample catalogue**: 10 products, 3 categories, all 10 brands' worth of variety, 3–4 retailers each; deterministic generated history (labelled sample data). Includes edge cases: short history (Bose), out-of-stock listing (Samsung @ Scan), low stock (ASUS @ Scan), unknown delivery (Logitech @ Argos), missing MPN (Logitech).
- **Shared logic** (`packages/shared`): price-history stats, offer ranking by total price, duplicate-listing removal, explainable Deal Score v1 (see `docs/DEAL_SCORE.md`), watchlist & alert rules, input validation, demo/live data access.
- **Shared UI** (`packages/ui`): product summary, deal score card, comparison list, Recharts price-history chart (range toggle, target line, table view), price-alert form, watchlist hooks.
- **Extension popup**: sample-product picker → compact product card, deal score, save, open full analysis.
- **Extension side panel**: Product tab (full analysis) and Watchlist tab.
- **Dashboard**: Overview, Products (search + category filter), Product detail, Watchlist, Price alerts (edit / pause / remove), Comparison history, Settings (notification preferences, data mode, clear data), Design system.

### Verified
- `npm run check` passes: type-check (5 packages), **141 tests**, both builds.
- New tests include **interaction tests** that render the real product screen and click through saving, setting/editing/removing alerts, invalid input, and link safety.
- Screens rendered in headless Chrome 158 and reviewed: popup, side panel at real 380px width, dashboard overview/product/watchlist/alerts, narrow-screen dashboard.
- Bugs found and fixed during this milestone:
  - negative prices ("-5") were accepted as £5
  - Deal Score compared delivery-inclusive prices against delivery-exclusive history
  - "At the highest price" wording when the price was *above* it
  - "High confidence" shown with only 5 days of history
  - a thin-history product could score "Excellent"
  - dashboard deal scores judged a simulated page price instead of the best price
  - a link nested inside a button (invalid HTML)

## Outstanding tasks
- Confirm detection on real Currys pages; adjust the adapter if needed
- Adapters for Argos, Scan, Overclockers and Amazon (one at a time; each adds one site permission)
- Milestone 4: Supabase project, database tables and access rules, accounts, saved watchlists
- Saving a detected (real) product to the watchlist needs Milestone 4's database

## Known bugs / limitations
- The extension and dashboard watchlists are **separate** until accounts exist (Milestone 4): the extension uses Chrome storage, the dashboard uses browser storage.
- The demo/live mode switch is a configuration setting (`VITE_PRICEPILOT_MODE`), not yet a toggle in the extension UI.
- Live mode shows "not connected yet" everywhere (by design; never falls back to demo data).
- No product photos: category icons are used instead of hot-linking retailer images.
- The dashboard's main bundle is about 200 KB gzipped (mostly the chart library); split it by page if it grows.
- Price-alert notifications aren't sent yet (Milestone 6). The "Target reached" status is shown in the UI.

## Required external accounts (none needed yet)
| Service | Purpose | Needed by |
|---|---|---|
| Supabase | Database, auth, Edge Functions, cron | Milestone 4 |
| Awin (publisher) + approval from Currys, Argos, Scan, Overclockers | Live product feeds | Milestone 5. **Apply early** |
| Amazon Associates UK + product API access | Amazon prices | Milestone 5 |
| Vercel | Host the dashboard | Milestone 7 |
| Chrome Web Store developer account | Publishing | Milestone 7 |
| Stripe | Payments | Later phase |

## Required API credentials
None yet. See `.env.example` for the full list needed later.

## Testing instructions
```bash
npm install
npm run check              # type-check + 199 tests + builds
npm run test:extension     # after a build: checks the extension in real Chrome
npm run dev:dashboard      # http://localhost:5173
npm run build:extension
```

**Extension:** `chrome://extensions` → Developer mode → **Load unpacked** →
`extension/dist` (if already loaded, click the ↻ reload icon on its card).

1. Open any product page on **currys.co.uk**. A yellow **£** should appear on the PricePilot icon.
2. Click the icon. The name, price and stock should **match the page exactly**. Try 4 or 5 products, including one on sale and one out of stock.
3. If it says "We can't read this price" or the price is wrong, note the page address and the message.
4. Click **Keep open beside the page**, then open another product. The panel should follow.
5. Open the side panel's **Samples** tab and pick **Sony WH-1000XM5** to see the full comparison, history and Deal Score.

**Dashboard:** open http://localhost:5173, go to **Products**, save a few, set
alerts from a product page, then check **Overview**, **Watchlist**, **Price
alerts** (edit/pause/remove), **History** and **Settings**.
