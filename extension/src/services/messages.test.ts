import { describe, expect, it } from 'vitest';
import { readDetectionMessage } from './messages';

const detection = { status: 'unreadable', retailer: 'currys', reason: 'no_product_data' };
const msg = { type: 'pricepilot/detection', detection };
const sender = { id: 'me', frameId: 0, url: 'https://www.currys.co.uk/products/a-10239123.html', tab: { id: 7 } as chrome.tabs.Tab };

describe('readDetectionMessage', () => {
  it('accepts our content script', () => {
    expect(readDetectionMessage(msg, sender, 'me')).toEqual({ tabId: 7, detection });
    expect(readDetectionMessage({ ...msg, detection: null }, sender, 'me')).toEqual({ tabId: 7, detection: null });
  });
  it.each([
    ['another extension', msg, { ...sender, id: 'other' }],
    ['an embedded frame', msg, { ...sender, frameId: 3 }],
    ['no tab', msg, { ...sender, tab: undefined }],
    ['an unsupported site', msg, { ...sender, url: 'https://example.com/' }],
    ['a different retailer than the page', msg, { ...sender, url: 'https://www.argos.co.uk/product/1' }],
    ['malformed data', { ...msg, detection: { status: 'product' } }, sender],
    ['another message type', { type: 'x' }, sender],
    ['nothing', null, sender],
  ])('rejects %s', (_n, m, s) => expect(readDetectionMessage(m, s, 'me')).toBeNull());
});
