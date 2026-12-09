#!/usr/bin/env node
// Draws the extension icons and writes them as PNGs: an ink plate with a
// 24-hour bezel (gold for the day half, blue for the night half), a hand and a
// paper-coloured centre. No dependencies: shapes are signed-distance
// functions, anti-aliased by 4x4 supersampling, encoded with node:zlib.
//
//   node tools/make-icons.mjs

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons');
const SIZES = [16, 32, 48, 128];

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const INK = hex('#18302A');
const GOLD = hex('#D9A93B');
const NIGHT = hex('#3B67A3');
const PAPER = hex('#EEF1EC');

function sdRoundRect(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
const sdCircle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r;
const sdRing = (x, y, cx, cy, r, w) => Math.abs(Math.hypot(x - cx, y - cy) - r) - w;
function sdCapsule(x, y, ax, ay, bx, by, r) {
  const pax = x - ax; const pay = y - ay; const bax = bx - ax; const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
}

// The hand points at about 14:00 on a 24-hour dial (60 degrees past the top).
const ANGLE = (60 * Math.PI) / 180;
const HX = 0.5 + 0.25 * Math.sin(ANGLE);
const HY = 0.5 - 0.25 * Math.cos(ANGLE);

// Shapes in unit coordinates (0..1), painted in order. `color` may depend on position.
const SHAPES = [
  { color: INK, d: (x, y) => sdRoundRect(x, y, 0.5, 0.5, 0.47, 0.47, 0.2) },
  { color: (x, y) => (y < 0.5 ? GOLD : NIGHT), d: (x, y) => sdRing(x, y, 0.5, 0.5, 0.33, 0.055) },
  { color: PAPER, d: (x, y) => sdCapsule(x, y, 0.5, 0.5, HX, HY, 0.04) },
  { color: PAPER, d: (x, y) => sdCircle(x, y, 0.5, 0.5, 0.075) },
];

function render(size) {
  const ss = 4;
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sj = 0; sj < ss; sj++) {
        for (let si = 0; si < ss; si++) {
          const x = (i + (si + 0.5) / ss) / size;
          const y = (j + (sj + 0.5) / ss) / size;
          let col = null;
          for (const s of SHAPES) if (s.d(x, y) <= 0) col = typeof s.color === 'function' ? s.color(x, y) : s.color;
          if (col) { r += col[0]; g += col[1]; b += col[2]; a += 1; }
        }
      }
      const k = (j * size + i) * 4;
      px[k] = a ? Math.round(r / a) : 0;
      px[k + 1] = a ? Math.round(g / a) : 0;
      px[k + 2] = a ? Math.round(b / a) : 0;
      px[k + 3] = Math.round((255 * a) / (ss * ss));
    }
  }
  return px;
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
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
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
for (const s of SIZES) {
  const file = join(OUT, `icon${s}.png`);
  writeFileSync(file, png(s, render(s)));
  console.log(`wrote extension/icons/icon${s}.png`);
}
