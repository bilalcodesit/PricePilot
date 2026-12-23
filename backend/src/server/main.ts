import { createPriceServer } from './app';
import { allowedOrigins, DATA_DIR, ENV_FILE, readExtensionId } from './config';
import { runServer } from './run';

// Run by `npm run server`. No shop is contacted until the owner adds or refreshes a product.
const { origins, warning } = allowedOrigins(readExtensionId(ENV_FILE));
await runServer(createPriceServer({ dataDir: DATA_DIR, allowedOrigins: origins }), warning);
