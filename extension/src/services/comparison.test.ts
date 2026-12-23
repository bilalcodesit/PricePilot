import { describe, expect, it } from 'vitest';
import type { LiveListingView } from '@pricepilot/shared';
import { kettle } from '../testing/fakeChrome';
import { listing, product, reading } from '../testing/fakeLive';
import { compareWithPage, findTracked } from './comparison';

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const MPN = { mpn: 'TWK-8611' };
const page = (over = {}) => kettle({ identifiers: { ...MPN }, ...over });
const own = (over: Partial<LiveListingView> = {}) => listing('own', 'currys', { url: kettle().url, match: 'reference', ...over });
const scan = (pence: number, over = {}, view: Partial<LiveListingView> = {}) =>
  listing('scan', 'scan', { match: 'unconfirmed', latest: reading(pence, { identifiers: MPN, ...over }), ...view });
const verdict = (p: ReturnType<typeof page>, ...others: LiveListingView[]) => compareWithPage(p, product([own(), ...others]), NOW).verdict;
const gbp = (amount: number) => ({ amount, currency: 'GBP' as const });

describe('findTracked', () => {
  const other = product([listing('x', 'scan', { match: 'reference', latest: reading(100, { identifiers: { mpn: 'OTHER-1' } }) })], 'other');
  it('finds it by address, ignoring tracking codes and a trailing slash', () => {
    const p = product([own({ url: `${kettle().url}/?utm=1` })]);
    expect(findTracked(kettle(), [other, p])).toBe(p);
  });
  it('finds it by part number when the address is different', () => {
    const p = product([scan(6000, {}, { match: 'reference' })]);
    expect(findTracked(page(), [other, p])).toBe(p);
  });
  it('ignores a match with a listing that was not confirmed as that product', () =>
    expect(findTracked(page(), [product([other.listings[0]!, scan(6000)])])).toBeNull());
  it('finds nothing without a barcode or part number', () => expect(findTracked(kettle(), [product([scan(6000)])])).toBeNull());
});

describe('compareWithPage', () => {
  it.each([
    ['cheaper elsewhere', 5999, 'Scan is £5.00 cheaper than this page, before delivery.'],
    ['equal', 6499, 'This page and Scan have the same price, before delivery.'],
    ['cheaper here', 7000, 'This page is £5.01 cheaper than the best other price, before delivery.'],
  ])('says so when it is %s', (_n, pence, said) => expect(verdict(page(), scan(pence))).toBe(said));

  it.each([
    ['out_of_stock', "it's out of stock here"],
    ['preorder', "it's only on pre-order here"],
    ['unknown', "we can't tell if it's in stock here"],
  ] as const)('adds that a cheaper page is %s', (availability, said) => {
    expect(verdict(page({ availability }), scan(7000))).toContain(`But ${said}.`);
    expect(verdict(page({ availability }), scan(5000))).not.toContain('But');
  });

  it('confirms shops from the open page when this shop blocks the server', () => {
    const { others } = compareWithPage(page(), product([own({ problem: { kind: 'blocked', until: '2026-12-23T12:00:00.000Z' } }), scan(5999)]), NOW);
    expect(others[0]).toMatchObject({ confirmed: true, best: true });
  });

  it('confirms through another confirmed shop', () => {
    const gtin = '5012345678900';
    const argos = listing('argos', 'argos', { latest: reading(5000, { identifiers: { gtin } }) });
    const { others } = compareWithPage(page(), product([own(), argos, scan(5999, { identifiers: { ...MPN, gtin } })]), NOW);
    expect(others.map((o) => [o.listing.id, o.confirmed, o.best])).toEqual([['argos', true, true], ['scan', true, false]]);
  });

  it('never compares an unconfirmed price, even if the server confirmed it with something else', () => {
    const r = compareWithPage(kettle(), product([own(), scan(1000, {}, { match: 'mpn' })]), NOW);
    expect(r.verdict).toBeNull();
    expect(r.others[0]).toMatchObject({ confirmed: false, best: false });
  });

  it('never compares a price more than a day old, on either side', () => {
    const old = '2026-12-21T11:59:59.000Z';
    const r = compareWithPage(page(), product([own(), scan(1000, { checkedAt: old })]), NOW);
    expect(r).toMatchObject({ verdict: null, others: [{ stale: true, best: false }] });
    expect(verdict(page({ observedAt: old }), scan(1000))).toMatch(/Reload the page/);
  });

  it('compares item prices, so known delivery cannot tip it', () => {
    const argos = listing('argos', 'argos', { latest: reading(6000, { identifiers: MPN, deliveryCost: gbp(0) }) });
    const { others } = compareWithPage(page(), product([own(), argos, scan(5999, { deliveryCost: gbp(500) })]), NOW);
    expect(others[0]).toMatchObject({ best: true, listing: { id: 'scan' } });
  });

  it('ignores an older reading of this address that was for another product', () => {
    const old = own({ latest: reading(6499, { identifiers: { gtin: '4548736132610' } }) });
    const other = scan(1000, { identifiers: { gtin: '4548736132610' } });
    const r = compareWithPage(page({ identifiers: { gtin: '8806094215038' } }), product([old, other]), NOW);
    expect(r).toMatchObject({ verdict: null, others: [{ confirmed: false }] });
  });

  it('never compares the page with itself under an address that redirects to it', () => {
    const moved = own({ url: `${new URL(kettle().url).origin}/old`, pageUrl: kettle().url, latest: reading(1000, { identifiers: MPN }) });
    const r = compareWithPage(page(), product([moved]), NOW);
    expect(r).toMatchObject({ own: { id: 'own' }, others: [], verdict: null });
    expect(findTracked(kettle(), [product([moved])])).not.toBeNull();
  });

  it('never compares a price a later check cast doubt on', () => {
    const problem = { kind: 'unreadable', reason: 'product_mismatch', at: '2026-12-22T11:30:00.000Z' } as const;
    expect(verdict(page(), scan(1000, {}, { problem }))).toBeNull();
  });

  it('never calls something out of stock the best price', () => {
    expect(verdict(page(), scan(1000, { availability: 'out_of_stock' }))).toBe("None of the other shops clearly says it's in stock.");
  });
});
