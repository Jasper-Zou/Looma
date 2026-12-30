import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const assetsDir = path.resolve(scriptDir, '..');
const outDir = path.join(assetsDir, 'icons');

const APP_ICON_SVG = path.join(assetsDir, 'logo-app-icon.svg');
const MARK_SVG = path.join(assetsDir, 'logo.svg');

const PNG_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const ICNS_CHUNKS = [
  { type: 'icp4', size: 16 },
  { type: 'icp5', size: 32 },
  { type: 'icp6', size: 64 },
  { type: 'ic07', size: 128 },
  { type: 'ic08', size: 256 },
  { type: 'ic09', size: 512 },
  { type: 'ic10', size: 1024 },
];

/**
 * Rasterize an SVG source string into a crisp RGBA PNG buffer at `size x size`.
 */
function renderSvgToPng(svgSource, size) {
  const resvg = new Resvg(svgSource, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0, 0, 0, 0)',
  });
  return Buffer.from(resvg.render().asPng());
}

/**
 * Rasterize an SVG into straight (non-premultiplied) RGBA pixels.
 * resvg exposes premultiplied pixels, so we de-multiply them here.
 */
function renderSvgToRgba(svgSource, size) {
  const rendered = new Resvg(svgSource, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0, 0, 0, 0)',
  }).render();
  const px = Buffer.from(rendered.pixels);
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    if (a > 0 && a < 255) {
      px[i] = Math.min(255, Math.round((px[i] * 255) / a));
      px[i + 1] = Math.min(255, Math.round((px[i + 1] * 255) / a));
      px[i + 2] = Math.min(255, Math.round((px[i + 2] * 255) / a));
    }
  }
  return { width: rendered.width, height: rendered.height, rgba: px };
}

/**
 * Encode RGBA pixels as a classic 32-bit BMP (DIB) icon frame: BITMAPINFOHEADER +
 * bottom-up BGRA rows + 1-bpp AND mask. Microsoft's ICO spec only permits PNG-compressed
 * frames at 256px; small frames (16-128px) MUST be DIB or the Windows shell / taskbar
 * icon cache may silently render a blank icon.
 */
function encodeDibIconFrame({ width, height, rgba }) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); // biSize
  header.writeInt32LE(width, 4); // biWidth
  header.writeInt32LE(height * 2, 8); // biHeight (XOR + AND masks)
  header.writeUInt16LE(1, 12); // biPlanes
  header.writeUInt16LE(32, 14); // biBitCount
  header.writeUInt32LE(0, 16); // BI_RGB

  const xor = Buffer.alloc(width * height * 4);
  const maskStride = Math.ceil(width / 32) * 4;
  const mask = Buffer.alloc(maskStride * height);

  for (let y = 0; y < height; y++) {
    const srcRow = y;
    const dstRow = height - 1 - y; // bottom-up
    for (let x = 0; x < width; x++) {
      const s = (srcRow * width + x) * 4;
      const d = (dstRow * width + x) * 4;
      xor[d] = rgba[s + 2]; // B
      xor[d + 1] = rgba[s + 1]; // G
      xor[d + 2] = rgba[s]; // R
      xor[d + 3] = rgba[s + 3]; // A
      if (rgba[s + 3] === 0) {
        mask[dstRow * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  header.writeUInt32LE(xor.length + mask.length, 20); // biSizeImage
  return Buffer.concat([header, xor, mask]);
}

/**
 * Encode frames into a standard multi-resolution Windows `.ico` container.
 */
function buildIco(frames) {
  const headerSize = 6;
  const entrySize = 16;
  const dirSize = headerSize + frames.length * entrySize;

  let totalSize = dirSize;
  for (const frame of frames) totalSize += frame.data.length;

  const out = Buffer.alloc(totalSize);
  out.writeUInt16LE(0, 0); // Reserved
  out.writeUInt16LE(1, 2); // Icon type = 1
  out.writeUInt16LE(frames.length, 4);

  let offset = dirSize;
  frames.forEach((frame, index) => {
    const pos = headerSize + index * entrySize;
    const dim = frame.size >= 256 ? 0 : frame.size;
    out.writeUInt8(dim, pos + 0); // Width (0 = 256)
    out.writeUInt8(dim, pos + 1); // Height (0 = 256)
    out.writeUInt8(0, pos + 2); // Color palette count
    out.writeUInt8(0, pos + 3); // Reserved
    out.writeUInt16LE(1, pos + 4); // Color planes
    out.writeUInt16LE(32, pos + 6); // Bits per pixel
    out.writeUInt32LE(frame.data.length, pos + 8);
    out.writeUInt32LE(offset, pos + 12);

    frame.data.copy(out, offset);
    offset += frame.data.length;
  });

  return out;
}

/**
 * Encode PNG frames into a standard multi-resolution macOS `.icns` container.
 */
function buildIcns(chunks) {
  let totalSize = 8;
  for (const chunk of chunks) totalSize += 8 + chunk.data.length;

  const out = Buffer.alloc(totalSize);
  out.write('icns', 0, 4, 'ascii');
  out.writeUInt32BE(totalSize, 4);

  let offset = 8;
  for (const chunk of chunks) {
    const chunkLen = 8 + chunk.data.length;
    out.write(chunk.type, offset, 4, 'ascii');
    out.writeUInt32BE(chunkLen, offset + 4);
    chunk.data.copy(out, offset + 8);
    offset += chunkLen;
  }

  return out;
}

function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const appSvg = fs.readFileSync(APP_ICON_SVG, 'utf8');
  const markSvg = fs.readFileSync(MARK_SVG, 'utf8');

  const pngBySize = new Map();
  for (const size of PNG_SIZES) {
    const png = renderSvgToPng(appSvg, size);
    pngBySize.set(size, png);
    fs.writeFileSync(path.join(outDir, `icon-${size}.png`), png);
  }

  // Linux default 512x512 icon + transparent brand mark PNG
  fs.writeFileSync(path.join(outDir, 'icon.png'), pngBySize.get(512));
  fs.writeFileSync(path.join(outDir, 'logo-mark-256.png'), renderSvgToPng(markSvg, 256));

  // Windows multi-resolution .ico: DIB frames for 16-128px, PNG only for 256px (per MS spec)
  const icoBuffer = buildIco(
    ICO_SIZES.map((size) => ({
      size,
      data: size >= 256 ? pngBySize.get(size) : encodeDibIconFrame(renderSvgToRgba(appSvg, size)),
    })),
  );
  fs.writeFileSync(path.join(outDir, 'icon.ico'), icoBuffer);

  // macOS multi-resolution .icns
  const icnsBuffer = buildIcns(
    ICNS_CHUNKS.map(({ type, size }) => ({ type, data: pngBySize.get(size) })),
  );
  fs.writeFileSync(path.join(outDir, 'icon.icns'), icnsBuffer);

  console.log(
    `[Looma Icons] Generated ${PNG_SIZES.length} PNGs, icon.ico (${icoBuffer.length} B), icon.icns (${icnsBuffer.length} B) in ${outDir}`,
  );
}

main();
