import type { FetchFailure, RetailerId } from '@pricepilot/shared';
import type { FetchedPage, PageFetcher } from '../contract';
import { isChallengePage } from './blocks';
import { decodeHtml, discard, isHtml, mediaType, readBody, retryAfterMs } from './response';
import { looksLikeRobots, parseRobots, type RobotsPolicy } from './robots';
import { ShopStore, StorageProblem } from './state';
import { isChallengeUrl, safeUrl, type SafeUrl } from './urls';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** Says plainly who we are. Never made to look like a browser. */
export const USER_AGENT = 'PricePilot/0.1 (personal price comparison on one laptop; not a browser)';
/** From the end of one request to a shop to the start of the next. */
export const MIN_GAP_MS = 10 * SECOND;
export const PAGE_CACHE_MS = 6 * HOUR;
export const ROBOTS_CACHE_MS = 24 * HOUR;
export const BLOCK_MS = 24 * HOUR;
/** After a failure the same page (or robots.txt) is left alone this long, however often "refresh" is clicked. */
export const FAILURE_WAIT_MS = 15 * MINUTE;
/** A shop that wants longer than this between requests is not visited at all, rather than kept waiting for hours. */
export const MAX_CRAWL_DELAY_MS = 10 * MINUTE;
export const MAX_REDIRECTS = 3;
export const MAX_PAGE_BYTES = 5 * 1024 * 1024;
export const MAX_ROBOTS_BYTES = 512 * 1024;

export interface PageFetcherOptions {
  /** Waits, blocks and saved pages are kept in here, so a restart can't reset them. */
  dataDir: string;
  fetch?: typeof fetch;
  /** Milliseconds since 1970. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Covers the whole request, including the download. */
  timeoutMs?: number;
  /** Told about problems the owner may need to fix, such as a damaged file. */
  warn?: (message: string) => void;
}

/** Ends a visit with no page. */
class Stop extends Error {
  readonly result: FetchFailure | 'blocked';
  readonly waitMs: number;
  constructor(result: FetchFailure | 'blocked', waitMs = FAILURE_WAIT_MS) {
    super(result);
    this.result = result;
    this.waitMs = waitMs;
  }
}

interface Answer {
  status: number;
  headers: Headers;
  bytes: Uint8Array;
  tooLarge: boolean;
}

/**
 * The only code that contacts a shop. It keeps every scraping rule itself and
 * trusts no caller: what may be asked for, robots.txt, waiting between requests,
 * and leaving a shop alone once it refuses.
 */
export function createPageFetcher(options: PageFetcherOptions): PageFetcher {
  const now = options.now ?? Date.now;
  const warn = options.warn ?? ((message: string) => console.error(`PricePilot: ${message}`));
  const shops = new Map<RetailerId, Shop>();
  const shopFor = (retailer: RetailerId) => {
    let shop = shops.get(retailer);
    if (!shop) shops.set(retailer, (shop = new Shop(retailer, options, now, warn)));
    return shop;
  };

  return {
    async fetchPage(raw) {
      const url = safeUrl(raw);
      if (!url) return { status: 'failed', reason: 'unsupported_url', checkedAt: iso(now()) };
      return shopFor(url.retailer).fetchPage(url);
    },
    async blockedUntil(retailer) {
      try {
        const { blockedUntil } = await shopFor(retailer).store.load();
        return blockedUntil !== null && now() < blockedUntil ? iso(blockedUntil) : null;
      } catch (e) {
        warn(messageOf(e));
        return 'unknown';
      }
    },
  };
}

