import { useCallback } from 'react';
import { STORAGE_KEYS } from '@pricepilot/shared';
import { useStore, useStoredValue } from '@pricepilot/ui';
import { normaliseActiveProduct, type ActiveProduct } from '../services/productService';

/** The sample product being explored. (Real products come from useTabDetection.) */
export function useActiveProduct(): {
  active: ActiveProduct | null;
  loading: boolean;
  setActive: (productId: string | null) => Promise<void>;
} {
  const store = useStore();
  const { value, loading } = useStoredValue(STORAGE_KEYS.activeProduct, normaliseActiveProduct);
  const setActive = useCallback(
    (productId: string | null) => store.set(STORAGE_KEYS.activeProduct, productId ? { productId } : null),
    [store],
  );
  return { active: value, loading, setActive };
}
