# Data sources & retailer price access

This is the most important business constraint in PricePilot. Read it before
planning launch dates.

## The short version

- **None of the five target retailers offers an open, public price API.**
- Live prices must come from **authorised channels**: affiliate product feeds
  and approved product APIs. Each requires an application and approval.
- PricePilot **does not** scrape retailer websites on a schedule, bypass
  access restrictions or evade anti-bot systems.
- Until providers are approved, PricePilot runs in **demo mode** with clearly
  labelled sample data.
- Price **history only starts when live collection starts**. Early on, deal
  scores will have low confidence — and the app says so.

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