class Shop {
  readonly store: ShopStore;
  /** Visits run one after another. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly underway = new Map<string, Promise<FetchedPage>>();

  private readonly retailer: RetailerId;
  private readonly now: () => number;
  private readonly warn: (message: string) => void;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  constructor(retailer: RetailerId, options: PageFetcherOptions, now: () => number, warn: (message: string) => void) {
    this.retailer = retailer;
    this.store = new ShopStore(options.dataDir, retailer);
    this.now = now;
    this.warn = warn;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.timeoutMs = options.timeoutMs ?? 20 * SECOND;
  }

  async fetchPage(url: SafeUrl): Promise<FetchedPage> {
    const same = this.underway.get(url.href);
    if (same) {
      const page = await same;
      // One request, so only the first caller is told it's new.
      return page.status === 'ok' ? { ...page, fromCache: true } : page;
    }
    const visit = this.safely(() => this.remembered(url)).then((known) => {
      if (known) return known;
      const turn = this.queue.then(() => this.safely(async () => (await this.remembered(url)) ?? this.visit(url)));
      this.queue = turn;
      return turn;
    });
    this.underway.set(url.href, visit);
    try {
      return await visit;
    } finally {
      this.underway.delete(url.href);
    }
  }

  /** Nothing may escape as an error, so an unexpected one becomes a failure. */
  private async safely<T>(work: () => Promise<T>): Promise<T | FetchedPage> {
    try {
      return await work();
    } catch (e) {
      this.warn(messageOf(e));
      return this.failed(e instanceof StorageProblem ? 'storage_error' : 'network_error', this.now());
    }
  }

  private failed(reason: FetchFailure, at: number): FetchedPage {
    return { status: 'failed', reason, checkedAt: iso(at) };
  }

  /** An answer that needs no request: a saved page, a block, or a very recent failure. */
  private async remembered(url: SafeUrl): Promise<FetchedPage | null> {
    const state = await this.store.load();
    const saved = own(state.pages, url.href);
    if (saved && isWithin(saved.at, PAGE_CACHE_MS, this.now())) {
      // If the copy is damaged this throws, rather than asking the shop again too soon.
      const { html, finalUrl } = await this.store.readPage(url.href);
      return { status: 'ok', html, finalUrl, fetchedAt: iso(saved.at), fromCache: true };
    }
    if (state.blockedUntil !== null && this.now() < state.blockedUntil) {
      // If the block couldn't be saved at the time, keep trying: a restart must not forget it.
      await this.store.flush().catch((e: unknown) => this.warn(messageOf(e)));
      return { status: 'blocked', until: iso(state.blockedUntil) };
    }
    const failure = own(state.failures, url.href);
    if (failure && isWithin(failure.at, failure.waitMs, this.now())) return this.failed(failure.reason, failure.at);
    return null;
  }

  private async visit(url: SafeUrl): Promise<FetchedPage> {
    await this.store.flush();
    try {
      return await this.followTo(url);
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      if (e.result === 'blocked') return { status: 'blocked', until: iso(this.store.state.blockedUntil!) };
      const at = this.now();
      // Only if the page itself was asked for. Otherwise there's nothing to leave alone.
      if (own(this.store.state.failures, url.href)) {
        await this.store.record({
          failures: { ...this.store.state.failures, [url.href]: { reason: e.result, at, waitMs: e.waitMs } },
        });
      }
      return this.failed(e.result, at);
    }
  }

