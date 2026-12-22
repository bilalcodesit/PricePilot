import { useEffect, useRef, useState } from 'react';
import { detectedProductId, type PageDetection } from '@pricepilot/shared';
import { useWatchlist } from '@pricepilot/ui';
import { shouldRefresh } from '../services/sightings';

/**
 * When the shopper views a product they've saved, update its saved price.
 * Returns true if the latest attempt failed.
 */
export function useRefreshSaved(detection: PageDetection | null): boolean {
  const watchlist = useWatchlist();
  const [failed, setFailed] = useState(false);
  const tried = useRef('');

  const seen = detection?.status === 'product' ? detection.product : null;
  const id = seen && detectedProductId(seen);
  const saved = id ? watchlist.get(id)?.detected : null;
  const sighting = seen && saved && shouldRefresh(saved, seen) ? `${id} ${seen.observedAt}` : null;

  // A different product, or a removed one: an old failure no longer matters.
  useEffect(() => setFailed(false), [id, !saved]);

  useEffect(() => {
    // One attempt per sighting, so a failing connection can't cause a loop.
    if (!seen || !sighting || tried.current === sighting) return;
    tried.current = sighting;
    watchlist.refresh(seen).then(
      () => tried.current === sighting && setFailed(false),
      () => tried.current === sighting && setFailed(true),
    );
  }, [sighting]);

  return failed;
}
