import { describe, expect, it } from 'vitest';
import { isChallengePage } from './blocks';

// Every page here is a small HAND-WRITTEN STAND-IN. None was saved from a real
// shop or a real bot-check service; they only imitate the parts we look for.

const check = (html: string, headers: Record<string, string> = {}) => isChallengePage({ html, headers: new Headers(headers) });

const PRODUCT_DATA =
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Test Drive 2TB","offers":{"price":"99.99"}}</script>';
const page = (body: string, { title = 'Test Drive 2TB | Shop', data = PRODUCT_DATA } = {}) =>
  `<!DOCTYPE html><html><head><title>${title}</title>${data}</head><body><h1>Test Drive 2TB</h1>${body}</body></html>`;
const LONG_TEXT = `<p>${'Plenty of ordinary words about storage. '.repeat(120)}</p>`;

describe('challenge pages', () => {
  // Each has just one marker and no telling words, so no other rule can hide a broken one.
  const definite: Record<string, string> = {
    'Cloudflare settings': '<script>window._cf_chl_opt = {cType: "managed"};</script>',
    'Cloudflare script': '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=1"></script>',
    'Cloudflare form': '<form action="/p/1?__cf_chl_f_tk=abc" method="POST"></form>',
    'Cloudflare message': '<span id="challenge-error-text"></span>',
    'Cloudflare wait': '<div id="cf-challenge-running"></div>',
    'older Cloudflare wait': '<div class="x cf-browser-verification"></div>',
    'DataDome script': '<script src="https://ct.captcha-delivery.com/c.js"></script>',
    'DataDome frame': '<iframe src="https://geo.captcha-delivery.com/captcha/?cid=1"></iframe>',
    'HUMAN box': '<div id="px-captcha"></div>',
    'HUMAN script': '<script src="//captcha.px-cdn.net/PX1/captcha.js"></script>',
    'Imperva frame': '<iframe id="main-iframe" src="/_Incapsula_Resource?incident_id=1"></iframe>',
    'Akamai box': '<div id="sec-if-cpt-container"></div>',
    'Akamai script': '<script src="/_sec/cp_challenge/sec-3-4.js"></script>',
    'Akamai reload': `<meta http-equiv="refresh" content="5; URL='/p/1?bm-verify=AAQ'">`,
    'Akamai check': '<script>fetch("/_sec/verify?provider=interstitial")</script>',
    'AWS WAF': '<script>window.gokuProps = {"key":"a"};</script>',
  };
  it.each(Object.entries(definite))('%s, on its own and even beside product data', (_name, html) => {
    expect(check(`<html><body>${html}</body></html>`)).toBe(true);
    expect(check(page(html + LONG_TEXT))).toBe(true);
    expect(check(page((html + LONG_TEXT).toUpperCase()))).toBe(true);
  });

  it('is told by the response headers', () => {
    expect(check(page(''), { 'CF-Mitigated': 'challenge' })).toBe(true);
    expect(check(page(''), { 'x-amzn-waf-action': 'captcha' })).toBe(true);
    expect(check(page(''), { 'x-amzn-waf-action': 'challenge' })).toBe(true);
    expect(check(page(''), { server: 'cloudflare', 'cf-ray': '1', 'x-datadome': 'protected' })).toBe(false);
  });

  it.each([
    'Just a moment...',
    'Attention Required! | Cloudflare',
    'Access Denied',
    'Access to this page has been denied.',
    'Pardon Our Interruption',
    'Human Verification',
    'Robot or human?',
    'Security check - Shop',
  ])('has the title "%s" and no product data', (title) => {
    expect(check(`<title>${title}</title>${LONG_TEXT}`)).toBe(true);
  });

  it.each([
    'Checking your browser before accessing shop.example',
    'Please verify you are human by completing the action below.',
    'Enable JavaScript and cookies to continue',
    'You don&#39;t have permission to access &quot;/p/1&quot; on this server. Reference #18.1',
    'You don’t have\n  permission&nbsp;to access this page',
    'Press &amp; Hold to confirm you are a person',
    'Request unsuccessful. Incapsula incident ID: 1-2',
    'Sorry, you have been blocked',
  ])('is short, has no product data and says "%s"', (text) => {
    expect(check(`<title>shop.example</title><p>${text}</p>`)).toBe(true);
  });

  it.each([
    '<div class="g-recaptcha" data-sitekey="k"></div>',
    '<div class="box h-captcha" data-sitekey="k"></div>',
    '<div class=cf-turnstile data-sitekey=k></div>',
    '<img src="/c.png"><input type="text" name="captcha_answer">',
  ])('puts a CAPTCHA in front of a page with no product data: %s', (widget) => {
    expect(check(`<title>Shop</title><form>${widget}</form>${LONG_TEXT}`)).toBe(true);
  });

  it.each(['/_Incapsula_Resource?SWJIYLWA=1', 'https://a.b.eu-west-2.token.awswaf.com/a/challenge.js'])(
    'is nothing but a bot-check script: %s',
    (src) => {
      const script = `<script src="${src}"></script>`;
      expect(check(`<html><head>${script}</head><body></body></html>`)).toBe(true);
      expect(check(`<title>Offers</title>${script}${LONG_TEXT}`)).toBe(false);
    },
  );
});

