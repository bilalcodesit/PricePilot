import { createCloud } from '@pricepilot/cloud';
import { chromeStore } from './chromeStore';
import { DASHBOARD_URL } from './dashboard';
import { chromeSessionStorage } from './sessionStorage';

/**
 * Accounts and syncing, for the popup and side panel only. The background
 * worker and content script must never import this: they don't need it, and it
 * would put sign-in code where shop pages are handled.
 */
export const cloud = createCloud({
  url: import.meta.env.VITE_SUPABASE_URL,
  anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
  local: chromeStore,
  sessionStorage: chromeSessionStorage,
  dashboardUrl: DASHBOARD_URL,
  handlesEmailLinks: false,
});
