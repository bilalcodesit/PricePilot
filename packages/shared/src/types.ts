/**
 * Core domain types for PricePilot.
 *
 * Conventions:
 *  - Money is ALWAYS stored as integer minor units (pence). Never floats.
 *  - Timestamps are ISO-8601 strings in UTC.
 *  - Every price carries a `source` so demo data can never be mistaken for
 *    (or mixed with) real verified prices.
 */

/** Which operating mode the app is in. */
export type DataMode = 'demo' | 'live';

/**
 * Where a price came from.
 *  - demo:          clearly-labelled sample data for development/testing
 *  - live:          collected from an authorised API/feed by a scheduled job
 *  - user_observed: read from the page the user is currently viewing
 *  - scraped:       read from a shop's page by PricePilot's own local server. Personal
 *                   use only, and never presented as an authorised (`live`) price
 */
export type PriceSource = 'demo' | 'live' | 'user_observed' | 'scraped';

export type CurrencyCode = 'GBP';

/** Integer amount in minor units (pence for GBP). */
export type MinorUnits = number;

export interface Money {
  amount: MinorUnits;
  currency: CurrencyCode;
}

export type Availability =
  | 'in_stock'
  | 'limited_stock'
  | 'out_of_stock'
  | 'preorder'
  | 'unknown';

export type ProductCategory = 'headphones' | 'monitors' | 'pc_components';

export type RetailerId = 'amazon_uk' | 'currys' | 'argos' | 'scan' | 'overclockers';

/** Identifiers that let us match the *exact* same product across retailers. */
export interface ProductIdentifiers {
  /** GTIN-8/12/13/14 (includes EAN and UPC). Strongest match signal. */
  gtin?: string;
  /** Manufacturer Part Number. */
  mpn?: string;
  /** Amazon Standard Identification Number. */
  asin?: string;
  /** Retailer-specific SKU, scoped to that retailer only. */
  retailerSku?: string;
}

export interface Product {
  id: string;
  name: string;
  brand: string;
  modelNumber: string | null;
  category: ProductCategory;
  imageUrl: string | null;
  identifiers: ProductIdentifiers;
}

export interface RetailerListing {
  id: string;
  productId: string;
  retailer: RetailerId;
  url: string;
  price: Money;
  /** Delivery cost if known; null means unknown (NOT free). */
  deliveryCost: Money | null;
  availability: Availability;
  source: PriceSource;
  lastVerifiedAt: string;
}

export interface PriceObservation {
  id: string;
  listingId: string;
  price: Money;
  availability: Availability;
  source: PriceSource;
  observedAt: string;
}
