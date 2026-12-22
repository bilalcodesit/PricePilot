# Design system

Source of truth: `packages/ui/src/theme.css` (tokens) and
`packages/ui/src/components` (React components). A live reference page is
served by the dashboard: `npm run dev:dashboard` → http://localhost:5173.

## The idea

PricePilot looks like a UK shelf-edge price ticket: a yellow label, big
condensed numerals, raised pence, flat paper. Rules that keep it that way:

- **Yellow (`ticket`) is only for the one price that matters** on a screen.
- Everything else is quiet: flat white sheets on cool grey, no shadows, 4px corners.
- Say it in words, not badges. Colour text only when it should change a decision.
- No decorative icons, icon tiles, pills or score rings.

## Tokens

| Token (Tailwind class) | Value | Use |
|---|---|---|
| `navy` / `gray-900` | #101828 | Primary buttons, headings, header bars |
| `navy-secondary` / `gray-800` | #1D2939 | Hover states, secondary dark surfaces |
| `ticket` | #FFD92E | The price ticket, nothing else |
| `canvas` | #ECEFF3 | App background |
| `surface` | #FFFFFF | Cards |
| `ink` / `gray-700` | #344054 | Body text |
| `ink-muted` | #556074 | Secondary text |
| `accent-600` | #16A36A | Savings, positive deal signals, focus ring |
| `info-500` | #3B82F6 | Information, "seen on page" |
| `warning-*` / `danger-*` | — | Demo-mode labels, stock warnings, errors |

Radius: `rounded-card` and `rounded-control` (both 4px).
Shadows: only `shadow-raised`, for things that float (chart tooltip).
Font: Archivo Variable (with its width axis), bundled locally. Use `numerals`
(condensed, bold) for prices and scores, `tabular` for numbers in text.

## Components

**Base:** `Button` (+ `buttonClassName` for links) · `Card` / `CardHeader` /
`CardBody` · `Badge` · `DataSourceBadge` · `AvailabilityBadge` · `Price` ·
`Stat` · `Input` · `Switch` · `SegmentedControl` · `RetailerLink` (only links to
supported retailer HTTPS URLs) · `ProductThumb` · `Logo` / `LogoMark` ·
`Notice` · `EmptyState` · `Spinner` · `Skeleton`.

**Product features** (shared by the side panel and dashboard):
`PriceTicket` · `ProductSummary` · `DealScoreCard` / `DealScorePill` / `ScoreScale` ·
`ComparisonList` · `PriceHistoryChart` · `PriceAlertForm` · `ProductDetail`
(`layout="narrow"` for the side panel, `"wide"` for the dashboard).

**Data hooks:** `StoreProvider` (each app supplies its storage),
`useWatchlist`, `useComparisonHistory`, `useStoredValue`.

## Charts

Price history uses Recharts with: a single 2px navy (#101828) step line (prices
change in steps), a light area fill, a dashed green (#16A36A) target line with a
direct label, a recessive grid, a crosshair tooltip, and a "View as table"
fallback for accessibility. The two lines also
differ by dash pattern, so they never rely on colour alone.

No product photos are shown yet: we never hot-link retailer images. Names carry the product until licensed images arrive with live data feeds.

## Rules

- **Every price is shown with a `DataSourceBadge`** (or sits in a context
  that clearly carries one).
- Green means "good for the shopper", not decoration.
- Motion is limited to colour transitions (150ms) and loading indicators;
  `prefers-reduced-motion` is respected.
- Icons: `lucide-react` only, 16px in buttons, 20px in empty states.
