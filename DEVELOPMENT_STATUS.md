# PricePilot — Development Status

_Last updated: 2026-12-23_

**PricePilot is now only a Chrome extension, plus a small price server on your laptop.** The website (the "dashboard") was removed on 2026-12-23, by the owner's decision. What it did for real prices moved into the extension's side panel. The website stays in the git history. Older milestones below describe what was built at the time, so they still mention it.

## Milestones

| # | Milestone | Status |
|---|---|---|
| 1 | Foundation | ✅ Complete |
| 2 | Frontend (popup, side panel, comparison, history chart, watchlist, dashboard — sample data) | ✅ Complete |
| 3 | Chrome functionality (content scripts, first retailer extraction adapter) + visual redesign | ✅ Complete (checked on the real Currys site by the product owner) |
| 4 | Backend (Supabase, migrations, auth, RLS, watchlist persistence) | ✅ Built. Accounts **switched off for now** (owner's decision, 2026-12-22): runs locally only |
| 5 | Product intelligence (exact matching, comparing real prices, deal score) | ✅ Built. Real-price comparison is for personal use on one laptop. Deal score v1 was built in M2 and uses sample data only |
| 6 | Price tracking (scheduled collection, alerts, notifications) | ✅ Built for one laptop. It only works while the price server is open (owner's decision, 2026-12-23) |
| 7 | Final polish (bugs, security review, Chrome Web Store prep) | Security review done for live mode. Chrome Web Store prep not planned |

## Milestone 6 — Watching prices (on this laptop)

**PricePilot can now watch prices and tell you when one falls to your target.** It works only in live mode, and only while the price server is open. Nothing runs in the background once that window is closed.

### Built
- **A check once a day.** When the price server starts, it checks each product not yet checked that day. If it stays open past midnight, it does the next day's check too.
- **Shops that refuse are left alone.** The daily check skips a shop that refused last time. Only pressing **Refresh prices** asks it again.
- **Target prices under Compare.** Set, change or remove one, and see how far away the best price is.
- **A Chrome notification** when the best price falls to your target. Clicking it opens the shop's page. You're told once per drop: again only if the price goes back above your target and falls again.
- **Two switches in Settings**: one for the daily check and one for notifications.
- **Two new Chrome permissions**, `notifications` and `alarms`. "Alarms" lets the extension ask the price server for news every 5 minutes.

### Verified
- **1,316 automated tests**, the type-check and the build pass, and so do **25 checks of the extension in real Chrome** and `npm run test:accounts`.
- `npm run test:live` now covers the whole journey in real Chrome with **pretend shops** and a clock moved forward: set a target, start the server the next day, prices are checked without asking, the shop that refused is left alone, one notification appears and isn't repeated, and switching the daily check off stops it.
- The new screens were looked at in Chrome at the side panel's real width.
- Tests now run two files at a time. On the owner's laptop, four at a time ran short of memory, and tests then failed by running out of time.

### Not proven yet
- A daily check or a notification with a real shop, on the owner's own Chrome.

### Limits
- Chrome and the price server both need to be open. A drop that comes and goes while they're closed is missed.
- A notification can take about 5 minutes to appear.
- Targets reached while notifications are switched off aren't announced later. They still show under **Compare**.
- If Windows or Chrome is set to hide notifications (such as Do not disturb), they won't be seen.

### Try it
1. Follow "Real prices" under Testing instructions, so a product is listed under **Compare**.
2. Open it, choose **Set target**, and enter a price *above* its best price.
3. A notification should appear within about 5 minutes. Click it, and the shop's page should open.

## Milestone 5 — Comparing real prices (on this laptop, for personal use)

**Live mode can now compare real prices from shop pages you add.** A small program on your laptop (the "price server") reads those pages, and the extension's side panel shows the results. Demo mode is still the default. Before any public launch, this must be replaced by price feeds the shops have approved.

### Built
- **Add the product you're looking at** on Currys, Scan or Overclockers with one button, or paste a page's address under the side panel's **Compare** tab. Then add other shops' pages for the same product.
- **Recognises product pages on Currys, Scan and Overclockers.** Chrome asks for access to the two new sites.
- **Everything in the side panel**: the list of products you're comparing, each shop's price, refreshing, removing, and price history.
- **Compares only the same product.** Pages must match by barcode, or by brand and part number. Anything else is shown separately and never ranked.
- **Reads Scan and Overclockers pages**, built from real saved pages. A Currys reader exists too, but see the limits below.
- **Refuses to guess**: used, refurbished and bundle pages, prices without VAT, "from" prices and conflicting prices are turned away with a reason.
- **Leaves doubtful prices out of the ranking**: those over 24 hours old, and those a later check could no longer confirm.
- **Price history** starts when you add a product, and gains a point on each day it's checked.
- **Polite to shops, with no setting to turn it off**: follows each shop's rules for automated tools, waits at least 10 seconds between requests to a shop, reuses a page for 6 hours, and says it is PricePilot. If a shop refuses, it is left alone for at least 24 hours.
- **Private**: only this laptop can reach the server, and it answers only your copy of the extension. Prices and history stay in the `data` folder.

### Verified
Before the website was removed:
- **1,292 automated tests**, type-checks and both builds passed, with 25 checks of the extension in real Chrome.
- `npm run test:live`: the real server, dashboard and extension working together in Chrome, with **pretend shops**. It covered adding, comparing, a shop that refuses, refreshing, and restarting the server.
- An independent review of whether prices are read and compared correctly. All 10 problems it found are fixed.
- A security review of the server, both apps and the public repo. No website could get in, and nothing private is in the repo. It found 6 problems with visiting shops too often or too rarely, or showing old prices as current. A check of extreme pages found some that could freeze the server. All are fixed and have tests.
- **One real page each from Scan and Overclockers**, on 2026-12-23: the same Samsung SSD, read correctly at both, matched by part number and ranked.
- **The owner saw real prices in the dashboard** on 2026-12-23, before it was removed.

As an extension only, later on 2026-12-23:
- **1,241 automated tests**, the type-check and the build pass. There are fewer tests than before because the website's own went with it.
- **25 checks in real Chrome** pass, and so does `npm run test:live`: the real server and the side panel working together, with pretend shops.
- `npm run test:accounts` passes, on a practice database. It found that "can't reach your account" stayed on screen after a save had worked. Fixed, with a test.
- The readers gave the right details from saved real pages from Scan and Overclockers.
- **The owner compared real prices in the extension**, using their own Chrome: a Samsung 990 Pro 2TB SSD, £395.99 at Scan and £399.95 at Overclockers. Both prices matched the shops' own pages, and the two were matched by part number (MZ-V9P2T0BW). The Scan page was added with **Add the open page**, so the extension recognised it on the live website. The server reused prices it had read earlier that day.

### Not proven yet
- More than one product. Only the Samsung SSD has been compared with real prices.
- **Refresh prices** in the extension at a real shop. It has only been tested with pretend shops.
- Choosing another version of a product on a real Scan or Overclockers page while the side panel is open.
- Pages that are unusually large or complicated are refused as "too big to read safely". No real page we have comes close, but Currys and Argos pages haven't been measured.

### Limits
- **Currys** refused PricePilot's automated visit on 2026-12-22. The extension can still read a Currys page you have open and compare it with other shops.
- **Argos** can't be read. It also refused, and a reader needs a real product page saved from your browser.
- **Amazon** is never read (owner's decision).
- Prices are checked when you press **Refresh prices**, and once a day by themselves while the price server is open.
- Delivery costs aren't known for Scan or Overclockers, so prices are compared before delivery, and the app says so.
- Products you compare in live mode can't yet be saved to the Watchlist. They have their own target price, under **Compare**.
- You can track up to 50 products, with up to 8 shop pages each.

### Left to do
- Try more real products, and refresh their prices on another day.

`feature/scraping` and `feature/extension-only` were merged into `master` on 2026-12-23.

## Milestone 4 — Accounts and saved products (accounts switched off for now)

**PricePilot currently runs on one laptop, with no accounts.** Saved products stay in the browser and nothing is sent to Supabase. To switch accounts on later, remove the `# ` from the two `VITE_SUPABASE_` lines in `.env`, rebuild, and reload the extension.

**Since the website was removed, accounts can't be used from start to finish.** The extension can sign in and sync, but creating an account, resetting a password and deleting an account have no screen. They need a small web page of their own before accounts are switched on.

### Built (at the time, with the website)
- **Accounts**: create an account, confirm by email, sign in and out, reset a forgotten password, change password, delete the account and everything in it. All on the dashboard's new **Account** page; the extension's side panel signs in and out.
- **Accounts are optional.** Signed out, everything stays in the browser as before.
- **One watchlist everywhere**: watchlist, alerts, comparison history and notification choices are the same in the extension and dashboard when signed in. Products saved before signing in move into the account.
- **Saving real products**: save the Currys product you're looking at, and set a target price for it. Its price updates when you view the page again with PricePilot open.
- **Honest when something fails**: with no connection, saving says it failed instead of pretending.
- **Database** on Supabase (Ireland), with rules so each person can reach only their own data. Up to 100 saved products each.

### Verified
- **504 automated tests**, type-checks and both builds pass.
- `npm run test:accounts`: both real apps in Chrome, going through sign-up, syncing, lost connection, password reset and deletion on a **practice copy** of the database (18 checks).
- `npm run test:extension`: 17 checks in real Chrome.
- `npm run check:supabase`: 21 checks on the **real** project's settings and access rules.
- An independent review of the sign-in and syncing code. It found nothing that loses products or mixes up people's data. The bugs it did find are fixed and have tests.

### Not proven yet
- A real sign-up with a real email, and syncing through the real project. Both need the product owner's inbox.
- Real Currys pages with saving switched on.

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
- Finish Milestone 5 (see its "Left to do" list)
- Let the extension recognise the open page on Argos. This needs a real product page saved from your browser first
- Before launch: replace page reading with price feeds the shops have approved
- Before accounts are switched on: build a small page for creating an account and resetting a password, then try them with a real email
- Before launch: connect a proper email service. Supabase's built-in one is for testing only and sends very few emails an hour

## Known bugs / limitations
- Accounts have no screen for creating one, resetting a password or deleting one (see Milestone 4). They are switched off.
- Watchlist and targets saved in the old dashboard don't carry over to the extension: each kept its own. Products compared in live mode do, because the price server keeps them.
- A saved product's price updates only when its page is viewed with the popup or side panel open.
- Free Supabase projects pause after a period without use. Un-pause from the Supabase website.
- After account deletion, other signed-in devices find out when next opened or used.
- The demo/live mode switch is a setting in `.env` (`VITE_PRICEPILOT_MODE`), not a button. After changing it, rebuild and reload the extension.
- Live mode needs the price server running. It also needs the extension's ID in `.env`. Without the server, the side panel says how to start it and never falls back to sample data.
- No product photos: category icons are used instead of hot-linking retailer images.
- A target price on a Watchlist product doesn't send a notification: that price is only updated when you open its page. Targets set under **Compare** do.

## Required external accounts
| Service | Purpose | Needed by |
|---|---|---|
| Supabase | Database, auth, Edge Functions, cron | ✅ Set up (Milestone 4) |
| Awin (publisher) + approval from Currys, Argos, Scan, Overclockers | Approved price feeds | Before a public launch. **Apply early** |
| Amazon Associates UK + product API access | Amazon prices | Before a public launch |
| Web hosting, such as Vercel | A page for creating accounts, if they are switched on | Only then |
| Chrome Web Store developer account | Publishing | Milestone 7 |
| Stripe | Payments | Later phase |

## Required API credentials
The Supabase address and public key, in `.env` on this computer (never committed). See `.env.example` for what's needed later.

## Testing instructions
```bash
npm install
npm run check              # type-check + all tests + build
npm run test:extension     # after a build: checks the extension in real Chrome
npm run test:live          # live mode in real Chrome, with pretend shops (stop the price server first)
npm run test:accounts      # sign-in and syncing in the extension, on a practice database
npm run check:supabase     # checks the real Supabase project's settings
npm run build:extension
```

**Extension:** `chrome://extensions` → Developer mode → **Load unpacked** →
`extension/dist` (if already loaded, click the ↻ reload icon on its card).

**Real prices (Milestone 5):**
1. Open `.env` in the PricePilot folder. Set `VITE_PRICEPILOT_MODE=live`, and set `PRICEPILOT_EXTENSION_ID=` to the 32 letters shown as PricePilot's ID at `chrome://extensions`.
2. In PowerShell, in the PricePilot folder, run `npm.cmd run build:extension`. Then click ↻ on PricePilot at `chrome://extensions`. If Chrome asks about access to Scan and Overclockers, allow it.
3. Run `npm.cmd run server` and leave that window open.
4. Open a product at Scan, click PricePilot, then **Keep open beside the page**. The price should match the page.
5. Click **Compare with other shops**.
6. Open the **Compare** tab, choose the product and paste the address of the same product at Overclockers. In under a minute it should say why the two match, and which is cheaper.
7. To go back to sample data, set the mode to `demo` and repeat step 2.

**Reading prices (Milestone 3):**
1. Open any product page on **currys.co.uk**, **scan.co.uk** or **overclockers.co.uk**. A yellow **£** should appear on the PricePilot icon.
2. Click the icon. The name, price and stock should **match the page exactly**. Try 4 or 5 products, including one on sale and one out of stock.
3. If it says "We can't read this price" or the price is wrong, note the page address and the message.
4. Click **Keep open beside the page**, then open another product. The panel should follow.
5. Open the side panel's **Samples** tab and pick **Sony WH-1000XM5** to see the full comparison, history and Deal Score.
