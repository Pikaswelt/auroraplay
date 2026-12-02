import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

const size = 64;
const rgba = Buffer.alloc(size * size * 4);
const cx = (size - 1) / 2;
const cy = (size - 1) / 2;

for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const idx = (y * size + x) * 4;
    const dx = x - cx;
    const dy = y - cy;

    // Rounded square SDF
    const bx = Math.abs(dx) - 22;
    const by = Math.abs(dy) - 22;
    const dist = Math.hypot(Math.max(bx, 0), Math.max(by, 0)) - 9;

    if (dist > 1) continue;
    const alpha = dist > 0 ? Math.round((1 - dist) * 255) : 255;

    // 4-point HoYoPlay star
    const starVal = Math.pow(Math.abs(dx) / 20.5, 0.56) + Math.pow(Math.abs(dy) / 20.5, 0.56);
    const sparkleDist = Math.hypot(dx - 13.5, dy + 13.5);

    if (starVal < 1.0) {
      const t = Math.min(1, starVal);
      rgba[idx] = 255; // R
      rgba[idx + 1] = Math.round(238 - t * 32); // G
      rgba[idx + 2] = Math.round(140 - t * 90); // B
      rgba[idx + 3] = alpha;
    } else if (sparkleDist < 3.4) {
      rgba[idx] = 255;
      rgba[idx + 1] = 214;
      rgba[idx + 2] = 68;
      rgba[idx + 3] = alpha;
    } else if (dist > -2.0) {
      // Subtle rim
      rgba[idx] = 64;
      rgba[idx + 1] = 68;
      rgba[idx + 2] = 84;
      rgba[idx + 3] = alpha;
    } else {
      // Sleek dark slate background
      const grad = (x + y) / (size * 2);
      rgba[idx] = Math.round(20 + grad * 12);
      rgba[idx + 1] = Math.round(23 + grad * 13);
      rgba[idx + 2] = Math.round(32 + grad * 16);
      rgba[idx + 3] = alpha;
    }
  }
}

const outDir = path.resolve('assets');
fs.mkdirSync(outDir, { recursive: true });
const pngBuf = encodePNG(size, size, rgba);
fs.writeFileSync(path.join(outDir, 'hoyoplay-icon.png'), pngBuf);

// Wrap 64x64 PNG inside a standard Windows ICO container (Vista+ supports PNG-in-ICO natively)
const icoHeader = Buffer.alloc(6 + 16);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // type 1 = ICO
icoHeader.writeUInt16LE(1, 4); // count = 1
icoHeader[6] = size; // width
icoHeader[7] = size; // height
icoHeader[8] = 0; // color palette
icoHeader[9] = 0; // reserved
icoHeader.writeUInt16LE(1, 10); // color planes
icoHeader.writeUInt16LE(32, 12); // bits per pixel
icoHeader.writeUInt32LE(pngBuf.length, 14); // image size
icoHeader.writeUInt32LE(22, 18); // offset to image data
fs.writeFileSync(path.join(outDir, 'hoyoplay-icon.ico'), Buffer.concat([icoHeader, pngBuf]));
console.log('Generated assets/hoyoplay-icon.png and assets/hoyoplay-icon.ico');
