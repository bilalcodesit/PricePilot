import { describe, expect, it } from 'vitest';
import { retailerFromUrl } from './retailers';

describe('retailerFromUrl', () => {
  it.each([
    ['https://www.amazon.co.uk/dp/B0BX2L8PBT', 'amazon_uk'],
    ['https://www.currys.co.uk/products/sony-wh1000xm5-10239524.html', 'currys'],
    ['https://www.argos.co.uk/product/1234567', 'argos'],
    ['https://www.scan.co.uk/products/some-gpu', 'scan'],
    ['https://www.overclockers.co.uk/some-monitor.html', 'overclockers'],
    ['https://amazon.co.uk/dp/X', 'amazon_uk'],
  ])('recognises %s', (url, id) => {
    expect(retailerFromUrl(url)?.id).toBe(id);
  });

  it.each([
    'https://www.amazon.com/dp/B0BX2L8PBT',          // US store, not supported
    'https://www.ebay.co.uk/itm/123',                 // unsupported retailer
    'https://amazon.co.uk.evil.example/dp/X',         // look-alike domain
    'https://notamazon.co.uk/dp/X',                   // suffix trick
    'javascript:alert(1)',
    'not a url',
    '',
  ])('rejects %j', (url) => {
    expect(retailerFromUrl(url)).toBeNull();
  });
});
