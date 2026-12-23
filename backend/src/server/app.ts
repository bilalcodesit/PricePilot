import { join } from 'node:path';
import { readerFor as realReaderFor, type PageReader } from '@pricepilot/extraction';
import type { RetailerId } from '@pricepilot/shared';
import { createPageFetcher, type PageFetcherOptions } from '../scraping/fetcher';
import { createScrapingProvider } from '../scraping/provider';
import { createTrackingService } from '../scraping/tracking';
import { JsonFile } from '../storage/jsonFile';
import { createHttpServer, describeError, type HttpServer, type HttpServerOptions } from './http';

/** Often enough that a server left open past midnight does the new day's check. Pages already checked that day aren't asked for. */
const DUE_EVERY_MS = 60 * 60 * 1000;

/** Do `work` again and again until the returned function is called. */
export type Repeat = (work: () => void, ms: number) => () => void;
const repeatOnTimer: Repeat = (work, ms) => {
  const timer = setInterval(work, ms);
  // The timer alone must not keep the program open.
  timer.unref();
  return () => clearInterval(timer);
};

/**
 * `fetch`, `now`, `sleep`, `repeat` and `readerFor` are for tests, which pass them here in
 * code. They must never become settings: that would be a way round the scraping rules.
 */
export interface PriceServerOptions extends PageFetcherOptions, Pick<HttpServerOptions, 'allowedOrigins' | 'port' | 'logError'> {
  readerFor?: (retailer: RetailerId) => PageReader | null;
  repeat?: Repeat;
}

/** Joins the parts of the local price server together. Once started, it does the day's price checks if they're due. */
export function createPriceServer(options: PriceServerOptions): HttpServer {
  const { allowedOrigins, port, logError, readerFor = realReaderFor, repeat = repeatOnTimer, ...fetching } = options;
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
  const http = createHttpServer({ service, allowedOrigins, port, logError });
  const checkDue = () =>
    void service.checkDue().catch((e: unknown) => (logError ?? console.error)(`The daily price check couldn't run.\n${describeError(e)}`));
  let stopChecking = () => {};
  return {
    async start() {
      const address = await http.start();
      // Only now: a second copy that finds the port taken must not visit any shop.
      checkDue();
      stopChecking = repeat(checkDue, DUE_EVERY_MS);
      return address;
    },
    stop() {
      stopChecking();
      return http.stop();
    },
  };
}
