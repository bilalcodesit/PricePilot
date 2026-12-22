let done: Promise<void> | undefined;

/**
 * Let only our own pages and background worker read chrome.storage.local.
 * It holds the sign-in session, and by default Chrome also lets content
 * scripts (which run inside shop pages) read it. Ours never needs to.
 *
 * A Chrome that can't do this still works: web pages themselves can never read
 * extension storage, so this is a second lock rather than the only one.
 */
export function restrictStorageAccess(): Promise<void> {
  done ??= (async () => {
    try {
      await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    } catch (err) {
      console.warn('[PricePilot:storage] Could not restrict storage access', err);
    }
  })();
  return done;
}
