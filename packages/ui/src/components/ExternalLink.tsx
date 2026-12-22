import type { ReactNode } from 'react';
import { retailerFromUrl } from '@pricepilot/shared';
import { cn } from '../cn';

/**
 * Link to a retailer page. Only renders a link for HTTPS URLs on a supported
 * retailer domain — anything else (e.g. `javascript:` or look-alike domains
 * from untrusted data) renders as plain text instead.
 */
export function RetailerLink({
  href,
  children,
  className,
  title,
}: {
  href: string;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  const safe = href.startsWith('https://') && retailerFromUrl(href) !== null;
  if (!safe) return <span className={className}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn(className)} title={title}>
      {children}
    </a>
  );
}
