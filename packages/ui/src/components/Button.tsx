import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  fullWidth?: boolean;
}

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-navy text-white hover:bg-navy-secondary disabled:bg-gray-300',
  secondary:
    'bg-surface text-gray-700 border border-gray-400 hover:bg-gray-50 disabled:text-gray-400',
  ghost: 'bg-transparent text-gray-600 hover:bg-gray-100 hover:text-gray-900 disabled:text-gray-400',
  danger:
    'bg-surface text-danger-700 border border-danger-100 hover:bg-danger-50 disabled:text-gray-400',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-11 px-5 text-[15px] gap-2',
};

/** Button styling for elements that must be links (e.g. router links). */
export function buttonClassName(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', className?: string): string {
  return cn(
    'inline-flex items-center justify-center rounded-control font-semibold [&_svg]:size-4',
    'transition-colors duration-150 ease-standard focus-visible:shadow-focus',
    variants[variant],
    sizes[size],
    className,
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  leadingIcon,
  trailingIcon,
  fullWidth,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center rounded-control font-semibold',
        'transition-colors duration-150 ease-standard disabled:cursor-not-allowed',
        'focus-visible:shadow-focus',
        variants[variant],
        sizes[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {leadingIcon && <span className="shrink-0 [&>svg]:size-4">{leadingIcon}</span>}
      {children}
      {trailingIcon && <span className="shrink-0 [&>svg]:size-4">{trailingIcon}</span>}
    </button>
  );
}
