import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/** Worked out from this file, so it's right whatever folder the server is started from. */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const DATA_DIR = join(ROOT, 'data');
export const ENV_FILE = join(ROOT, '.env');

const DASHBOARD_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

/** The only setting the server needs. Everything else in .env is left alone, and nothing is ever printed. */
export function readExtensionId(envFile: string): string | undefined {
  try {
    return parseEnv(readFileSync(envFile, 'utf8')).PRICEPILOT_EXTENSION_ID?.trim() || undefined;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error("The .env file is there but can't be read.");
  }
}

export function allowedOrigins(extensionId: string | undefined): { origins: string[]; warning: string | null } {
  if (!extensionId) return { origins: [...DASHBOARD_ORIGINS], warning: null };
  if (!/^[a-p]{32}$/.test(extensionId)) {
    return {
      origins: [...DASHBOARD_ORIGINS],
      warning:
        "PRICEPILOT_EXTENSION_ID in .env doesn't look right, so the Chrome extension can't connect yet. " +
        'It should be the 32 letters shown under PricePilot at chrome://extensions. The dashboard still works.',
    };
  }
  return { origins: [...DASHBOARD_ORIGINS, `chrome-extension://${extensionId}`], warning: null };
}
