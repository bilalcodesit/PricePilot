import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackingService } from '../scraping/contract';
import { allowedOrigins, DATA_DIR, readExtensionId } from './config';
import { createHttpServer } from './http';
import { runServer } from './run';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

describe('settings', () => {
  let dir: string;
  beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'pricepilot-env-'))));
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('reads the extension id and leaves other settings out of the environment', async () => {
    await writeFile(join(dir, 'env'), `PRICEPILOT_TEST_SECRET=hush\nPRICEPILOT_EXTENSION_ID="${ID}"\n`);
    expect(readExtensionId(join(dir, 'env'))).toBe(ID);
    expect(process.env.PRICEPILOT_TEST_SECRET).toBeUndefined();
  });
  it('manages without the file or the setting', async () => {
    expect(readExtensionId(join(dir, 'missing'))).toBeUndefined();
    await writeFile(join(dir, 'env'), 'PRICEPILOT_EXTENSION_ID=\n');
    expect(readExtensionId(join(dir, 'env'))).toBeUndefined();
  });
  it('allows only the extension', () => {
    expect(allowedOrigins(ID)).toEqual({ origins: [`chrome-extension://${ID}`], warning: null });
  });
  it('allows nothing until the id is set, and says how to set it', () => {
    const { origins, warning } = allowedOrigins(undefined);
    expect(origins).toEqual([]);
    for (const part of ['PRICEPILOT_EXTENSION_ID', '.env', 'chrome://extensions', 'start it again']) expect(warning).toContain(part);
  });
  it.each(['*', ID.toUpperCase(), `${ID}a`, ID.slice(1), `${ID}/x`, 'z'.repeat(32)])('leaves out a wrong id: %s', (id) => {
    const { origins, warning } = allowedOrigins(id);
    expect(origins).toEqual([]);
    expect(warning).toContain('PRICEPILOT_EXTENSION_ID');
    expect(warning).not.toContain(id);
  });
  it('keeps its data in the main folder', () => {
    expect(DATA_DIR).toBe(resolve(import.meta.dirname, '../../../data'));
  });
});

describe('starting and stopping', () => {
  const service = {} as TrackingService; // Never called: starting must not do any work.
  function terminal() {
    const lines: string[] = [];
    let stop = () => {};
    const exit = vi.fn<(code: number) => void>();
    const add = (l: string) => void lines.push(l);
    return { lines, exit, log: add, error: add, onStop: (s: () => void) => void (stop = s), stop: () => stop() };
  }

  it('says where it is and how to stop it, then stops', async () => {
    const t = terminal();
    await runServer(createHttpServer({ service, allowedOrigins: [], port: 0 }), 'Check this.', t);
    const text = t.lines.join('\n');
    expect(text).toMatch(/http:\/\/127\.0\.0\.1:\d+/);
    expect(text).toContain('Ctrl+C');
    expect(text).toContain('at most once a day');
    expect(text).toContain('Settings');
    expect(text).toContain('Warning: Check this.');
    expect(t.exit).not.toHaveBeenCalled();
    t.stop();
    await vi.waitFor(() => expect(t.exit).toHaveBeenCalledWith(0));
  });

  it('explains when it is probably running already', async () => {
    const other = createServer();
    await new Promise<void>((done) => void other.listen(0, '127.0.0.1', done));
    try {
      const t = terminal();
      const { port } = other.address() as AddressInfo;
      await runServer(createHttpServer({ service, allowedOrigins: [], port }), null, t);
      expect(t.lines.join('\n')).toContain('may already be running');
      expect(t.lines.join('\n')).not.toContain('is running at');
      expect(t.exit).toHaveBeenCalledExactlyOnceWith(1);
    } finally {
      other.close();
    }
  });
});
