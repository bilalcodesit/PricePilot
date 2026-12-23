import { describe, expect, it } from 'vitest';
import { parseRobots } from './robots';

// Every robots.txt here is hand-written for the test, not copied from a shop.
const SITE = 'https://shop.example';
const allowed = (robots: string, path: string) => parseRobots(robots).isAllowed(SITE + path);
/** Is `path` stopped by this one rule? */
const stops = (pattern: string, path: string) => !allowed(`User-agent: *\nDisallow: ${pattern}`, path);

describe('choosing the group', () => {
  const both = 'User-agent: *\nDisallow: /all\n\nUser-agent: PricePilot\nDisallow: /us';

  it('uses our group instead of the one for everyone, in either order', () => {
    const reversed = both.split('\n\n').reverse().join('\n\n');
    for (const text of [both, reversed]) {
      expect(allowed(text, '/us')).toBe(false);
      expect(allowed(text, '/all')).toBe(true);
    }
  });

  it('uses the group for everyone when none is ours', () => {
    const text = 'User-agent: OtherBot\nDisallow: /\n\nUser-agent: *\nDisallow: /all';
    expect(allowed(text, '/all')).toBe(false);
    expect(allowed(text, '/page')).toBe(true);
  });

  it('allows everything when no group applies', () => {
    expect(allowed('', '/page')).toBe(true);
    expect(allowed('User-agent: OtherBot\nDisallow: /', '/page')).toBe(true);
  });

  it.each(['pricepilot', 'PRICEPILOT', 'PricePilot/2.0', 'PricePilot (notes)'])('takes "%s" as our name', (name) => {
    expect(allowed(`User-agent: ${name}\nDisallow: /`, '/page')).toBe(false);
  });

  it.each(['PricePilotPro', 'PricePilot-Images', 'PricePilot2', 'NotPricePilot', 'Price'])('does not take "%s" as our name', (name) => {
    expect(allowed(`User-agent: ${name}\nDisallow: /`, '/page')).toBe(true);
  });

  it('lets an empty group of ours override the one for everyone', () => {
    expect(allowed('User-agent: *\nDisallow: /\n\nUser-agent: PricePilot', '/page')).toBe(true);
    expect(allowed('User-agent: PricePilot\nDisallow:\nUser-agent: *\nDisallow: /', '/page')).toBe(true);
  });

  it('shares rules between names listed together, even around blank, Sitemap and unknown lines', () => {
    const text = 'User-agent: OtherBot\n\nUser-agent: PricePilot\nSitemap: https://shop.example/s.xml\nMystery: 1\nUser-agent: Third\nDisallow: /x';
    expect(allowed(text, '/x')).toBe(false);
  });

  it('merges every group addressed to us', () => {
    const text = 'User-agent: PricePilot\nDisallow: /a\nUser-agent: OtherBot\nDisallow: /b\nUser-agent: pricepilot\nDisallow: /c';
    expect(['/a', '/b', '/c'].map((p) => allowed(text, p))).toEqual([false, true, false]);
  });

  it('merges every group for everyone', () => {
    const text = 'User-agent: *\nDisallow: /a\nUser-agent: OtherBot\nDisallow: /b\nUser-agent: *\nDisallow: /c';
    expect(['/a', '/b', '/c'].map((p) => allowed(text, p))).toEqual([false, true, false]);
  });

  it('keeps rules that follow a Sitemap or unknown line', () => {
    const text = 'User-agent: *\nDisallow: /a\nSitemap: https://shop.example/s.xml\nMystery: 1\nDisallow: /b';
    expect(allowed(text, '/b')).toBe(false);
  });

  it('does not end a list of names at a Crawl-delay, as RFC 9309 says other lines must not', () => {
    const policy = parseRobots('User-agent: *\nCrawl-delay: 90\nUser-agent: OtherBot\nDisallow: /a');
    expect(policy.crawlDelayMs).toBe(90_000);
    expect(policy.isAllowed(`${SITE}/a`)).toBe(false);
  });

  it('ignores rules before any name', () => {
    const policy = parseRobots('Disallow: /\nCrawl-delay: 50\nUser-agent: *\nDisallow: /a');
    expect(policy.isAllowed(`${SITE}/page`)).toBe(true);
    expect(policy.crawlDelayMs).toBeNull();
  });
});

describe('reading lines', () => {
  it.each([['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']])('copes with %s line endings', (_, end) => {
    expect(allowed(['User-agent: *', 'Disallow: /a', 'Disallow: /b'].join(end), '/b')).toBe(false);
  });

  it('ignores a byte order mark, comments, spacing and letter case in keys', () => {
    expect(allowed('\uFEFFUSER-AGENT : * # everyone\n  disALLOW\t:  /a   # private', '/a')).toBe(false);
    expect(allowed('User-agent: *\n# Disallow: /a', '/a')).toBe(true);
  });

  it('still obeys a rule with its colon missing', () => {
    expect(allowed('User-agent *\nDisallow /a', '/a')).toBe(false);
  });

  it('ignores an empty Disallow and an empty Allow', () => {
    expect(allowed('User-agent: *\nDisallow:', '/page')).toBe(true);
    expect(allowed('User-agent: *\nAllow:\nDisallow: /', '/page')).toBe(false);
  });
});

