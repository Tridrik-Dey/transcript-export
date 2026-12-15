// Generates icons/icon{16,32,48,128}.png: blue (#1240e0) rounded square with
// a white bookmark. No dependencies (hand-rolled PNG encoder + zlib).
// Usage: node test/make-icons.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function encodePNG(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Shapes in unit coordinates (0..1).
function inRoundedSquare(x, y) {
  const r = 0.22;
  const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inBookmark(x, y) {
  const left = 0.31, right = 0.69, top = 0.2, bottom = 0.8, notch = 0.17;
  if (x < left || x > right || y < top || y > bottom) return false;
  const half = (right - left) / 2, dx = Math.abs(x - (left + half));
  return y <= bottom - notch * (1 - dx / half); // V-shaped notch at the bottom
}

function render(size) {
  const SS = 8; // supersampling per axis for antialiasing
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bg = 0, fg = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size, y = (py + (sy + 0.5) / SS) / size;
          if (!inRoundedSquare(x, y)) continue;
          if (inBookmark(x, y)) fg++; else bg++;
        }
      }
      const n = SS * SS, a = (bg + fg) / n;
      const i = (py * size + px) * 4;
      if (a === 0) continue;
      const f = fg / (bg + fg); // white share of the covered part
      out[i] = Math.round(0x12 + (255 - 0x12) * f);
      out[i + 1] = Math.round(0x40 + (255 - 0x40) * f);
      out[i + 2] = Math.round(0xe0 + (255 - 0xe0) * f);
      out[i + 3] = Math.round(a * 255);
    }
  }
  return out;
}

module.exports = { encodePNG, render };

if (require.main === module) {
  const dir = path.join(__dirname, '..', 'icons');
  fs.mkdirSync(dir, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    fs.writeFileSync(path.join(dir, `icon${size}.png`), encodePNG(size, render(size)));
    console.log(`icons/icon${size}.png`);
  }
}
