import { useCallback, useState } from 'react';
import type { DetectedProduct, LiveClient } from '@pricepilot/shared';
import { ProductList } from './ProductList';
import { TrackedProductDetail } from './TrackedProductDetail';

/** Live mode's Compare tab: the products being compared, or one of them in full. */
export function ComparePanel({
  client,
  page,
  selected,
  onSelect,
  onCount,
}: {
  client: LiveClient;
  /** The product on the open page, so it can be added without copying its address. */
  page: DetectedProduct | null;
  selected: string | null;
  onSelect: (id: string | null) => void;
  onCount: (count: number) => void;
}) {
  const [removed, setRemoved] = useState<string | null>(null);
  const [returning, setReturning] = useState(false);
  const back = useCallback((name: string | null) => {
    setRemoved(name);
    setReturning(true);
    onSelect(null);
  }, [onSelect]);

  if (selected) {
    // Keyed, so nothing carries over between products.
    return <TrackedProductDetail key={selected} id={selected} client={client} page={page} onBack={back} />;
  }
  return <ProductList client={client} removed={removed} returning={returning} onOpen={(id) => { setRemoved(null); onSelect(id); }} onCount={onCount} />;
}
