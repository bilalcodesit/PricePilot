import { SCRAPED_RETAILERS, retailerFromUrl, type RetailerId } from '@pricepilot/shared';

export interface SafeUrl {
  retailer: RetailerId;
  /** Without its fragment, which is never sent to a shop. */
  href: string;
  origin: string;
}

/** The address, if PricePilot may ask a shop for it. Otherwise null. */
export function safeUrl(raw: unknown, base?: string): SafeUrl | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  // `port` is empty for https's own port, 443.
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  const retailer = retailerFromUrl(url.href)?.id;
  if (!retailer || !SCRAPED_RETAILERS.includes(retailer) || isSearchPage(url)) return null;
  url.hash = '';
  return { retailer, href: url.href, origin: url.origin };
}

/** Shop search pages are off limits even where robots.txt allows them. */
function isSearchPage(url: URL): boolean {
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Badly escaped: check it as written.
  }
  const parts = path.toLowerCase().split(/[/\\]/);
  // Salesforce shops (Overclockers is one) also search at /demandware.store/…/Search-Show.
  const salesforce = parts.includes('demandware.store');
  return parts.some((p) => /^search([-_]?results?)?(\.\w+)?(;.*)?$/.test(p) || (salesforce && p.startsWith('search-')));
}

/** Being sent to a CAPTCHA is a refusal, just like being shown one. */
export function isChallengeUrl(raw: string, base: string): boolean {
  try {
    const url = new URL(raw, base);
    return (
      /(^|\.)(captcha-delivery\.com|perfdrive\.com)$/.test(url.hostname) ||
      url.pathname.split('/').some((part) => /^(re|h)?captcha(\.\w+)?$/i.test(part))
    );
  } catch {
    return false;
  }
}
