/** Shown when a saved product's price couldn't be brought up to date. */
export const RefreshFailed = () => (
  <p role="status" className="px-1 text-xs text-ink-muted">
    We couldn't update the saved price for this product. Your watchlist still has the earlier one.
  </p>
);
