import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * A JSON file read and written as a whole. Writes go to a temporary file first,
 * so a crash part-way can't leave half a file, and happen one at a time.
 */
export class JsonFile {
  private queue: Promise<unknown> = Promise.resolve();
  readonly path: string;
  constructor(path: string) {
    this.path = path;
  }

  /** Undefined when the file doesn't exist. Throws if it's there but damaged, so it's never overwritten by mistake. */
  async read(): Promise<unknown> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw e;
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${this.path} is damaged and can't be read. Move it aside to start afresh.`);
    }
  }

  write(value: unknown): Promise<void> {
    const text = JSON.stringify(value, null, 2);
    const result = this.queue.then(async () => {
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(`${this.path}.tmp`, text, 'utf8');
      await rename(`${this.path}.tmp`, this.path);
    });
    this.queue = result.catch(() => {});
    return result;
  }
}
