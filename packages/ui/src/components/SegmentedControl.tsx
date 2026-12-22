import { cn } from '../cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  className?: string;
}

/** Compact toggle for ranges and tabs, e.g. 30D / 90D / All. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  className,
}: SegmentedControlProps<T>) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cn('inline-flex gap-4', className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'border-b-2 font-semibold transition-colors duration-150',
              size === 'sm' ? 'h-7 text-xs' : 'h-9 text-sm',
              active ? 'border-navy text-ink-strong' : 'border-transparent text-ink-muted hover:text-ink-strong',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
