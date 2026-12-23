import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/** Worked out from this file, so it's right whatever folder the server is started from. */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const DATA_DIR = join(ROOT, 'data');
export const ENV_FILE = join(ROOT, '.env');

/** The only setting the server needs. Everything else in .env is left alone, and nothing is ever printed. */
export function readExtensionId(envFile: string): string | undefined {
  try {
    return parseEnv(readFileSync(envFile, 'utf8')).PRICEPILOT_EXTENSION_ID?.trim() || undefined;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error("The .env file is there but can't be read.");
  }
}

const HOW_TO_CONNECT =
  "so PricePilot can't connect yet. Open chrome://extensions and copy the 32 letters shown as PricePilot's ID. " +
  'In the .env file, put them after PRICEPILOT_EXTENSION_ID= and save. Then stop this server and start it again.';

/** Only the owner's own copy of the extension is answered. Without its id, nothing is. */
export function allowedOrigins(extensionId: string | undefined): { origins: string[]; warning: string | null } {
  if (!extensionId) return { origins: [], warning: `PRICEPILOT_EXTENSION_ID isn't set in the .env file, ${HOW_TO_CONNECT}` };
  if (!/^[a-p]{32}$/.test(extensionId)) {
    return { origins: [], warning: `PRICEPILOT_EXTENSION_ID in the .env file doesn't look right, ${HOW_TO_CONNECT}` };
  }
  return { origins: [`chrome-extension://${extensionId}`], warning: null };
}
