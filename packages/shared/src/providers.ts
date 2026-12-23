import type { ListingResult } from './live';
import type {
  Availability,
  Money,
  PriceSource,
  ProductCategory,
  ProductIdentifiers,
  RetailerId,
} from './types';

/**
 * The contract every product data provider must implement.
 *
 * A "provider" is one authorised source of product/price data: e.g. the mock
 * demo provider, an Awin affiliate feed, or Amazon's product API. The rest of
 * the app talks only to this interface, so new retailers can be added without
 * rewriting comparison, history or alert logic.
 *
 * Implementations that need secrets live in /backend and run server-side only.
 */
export interface ProductDataProvider {
  /** Stable id, e.g. "mock", "awin", "amazon-api". */
  readonly id: string;
  /** Retailers this provider can return offers for. */
  readonly retailers: readonly RetailerId[];
  /** Source label stamped on every offer this provider returns. */
  readonly source: PriceSource;

  /** Whether the provider has the configuration/credentials it needs. */
  isConfigured(): boolean;

  /** Look up offers for a product by identifiers and/or model details. */
  findOffers(query: ProductQuery): Promise<ProviderOffer[]>;

  /**
   * Read one product page by its address. Only for providers that look things up
   * by URL. Never throws for an expected problem: blocked, unreadable and failed
   * are ordinary results.
   */
  fetchListing?(url: string): Promise<ListingResult>;
}

export interface ProductQuery {
  identifiers: ProductIdentifiers;
  brand?: string;
  modelNumber?: string;
  name?: string;
  category?: ProductCategory;
}

/** A raw offer as returned by a provider, before product matching. */
export interface ProviderOffer {
  providerId: string;
  retailer: RetailerId;
  title: string;
  brand: string | null;
  modelNumber: string | null;
  identifiers: ProductIdentifiers;
  url: string;
  price: Money;
  deliveryCost: Money | null;
  availability: Availability;
  source: PriceSource;
  /** When the provider last verified this price (ISO-8601 UTC). */
  verifiedAt: string;
}
