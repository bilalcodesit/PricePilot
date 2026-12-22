import type { RetailerId } from './types';

export interface RetailerInfo {
  id: RetailerId;
  name: string;
  /** Hostnames this retailer serves product pages from (no `www.`). */
  hostnames: readonly string[];
  homepage: string;
}

/**
 * Registry of supported retailers. Adding a retailer starts here, then an
 * extraction adapter (extension) and a data provider (backend) are added.
 */
export const RETAILERS: Readonly<Record<RetailerId, RetailerInfo>> = {
  amazon_uk: {
    id: 'amazon_uk',
    name: 'Amazon UK',
    hostnames: ['amazon.co.uk'],
    homepage: 'https://www.amazon.co.uk',
  },
  currys: {
    id: 'currys',
    name: 'Currys',
    hostnames: ['currys.co.uk'],
    homepage: 'https://www.currys.co.uk',
  },
  argos: {
    id: 'argos',
    name: 'Argos',
    hostnames: ['argos.co.uk'],
    homepage: 'https://www.argos.co.uk',
  },
  scan: {
    id: 'scan',
    name: 'Scan',
    hostnames: ['scan.co.uk'],
    homepage: 'https://www.scan.co.uk',
  },
  overclockers: {
    id: 'overclockers',
    name: 'Overclockers UK',
    hostnames: ['overclockers.co.uk'],
    homepage: 'https://www.overclockers.co.uk',
  },
};

export const RETAILER_IDS = Object.keys(RETAILERS) as RetailerId[];

/**
 * Identify a supported retailer from a URL. Returns null for anything we do
 * not explicitly support (including look-alike domains such as
 * `amazon.co.uk.evil.com`).
 */
export function retailerFromUrl(rawUrl: string): RetailerInfo | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = url.hostname.toLowerCase();
  for (const retailer of Object.values(RETAILERS)) {
    for (const h of retailer.hostnames) {
      if (host === h || host.endsWith(`.${h}`)) return retailer;
    }
  }
  return null;
}
