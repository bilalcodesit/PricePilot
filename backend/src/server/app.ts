import { join } from 'node:path';
import { readerFor as realReaderFor, type PageReader } from '@pricepilot/extraction';
import type { RetailerId } from '@pricepilot/shared';
import { createPageFetcher, type PageFetcherOptions } from '../scraping/fetcher';
import { createScrapingProvider } from '../scraping/provider';
import { createTrackingService } from '../scraping/tracking';
import { JsonFile } from '../storage/jsonFile';
import { createHttpServer, type HttpServer, type HttpServerOptions } from './http';

/**
 * `fetch`, `now`, `sleep` and `readerFor` are for tests, which pass them here in
 * code. They must never become settings: that would be a way round the scraping rules.
 */
export interface PriceServerOptions extends PageFetcherOptions, Pick<HttpServerOptions, 'allowedOrigins' | 'port' | 'logError'> {
  readerFor?: (retailer: RetailerId) => PageReader | null;
}

/** Joins the parts of the local price server together. Nothing here contacts a shop. */
export function createPriceServer(options: PriceServerOptions): HttpServer {
  const { allowedOrigins, port, logError, readerFor = realReaderFor, ...fetching } = options;
  const { now: clock } = fetching;
  // Every part has to agree on the time.
  const now = clock && (() => new Date(clock()));
  const fetcher = createPageFetcher(fetching);
  const provider = createScrapingProvider({ fetcher, readerFor, now });
  const service = createTrackingService({
    provider,
    fetcher,
    file: new JsonFile(join(fetching.dataDir, 'tracked.json')),
    now,
    isProductUrl: (url, retailer) => readerFor(retailer)?.isProductPage(url) ?? true,
  });
  return createHttpServer({ service, allowedOrigins, port, logError });
}
