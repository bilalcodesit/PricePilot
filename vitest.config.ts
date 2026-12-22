import { defineConfig } from 'vitest/config';

// One test runner for the whole monorepo.
// Unit tests live next to the code they test (`*.test.ts`);
// cross-package/integration tests live in /tests.
export default defineConfig({
  test: {
    include: ['**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    environment: 'node',
    reporters: ['default'],
  },
});
