/**
 * Spots a page that a shop sent instead of the one we asked for: a CAPTCHA, a
 * "checking your browser" wait, or "access denied". It exists only so that
 * PricePilot stops and leaves the shop alone. Nothing here helps get past one.
 *
 * Ordinary pages often carry reCAPTCHA notices, sign-up widgets and bot-check
 * scripts, so those alone prove nothing. Markers fall into two groups:
 *  - definite: only ever present on the challenge itself. Always wins.
 *  - likely:   counts only when the page publishes no product data.
 *
 * Shop pages are untrusted and can be megabytes, so this reads each one once,
 * front to back, using plain searches rather than patterns that can backtrack.
 */
export function isChallengePage(page: { html: string; headers: Headers }): boolean {
  if (/\bchallenge\b/i.test(page.headers.get('cf-mitigated') ?? '')) return true;
  if (/\b(challenge|captcha)\b/i.test(page.headers.get('x-amzn-waf-action') ?? '')) return true;

  const seen = scan(page.html);
  if (seen.definite) return true;
  if (seen.hasProduct) return false;
  if (seen.captchaWidget || isChallengeTitle(seen.title)) return true;
  if (seen.text.length <= SHORT_PAGE && GATE_PHRASES.some((phrase) => seen.text.includes(phrase))) return true;
  return seen.checkScript && seen.text.length <= NEARLY_EMPTY;
}

/** Characters of visible text. Block pages say very little; real shop pages say far more. */
const SHORT_PAGE = 3000;
const NEARLY_EMPTY = 200;

/** Compared with the start of the page title, which must then end or move on to the site's name. */
const CHALLENGE_TITLES = [
  'just a moment',
  'attention required',
  'one more step',
  'please wait',
  'checking your browser',
  'access denied',
  'access to this page has been denied',
  'pardon our interruption',
  'request rejected',
  'human verification',
  'bot verification',
  'security check',
  'security verification',
  'robot or human',
  'are you a robot',
  'are you human',
  'verify you are human',
  'verifying you are human',
  'captcha',
  'ddos-guard',
];

/** Words only a block page addresses to its reader. Used only on short pages with no product. */
const GATE_PHRASES = [
  'checking your browser',
  'checking if the site connection is secure',
  'verify you are human',
  'verifying you are human',
  'verify that you are human',
  "verify you're human",
  'confirm you are human',
  'prove you are human',
  'prove you are not a robot',
  "you're not a robot",
  'you are not a robot',
  "i'm not a robot",
  'are you a robot',
  'enable javascript and cookies to continue',
  'complete the captcha',
  'solve the captcha',
  'complete the security check',
  'enter the characters you see',
  'press & hold',
  'unusual traffic',
  'unusual activity from your',
  'you have been blocked',
  'access denied',
  'access to this page has been denied',
  "you don't have permission to access",
  'pardon our interruption',
  'something about your browser made us think you were a bot',
  'incapsula incident id',
  'the requested url was rejected',
];

function isChallengeTitle(title: string): boolean {
  return CHALLENGE_TITLES.some((start) => title.startsWith(start) && /^[.…!?]*( ?[|:]| [-–—] |$)/.test(title.slice(start.length)));
}

interface Seen {
  definite: boolean;
  hasProduct: boolean;
  /** A CAPTCHA box or question the reader has to answer. */
  captchaWidget: boolean;
  /** A bot-check script that also runs on ordinary pages. Telling only if there's nothing else there. */
  checkScript: boolean;
  title: string;
  /** Visible text, tidied. Stops growing soon after SHORT_PAGE, as only its size matters then. */
  text: string;
}

const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea']);

/** One pass over the page. Comments are skipped, and text is never mistaken for markup. */
function scan(source: string): Seen {
  // ASCII letters only: full lower-casing can change the length and is not needed for markup.
  const html = source.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  const seen: Seen = { definite: false, hasProduct: false, captchaWidget: false, checkScript: false, title: '', text: '' };
  let gotTitle = false;
  let at = 0;

  const addText = (raw: string) => {
    if (seen.text.length > SHORT_PAGE) return;
    const tidy = tidyText(raw.slice(0, SHORT_PAGE * 4));
    if (tidy) seen.text += seen.text ? ` ${tidy}` : tidy;
  };

  while (at < html.length && !seen.definite) {
    const open = html.indexOf('<', at);
    if (open < 0) {
      addText(html.slice(at));
      break;
    }
    if (open > at) addText(html.slice(at, open));

    if (html.startsWith('<!--', open)) {
      at = after(html, '-->', open + 4);
      continue;
    }
    const next = html[open + 1] ?? '';
    if (next === '/' || next === '!' || next === '?') {
      at = after(html, '>', open + 1);
      continue;
    }
    if (next < 'a' || next > 'z') {
      at = open + 1; // a stray "<" in text
      continue;
    }

    const tag = readTag(html, open + 1);
    at = tag.end;
    checkTag(tag, seen);

    if (RAW_TEXT.has(tag.name)) {
      const close = html.indexOf(`</${tag.name}`, at);
      const content = html.slice(at, close < 0 ? html.length : close);
      at = close < 0 ? html.length : close;
      if (tag.name === 'script') checkScript(tag, content, seen);
      if (tag.name === 'title' && !gotTitle) {
        gotTitle = true;
        seen.title = tidyText(content.slice(0, 500));
      }
    }
  }
  return seen;
}

