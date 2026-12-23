import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { JsonFile } from './jsonFile';

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'pricepilot-json-'))));
afterEach(() => rm(dir, { recursive: true, force: true }));

it('is undefined until written, then keeps the last of several writes', async () => {
  const file = new JsonFile(join(dir, 'new-folder', 'a.json'));
  expect(await file.read()).toBeUndefined();
  await Promise.all([1, 2, 3].map((n) => file.write({ n })));
  expect(await file.read()).toEqual({ n: 3 });
});

it('refuses to read a damaged file, and leaves it alone', async () => {
  await writeFile(join(dir, 'a.json'), '{"half":');
  await expect(new JsonFile(join(dir, 'a.json')).read()).rejects.toThrow(/damaged/);
  expect(await readFile(join(dir, 'a.json'), 'utf8')).toBe('{"half":');
});
