import { formatMoney, type Money } from '@pricepilot/shared';
import { cn } from '../cn';

export interface PriceProps {
  value: Money | null;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Show as a struck-through "was" price. */
  strike?: boolean;
  className?: string;
}

const sizes = {
  sm: 'tabular text-sm font-medium',
  md: 'numerals text-lg leading-tight',
  lg: 'numerals text-4xl leading-none',
  xl: 'numerals text-6xl leading-none',
};

/** Displays a price consistently. A null value renders an explicit "unknown". */
export function Price({ value, size = 'md', strike, className }: PriceProps) {
  if (!value) {
    return <span className={cn('text-ink-muted', sizes[size], className)}>Price unknown</span>;
  }
  return (
    <span
      className={cn(
        strike ? 'text-ink-muted line-through decoration-gray-400' : 'text-ink-strong',
        sizes[size],
        className,
      )}
    >
      {size === 'lg' || size === 'xl' ? <TicketFigure text={formatMoney(value.amount, value.currency)} /> : formatMoney(value.amount, value.currency)}
    </span>
  );
}

/** £279.00 with a small pound sign and raised pence. Read out as one price. */
function TicketFigure({ text }: { text: string }) {
  const [pounds, pence] = text.slice(1).split('.');
  return (
    <span className="flex">
      <span className="sr-only">{text}</span>
      <span aria-hidden className="inline-flex items-start align-top">
        <span className="mr-[0.04em] mt-[0.09em] text-[0.55em] leading-none">£</span>
        <span className="leading-[0.85]">{pounds}</span>
        <span className="ml-[0.06em] mt-[0.04em] text-[0.42em] leading-none">{pence}</span>
      </span>
    </span>
  );
}
