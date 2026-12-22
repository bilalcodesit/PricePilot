import { formatMoney } from '@pricepilot/shared';
import { cn } from '@pricepilot/ui';

/** "▼ £20.00 (6.7%)" — green for falls, red for rises. */
export function PriceChange({ change, className }: { change: { change: number; changePct: number } | null; className?: string }) {
  if (!change) return <span className={cn('text-ink-muted', className)}>—</span>;
  if (change.change === 0) return <span className={cn('text-ink-muted', className)}>No change</span>;
  const down = change.change < 0;
  return (
    <span className={cn('tabular whitespace-nowrap font-medium', down ? 'text-accent-700' : 'text-danger-700', className)}>
      {down ? '▼' : '▲'} {formatMoney(Math.abs(change.change))}{' '}
      <span className="font-normal opacity-80">({Math.abs(change.changePct * 100).toFixed(1)}%)</span>
    </span>
  );
}
