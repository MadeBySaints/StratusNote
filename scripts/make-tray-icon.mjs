// Draws the tray icon once and writes electron/assets/tray.png.
// Kept as a script so the icon is reproducible without a design tool or a
// binary asset that nobody can edit. Run: node scripts/make-tray-icon.mjs

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const SIZE = 32;
const SCALE = 4;
const WIDTH = SIZE * SCALE;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Mic glyph in a 32x32 coordinate space.
function capsule(x, y) {
  const left = 12.4;
  const right = 19.6;
  const top = 3.6;
  const bottom = 18.4;
  const radius = (right - left) / 2;
  const centerX = (left + right) / 2;
  if (y < top + radius) {
    const dx = x - centerX;
    const dy = y - (top + radius);
    return Math.hypot(dx, dy) <= radius;
  }
  if (y > bottom - radius) {
    const dx = x - centerX;
    const dy = y - (bottom - radius);
    return Math.hypot(dx, dy) <= radius;
  }
  return x >= left && x <= right;
}

function cradle(x, y) {
  const cx = 16;
  const cy = 17.6;
  const radius = 8.6;
  const distance = Math.hypot(x - cx, y - cy);
  return y > cy && Math.abs(distance - radius) <= 1.15;
}

function stem(x, y) {
  return x >= 15 && x <= 17 && y >= 26.2 && y <= 29.4;
}

function base(x, y) {
  const left = 10.5;
  const right = 21.5;
  const top = 28.9;
  const bottom = 30.9;
  const radius = 1;
  if (y < top + radius && x < left + radius) return Math.hypot(x - (left + radius), y - (top + radius)) <= radius;
  if (y < top + radius && x > right - radius) return Math.hypot(x - (right - radius), y - (top + radius)) <= radius;
  if (y > bottom - radius && x < left + radius) return Math.hypot(x - (left + radius), y - (bottom - radius)) <= radius;
  if (y > bottom - radius && x > right - radius) return Math.hypot(x - (right - radius), y - (bottom - radius)) <= radius;
  return x >= left && x <= right && y >= top && y <= bottom;
}

const gold = [0xf2, 0xc3, 0x5b];

function sample(x, y) {
  if (capsule(x, y) || cradle(x, y) || stem(x, y) || base(x, y)) {
    return [gold[0], gold[1], gold[2], 255];
  }
  return [0, 0, 0, 0];
}

const rgba = Buffer.alloc(WIDTH * WIDTH * 4);
for (let y = 0; y < WIDTH; y += 1) {
  for (let x = 0; x < WIDTH; x += 1) {
    const [r, g, b, a] = sample((x + 0.5) / SCALE, (y + 0.5) / SCALE);
    const offset = (y * WIDTH + x) * 4;
    rgba[offset] = r;
    rgba[offset + 1] = g;
    rgba[offset + 2] = b;
    rgba[offset + 3] = a;
  }
}

// Box filter down to the final 32x32 icon so edges stay smooth at 16px.
const output = Buffer.alloc(SIZE * SIZE * 4);
for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let sy = 0; sy < SCALE; sy += 1) {
      for (let sx = 0; sx < SCALE; sx += 1) {
        const offset = ((y * SCALE + sy) * WIDTH + (x * SCALE + sx)) * 4;
        const alpha = rgba[offset + 3] / 255;
        r += rgba[offset] * alpha;
        g += rgba[offset + 1] * alpha;
        b += rgba[offset + 2] * alpha;
        a += alpha;
      }
    }
    const offset = (y * SIZE + x) * 4;
    const coverage = a / (SCALE * SCALE);
    output[offset] = a > 0 ? Math.round(r / a) : 0;
    output[offset + 1] = a > 0 ? Math.round(g / a) : 0;
    output[offset + 2] = a > 0 ? Math.round(b / a) : 0;
    output[offset + 3] = Math.round(coverage * 255);
  }
}

const target = path.join(process.cwd(), "electron", "assets", "tray.png");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, encodePng(SIZE, SIZE, output));
console.log(`tray icon written: ${path.relative(process.cwd(), target)}`);