  private async followTo(asked: SafeUrl): Promise<FetchedPage> {
    let url = asked;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // Another address may have led to this page already. It isn't asked for again too soon either.
      const known = hop > 0 ? await this.remembered(url) : null;
      if (known?.status === 'failed') throw new Stop(known.reason);
      if (known?.status === 'ok') {
        await this.save([asked.href], known.finalUrl, known.html, Date.parse(known.fetchedAt));
        return known;
      }

      const policy = await this.robotsFor(url);
      if (!policy.isAllowed(url.href) || this.gapMs() > MAX_CRAWL_DELAY_MS) throw new Stop('robots_disallowed');

      const answer = await this.request(url.href, asked.href, MAX_PAGE_BYTES);
      const next = this.redirectFrom(answer, url.href);
      if (next === null) return this.keep(asked, url, answer);
      if (next === 'refused' || next.href === url.href) throw new Stop('bad_redirect');
      url = next;
    }
    throw new Stop('bad_redirect');
  }

  /** Null when this isn't a redirect. Only an address we'd accept from the owner, at the same shop, is followed. */
  private redirectFrom(answer: Answer, from: string): SafeUrl | 'refused' | null {
    if (answer.status < 300 || answer.status > 399) return null;
    const location = answer.headers.get('location');
    const next = location && [301, 302, 303, 307, 308].includes(answer.status) ? safeUrl(location, from) : null;
    return next?.retailer === this.retailer ? next : 'refused';
  }

  private async keep(asked: SafeUrl, final: SafeUrl, answer: Answer): Promise<FetchedPage> {
    const { status, headers } = answer;
    if (status === 404 || status === 410) throw new Stop('not_found');
    if (status !== 200) throw new Stop('server_error', Math.max(FAILURE_WAIT_MS, retryAfterMs(headers, this.now())));
    if (!isHtml(headers)) throw new Stop('not_html');
    if (answer.tooLarge) throw new Stop('too_large');

    const html = decodeHtml(answer.bytes, headers);
    const at = this.now();
    await this.save([...new Set([asked.href, final.href])], final.href, html, at);
    return { status: 'ok', html, finalUrl: final.href, fetchedAt: iso(at), fromCache: false };
  }

  /** Keep a page that came from the shop at `at`, under every address known to lead to it. */
  private async save(urls: string[], finalUrl: string, html: string, at: number): Promise<void> {
    for (const url of urls) await this.store.writePage({ url, finalUrl, html });
    const { failures, pages } = this.store.state;
    const now = this.now();
    await this.store.record({
      failures: Object.fromEntries(Object.entries(failures).filter(([url, f]) => !urls.includes(url) && isWithin(f.at, f.waitMs, now))),
      pages: {
        ...Object.fromEntries(Object.entries(pages).filter(([, p]) => isWithin(p.at, PAGE_CACHE_MS, now))),
        ...Object.fromEntries(urls.map((url) => [url, { at }])),
      },
    });
    await this.store.tidyPages();
  }

  private async robotsFor(page: SafeUrl): Promise<RobotsPolicy> {
    const known = own(this.store.state.robots, page.origin);
    const age = known ? this.now() - known.at : -1;
    // From the future means the clock has changed, so its real age is unknown: ask again.
    if (known && age >= 0 && age < ROBOTS_CACHE_MS) return parseRobots(known.text);

    const key = `${page.origin}/robots.txt`;
    const failure = own(this.store.state.failures, key);
    if (failure && isWithin(failure.at, failure.waitMs, this.now())) throw new Stop('robots_unreadable');

    let url = key;
    let waitMs = FAILURE_WAIT_MS;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const answer = await this.request(url, key, MAX_ROBOTS_BYTES).catch((e: unknown) => {
        // Whatever went wrong, what matters to the page is that robots.txt couldn't be read.
        throw e instanceof Stop && e.result !== 'blocked' ? new Stop('robots_unreadable') : e;
      });
      const next = this.redirectFrom(answer, url);
      if (next === 'refused') break;
      if (next) {
        url = next.href;
        continue;
      }
      const text = new TextDecoder().decode(answer.bytes);
      const usable =
        answer.status === 200 && mediaType(answer.headers) === 'text/plain' && !answer.tooLarge && looksLikeRobots(text);
      if (!usable) {
        waitMs = Math.max(waitMs, retryAfterMs(answer.headers, this.now()));
        break;
      }
      const { [key]: _done, ...failures } = this.store.state.failures;
      // Old ones from the shop's other hosts go, or their Crawl-delay would count for ever.
      const recent = Object.entries(this.store.state.robots).filter(([, r]) => isWithin(r.at, ROBOTS_CACHE_MS, this.now()));
      await this.store.record({
        failures,
        robots: { ...Object.fromEntries(recent), [page.origin]: { text, at: this.now() } },
      });
      return parseRobots(text);
    }
    if (waitMs > FAILURE_WAIT_MS) {
      const failure = { reason: 'robots_unreadable' as const, at: this.now(), waitMs };
      await this.store.record({ failures: { ...this.store.state.failures, [key]: failure } });
    }
    throw new Stop('robots_unreadable');
  }

  /** The longest wait any of this shop's robots.txt files asks for, and never under 10 seconds. */
  private gapMs(): number {
    const delays = Object.values(this.store.state.robots).map((r) => parseRobots(r.text).crawlDelayMs ?? 0);
    return Math.max(MIN_GAP_MS, ...delays);
  }

  private async waitForTurn(): Promise<void> {
    const last = this.store.state.lastRequest;
    if (!last) return;
    // robots.txt itself is still re-read when a shop's Crawl-delay is too long for us, in case it has changed.
    const gap = Math.min(this.gapMs(), MAX_CRAWL_DELAY_MS);
    // PricePilot stopped mid-request, or the clock went back: how long ago it ended is unknown, so wait in full.
    if (!last.finished || last.at > this.now()) return this.sleep(gap);
    // Timers can go off a little early, so look again after each.
    for (;;) {
      const left = last.at + gap - this.now();
      if (left <= 0) return;
      await this.sleep(left);
      if (last.at > this.now()) return this.sleep(gap);
    }
  }

  /**
   * One request. `key` is the page or robots.txt it's for: a failure is saved
   * against it before anything is sent, so even a crash can't lead to a quick retry.
   */
  private async request(url: string, key: string, maxBytes: number): Promise<Answer> {
    await this.waitForTurn();
    const start = this.now();
    await this.store.commit({
      lastRequest: { at: start, finished: false },
      failures: {
        ...this.store.state.failures,
        [key]: { reason: key.endsWith('/robots.txt') ? 'robots_unreadable' : 'network_error', at: start, waitMs: FAILURE_WAIT_MS },
      },
    });

    let answer: Answer | null = null;
    let problem: unknown = null;
    try {
      answer = await this.send(url, maxBytes);
    } catch (e) {
      problem = e;
    }

    const at = this.now();
    const lastRequest = { at, finished: true };
    if (answer && isRefusal(answer, url)) {
      const blockedUntil = at + Math.max(BLOCK_MS, retryAfterMs(answer.headers, at));
      // Its robots.txt is forgotten too, so the first thing asked for afterwards is a new one.
      await this.store.record({ lastRequest, blockedUntil, robots: {} }).catch((e: unknown) => this.warn(messageOf(e)));
      throw new Stop('blocked');
    }
    await this.store.record({ lastRequest });
    if (!answer) throw problem instanceof Stop ? problem : new Stop('network_error');
    return answer;
  }

  private async send(url: string, maxBytes: number): Promise<Answer> {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Stop('timeout'));
        abort.abort();
      }, this.timeoutMs);
    });
    const download = async (): Promise<Answer> => {
      const res = await this.fetch(url, {
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain', 'Accept-Language': 'en-GB' },
        signal: abort.signal,
      });
      const { status, headers } = res;
      // The body matters only if it may be the page we want, or a CAPTCHA.
      const wanted = status !== 403 && status !== 429 && (isHtml(headers) || (status === 200 && mediaType(headers) === 'text/plain'));
      if (!wanted) {
        discard(res.body);
        return { status, headers, bytes: new Uint8Array(), tooLarge: false };
      }
      return { status, headers, ...(await readBody(res, maxBytes)) };
    };
    try {
      return await Promise.race([download(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}

function isRefusal({ status, headers, bytes }: Answer, url: string): boolean {
  if (status === 403 || status === 429) return true;
  const location = headers.get('location');
  if (status >= 300 && status <= 399 && location && isChallengeUrl(location, url)) return true;
  return isChallengePage({ headers, html: isHtml(headers) ? decodeHtml(bytes, headers) : '' });
}

/** Within `span` of now, in either direction, so moving the clock back can't make something last for ever. */
const isWithin = (at: number, span: number, now: number) => Math.abs(now - at) < span;
const own = <T>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);
const iso = (ms: number) => new Date(ms).toISOString();
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
