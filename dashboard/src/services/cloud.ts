import { createCloud, type SessionStorage } from '@pricepilot/cloud';
import { localStore } from './localStore';

/** localStorage for the sign-in session. If the browser blocks it, signing in lasts until the page closes. */
const sessionStorage: SessionStorage = {
  getItem(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Blocked or full.
    }
  },
  removeItem(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Blocked.
    }
  },
};

/** The account, and storage that follows it. With no settings in .env, everything stays in this browser. */
export const cloud = createCloud({
  url: import.meta.env.VITE_SUPABASE_URL,
  anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
  local: localStore,
  sessionStorage,
  dashboardUrl: window.location.origin,
  handlesEmailLinks: true,
});
