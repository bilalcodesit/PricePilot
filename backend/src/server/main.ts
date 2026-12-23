import { createPriceServer } from './app';
import { allowedOrigins, DATA_DIR, ENV_FILE, readExtensionId } from './config';
import { runServer } from './run';

// Run by `npm run server`. While it's open, each product is checked at most once a day, unless that's switched off.
const { origins, warning } = allowedOrigins(readExtensionId(ENV_FILE));
await runServer(createPriceServer({ dataDir: DATA_DIR, allowedOrigins: origins }), warning);