interface Tag {
  name: string;
  attrs: Map<string, string>;
  /** Where the page carries on after this tag. */
  end: number;
}

function after(html: string, mark: string, from: number): number {
  const found = html.indexOf(mark, from);
  return found < 0 ? html.length : found + mark.length;
}

const isSpace = (c: string | undefined) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

/** Reads a tag and its attributes, so that a ">" or a marker inside a quoted value can't mislead us. */
function readTag(html: string, start: number): Tag {
  let i = start;
  const word = (stops: string) => {
    const from = i;
    while (i < html.length && !isSpace(html[i]) && !stops.includes(html[i]!)) i++;
    return html.slice(from, i);
  };
  const skipSpaces = () => {
    while (isSpace(html[i])) i++;
  };

  const name = word('/>');
  const attrs = new Map<string, string>();
  while (i < html.length && html[i] !== '>') {
    if (isSpace(html[i]) || html[i] === '/' || html[i] === '=') {
      i++;
      continue;
    }
    const key = word('/>=');
    let value = '';
    skipSpaces();
    if (html[i] === '=') {
      i++;
      skipSpaces();
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, i + 1);
        value = html.slice(i + 1, close < 0 ? html.length : close);
        i = close < 0 ? html.length : close + 1;
      } else {
        value = word('>');
      }
    }
    if (!attrs.has(key)) attrs.set(key, value);
  }
  return { name, attrs, end: Math.min(i + 1, html.length) };
}

const WIDGET_CLASSES = ['g-recaptcha', 'h-captcha', 'cf-turnstile'];

function checkTag({ name, attrs }: Tag, seen: Seen): void {
  const get = (key: string) => attrs.get(key) ?? '';
  const id = get('id');
  const src = get('src');
  const classes = get('class').split(/\s/);

  if (
    // Cloudflare. Its /scripts/jsd/ script also runs on ordinary pages, so only the challenge's own counts.
    (name === 'script' && src.includes('/cdn-cgi/challenge-platform/') && src.includes('/orchestrate/')) ||
    (name === 'form' && get('action').includes('__cf_chl_')) ||
    id === 'challenge-error-text' ||
    id === 'cf-challenge-running' ||
    classes.includes('cf-browser-verification') ||
    // DataDome
    ((name === 'script' || name === 'iframe') && hostOf(src).endsWith('.captcha-delivery.com')) ||
    // PerimeterX / HUMAN
    id === 'px-captcha' ||
    (name === 'script' && /^captcha\.px-(cdn|cloud)\.net$/.test(hostOf(src))) ||
    // Imperva / Incapsula shows its block page in a frame
    (name === 'iframe' && src.includes('_incapsula_resource')) ||
    // Akamai
    id === 'sec-if-cpt-container' ||
    (name === 'script' && src.includes('/_sec/cp_challenge/')) ||
    (name === 'meta' && get('http-equiv') === 'refresh' && get('content').includes('bm-verify='))
  ) {
    seen.definite = true;
  }

  if (
    (get('itemtype').includes('schema.org/product') && attrs.has('itemscope')) ||
    (name === 'meta' && get('property') === 'product:price:amount')
  ) {
    seen.hasProduct = true;
  }

  // A button with this class, or an "invisible" widget, asks the reader nothing.
  const widget = name !== 'button' && get('data-size') !== 'invisible' && classes.some((c) => WIDGET_CLASSES.includes(c));
  const question = name === 'input' && get('type') !== 'hidden' && (get('name').includes('captcha') || id.includes('captcha'));
  if (widget || question) seen.captchaWidget = true;

  if (name === 'script' && (src.includes('_incapsula_resource') || hostOf(src).endsWith('.awswaf.com'))) {
    seen.checkScript = true;
  }
}

function checkScript({ attrs }: Tag, content: string, seen: Seen): void {
  const type = attrs.get('type') ?? '';
  if (type.includes('json')) {
    // Data, which may quote anything a customer typed, so it is never read for markers.
    if (type.includes('ld+json') && /"(?:https?:\\?\/\\?\/schema\.org\\?\/)?product(?:group)?"/.test(content)) seen.hasProduct = true;
    return;
  }
  if (
    /\b_cf_chl_opt\s{0,5}=/.test(content) || // Cloudflare
    /\bgokuprops\s{0,5}=/.test(content) || // AWS WAF
    content.includes('/_sec/verify?provider=interstitial') // Akamai
  ) {
    seen.definite = true;
  }
}

/** The host of an absolute or "//host" address, or '' for one on the same site. */
function hostOf(src: string): string {
  return /^\s{0,5}(?:https?:)?\/\/([^/?#:]{1,255})/.exec(src)?.[1] ?? '';
}

const ENTITIES: Record<string, string> = { '&nbsp;': ' ', '&#160;': ' ', '&amp;': '&', '&#38;': '&', '&hellip;': '…' };

function tidyText(raw: string): string {
  return raw
    .replace(/&(?:nbsp|#160|amp|#38|hellip);/g, (entity) => ENTITIES[entity]!)
    .replace(/&(?:#0?39|#x27|apos|rsquo|#8217);|’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
