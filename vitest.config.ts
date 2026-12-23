import { defineConfig } from 'vitest/config';

// One test runner for the whole monorepo.
// Unit tests live next to the code they test (`*.test.ts`);
// cross-package/integration tests live in /tests.
export default defineConfig({
  // Never read .env: tests must not be able to reach the real Supabase project.
  envDir: false,
  test: {
    include: ['**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    environment: 'node',
    // More at once fills an 8 GB laptop's memory, and tests then fail by running out of time.
    maxWorkers: 2,
    reporters: ['default'],
  },
});
