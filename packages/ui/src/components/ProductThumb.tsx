import { Cpu, Headphones, Monitor } from 'lucide-react';
import type { ProductCategory } from '@pricepilot/shared';
import { cn } from '../cn';

const ICONS = { headphones: Headphones, monitors: Monitor, pc_components: Cpu } as const;

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  headphones: 'Headphones',
  monitors: 'Monitors',
  pc_components: 'PC components',
};

/**
 * Product image placeholder: a category icon. Used when no licensed
 * product image is available (we never hot-link retailer images).
 */
export function ProductThumb({
  category,
  size = 'md',
  className,
}: {
  category: ProductCategory;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const Icon = ICONS[category];
  const icon = { sm: 'size-5', md: 'size-6', lg: 'size-8' }[size];
  return (
    <div
      className={cn('shrink-0 text-gray-500', className)}
      aria-hidden
    >
      <Icon className={icon} strokeWidth={1.75} />
    </div>
  );
}
