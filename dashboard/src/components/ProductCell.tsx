import { Link } from 'react-router';
import { CATEGORY_LABELS } from '@pricepilot/ui';
import type { Product } from '@pricepilot/shared';

export function ProductCell({ product }: { product: Product }) {
  return (
    <Link to={`/products/${product.id}`} className="group block min-w-0">
      <span className="min-w-0">
        <span className="block max-w-[300px] lg:max-w-[400px] truncate text-[15px] font-semibold text-ink-strong group-hover:underline">
          {product.name}
        </span>
        <span className="block text-xs text-ink-muted">
          {product.brand} · {CATEGORY_LABELS[product.category]}
        </span>
      </span>
    </Link>
  );
}

export function UnavailableProductCell({ productId }: { productId: string }) {
  return (
    <span className="text-sm text-ink-muted">
      Product unavailable in this mode <span className="text-xs">({productId})</span>
    </span>
  );
}
