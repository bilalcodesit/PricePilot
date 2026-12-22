import { expect, it } from 'vitest';

it('tests never see the settings in .env, so they cannot reach the real Supabase project', () => {
  const env = (import.meta as unknown as { env: Record<string, unknown> }).env;
  expect(env.VITE_SUPABASE_URL).toBeUndefined();
  expect(env.VITE_SUPABASE_ANON_KEY).toBeUndefined();
});
