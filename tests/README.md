# Cross-package tests

Unit tests live next to the code they test (`*.test.ts`). This folder holds tests
about the project as a whole, such as checking that tests can't reach the real
Supabase project.

Tests that drive real Chrome are in `scripts/`: `npm run test:extension`,
`npm run test:live` and `npm run test:accounts`. The first two both use the price
server's port, so run them one at a time, with the server stopped.

Run everything from the repo root with `npm test`.