describe('ordinary pages', () => {
  const NOTICE = '<div class="recaptcha-info">The site is protected by reCAPTCHA and the Google Privacy Policy.</div>';
  const JSD = `<script>(function(){var u='/cdn-cgi/challenge-platform/scripts/jsd/main.js?ray=1';var a=document.createElement('script');a.src=u})()</script>`;

  it.each(Object.entries({
    'a reCAPTCHA notice': NOTICE,
    'a reCAPTCHA script': '<script src="https://www.google.com/recaptcha/api.js?render=k"></script>',
    "Cloudflare's background script": `${JSD}<script src="/cdn-cgi/challenge-platform/h/g/scripts/jsd/1/main.js"></script>`,
    'a sign-up CAPTCHA': '<form><input type="email"><div class="g-recaptcha" data-sitekey="k"></div></form>',
    'a login CAPTCHA question': '<form><input type="password"><input name="captcha"></form>',
    'bot-check scripts': '<script src="/_Incapsula_Resource?SWJIYLWA=1"></script><script src="https://js.datadome.co/tags.js"></script>',
    'reviews about CAPTCHAs': '<p>Access denied! Kept asking me to verify you are human. I am not a robot. captcha</p>',
    'a marker in a review': '<p>&lt;div id="px-captcha"&gt; window._cf_chl_opt = 1</p><img alt=\'<div id="px-captcha">\' src="a.png">',
    'a marker in a comment': '<!-- <div id="px-captcha"></div> -->',
    'a marker in page data': '<script type="application/json">{"review":"window._cf_chl_opt = 1"}</script>',
  }))('with product data and %s', (_name, extra) => {
    expect(check(page(extra))).toBe(false);
  });

  it('may have a product name that sounds like a block', () => {
    for (const title of ['Access Denied', 'Captcha', 'Just a Moment', 'Are You a Robot?']) {
      expect(check(page('', { title }))).toBe(false);
    }
    // No product data either, but the title clearly carries on.
    expect(check(page(LONG_TEXT, { title: 'Access Denied Door Sign | Shop', data: '' }))).toBe(false);
    expect(check(page(LONG_TEXT, { title: 'Robot Vacuum | Shop', data: '' }))).toBe(false);
  });

  it.each([
    '<div itemscope itemtype="https://schema.org/Product"></div>',
    '<meta property="product:price:amount" content="99.99">',
    '<script type="application/ld+json">{"@type":["ProductGroup"]}</script>',
    '<script type="application/ld+json">{"@type":"http:\\/\\/schema.org\\/Product"}</script>',
  ])('recognises product data published as %s', (data) => {
    expect(check(page('<p>Access denied</p>', { data }))).toBe(false);
  });

  it('without product data, are not blocked by a notice, an invisible widget or a passing mention', () => {
    const quiet = '<button class="g-recaptcha" data-sitekey="k">Join</button><div class="g-recaptcha" data-size="invisible"></div>';
    expect(check(page(NOTICE + JSD + quiet, { data: '' }))).toBe(false);
    expect(check(page(`${LONG_TEXT}<p>One review: access denied</p>`, { data: '' }))).toBe(false);
    expect(check('')).toBe(false);
    expect(check('<h1>Page not found</h1>')).toBe(false);
  });
});

it('reads large hostile pages quickly and without failing', () => {
  const size = 1_000_000;
  const hostile = ['<', '<a', '<a ', '<a b="', "<a b='", '<!--', '<script>', '<title>', ' ', '&', '"product', '<a =', '<p>x', 'İ<b>', '<a b ', '_cf_chl_opt     ', '</'];
  for (const piece of hostile) {
    const html = piece.repeat(size / piece.length);
    const started = performance.now();
    expect(check(html)).toBe(false);
    expect(check(`<script type="application/ld+json">${html}`)).toBe(false);
    expect(performance.now() - started, JSON.stringify(piece)).toBeLessThan(15_000); // generous: normally well under a second, but minutes if it backtracks
  }
  // One enormous tag must not hide what follows it.
  expect(check(`<a ${'b '.repeat(500_000)}><div id="px-captcha">`)).toBe(true);
}, 120_000);
