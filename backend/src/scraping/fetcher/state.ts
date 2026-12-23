import { createHash } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { FetchFailure, RetailerId } from '@pricepilot/shared';
import { JsonFile } from '../../storage/jsonFile';

/** What PricePilot must remember about a shop, even after a restart. Times are milliseconds since 1970. */
export interface ShopState {
  version: 1;
  /** Saved before the request goes out, with `finished` false, and again when it ends. */
  lastRequest: { at: number; finished: boolean } | null;
  blockedUntil: number | null;
  /** By origin. */
  robots: Record<string, { text: string; at: number }>;
  /** Recent failures, by page address, or by the address of a robots.txt. */
  failures: Record<string, { reason: FetchFailure; at: number; waitMs: number }>;
  /** When each saved page came from the shop, by address. The pages are in files of their own. */
  pages: Record<string, { at: number }>;
}
export interface SavedPage {
  url: string;
  finalUrl: string;
  html: string;
}

/** Saved state is damaged, or can't be written. PricePilot then makes no requests, as it can't keep the rules. */
export class StorageProblem extends Error {}

const EMPTY: ShopState = { version: 1, lastRequest: null, blockedUntil: null, robots: {}, failures: {}, pages: {} };
const PAGE_FILE = /^[0-9a-f]{64}\.json(\.tmp)?$/;

export class ShopStore {
  private readonly file: JsonFile;
  private readonly pagesDir: string;
  private loading: Promise<void> | null = null;
  private current: ShopState = EMPTY;
  private unsaved = false;

  constructor(dataDir: string, retailer: RetailerId) {
    this.file = new JsonFile(join(dataDir, 'fetcher', `${retailer}.json`));
    this.pagesDir = join(dataDir, 'fetcher', 'pages', retailer);
  }

  /** Reads the file once. If that fails, the next call tries again, so moving a damaged file aside is enough. */
  async load(): Promise<ShopState> {
    this.loading ??= (async () => {
      const raw = await guard(() => this.file.read());
      if (raw !== undefined && !isShopState(raw)) {
        throw new StorageProblem(`${this.file.path} is damaged. Move it aside to start afresh.`);
      }
      this.current = raw ?? EMPTY;
      await this.tidyPages();
    })();
    try {
      await this.loading;
    } catch (e) {
      this.loading = null;
      throw e;
    }
    return this.current;
  }

  get state(): ShopState {
    return this.current;
  }

  /** Save first, then use. If saving fails nothing has changed. For recording what we're about to do. */
  async commit(change: Partial<ShopState>): Promise<void> {
    const next = { ...this.current, ...change };
    await guard(() => this.file.write(next));
    this.current = next;
    this.unsaved = false;
  }

  /** Use even if saving fails. For what has already happened, such as a block. */
  async record(change: Partial<ShopState>): Promise<void> {
    this.current = { ...this.current, ...change };
    this.unsaved = true;
    await this.flush();
  }

  /** Try again to save anything that couldn't be saved before. */
  async flush(): Promise<void> {
    if (!this.unsaved) return;
    await guard(() => this.file.write(this.current));
    this.unsaved = false;
  }

  async readPage(url: string): Promise<SavedPage> {
    const page = (await guard(() => this.pageFile(url).read())) as SavedPage | undefined;
    if (page?.url !== url || typeof page.finalUrl !== 'string' || typeof page.html !== 'string') {
      throw new StorageProblem(`The saved copy of ${url} is missing or damaged.`);
    }
    return page;
  }

  writePage(page: SavedPage): Promise<void> {
    return guard(() => this.pageFile(page.url).write(page));
  }

  /** Delete saved pages that are no longer listed. Only files this class made are touched. */
  async tidyPages(): Promise<void> {
    const keep = new Set(Object.keys(this.current.pages).map((url) => `${hash(url)}.json`));
    try {
      for (const name of await readdir(this.pagesDir)) {
        if (PAGE_FILE.test(name) && !keep.has(name)) await rm(join(this.pagesDir, name), { force: true });
      }
    } catch {
      // No folder yet, or a file is in use. They'll go next time.
    }
  }

  private pageFile(url: string): JsonFile {
    return new JsonFile(join(this.pagesDir, `${hash(url)}.json`));
  }
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex');

async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw new StorageProblem(e instanceof Error ? e.message : String(e));
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isTime = (v: unknown) => Number.isFinite(v) && Math.abs(v as number) <= 8.64e15;
const isMap = (v: unknown, check: (entry: Record<string, unknown>) => boolean) =>
  isObject(v) && Object.values(v).every((entry) => isObject(entry) && isTime(entry.at) && check(entry));

function isShopState(v: unknown): v is ShopState {
  return (
    isObject(v) &&
    v.version === 1 &&
    (v.lastRequest === null ||
      (isObject(v.lastRequest) && isTime(v.lastRequest.at) && typeof v.lastRequest.finished === 'boolean')) &&
    (v.blockedUntil === null || isTime(v.blockedUntil)) &&
    isMap(v.robots, (r) => typeof r.text === 'string') &&
    isMap(v.failures, (f) => typeof f.reason === 'string' && isTime(f.waitMs)) &&
    isMap(v.pages, () => true)
  );
}
