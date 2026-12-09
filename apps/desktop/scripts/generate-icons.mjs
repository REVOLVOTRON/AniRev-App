#!/usr/bin/env node
/**
 * Generates production-ready Obsidian Cinema icons for AniRev Tauri v2 client:
 *   - src-tauri/icons/32x32.png
 *   - src-tauri/icons/128x128.png
 *   - src-tauri/icons/128x128@2x.png (256x256)
 *   - src-tauri/icons/icon.png (512x512)
 *   - src-tauri/icons/icon.ico (multi-res PNG-compressed ICO: 32, 16, 24, 48, 64, 128, 256)
 *   - src-tauri/icons/icon.icns (Apple ICNS: ic07 128, ic08 256, ic09 512)
 *
 * Zero external dependencies — uses only Node.js built-ins (fs, path, zlib).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const iconsDir = path.resolve(__dirname, '../src-tauri/icons');

// --- CRC32 (ISO 3309 / PNG standard) ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth: 8
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter type: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- SDF Geometry Helpers (normalized space [-1, 1]) ---
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  const mx = Math.max(qx, 0);
  const my = Math.max(qy, 0);
  return Math.hypot(mx, my) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / denom));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

/**
 * Signed distance to bold geometric "A" glyph in normalized [-1, 1] coordinates.
 */
function sdLetterA(x, y) {
  // Left leg: from apex (0, -0.50) to bottom-left (-0.42, 0.50)
  const dLeft = sdSegment(x, y, 0.0, -0.49, -0.41, 0.49) - 0.105;
  // Right leg: from apex (0, -0.50) to bottom-right (0.42, 0.50)
  const dRight = sdSegment(x, y, 0.0, -0.49, 0.41, 0.49) - 0.105;
  // Crisp horizontal crossbar slightly below center
  const dBar = sdSegment(x, y, -0.25, 0.16, 0.25, 0.16) - 0.088;

  // Flat-cut bottom feet so the "A" sits firmly on the baseline
  const legs = Math.min(dLeft, dRight);
  const clippedLegs = Math.max(legs, y - 0.52);

  return Math.min(clippedLegs, dBar);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function sampleIconPixel(nx, ny) {
  // Outer rounded square (Obsidian Cinema crimson badge)
  const dBg = sdRoundedBox(nx, ny, 0.90, 0.90, 0.34);
  if (dBg > 0.0) {
    return [0, 0, 0, 0];
  }

  // Smooth crimson gradient: bright #E53935 at top-left -> deep #B71C1C at bottom-right
  const gradT = clamp((nx * 0.35 + ny * 0.65 + 0.9) / 1.8, 0, 1);
  let r = 229 * (1 - gradT) + 178 * gradT; // #E53935 -> #B21B1B
  let g = 57 * (1 - gradT) + 24 * gradT;
  let b = 53 * (1 - gradT) + 28 * gradT;

  // Subtle Obsidian inner rim shadow & top highlight sheen (smooth vertical blend)
  const edgeDist = -dBg;
  if (edgeDist < 0.07) {
    const rimT = 1 - edgeDist / 0.07;
    const smoothRim = rimT * rimT;
    const topWeight = clamp((-ny + 0.2) / 1.1, 0, 1);
    const botWeight = clamp((ny + 0.1) / 1.0, 0, 1);
    // Smooth top specular highlight
    r += 28 * smoothRim * topWeight * 0.6;
    g += 24 * smoothRim * topWeight * 0.45;
    b += 24 * smoothRim * topWeight * 0.45;
    // Smooth bottom cinema depth
    const shade = 1 - 0.24 * smoothRim * botWeight;
    r *= shade;
    g *= shade;
    b *= shade;
  }

  // Subtle drop shadow behind the "A"
  const dShadow = sdLetterA(nx, ny - 0.055);
  if (dShadow < 0.08) {
    const shadowAlpha = clamp(1 - (dShadow + 0.02) / 0.10, 0, 1) * 0.28;
    r *= 1 - shadowAlpha;
    g *= 1 - shadowAlpha;
    b *= 1 - shadowAlpha;
  }

  // Crisp pure white "A"
  const dLetter = sdLetterA(nx, ny);
  if (dLetter <= 0.0) {
    return [250, 250, 250, 255];
  }

  return [
    clamp(Math.round(r), 0, 255),
    clamp(Math.round(g), 0, 255),
    clamp(Math.round(b), 0, 255),
    255,
  ];
}

function renderIconRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  // 4x4 supersampling for razor-sharp anti-aliased edges at every icon size
  const samples = 4;
  const invSamples = 1 / (samples * samples);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;
          const nx = (px / size) * 2 - 1;
          const ny = (py / size) * 2 - 1;
          const [sr, sg, sb, sa] = sampleIconPixel(nx, ny);
          const w = sa / 255;
          accR += sr * w;
          accG += sg * w;
          accB += sb * w;
          accA += sa;
        }
      }

      const avgA = accA * invSamples;
      const idx = (y * size + x) * 4;
      if (avgA > 0.5) {
        const totalW = accA / 255;
        rgba[idx] = clamp(Math.round(accR / totalW), 0, 255);
        rgba[idx + 1] = clamp(Math.round(accG / totalW), 0, 255);
        rgba[idx + 2] = clamp(Math.round(accB / totalW), 0, 255);
        rgba[idx + 3] = clamp(Math.round(avgA), 0, 255);
      } else {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      }
    }
  }
  return rgba;
}

