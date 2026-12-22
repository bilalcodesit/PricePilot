import { join } from 'node:path';
import { readerFor } from '@pricepilot/extraction';
import { createPageFetcher } from '../scraping/fetcher';
import { createScrapingProvider } from '../scraping/provider';
import { createTrackingService } from '../scraping/tracking';
import { JsonFile } from '../storage/jsonFile';
import { allowedOrigins, DATA_DIR, ENV_FILE, readExtensionId } from './config';
import { createHttpServer } from './http';
import { runServer } from './run';

// Run by `npm run server`. Only joins the parts together: nothing here contacts a shop.
const fetcher = createPageFetcher({ dataDir: DATA_DIR });
const provider = createScrapingProvider({ fetcher, readerFor });
const service = createTrackingService({ provider, fetcher, file: new JsonFile(join(DATA_DIR, 'tracked.json')) });
const { origins, warning } = allowedOrigins(readExtensionId(ENV_FILE));
await runServer(createHttpServer({ service, allowedOrigins: origins }), warning);
