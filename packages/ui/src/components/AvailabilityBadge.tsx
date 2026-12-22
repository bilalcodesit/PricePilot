import type { Availability } from '@pricepilot/shared';
import { cn } from '../cn';

export const AVAILABILITY_LABELS: Record<Availability, string> = {
  in_stock: 'In stock',
  limited_stock: 'Low stock',
  preorder: 'Pre-order',
  out_of_stock: 'Out of stock',
  unknown: 'Stock unknown',
};

/** Plain text: only the cases that should change your mind get a colour. */
const TONE: Record<Availability, string> = {
  in_stock: 'text-ink-muted',
  limited_stock: 'font-semibold text-warning-700',
  preorder: 'font-semibold text-info-700',
  out_of_stock: 'font-semibold text-danger-700',
  unknown: 'text-ink-muted',
};

export function AvailabilityBadge({ availability, className }: { availability: Availability; className?: string }) {
  return <span className={cn('text-xs', TONE[availability], className)}>{AVAILABILITY_LABELS[availability]}</span>;
}
