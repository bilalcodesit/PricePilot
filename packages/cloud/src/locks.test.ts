import { afterEach, describe, expect, it, vi } from 'vitest';
import { withLock } from './locks';

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ['with browser locks', false],
  ['without browser locks', true],
])('withLock %s', (_name, remove) => {
  it('runs one at a time by name, and carries on after a failure', async () => {
    if (remove) vi.stubGlobal('navigator', {});
    const log: string[] = [];
    const task = (id: string, fail = false) => async () => {
      log.push(`${id} start`);
      await new Promise((r) => setTimeout(r, 5));
      log.push(`${id} end`);
      if (fail) throw new Error(id);
      return id;
    };
    const failing = withLock('n', task('a', true));
    const second = withLock('n', task('b'));
    await expect(failing).rejects.toThrow('a');
    expect(await second).toBe('b');
    expect(log).toEqual(['a start', 'a end', 'b start', 'b end']);
  });
});
