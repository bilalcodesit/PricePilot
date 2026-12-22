export interface CloudConfig {
  url: string;
  key: string;
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** The `role` inside an older-style (JWT) key, or null if it isn't one. */
function jwtRole(key: string): unknown {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload: unknown = JSON.parse(atob(parts[1]!.replace(/-/g, '+').replace(/_/g, '/')));
    return payload && typeof payload === 'object' ? (payload as Record<string, unknown>).role : null;
  } catch {
    return null;
  }
}

/**
 * Check the two settings. Null means accounts stay switched off.
 * Never logs the values: a wrongly pasted key could be a secret one.
 */
export function readConfig(url: string | undefined, anonKey: string | undefined): CloudConfig | null {
  const rawUrl = url?.trim();
  const key = anonKey?.trim();
  if (!rawUrl && !key) return null; // not set up, which is fine

  // This code is downloaded by shoppers. A secret key here would give everyone
  // full access to everyone's data, so refuse to run with one.
  const role = key ? jwtRole(key) : null;
  if (key?.startsWith('sb_secret_') || role === 'service_role') {
    console.error(
      'PricePilot: VITE_SUPABASE_ANON_KEY holds a SECRET key. Accounts are switched off. ' +
        'Replace it with the public (anon or publishable) key, and replace the secret key in Supabase because it may have been exposed.',
    );
    return null;
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(rawUrl ?? '');
  } catch {
    // reported below
  }
  const secure =
    parsed?.protocol === 'https:' || (parsed?.protocol === 'http:' && LOCAL_HOSTS.includes(parsed.hostname));
  const publicKey = !!key && (/^sb_publishable_\S+$/.test(key) || role === 'anon');
  if (!parsed || !secure || !publicKey) {
    console.warn('PricePilot: VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is missing or not valid. Accounts are switched off.');
    return null;
  }
  // Origin only: people often paste the address with /rest/v1/ on the end.
  return { url: parsed.origin, key };
}
