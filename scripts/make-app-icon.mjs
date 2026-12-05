// Draws the Windows app icon: a gold microphone on the StratusNote violet
// rounded square. Writes a multi-size .ico for electron-builder and a 256px
// PNG for dev windows. Reproducible, no design tool needed.
// Run: node scripts/make-app-icon.mjs

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const GOLD_LIGHT = [0xf7, 0xd2, 0x7a];
const GOLD = [0xe6, 0xb0, 0x45];
const BG_TOP = [0x33, 0x26, 0x5c];
const BG_BOTTOM = [0x11, 0x0d, 0x1b];

const SIZES = [16, 24, 32, 48, 64, 128, 256];

function lerp(from, to, t) {
  return from + (to - from) * t;
}

function mix(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function insideRounded(x, y, left, top, right, bottom, radius) {
  const cx = Math.min(Math.max(x, left + radius), right - radius);
  const cy = Math.min(Math.max(y, top + radius), bottom - radius);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

// Microphone glyph in unit coordinates.
const CAPSULE = { left: 0.385, right: 0.615, top: 0.155, bottom: 0.515 };
const CRADLE = { cx: 0.5, cy: 0.495, radius: 0.2, thickness: 0.028 };

function insideCapsule(x, y) {
  const radius = (CAPSULE.right - CAPSULE.left) / 2;
  const centerX = CAPSULE.left + radius;
  if (y < CAPSULE.top + radius) return Math.hypot(x - centerX, y - (CAPSULE.top + radius)) <= radius;
  if (y > CAPSULE.bottom - radius) return Math.hypot(x - centerX, y - (CAPSULE.bottom - radius)) <= radius;
  return x >= CAPSULE.left && x <= CAPSULE.right;
}

function onCradle(x, y) {
  if (y < CRADLE.cy) return false;
  const distance = Math.hypot(x - CRADLE.cx, y - CRADLE.cy);
  return Math.abs(distance - CRADLE.radius) <= CRADLE.thickness;
}

function inStem(x, y) {
  return x >= 0.472 && x <= 0.528 && y >= 0.678 && y <= 0.8;
}

function inBase(x, y) {
  return insideRounded(x, y, 0.355, 0.788, 0.645, 0.842, 0.024);
}

function sampleColor(x, y) {
  if (!insideRounded(x, y, 0.015, 0.015, 0.985, 0.985, 0.225)) return null;

  const backgroundT = Math.min(1, Math.max(0, (y - 0.12) / 0.8));
  let color = mix(BG_TOP, BG_BOTTOM, backgroundT);

  if (insideCapsule(x, y) || onCradle(x, y) || inStem(x, y) || inBase(x, y)) {
    const goldT = Math.min(1, Math.max(0, (y - 0.15) / 0.7));
    color = mix(GOLD_LIGHT, GOLD, goldT);
  }

  return color;
}

function render(size) {
  const samples = size <= 32 ? 8 : 4;
  const output = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let covered = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const color = sampleColor((x + (sx + 0.5) / samples) / size, (y + (sy + 0.5) / samples) / size);
          if (!color) continue;
          r += color[0];
          g += color[1];
          b += color[2];
          covered += 1;
        }
      }
      const offset = (y * size + x) * 4;
      const total = samples * samples;
      if (covered > 0) {
        output[offset] = Math.round(r / covered);
        output[offset + 1] = Math.round(g / covered);
        output[offset + 2] = Math.round(b / covered);
      }
      output[offset + 3] = Math.round((covered / total) * 255);
    }
  }

  return output;
}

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

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Every entry is a 32bpp DIB. PNG-compressed ICO entries are legal but several
// consumers (System.Drawing, rcedit paths, older shell code) cannot read them,
// and a 256px DIB costs only ~260 KB.
function encodeDib(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const xorSize = size * size * 4;
  const andStride = Math.ceil(size / 32) * 4;
  const andSize = andStride * size;
  header.writeUInt32LE(xorSize + andSize, 20);

  const xor = Buffer.alloc(xorSize);
  for (let y = 0; y < size; y += 1) {
    const sourceRow = (size - 1 - y) * size * 4;
    for (let x = 0; x < size; x += 1) {
      const source = sourceRow + x * 4;
      const target = (y * size + x) * 4;
      xor[target] = rgba[source + 2];
      xor[target + 1] = rgba[source + 1];
      xor[target + 2] = rgba[source];
      xor[target + 3] = rgba[source + 3];
    }
  }

  return Buffer.concat([header, xor, Buffer.alloc(andSize)]);
}

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(entries.length, 4);

  const directory = Buffer.alloc(16 * entries.length);
  let offset = 6 + directory.length;
  entries.forEach((entry, index) => {
    const base = index * 16;
    directory[base] = entry.size >= 256 ? 0 : entry.size;
    directory[base + 1] = entry.size >= 256 ? 0 : entry.size;
    directory[base + 2] = 0;
    directory[base + 3] = 0;
    directory.writeUInt16LE(1, base + 4);
    directory.writeUInt16LE(32, base + 6);
    directory.writeUInt32LE(entry.data.length, base + 8);
    directory.writeUInt32LE(offset, base + 12);
    offset += entry.data.length;
  });

  return Buffer.concat([header, directory, ...entries.map((entry) => entry.data)]);
}

const assets = path.join(process.cwd(), "electron", "assets");
fs.mkdirSync(assets, { recursive: true });

let png256 = null;
const entries = SIZES.map((size) => {
  const pixels = render(size);
  if (size === 256) png256 = encodePng(size, pixels);
  return { size, data: encodeDib(size, pixels) };
});
const icoPath = path.join(assets, "icon.ico");
fs.writeFileSync(icoPath, buildIco(entries));

const pngPath = path.join(assets, "icon.png");
fs.writeFileSync(pngPath, png256);

console.log(
  `app icons written: ${path.relative(process.cwd(), icoPath)} (${SIZES.join(", ")}) and ${path.relative(
    process.cwd(),
    pngPath,
  )}`,
);
