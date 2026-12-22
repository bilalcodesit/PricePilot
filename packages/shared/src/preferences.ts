/** How the user wants to be told about price alerts. */
export interface NotificationPrefs {
  /** Chrome notifications from the extension. */
  browser: boolean;
  /** Email alerts (requires an account — Milestone 4+). */
  email: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = { browser: true, email: false };

export function normaliseNotificationPrefs(raw: unknown): NotificationPrefs {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    browser: typeof o.browser === 'boolean' ? o.browser : DEFAULT_NOTIFICATION_PREFS.browser,
    email: typeof o.email === 'boolean' ? o.email : DEFAULT_NOTIFICATION_PREFS.email,
  };
}
