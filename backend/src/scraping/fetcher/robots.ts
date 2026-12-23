/**
 * Reads a shop's robots.txt, following RFC 9309. Only parses: fetching it, and
 * refusing when it is missing or isn't plain text, is the caller's job.
 */
export interface RobotsPolicy {
  isAllowed(url: string): boolean;
  /** Longest Crawl-delay that applies to us, or null. */
  crawlDelayMs: number | null;
}

interface Rule {
  allow: boolean;
  /** Longer rules are more specific, so they win. */
  length: number;
  /** The text between the wildcards. The first piece must start the path. */
  pieces: string[];
  /** Ended in "$": the last piece must end the path. */
  anchored: boolean;
}

interface Group {
  forUs: boolean;
  forEveryone: boolean;
  rules: Rule[];
  delays: number[];
}

/** Our name, optionally followed by a version. Not a longer name that starts the same way. */
const OUR_NAME = /^pricepilot(?![\w-])/i;
const UNRESERVED = /^[A-Za-z0-9._~-]$/;
const RESERVED = /^[:/?#[\]@!$&'()*+,;=]$/;

/**
 * Write equal addresses the same way: "%7E" as "~", "é" as "%C3%A9", "%c3" as
 * "%C3". Reserved characters keep their form, so "%2F" is still not "/".
 */
function normalise(text: string): string {
  return text.replace(/%[0-9A-Fa-f]{2}|[^A-Za-z0-9._~/-]/gu, (part) => {
    if (part.length === 3 && part[0] === '%') {
      const char = String.fromCharCode(parseInt(part.slice(1), 16));
      return UNRESERVED.test(char) ? char : part.toUpperCase();
    }
    return RESERVED.test(part) ? part : percentEncode(part);
  });
}

function percentEncode(char: string): string {
  return [...new TextEncoder().encode(char)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
}

/** A "*" or "$" that means itself is compared escaped, so it can't be taken for a wildcard. */
const escapeSpecials = (s: string) => s.replace(/[*$]/g, (c) => (c === '*' ? '%2A' : '%24'));

function parseRule(allow: boolean, value: string): Rule {
  const pattern = normalise(value);
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  return { allow, length: pattern.length, pieces: body.split('*').map(escapeSpecials), anchored };
}

/** Takes the earliest place each piece fits, never going back, so a hostile pattern can't make it slow. */
function matches({ pieces, anchored }: Rule, target: string): boolean {
  const first = pieces[0]!;
  if (!target.startsWith(first)) return false;
  if (pieces.length === 1) return !anchored || target.length === first.length;

  let at = first.length;
  const last = pieces.length - 1;
  for (let i = 1; i <= last; i++) {
    const piece = pieces[i]!;
    if (i === last && anchored) return target.length - piece.length >= at && target.endsWith(piece);
    const found = target.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  return true;
}

/** Path and query as sent to the shop, or null if this isn't an address. */
function requestTarget(raw: string): string | null {
  try {
    const url = new URL(raw);
    url.hash = '';
    // `search` is empty for a bare "?", but the shop still receives it.
    return url.pathname + (url.search || (url.href.endsWith('?') ? '?' : ''));
  } catch {
    return null;
  }
}

function parseDelay(value: string): number | null {
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(value)) return null;
  return Math.min(Math.ceil(Number(value) * 1000), Number.MAX_SAFE_INTEGER);
}

function parseGroups(text: string): Group[] {
  const groups: Group[] = [];
  let group: Group | null = null;
  /** Still in a run of User-agent lines, which all share the rules that follow. */
  let naming = false;

  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const line = raw.split('#', 1)[0]!.trim();
    // Some sites leave out the colon. Reading those lines keeps us on the careful side.
    const colon = line.indexOf(':');
    const split = colon >= 0 ? colon : line.search(/\s/);
    if (split < 0) continue;
    const key = line.slice(0, split).trim().toLowerCase();
    const value = line.slice(split + 1).trim();

    if (key === 'user-agent') {
      if (!group || !naming) groups.push((group = { forUs: false, forEveryone: false, rules: [], delays: [] }));
      naming = true;
      if (OUR_NAME.test(value)) group.forUs = true;
      if (/^\*(\s|$)/.test(value)) group.forEveryone = true;
    } else if (key === 'allow' || key === 'disallow') {
      naming = false;
      // An empty rule matches nothing, but still ends the run of names.
      if (group && value) group.rules.push(parseRule(key === 'allow', value));
    } else if (key === 'crawl-delay') {
      // Not part of the standard, which says it mustn't change how names and rules are grouped.
      const delay = parseDelay(value);
      if (group && delay !== null) group.delays.push(delay);
    }
    // Sitemap and anything unknown belongs to no group, so it changes nothing.
  }
  return groups;
}

/** Is this really a robots.txt? An error message sent as plain text has no rules, and must not read as "anything goes". */
export function looksLikeRobots(text: string): boolean {
  const lines = text.replace(/^\uFEFF/, '').split(/[\r\n]+/).map((l) => l.split('#', 1)[0]!.trim()).filter(Boolean);
  return lines.length === 0 || lines.some((l) => /^(user-agent|sitemap)\s{0,20}:/i.test(l));
}

export function parseRobots(text: string): RobotsPolicy {
  const groups = parseGroups(text);
  const ours = groups.filter((g) => g.forUs);
  // Rules for everyone apply only when none are addressed to us, even if ours are empty.
  const applying = ours.length ? ours : groups.filter((g) => g.forEveryone);
  const rules = applying.flatMap((g) => g.rules);
  const crawlDelayMs = applying.flatMap((g) => g.delays).reduce<number | null>((a, b) => Math.max(a ?? 0, b), null);

  return {
    crawlDelayMs,
    isAllowed(url) {
      const target = requestTarget(url);
      if (target === null) return false;
      if (target === '/robots.txt') return true;
      const path = escapeSpecials(normalise(target));
      let best: Rule | null = null;
      for (const rule of rules) {
        if (best && (rule.length < best.length || (rule.length === best.length && !rule.allow))) continue;
        if (matches(rule, path)) best = rule;
      }
      return best?.allow ?? true;
    },
  };
}
