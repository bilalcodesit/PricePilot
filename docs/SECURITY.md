# Security & privacy architecture

## Principles

1. **No secrets in shipped code.** The extension is downloaded by
   users and can be inspected. It only ever contains *public* values
   (`VITE_*` variables: Supabase URL and anon key). Provider API keys, the
   Supabase service-role key and Stripe keys exist only in
   server environments.
2. **Database access is controlled by Row Level Security**, not by hiding
   keys. Every user-owned table restricts all operations to
   `user_id = auth.uid()`. `profiles` (the plan someone is on) is read-only even
   to its owner, and only the server can record that an alert was sent. Catalogue tables are read-only to clients.
3. **Collect the minimum.** Accounts store an email and subscription status.
   No browsing history is sent to the backend — only the product the user
   chooses to compare/save. Logs never contain page contents or personal data.
4. **Treat page content as hostile.** Everything extracted from retailer pages
   is validated (prices via `parseGbpPrice`, URLs via `retailerFromUrl`),
   length-limited and rendered as text by React (no `dangerouslySetInnerHTML`).
5. **Validate at every boundary.** Backend functions validate request bodies
   and reject anything unexpected; extension messages are checked for sender
   and shape.

## The local price server

`npm run server` runs on the owner's laptop for live mode.

- It listens on `127.0.0.1` only, so other devices can't reach it.
- It answers only the one extension ID in `.env`, or nobody if none is set, and checks the `Host`, `Origin` and `X-PricePilot` headers. These stop other
  websites using it; they are not a password against programs on the laptop.
- It fetches `https` pages from the supported shops only, and checks each redirect.
- Requests, downloads and waiting times all have limits. Pages complicated enough
  to freeze the server are refused before they are read.
- Everything after `?` in a pasted address is removed before it is saved or fetched.
- Tracked products, price history and saved pages stay in `data/`, which git
  ignores. A saved shop page can contain the laptop's internet address, so
  never commit or share one unredacted.

## Extension permissions

| Permission | Why | Added in |
|---|---|---|
| `storage` | Save settings and cached detections across service-worker restarts | M1 ✅ |
| `sidePanel` | Show the PricePilot side panel | M1 ✅ |
| Page access: `www.currys.co.uk` | Read the product on the page being viewed | M3 ✅ |
| Page access: `www.scan.co.uk`, `www.overclockers.co.uk` | Same | M5 ✅ |
| Page access: each further retailer domain | Same, added with its adapter | Later |
| `alarms` | Ask the local price server every 5 minutes whether a target was reached | M6 ✅ |
| `notifications` | Say when a price falls to the owner's target | M6 ✅ |

Not requested: `tabs`, `<all_urls>`, `history`, `cookies`, `webRequest`.

## Environment variables

See `.env.example`. Rule: **never prefix a secret with `VITE_`** — Vite embeds
`VITE_*` values into the shipped bundle.

## Content Security Policy

Manifest V3's default extension CSP applies (`script-src 'self'`): no remote
code, no `eval`. Fonts are bundled locally, so no third-party requests occur
when opening the popup.
