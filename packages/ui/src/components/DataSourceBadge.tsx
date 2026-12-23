import type { PriceSource } from '@pricepilot/shared';
import { cn } from '../cn';

const config: Record<PriceSource, { label: string; className: string; title: string }> = {
  demo: {
    label: 'Sample data',
    // Dashed outline = a placeholder, not a real price.
    className: 'border-dashed',
    title: 'Demonstration data for testing. Not a real retailer price.',
  },
  live: {
    label: 'Verified price',
    className: 'border-solid',
    title: 'Collected from an authorised retailer data source.',
  },
  user_observed: {
    label: 'Seen on page',
    className: 'border-solid',
    title: "Read from the retailer's page when you had it open.",
  },
  scraped: {
    label: 'Read from shop',
    className: 'border-solid',
    title: "Read from the shop's page by PricePilot on this computer. Not an official price feed.",
  },
};

/**
 * Labels where a price came from. Every price shown in PricePilot should sit
 * next to one of these, so sample data is never mistaken for a real price.
 */
export function DataSourceBadge({ source, className }: { source: PriceSource; className?: string }) {
  const c = config[source];
  return (
    <span
      title={c.title}
      className={cn(
        'inline-block whitespace-nowrap rounded-[2px] border border-current px-1.5 py-px text-[11px] font-semibold',
        c.className,
        className,
      )}
    >
      {c.label}
    </span>
  );
}
