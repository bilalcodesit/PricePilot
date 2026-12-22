import { ArrowUpRight } from 'lucide-react';
import { formatMoney, formatRelativeTime, isBuyable, type OfferView } from '@pricepilot/shared';
import { AvailabilityBadge } from '../components/AvailabilityBadge';
import { Card, CardHeader } from '../components/Card';
import { DataSourceBadge } from '../components/DataSourceBadge';
import { EmptyState } from '../components/Feedback';
import { RetailerLink } from '../components/ExternalLink';
import { cn } from '../cn';

export interface ComparisonListProps {
  offers: readonly OfferView[];
  viewingId?: string | null;
  className?: string;
}

function deliveryText(o: OfferView): string {
  if (o.deliveryCost === null) return 'Delivery unknown';
  if (o.deliveryCost.amount === 0) return 'Free delivery';
  return `${formatMoney(o.price.amount)} + ${formatMoney(o.deliveryCost.amount)} delivery`;
}

/**
 * Price comparison across retailers for the *exact same* product. Ranked by
 * total price (including delivery when known), with the difference from the
 * cheapest buyable offer spelled out.
 */
export function ComparisonList({ offers, viewingId, className }: ComparisonListProps) {
  const sources = new Set(offers.map((o) => o.source));
  const cheapest = offers.find((o) => o.isCheapest);
  return (
    <Card className={className}>
      <CardHeader
        title="Price comparison"
        description="Same model, including delivery where known"
        action={sources.size === 1 ? <DataSourceBadge source={[...sources][0]!} /> : undefined}
      />
      {offers.length === 0 ? (
        <EmptyState title="No matching offers found" description="We couldn't find this exact model at other supported retailers." />
      ) : (
        <ul className="mt-3 px-5 pb-2">
          {offers.map((o) => {
            const extra = cheapest && isBuyable(o.availability) ? o.comparableAmount - cheapest.comparableAmount : 0;
            return (
              <li
                key={o.id}
                className={cn(
                  'flex items-start gap-3 border-t border-line py-3',
                  o.availability === 'out_of_stock' && 'opacity-70',
                )}
              >
                <div className="min-w-0 flex-1">
                  <RetailerLink
                    href={o.url}
                    title={`View at ${o.retailerName}`}
                    className="group inline-flex items-center gap-1 text-[15px] font-semibold text-ink-strong underline-offset-2 hover:underline"
                  >
                    <span>{o.retailerName}</span>
                    <ArrowUpRight className="size-3.5 text-gray-400 group-hover:text-ink-strong" aria-hidden />
                  </RetailerLink>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    <AvailabilityBadge availability={o.availability} />
                    {o.id === viewingId && (
                      <>
                        {' · '}
                        <span className="font-semibold text-ink-strong">You're here</span>
                      </>
                    )}
                    {' · '}checked {formatRelativeTime(o.lastVerifiedAt)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="numerals text-2xl leading-none text-ink-strong">
                    {formatMoney(o.total ? o.total.amount : o.price.amount)}
                  </p>
                  {o.isCheapest ? (
                    <p className="mt-1 text-xs font-bold text-accent-700">Cheapest</p>
                  ) : (
                    extra > 0 && <p className="tabular mt-1 text-xs font-semibold text-ink">{formatMoney(extra)} more</p>
                  )}
                  <p className="tabular mt-0.5 text-xs text-ink-muted">{deliveryText(o)}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
