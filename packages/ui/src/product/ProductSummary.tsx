import type { ReactNode } from 'react';
import { formatMoney, type ProductView } from '@pricepilot/shared';
import { Card } from '../components/Card';
import { cn } from '../cn';
import { PriceTicket } from './PriceTicket';

export interface ProductSummaryProps {
  view: ProductView;
  actions?: ReactNode;
  compact?: boolean;
  className?: string;
}

/** Product identity + the price that matters right now. */
export function ProductSummary({ view, actions, compact, className }: ProductSummaryProps) {
  const { product, viewing, cheapest, saving } = view;
  const headline = viewing ?? cheapest;

  return (
    <Card className={cn(compact ? 'p-4' : 'p-5', className)}>
      <h2 className={cn('font-bold leading-snug text-ink-strong', compact ? 'text-[15px]' : 'text-lg')}>{product.name}</h2>
      <p className="mt-1 text-xs text-ink-muted">
        {product.modelNumber ? `Model ${product.modelNumber}` : 'Model number not identified'}
      </p>

      <div className="mt-3">
        {headline ? (
          <PriceTicket
            retailer={viewing ? headline.retailerName : `Cheapest: ${headline.retailerName}`}
            price={headline.price}
            source={headline.source}
            availability={headline.availability}
            note={
              headline.deliveryCost === null
                ? 'Delivery cost unknown'
                : headline.deliveryCost.amount === 0
                  ? 'Free delivery'
                  : `+ ${formatMoney(headline.deliveryCost.amount)} delivery`
            }
            size={compact ? 'md' : 'lg'}
          />
        ) : (
          <p className="text-sm text-ink-muted">No current price available for this product.</p>
        )}
      </div>

      {saving && cheapest && (
        <p className="mt-3 text-[15px] text-ink-strong">
          <strong className="font-bold text-accent-700">{formatMoney(saving.amount)} cheaper</strong> at{' '}
          {cheapest.retailerName}
          {cheapest.total === null && ' (delivery cost unknown)'}
        </p>
      )}
      {viewing && cheapest && viewing.id === cheapest.id && view.offers.length > 1 && (
        <p className="mt-3 text-[15px] font-bold text-accent-700">Cheapest of {view.offers.length} retailers</p>
      )}

      {actions && <div className="mt-4 flex gap-2">{actions}</div>}
    </Card>
  );
}
