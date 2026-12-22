# Deal Score — how it works

Source: `packages/shared/src/dealScore.ts` (fully unit-tested).

The Deal Score (0–100) answers one question: **how good is this price right
now, compared with what we've actually recorded?** It is not a prediction of
future prices, and it **ignores retailers' "was" prices and claimed
discounts** entirely.

## Inputs

| Component | Weight | What it measures |
|---|---|---|
| History | 45 | Where the item price sits between the lowest and highest *best price* we've recorded. Halved when history is short. |
| Market | 40 | Total price (incl. delivery when known) vs. the cheapest verified in-stock alternative for the *exact same* product. 10% or more above the cheapest scores 0. |
| Availability | 15 | In stock 1.0 · low stock 0.8 · pre-order/unknown 0.5 · out of stock 0. |

History is compared using the **item price excluding delivery**, because
recorded history excludes delivery — like is always compared with like.

## Confidence

Confidence (high / medium / low) is earned from: enough history (≥14 days,
≥7 data points), the number of alternatives compared, and how complete the
product data is (model number, GTIN/MPN, delivery cost, stock status).

The raw score is pulled towards 50 as confidence falls (×1.0 / ×0.85 / ×0.65),
so thin data can never produce an extreme score.

## Hard rules

- **No price → no score.** "Not enough data" is shown instead.
- **No history and no alternatives → no score.**
- **Out of stock → capped at 40.** A price you can't pay isn't a deal.
- **Less than 14 days of history → capped at 79** (can't be "Excellent") and
  confidence can't be "high".

## Classification

| Score | Label |
|---|---|
| 80–100 | Excellent deal |
| 65–79 | Good deal |
| 45–64 | Fair price |
| 30–44 | Below average |
| 0–29 | Poor deal |

Every score comes with the reasons behind it (positive / negative / neutral),
shown to the user.

## Context

- **Extension product view:** judges the offer on the retailer page the user is
  viewing (and shows how much they'd save elsewhere).
- **Dashboard & watchlists:** judges the best available price.
