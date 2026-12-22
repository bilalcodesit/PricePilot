import { afterEach, describe, expect, it, vi } from 'vitest';
import { readConfig } from './config';

const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ role })).replace(/=+$/, '')}.c2lnbmF0dXJl`;
const URL_OK = 'https://abc.supabase.co';
afterEach(() => vi.restoreAllMocks());

describe('readConfig', () => {
  it('accepts both kinds of public key', () => {
    expect(readConfig(URL_OK, jwt('anon'))).toEqual({ url: URL_OK, key: jwt('anon') });
    expect(readConfig(` ${URL_OK}/rest/v1/ `, 'sb_publishable_abc')).toEqual({ url: URL_OK, key: 'sb_publishable_abc' });
  });

  it('allows http only on this computer', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readConfig('http://localhost:54321', 'sb_publishable_abc')?.url).toBe('http://localhost:54321');
    expect(readConfig('http://127.0.0.1:54321', 'sb_publishable_abc')).not.toBeNull();
    expect(readConfig('http://abc.supabase.co', 'sb_publishable_abc')).toBeNull();
    expect(readConfig('http://localhost.evil.com', 'sb_publishable_abc')).toBeNull();
  });

  it('is quiet when nothing is set up', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readConfig(undefined, undefined)).toBeNull();
    expect(readConfig('', ' ')).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'sb_publishable_abc'],
    [URL_OK, undefined],
    ['not a url', 'sb_publishable_abc'],
    [URL_OK, 'your-anon-key'],
    [URL_OK, 'a.b.c'],
    [URL_OK, jwt('authenticated')],
  ])('refuses %s with %s', (url, key) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readConfig(url, key)).toBeNull();
  });

  it.each([jwt('service_role'), 'sb_secret_topsecret'])('refuses a secret key without printing it', (key) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(readConfig(URL_OK, key)).toBeNull();
    expect(error).toHaveBeenCalledOnce();
    expect(JSON.stringify(error.mock.calls)).not.toContain(key);
  });
});
