# Cross-package tests

Unit tests live next to the code they test (`*.test.ts`). This folder holds:

- `fixtures/` (Milestone 3) — trimmed, saved HTML from retailer product pages
  used to test extraction adapters offline.
- Integration tests that span packages (e.g. extraction → matching → score).

Run everything from the repo root with `npm test`.
