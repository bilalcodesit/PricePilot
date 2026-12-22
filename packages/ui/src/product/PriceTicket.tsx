import type { ReactNode } from 'react';
import type { Availability, Money, PriceSource } from '@pricepilot/shared';
import { AVAILABILITY_LABELS } from '../components/AvailabilityBadge';
import { DataSourceBadge } from '../components/DataSourceBadge';
import { Price } from '../components/Price';
import { cn } from '../cn';

export interface PriceTicketProps {
  /** Who is selling at this price, e.g. "Currys". */
  retailer: ReactNode;
  price: Money;
  source: PriceSource;
  availability: Availability;
  /** Small print: delivery, or when the price was read. */
  note?: ReactNode;
  size?: 'md' | 'lg';
}

/**
 * The price that matters right now, set like a shelf-edge ticket. Use once
 * per view: it is the only yellow thing on the screen.
 */
export function PriceTicket({ retailer, price, source, availability, note, size = 'md' }: PriceTicketProps) {
  const out = availability === 'out_of_stock';
  return (
    <div className="max-w-md rounded-card bg-ticket text-navy">
      <div className="flex items-center justify-between gap-3 px-3.5 pt-3">
        <p className="truncate text-sm font-semibold">{retailer}</p>
        <DataSourceBadge source={source} />
      </div>
      <div className={cn('px-3.5', size === 'lg' ? 'pb-3 pt-2' : 'pb-2.5 pt-1.5')}>
        <Price value={price} size={size === 'lg' ? 'xl' : 'lg'} className={cn(size === 'md' && 'text-5xl', out && 'opacity-60')} />
      </div>
      <div className="flex justify-between gap-3 border-t border-navy/25 px-3.5 py-2 text-xs">
        <span className="font-semibold">{AVAILABILITY_LABELS[availability]}</span>
        {note && <span className="text-right">{note}</span>}
      </div>
    </div>
  );
}
