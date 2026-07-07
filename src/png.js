import zlib from "node:zlib";

const crcTable = new Uint32Array(256);

for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function hashText(text) {
  let hash = 2166136261;
  for (const char of text) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function palette(seed) {
  return {
    r1: 235 + (seed % 16),
    g1: 228 + ((seed >>> 4) % 20),
    b1: 208 + ((seed >>> 8) % 24),
    r2: 68 + ((seed >>> 12) % 80),
    g2: 88 + ((seed >>> 16) % 88),
    b2: 92 + ((seed >>> 20) % 88),
    accent: [120 + (seed % 90), 54 + ((seed >>> 7) % 90), 48 + ((seed >>> 13) % 90)]
  };
}

export function makeMockPng({ width, height, title, styleId, ratio }) {
  const seed = hashText(`${title}:${styleId}:${ratio}`);
  const colors = palette(seed);
  const raw = Buffer.alloc((width * 3 + 1) * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const t = (x / width) * 0.45 + (y / height) * 0.55;
      const wave = Math.sin((x + seed % 97) / 37) * 7 + Math.cos((y + seed % 53) / 29) * 5;
      const i = row + 1 + x * 3;
      raw[i] = Math.max(0, Math.min(255, Math.round(colors.r1 * (1 - t) + colors.r2 * t + wave)));
      raw[i + 1] = Math.max(0, Math.min(255, Math.round(colors.g1 * (1 - t) + colors.g2 * t + wave)));
      raw[i + 2] = Math.max(0, Math.min(255, Math.round(colors.b1 * (1 - t) + colors.b2 * t + wave)));
    }
  }

  const bars = [
    { x: 0.1, y: 0.12, w: 0.56, h: 0.035 },
    { x: 0.1, y: 0.2, w: 0.72, h: 0.018 },
    { x: 0.1, y: 0.25, w: 0.62, h: 0.018 },
    { x: 0.1, y: 0.3, w: 0.68, h: 0.018 }
  ];
  for (const bar of bars) {
    const sx = Math.floor(width * bar.x);
    const sy = Math.floor(height * bar.y);
    const ex = Math.floor(sx + width * bar.w);
    const ey = Math.floor(sy + height * bar.h);
    for (let y = sy; y < ey; y += 1) {
      for (let x = sx; x < ex; x += 1) {
        const i = y * (width * 3 + 1) + 1 + x * 3;
        raw[i] = colors.accent[0];
        raw[i + 1] = colors.accent[1];
        raw[i + 2] = colors.accent[2];
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

export function dimensionsForRatio(ratio) {
  const base = {
    "3:4": [900, 1200],
    "9:16": [900, 1600],
    "4:3": [1200, 900],
    "16:9": [1600, 900],
    "1:1": [1200, 1200]
  };
  return base[ratio] ?? base["3:4"];
}