/**
 * Encodes a valid Windows ICO container with PNG-compressed frames.
 * Places 32x32 first (index 0) per Tauri v2 recommendation.
 */
function encodeIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size; // width (0 means 256)
    dir[1] = size >= 256 ? 0 : size; // height (0 means 256)
    dir[2] = 0; // color palette
    dir[3] = 0; // reserved
    dir.writeUInt16LE(1, 4); // color planes
    dir.writeUInt16LE(32, 6); // bits per pixel
    dir.writeUInt32LE(png.length, 8); // image data size
    dir.writeUInt32LE(offset, 12); // image data offset
    dirEntries.push(dir);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

/**
 * Encodes a valid Apple ICNS container with PNG-backed chunks (macOS 10.7+).
 */
function encodeIcns(chunks) {
  const encodedChunks = chunks.map(({ type, png }) => {
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write(type, 0, 4, 'ascii');
    chunkHeader.writeUInt32BE(8 + png.length, 4);
    return Buffer.concat([chunkHeader, png]);
  });

  const totalSize = 8 + encodedChunks.reduce((sum, buf) => sum + buf.length, 0);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(totalSize, 4);

  return Buffer.concat([header, ...encodedChunks]);
}

function main() {
  fs.mkdirSync(iconsDir, { recursive: true });

  const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
  const pngBySize = new Map();

  for (const size of sizes) {
    const rgba = renderIconRgba(size);
    pngBySize.set(size, encodePng(size, size, rgba));
  }

  const outputs = [
    ['32x32.png', pngBySize.get(32)],
    ['128x128.png', pngBySize.get(128)],
    ['128x128@2x.png', pngBySize.get(256)],
    ['icon.png', pngBySize.get(512)],
    [
      'icon.ico',
      encodeIco([
        // Tauri expects 32x32 as entry 0 for crisp runtime window icons
        { size: 32, png: pngBySize.get(32) },
        { size: 16, png: pngBySize.get(16) },
        { size: 24, png: pngBySize.get(24) },
        { size: 48, png: pngBySize.get(48) },
        { size: 64, png: pngBySize.get(64) },
        { size: 128, png: pngBySize.get(128) },
        { size: 256, png: pngBySize.get(256) },
      ]),
    ],
    [
      'icon.icns',
      encodeIcns([
        { type: 'ic07', png: pngBySize.get(128) },
        { type: 'ic08', png: pngBySize.get(256) },
        { type: 'ic09', png: pngBySize.get(512) },
      ]),
    ],
  ];

  for (const [filename, buf] of outputs) {
    const outPath = path.join(iconsDir, filename);
    fs.writeFileSync(outPath, buf);
    console.log(`Generated ${path.relative(process.cwd(), outPath)} (${buf.length} bytes)`);
  }
}

main();