describe('which rule wins', () => {
  it('is the longest, whatever the order', () => {
    for (const lines of [['Disallow: /shop', 'Allow: /shop/item'], ['Allow: /shop/item', 'Disallow: /shop']]) {
      const text = `User-agent: *\n${lines.join('\n')}`;
      expect(allowed(text, '/shop/item/1')).toBe(true);
      expect(allowed(text, '/shop/other')).toBe(false);
    }
    expect(allowed('User-agent: *\nAllow: /shop\nDisallow: /shop/item', '/shop/item')).toBe(false);
  });

  it('is Allow in a tie, whatever the order', () => {
    expect(allowed('User-agent: *\nDisallow: /page\nAllow: /page', '/page')).toBe(true);
    expect(allowed('User-agent: *\nAllow: /page\nDisallow: /page', '/page')).toBe(true);
  });

  it('counts wildcards in the length', () => {
    expect(allowed('User-agent: *\nAllow: /page\nDisallow: /*.htm', '/page.htm')).toBe(false);
  });
});

describe('patterns', () => {
  it.each([
    ['/fish', '/fish', true],
    ['/fish', '/fisheries/a?b=1', true],
    ['/fish', '/Fish', false],
    ['/fish', '/catfish', false],
    ['/fish/', '/fish', false],
    ['/*.php', '/a/b.php?x=1', true],
    ['/*.php$', '/a/b.php', true],
    ['/*.php$', '/a/b.php?x=1', false],
    ['/*.php$', '/a.php/b.php', true],
    ['*.gif', '/a/b.gif', true],
    ['/a*b*c', '/axxbxxc', true],
    ['/a*b*c', '/axxcxxb', false],
    ['/a*', '/a', true],
    ['/a**b', '/a1b', true],
    ['/a$', '/a', true],
    ['/a$', '/ab', false],
    ['/a*$', '/anything', true],
    // The pieces must not overlap.
    ['/ab*b$', '/ab', false],
    ['/*?', '/page?x=1', true],
    ['/*?', '/page?', true],
    ['/*?', '/page', false],
    ['/*q=', '/page?a=1&q=2', true],
  ])('"%s" against "%s": %s', (pattern, path, expected) => {
    expect(stops(pattern, path)).toBe(expected);
  });

  it('ignores the fragment, which is never sent', () => {
    expect(stops('/*secret', '/page#secret')).toBe(false);
  });

  it('takes a "$" that is not at the end, and escaped "*" and "$", as themselves', () => {
    expect(stops('/a$b', '/a$b')).toBe(true);
    expect(stops('/a%2Ab', '/a*b')).toBe(true);
    expect(stops('/a%2Ab', '/axb')).toBe(false);
    expect(stops('/a%24', '/a$')).toBe(true);
    expect(stops('/a%24', '/a')).toBe(false);
  });

  it.each([
    ['/caf\u00e9', '/caf%C3%A9', true],
    ['/caf%c3%a9', '/caf\u00e9', true],
    ['/\u{1F600}', '/%F0%9F%98%80', true],
    // These two fold to plain "s" and "k" in a careless case-insensitive match.
    ['/\u017F\u212A', '/%C5%BF%E2%84%AA', true],
    ['/%7Ejoe', '/~joe', true],
    ['/~joe', '/%7ejoe', true],
    ['/%61dmin', '/admin', true],
    ['/a b', '/a%20b', true],
    ['/a%2Fb', '/a/b', false],
    ['/a/b', '/a%2Fb', false],
    ['/a%2fb', '/a%2Fb', true],
  ])('compares escapes: "%s" against "%s": %s', (pattern, path, expected) => {
    expect(stops(pattern, path)).toBe(expected);
  });

  it('stays quick on a hostile pattern', () => {
    const started = performance.now();
    expect(stops(`/${'a*'.repeat(20_000)}b$`, `/${'a'.repeat(30_000)}`)).toBe(false);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('addresses', () => {
  it('always allows robots.txt itself', () => {
    expect(allowed('User-agent: *\nDisallow: /', '/robots.txt')).toBe(true);
    expect(allowed('User-agent: *\nDisallow: /', '/robots.txt/page')).toBe(false);
  });

  it('refuses something that is not an address', () => {
    expect(parseRobots('').isAllowed('not an address')).toBe(false);
  });
});

describe('Crawl-delay', () => {
  const delay = (...values: string[]) => parseRobots(`User-agent: *\n${values.map((v) => `Crawl-delay: ${v}`).join('\n')}`).crawlDelayMs;

  it('is null when absent, and never shortened', () => {
    expect(parseRobots('User-agent: *\nDisallow: /a').crawlDelayMs).toBeNull();
    expect(delay('30')).toBe(30_000);
    expect(delay('1.5')).toBe(1500);
    expect(delay('86400')).toBe(86_400_000);
  });

  it('takes the longest that applies to us', () => {
    expect(delay('5', '40', '20')).toBe(40_000);
    const groups = 'User-agent: *\nCrawl-delay: 99\nDisallow: /x\nUser-agent: PricePilot\nCrawl-delay: 5\nDisallow: /x\nUser-agent: PricePilot\nCrawl-delay: 12';
    expect(parseRobots(groups).crawlDelayMs).toBe(12_000);
  });

  it.each(['-5', 'soon', '', '10s', 'Infinity', '1e9'])('ignores "%s"', (value) => {
    expect(delay(value)).toBeNull();
    expect(delay(value, '7')).toBe(7000);
  });

  it('stays a usable number when absurdly long', () => {
    expect(delay('9'.repeat(400))).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('does not lose the rules after it', () => {
    expect(allowed('User-agent: *\nCrawl-delay: 5\nDisallow: /a', '/a')).toBe(false);
  });
});
