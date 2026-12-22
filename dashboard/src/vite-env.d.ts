/// <reference types="vite/client" />

/** Settings read from the root .env. All public: they end up in the shipped code. */
interface ImportMetaEnv {
  readonly VITE_PRICEPILOT_MODE?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}
