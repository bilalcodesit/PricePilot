import { resolveDataMode } from '@pricepilot/shared';

/** Operating mode, from VITE_PRICEPILOT_MODE in the root .env (default: demo). */
export const DATA_MODE = resolveDataMode(import.meta.env.VITE_PRICEPILOT_MODE);
