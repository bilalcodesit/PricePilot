import { cn } from '../cn';

/**
 * The PricePilot mark: a navy tile with a green descending price line.
 * Geometry matches scripts/generate-icons.mjs so the toolbar icon and
 * in-app logo are identical.
 */
export function LogoMark({
  size = 28,
  className,
  tile = '#101828',
}: {
  size?: number;
  className?: string;
  /** Tile colour. Use the secondary navy when placed on a navy background. */
  tile?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      role="img"
      aria-label="PricePilot"
    >
      <rect width="24" height="24" rx="6" fill={tile} />
      <polyline
        points="5,8 10,13 13.5,10 19,16"
        fill="none"
        stroke="#16A36A"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({ size = 28, className, inverted }: { size?: number; className?: string; inverted?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <LogoMark size={size} tile={inverted ? '#1D2939' : '#101828'} />
      <span
        className={cn(
          'font-bold tracking-tight',
          inverted ? 'text-white' : 'text-ink-strong',
        )}
        style={{ fontSize: Math.round(size * 0.6) }}
      >
        PricePilot
      </span>
    </span>
  );
}
