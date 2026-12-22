import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn';

export type BadgeTone = 'neutral' | 'success' | 'info' | 'warning' | 'danger' | 'navy';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  icon?: ReactNode;
  dot?: boolean;
}

const tones: Record<BadgeTone, { body: string; dot: string }> = {
  neutral: { body: 'bg-gray-100 text-gray-700', dot: 'bg-gray-500' },
  success: { body: 'bg-accent-100 text-accent-800', dot: 'bg-accent-600' },
  info: { body: 'bg-info-100 text-info-700', dot: 'bg-info-500' },
  warning: { body: 'bg-warning-100 text-warning-700', dot: 'bg-warning-600' },
  danger: { body: 'bg-danger-100 text-danger-700', dot: 'bg-danger-600' },
  navy: { body: 'bg-navy text-white', dot: 'bg-accent-500' },
};

export function Badge({ tone = 'neutral', icon, dot, className, children, ...rest }: BadgeProps) {
  const t = tones[tone];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-[2px] px-1.5 py-0.5 text-xs font-semibold',
        t.body,
        className,
      )}
      {...rest}
    >
      {dot && <span className={cn('size-1.5', t.dot)} aria-hidden />}
      {icon && <span className="shrink-0 [&>svg]:size-3">{icon}</span>}
      {children}
    </span>
  );
}
