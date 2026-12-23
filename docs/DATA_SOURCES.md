# Data sources & retailer price access

This is the most important business constraint in PricePilot. Read it before
planning launch dates.

## The short version

- **None of the five target retailers offers an open, public price API.**
- Live prices must come from **authorised channels**: affiliate product feeds
  and approved product APIs. Each requires an application and approval.
  This applies to any public version.
- For **personal use on one laptop**, live mode reads individual product pages
  the owner adds (see below). This must be replaced by authorised feeds before
  any public launch.
- PricePilot **does not** bypass access restrictions or evade anti-bot systems. It
  checks pages by itself at most once a day, and only while the server is open (see below).
- **Demo mode**, with clearly labelled sample data, is still the default.
- Price **history only starts when live collection starts**. Early on, deal
  scores will have low confidence — and the app says so.

## Personal use: reading pages the owner adds

The local server (`npm run server`) is the only code that contacts a shop.
These rules are built into it (`backend/src/scraping/fetcher`), not settings:

- Only product pages the owner adds, and only when added, when refreshed, or for the once-a-day check. Never search pages.
- The once-a-day check runs only while the server is open, and can be switched off in Settings.
  It skips a shop that refused last time: only pressing Refresh asks that shop again.
- `robots.txt` is obeyed. If it can't be read, the page isn't fetched.
- At least 10 seconds between requests to the same shop, or longer if its `robots.txt`
  asks. If it asks for more than 10 minutes, its pages aren't fetched.
- A page is reused for 6 hours before it's asked for again. After a failure, it's left
  alone for at least 15 minutes.
- It says it is PricePilot, and never pretends to be a browser.
- If a shop refuses (including by showing a CAPTCHA), it is left alone for 24 hours, or
  longer if it asks. Blocks are never worked around.

| Shop | Status |
|---|---|
| Scan | Page reader built from a real saved page |
| Overclockers UK | Page reader built from a real saved page |
| Currys | Reader built, but Currys refused the automated visit on 2026-12-22. The extension can still read a page you have open |
| Argos | No reader yet: it refused the visit too, so a real page saved from a browser is needed |
| Amazon UK | Never read, by the owner's decision |

These prices are labelled `scraped`, never `live`. Only pages confirmed as the
same product, by barcode or by brand and part number, are ranked together.
Prices over 24 hours old are shown but not ranked.

## Per-retailer route (to be confirmed during applications)

| Retailer | Likely authorised route | Notes |
|---|---|---|
| Amazon UK | Amazon Associates (UK) + Amazon's product advertising API | Requires an approved Associates account. API access is typically conditional on generating qualifying sales within a set period, and usage limits scale with sales. Terms restrict caching/displaying prices (e.g. freshness requirements) — must be reviewed before storing history. |
| Currys | Affiliate programme via an affiliate network (commonly Awin) | Product feed access is per-programme and must be approved by the retailer. |
| Argos | Affiliate programme via an affiliate network | As above. |
| Scan | Affiliate programme via an affiliate network | As above. |
| Overclockers UK | Affiliate programme via an affiliate network | As above. |

The specific network and feed terms for each retailer must be verified at
application time; programmes move between networks.

### Things to check in every feed's terms

1. Are we allowed to **store** prices and build **history** from them?
2. Required **refresh frequency** / maximum price age before display.
3. Whether **affiliate links** must be used for outbound URLs (disclosure
   required in the UI and Chrome Web Store listing).
4. Whether **delivery cost** and **stock** fields are provided.
5. Rate limits and permitted request patterns.

## What the extension reads from pages

When the user is *already viewing* a product page, the content script reads
the product details shown to them (preferring the structured data retailers
publish for search engines). This:

- powers detection of *which* product the user is looking at;
- is labelled `user_observed`, never `live`;
- is **not** used to build scheduled history (that would be scraping by
  proxy) unless we later decide, with legal review and user consent, to
  allow opt-in contributions.

## Adding a provider

1. Implement `ProductDataProvider` (`packages/shared/src/providers.ts`) in
   `backend/src/providers/<name>.ts`.
2. Read credentials from server-side environment variables only.
3. `isConfigured()` returns false when credentials are missing — the
   registry then skips it automatically.
4. Register it in the provider registry.
5. Add tests using recorded sample responses (no live calls in tests).
