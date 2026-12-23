import { RETAILERS, type FetchFailure, type ListingProblem, type RetailerId, type UnreadableReason } from '@pricepilot/shared';

/** "24 Dec, 14:05" */
const dayTime = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
};

const UNREADABLE: Record<UnreadableReason, string> = {
  no_product_data: "We couldn't find product details on this page.",
  product_mismatch: "This page's details were for a different product, or one that isn't new, so we left its price out.",
  ambiguous_price: "This page showed more than one possible price, and we don't guess.",
  invalid_price: "This page didn't show a price we could read.",
};

const FAILED: Record<FetchFailure, (shop: string) => string> = {
  unsupported_url: () => "This isn't a page PricePilot can open. Check its address on the dashboard.",
  robots_disallowed: (s) => `${s} asks automated tools not to read this page, so we didn't.`,
  robots_unreadable: (s) => `We couldn't read ${s}'s rules for automated tools, so we didn't open the page.`,
  bad_redirect: (s) => `${s} sent us on to an address we won't follow. Check the link on the dashboard.`,
  not_found: (s) => `${s} says this page no longer exists. Check the link on the dashboard.`,
  not_html: () => "This address isn't a product page. Check it on the dashboard.",
  too_large: () => 'This page was too big to read safely.',
  timeout: (s) => `${s} took too long to answer. Try again later.`,
  server_error: (s) => `${s}'s website had a problem. Try again later.`,
  network_error: (s) => `We couldn't reach ${s}. Check your internet connection, then refresh.`,
  storage_error: () => "PricePilot couldn't use its own saved files, so it didn't ask the shop. The server's PowerShell window says what's wrong.",
};

/** Why the last check of a shop's page gave no price. */
export function problemText(retailer: RetailerId, problem: ListingProblem, now = Date.now()): string {
  const shop = RETAILERS[retailer].name;
  if (problem.kind === 'unreadable') return UNREADABLE[problem.reason];
  if (problem.kind === 'failed') return FAILED[problem.reason](shop);
  return Date.parse(problem.until) > now
    ? `${shop} doesn't allow PricePilot to read its pages. We'll leave it alone until ${dayTime(problem.until)}.`
    : `${shop} didn't allow PricePilot to read its pages last time. Refresh to ask again.`;
}
