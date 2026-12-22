export const DEFAULT_DASHBOARD_URL = 'http://localhost:5173';

/** The dashboard's address without a trailing slash. Must be https, or this computer. */
export function resolveDashboardUrl(raw: string | undefined): string {
  try {
    const u = new URL(raw ?? '');
    const local = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
    if (u.protocol === 'https:' || local) return u.origin;
  } catch {
    /* missing or malformed: use the default */
  }
  return DEFAULT_DASHBOARD_URL;
}

export const DASHBOARD_URL = resolveDashboardUrl(import.meta.env.VITE_DASHBOARD_URL);
export const DASHBOARD_ACCOUNT_URL = `${DASHBOARD_URL}/account`;
