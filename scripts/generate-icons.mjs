// Generates the extension toolbar icons (PNG) with no external dependencies.
// The geometry matches <LogoMark /> in packages/ui/src/components/Logo.tsx:
// a navy rounded tile (24×24 viewBox, rx 6) with a green descending price line.
//
// Usage: npm run icons

import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../extension/public/icons/', import.meta.url));
const SIZES = [16, 32, 48, 128];
const NAVY = [0x10, 0x18, 0x28];
const GREEN = [0x16, 0xa3, 0x6a];
const LINE = [[5, 8], [10, 13], [13.5, 10], [19, 16]];
const STROKE = 2.6;
const RADIUS = 6;
const SS = 4; // supersampling per axis, for anti-aliasing

function insideRoundedRect(x, y) {
  if (x < 0 || y < 0 || x > 24 || y > 24) return false;
  const cx = Math.min(Math.max(x, RADIUS), 24 - RADIUS);
  const cy = Math.min(Math.max(y, RADIUS), 24 - RADIUS);
  return (x - cx) ** 2 + (y - cy) ** 2 <= RADIUS ** 2;
}

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function onLine(x, y) {
  for (let i = 0; i < LINE.length - 1; i++) {
    if (distToSegment(x, y, LINE[i], LINE[i + 1]) <= STROKE / 2) return true;
  }
  return false;
}

function render(size) {
  const px = Buffer.alloc(size * size * 4);
  const scale = 24 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const ux = (x + (sx + 0.5) / SS) * scale;
          const uy = (y + (sy + 0.5) / SS) * scale;
          if (!insideRoundedRect(ux, uy)) continue;
          const c = onLine(ux, uy) ? GREEN : NAVY;
          r += c[0]; g += c[1]; b += c[2]; a += 1;
        }
      }
      const i = (y * size + x) * 4;
      if (a > 0) {
        px[i] = Math.round(r / a);
        px[i + 1] = Math.round(g / a);
        px[i + 2] = Math.round(b / a);
      }
      px[i + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  return encodePng(size, size, px);
}

// ── Minimal PNG encoder (RGBA, 8-bit) ─────────────────────────────────────
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
for (const size of SIZES) {
  writeFileSync(`${OUT}icon-${size}.png`, render(size));
  console.log(`icon-${size}.png`);
}
