/** Reads up to `max` bytes, counted after decompression, so a small download can't unpack into a huge one. */
export async function readBody(res: Response, max: number): Promise<{ bytes: Uint8Array; tooLarge: boolean }> {
  if (!res.body) return { bytes: new Uint8Array(), tooLarge: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { bytes: Buffer.concat(chunks), tooLarge: false };
    if (size + value.byteLength > max) {
      chunks.push(value.subarray(0, max - size));
      discard(reader);
      return { bytes: Buffer.concat(chunks), tooLarge: true };
    }
    chunks.push(value);
    size += value.byteLength;
  }
}

/** Stop a download we don't want. Not waited for: the other end may never answer. */
export function discard(body: { cancel(): Promise<void> } | null): void {
  body?.cancel().catch(() => {});
}

export const mediaType = (headers: Headers) =>
  (headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();

export const isHtml = (headers: Headers) => ['text/html', 'application/xhtml+xml'].includes(mediaType(headers));

/** Decode a page as a browser would, so "£" is never misread. */
export function decodeHtml(bytes: Uint8Array, headers: Headers): string {
  const [a, b, c] = bytes;
  if (a === 0xef && b === 0xbb && c === 0xbf) return new TextDecoder('utf-8').decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes);

  const fromHeader = /;\s*charset\s*=\s*["']?([\w:.-]+)/i.exec(headers.get('content-type') ?? '')?.[1];
  const start = Buffer.from(bytes.subarray(0, 1024)).toString('latin1');
  let fromPage = /<meta[^>]{0,200}?charset\s{0,10}=\s{0,10}["']?([\w:.-]+)/i.exec(start)?.[1];
  // A tag we could read this way can't really be in UTF-16.
  if (fromPage && /^utf-?16/i.test(fromPage)) fromPage = 'utf-8';
  for (const label of [fromHeader, fromPage]) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // A name we don't know. Try the next.
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** How long the shop asked us to wait, given as seconds or a date. 0 when it didn't say. */
export function retryAfterMs(headers: Headers, now: number): number {
  const value = headers.get('retry-after')?.trim() ?? '';
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  // At most a year, so a nonsense value still makes a valid date.
  return ms > 0 ? Math.min(ms, 365 * 24 * 60 * 60 * 1000) : 0;
}
