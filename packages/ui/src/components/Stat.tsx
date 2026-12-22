import type { ReactNode } from 'react';
import { cn } from '../cn';

export interface StatProps {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  className?: string;
}

/** A compact metric, e.g. "Lowest recorded · £279.99". */
export function Stat({ label, value, hint, className }: StatProps) {
  return (
    <div className={cn('min-w-0', className)}>
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p className="numerals mt-0.5 truncate text-xl text-ink-strong">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}
