#!/usr/bin/env node
// Render the versioned AniRev website mark for Tauri, using Node.js only.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const tauriDir = path.resolve(__dirname, '../src-tauri');
const iconsDir = path.join(tauriDir, 'icons');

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

// Deliberately support only the website mark's two plain shapes.
// Fail on a different SVG rather than accidentally drawing an altered mark.
const svg = fs.readFileSync(path.resolve(__dirname, '../brand/anirev.svg'), 'utf8');
const rect = svg.match(/<rect width="64" height="64" rx="(\d+)" fill="(#[0-9A-Fa-f]{6})"\/>/);
const glyph = svg.match(/<path d="([^"]+)" fill="(#[0-9A-Fa-f]{6})"\/>/);
if (!svg.includes('viewBox="0 0 64 64"') || !rect || !glyph) throw new Error('Unsupported website icon SVG');
const radius = Number(rect[1]);
if (radius < 0 || radius > 32) throw new Error('Invalid rounded-square radius');
const paths = parsePolygons(glyph[1]);
const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const red = rgb(rect[2]);
const white = rgb(glyph[2]);

function parsePolygons(d) {
  const tokens = d.match(/[MLHZ]|-?\d+(?:\.\d+)?/g) ?? [];
  if (tokens.join('') !== d.replace(/[\s,]/g, '')) throw new Error('Unsupported icon path command');
  const result = [];
  let points = null;
  let x = 0;
  let y = 0;
  const coordinate = (token) => {
    const n = Number(token);
    if (!Number.isFinite(n)) throw new Error('Invalid icon coordinate');
    return n;
  };
  for (let i = 0; i < tokens.length;) {
    const command = tokens[i++];
    if (command === 'Z') {
      if (!points || points.length < 3) throw new Error('Invalid icon polygon');
      result.push(points);
      points = null;
      continue;
    }
    if (command === 'M') {
      if (points) throw new Error('Icon polygon must close before a new one starts');
      points = [];
    }
    if (!points || !['M', 'L', 'H'].includes(command)) throw new Error('Unsupported icon path');
    x = coordinate(tokens[i++]);
    if (command !== 'H') y = coordinate(tokens[i++]);
    points.push([x, y]);
  }
  if (points || result.length !== 2) throw new Error('Unexpected shape of the website A mark');
  return result;
}

function isGlyph(x, y) {
  // The cutout lies in the opposite-oriented polygon in the source SVG.
  let inside = false;
  for (const polygon of paths) {
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [x0, y0] = polygon[i], [x1, y1] = polygon[j];
      if ((y0 > y) !== (y1 > y) && x < (x1 - x0) * (y - y0) / (y1 - y0) + x0) inside = !inside;
    }
  }
  return inside;
}

function backgroundAt(x, y, silhouette) {
  if (silhouette === 'foreground') return false;
  if (silhouette === 'round') return (x - 32) ** 2 + (y - 32) ** 2 <= 32 ** 2;
  const dx = Math.max(radius - x, x - (64 - radius), 0);
  const dy = Math.max(radius - y, y - (64 - radius), 0);
  return dx * dx + dy * dy <= radius * radius;
}

function renderIconRgba(size, silhouette = 'site') {
  const rgba = Buffer.alloc(size * size * 4);
  // 4x4 box supersampling with straight-alpha edge colors.
  const steps = 4;
  const scale = 64 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let redCount = 0, whiteCount = 0;
      for (let sy = 0; sy < steps; sy++) {
        const py = (y + (sy + 0.5) / steps) * scale;
        for (let sx = 0; sx < steps; sx++) {
          const px = (x + (sx + 0.5) / steps) * scale;
          if (isGlyph(px, py)) whiteCount++;
          else if (backgroundAt(px, py, silhouette)) redCount++;
        }
      }
      const count = redCount + whiteCount;
      if (!count) continue;
      const offset = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) rgba[offset + c] = Math.round((red[c] * redCount + white[c] * whiteCount) / count);
      rgba[offset + 3] = Math.round(count * 255 / (steps * steps));
    }
  }
  return rgba;
}

const png = (size, silhouette) => encodePng(size, size, renderIconRgba(size, silhouette));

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

function write(relative, data, root) {
  const out = path.join(root, relative);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, data);
  console.log(`Generated ${path.relative(process.cwd(), out)}`);
}

function desktop() {
  const pngBySize = new Map([16, 24, 32, 48, 64, 128, 256, 512, 1024].map((size) => [size, png(size)]));
  const icns = [
    ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256],
    ['ic09', 512], ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512],
  ].map(([type, size]) => ({ type, png: pngBySize.get(size) }));
  write('32x32.png', pngBySize.get(32), iconsDir);
  write('128x128.png', pngBySize.get(128), iconsDir);
  write('128x128@2x.png', pngBySize.get(256), iconsDir);
  write('icon.png', pngBySize.get(512), iconsDir);
  write('icon.ico', encodeIco([32, 16, 24, 48, 64, 128, 256].map((size) => ({
    size, png: pngBySize.get(size),
  }))), iconsDir);
  write('icon.icns', encodeIcns(icns), iconsDir);
}

function android() {
  const main = path.join(tauriDir, 'gen/android/app/src/main');
  const manifest = path.join(main, 'AndroidManifest.xml');
  // Run after Android init, and fail if its launcher resource name changes.
  if (!fs.existsSync(manifest) || !/android:icon\s*=\s*"@mipmap\/ic_launcher"/.test(fs.readFileSync(manifest, 'utf8'))) {
    throw new Error('Run tauri android init first; expected @mipmap/ic_launcher in the app manifest');
  }
  const res = path.join(main, 'res');
  const densities = [['mdpi', 48, 108], ['hdpi', 72, 162], ['xhdpi', 96, 216], ['xxhdpi', 144, 324], ['xxxhdpi', 192, 432]];
  for (const [density, legacy, layer] of densities) {
    const folder = 'mipmap-' + density;
    write(folder + '/ic_launcher.png', png(legacy), res);
    write(folder + '/ic_launcher_round.png', png(legacy, 'round'), res);
    write(folder + '/ic_launcher_foreground.png', png(layer, 'foreground'), res);
  }
  write('values/anirev_launcher.xml', `<?xml version="1.0" encoding="utf-8"?>
<resources><color name="anirev_launcher_red">${rect[2]}</color></resources>
`, res);
  for (const qualifier of ['v26', 'v33']) {
    const themed = qualifier === 'v33' ? '\n  <monochrome android:drawable="@mipmap/ic_launcher_foreground"/>' : '';
    const resource = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/anirev_launcher_red"/>
  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>${themed}
</adaptive-icon>
`;
    for (const name of ['ic_launcher', 'ic_launcher_round']) write(`mipmap-anydpi-${qualifier}/${name}.xml`, resource, res);
  }
}

if (process.argv.length === 2) desktop();
else if (process.argv.length === 3 && process.argv[2] === '--android') android();
else throw new Error('Usage: generate-icons.mjs [--android]');
