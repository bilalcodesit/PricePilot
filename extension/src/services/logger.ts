/**
 * Tiny prefixed logger so PricePilot messages are easy to find in DevTools.
 * Never log personal data or full page contents.
 */
type Level = 'debug' | 'info' | 'warn' | 'error';

export function createLogger(scope: string) {
  const prefix = `[PricePilot:${scope}]`;
  const log =
    (level: Level) =>
    (...args: unknown[]) => {
      if (level === 'debug' && !import.meta.env.DEV) return;
      console[level](prefix, ...args);
    };
  return { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
}
