import { Link } from 'react-router';
import { ArrowUpRight } from 'lucide-react';
import { formatRelativeTime, type Product, type WatchlistEntry } from '@pricepilot/shared';
import { CATEGORY_LABELS, RetailerLink } from '@pricepilot/ui';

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

/** Any saved product: a catalogue one links to its comparison, a real one to the shop's own page. */
export function SavedProductCell({ entry }: { entry: WatchlistEntry }) {
  if (entry.view) return <ProductCell product={entry.view.product} />;
  if (!entry.url || !entry.seenAt) return <UnavailableProductCell productId={entry.item.productId} />;
  return (
    <div className="min-w-0">
      <RetailerLink
        href={entry.url}
        title={`${entry.title}: view at ${entry.retailerName}`}
        className="group flex w-fit max-w-[min(100%,300px)] items-center gap-1 text-[15px] font-semibold text-ink-strong hover:underline lg:max-w-[min(100%,400px)]"
      >
        <span className="line-clamp-2 leading-snug">{entry.title}</span>
        <ArrowUpRight className="size-3.5 shrink-0 text-gray-400 group-hover:text-ink-strong" aria-hidden />
      </RetailerLink>
      <span className="block text-xs text-ink-muted">
        {entry.retailerName} · last seen {formatRelativeTime(entry.seenAt)}
      </span>
    </div>
  );
}

export function UnavailableProductCell({ productId }: { productId: string }) {
  return (
    <span className="text-sm text-ink-muted">
      Product unavailable in this mode <span className="text-xs">({productId})</span>
    </span>
  );
}
