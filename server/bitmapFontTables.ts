import zlib from 'zlib';
import type { RasterGlyphFrame } from '../src/types/font.ts';

export interface BitmapGlyphEntry {
  glyphId: number;
  advanceWidth: number;
  rasterDataUrl: string;
  rasterFrame: RasterGlyphFrame;
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  out.writeUInt32BE(crc >>> 0, 8 + data.length);
  return out;
}

function parseDataUriPng(dataUrl: string): Buffer | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  const buf = Buffer.from(match[1], 'base64');
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  return buf;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

interface DecodedRgba {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function decodePngToRgba(pngBuf: Buffer): DecodedRgba | null {
  if (pngBuf.length < 33 || !pngBuf.subarray(0, 8).equals(PNG_SIG)) return null;

  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  const idatChunks: Buffer[] = [];

  while (pos + 12 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(pos);
    const type = pngBuf.toString('ascii', pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBuf.length) break;
    const chunk = pngBuf.subarray(dataStart, dataEnd);

    if (type === 'IHDR' && len >= 13) {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk.readUInt8(8);
      colorType = chunk.readUInt8(9);
      interlace = chunk.readUInt8(12);
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0 || idatChunks.length === 0) {
    return null;
  }

  const channels =
    colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (channels === 0) return null;

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  if (inflated.length < (stride + 1) * height) return null;

  const raw = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const srcRowStart = y * (stride + 1);
    const filter = inflated[srcRowStart];
    const dstRowStart = y * stride;

    for (let x = 0; x < stride; x++) {
      const val = inflated[srcRowStart + 1 + x];
      const left = x >= channels ? raw[dstRowStart + x - channels] : 0;
      const up = y > 0 ? raw[dstRowStart - stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? raw[dstRowStart - stride + x - channels] : 0;

      let recon = val;
      if (filter === 1) recon = (val + left) & 0xff;
      else if (filter === 2) recon = (val + up) & 0xff;
      else if (filter === 3) recon = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paethPredictor(left, up, upLeft)) & 0xff;
      raw[dstRowStart + x] = recon;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += channels) {
    const o = i * 4;
    if (channels === 4) {
      rgba[o] = raw[p];
      rgba[o + 1] = raw[p + 1];
      rgba[o + 2] = raw[p + 2];
      rgba[o + 3] = raw[p + 3];
    } else if (channels === 3) {
      rgba[o] = raw[p];
      rgba[o + 1] = raw[p + 1];
      rgba[o + 2] = raw[p + 2];
      rgba[o + 3] = 255;
    } else if (channels === 2) {
      rgba[o] = raw[p];
      rgba[o + 1] = raw[p];
      rgba[o + 2] = raw[p];
      rgba[o + 3] = raw[p + 1];
    } else {
      rgba[o] = raw[p];
      rgba[o + 1] = raw[p];
      rgba[o + 2] = raw[p];
      rgba[o + 3] = 255;
    }
  }

  return { width, height, rgba };
}

function resizeRgbaBilinear(src: DecodedRgba, dstW: number, dstH: number): DecodedRgba {
  if (src.width === dstW && src.height === dstH) return src;
  const out = new Uint8Array(dstW * dstH * 4);

  for (let dy = 0; dy < dstH; dy++) {
    const sy = ((dy + 0.5) / dstH) * src.height - 0.5;
    const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(src.height - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));

    for (let dx = 0; dx < dstW; dx++) {
      const sx = ((dx + 0.5) / dstW) * src.width - 0.5;
      const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(src.width - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      // Premultiplied interpolation preserves crisp transparent borders
      const a00 = src.rgba[i00 + 3];
      const a10 = src.rgba[i10 + 3];
      const a01 = src.rgba[i01 + 3];
      const a11 = src.rgba[i11 + 3];
      const alpha = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;

      const o = (dy * dstW + dx) * 4;
      out[o + 3] = Math.round(alpha);
      if (alpha > 0.5) {
        for (let c = 0; c < 3; c++) {
          const premul =
            src.rgba[i00 + c] * a00 * w00 +
            src.rgba[i10 + c] * a10 * w10 +
            src.rgba[i01 + c] * a01 * w01 +
            src.rgba[i11 + c] * a11 * w11;
          out[o + c] = Math.max(0, Math.min(255, Math.round(premul / alpha)));
        }
      }
    }
  }

  return { width: dstW, height: dstH, rgba: out };
}

function encodeRgbaToPng(img: DecodedRgba): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr.writeUInt8(8, 8); // bitDepth
  ihdr.writeUInt8(6, 9); // RGBA
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    const dst = y * (stride + 1);
    raw[dst] = 0; // filter None
    const srcStart = y * stride;
    raw.set(img.rgba.subarray(srcStart, srcStart + stride), dst + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    PNG_SIG,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Builds an OpenType 'SVG ' table embedding full-resolution raster PNG images in
 * OpenType Y-down EM coordinates per glyph ID.
 */
export function buildSvgTableBytes(entries: BitmapGlyphEntry[]): number[] | null {
  const sorted = [...entries]
    .filter((e) => Boolean(parseDataUriPng(e.rasterDataUrl)))
    .sort((a, b) => a.glyphId - b.glyphId);

  if (sorted.length === 0) return null;

  const docs: Buffer[] = sorted.map((e) => {
    const f = e.rasterFrame;
    const x = (Math.round(f.minX * 10) / 10).toString();
    const y = (Math.round(-f.maxY * 10) / 10).toString();
    const w = Math.max(1, Math.round((f.maxX - f.minX) * 10) / 10).toString();
    const h = Math.max(1, Math.round((f.maxY - f.minY) * 10) / 10).toString();
    const xml = `<svg xmlns="http://www.w3.org/2000/svg"><g id="glyph${e.glyphId}"><image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none" href="${e.rasterDataUrl}"/></g></svg>`;
    return Buffer.from(xml, 'utf8');
  });

  const docListHeaderSize = 2 + sorted.length * 12;
  let relOffset = docListHeaderSize;
  const records: Array<{ gid: number; offset: number; length: number; doc: Buffer }> = [];

  for (let i = 0; i < sorted.length; i++) {
    const doc = docs[i];
    records.push({
      gid: sorted[i].glyphId,
      offset: relOffset,
      length: doc.length,
      doc,
    });
    relOffset += doc.length;
  }

  const totalSize = 10 + relOffset;
  const out = Buffer.alloc(totalSize);

  // SVG Header (10 bytes)
  out.writeUInt16BE(0, 0); // version = 0
  out.writeUInt32BE(10, 2); // offsetToSVGDocumentList = 10
  out.writeUInt32BE(0, 6); // reserved = 0

  // SVGDocumentList starts at byte 10
  out.writeUInt16BE(sorted.length, 10);
  records.forEach((rec, idx) => {
    const recOff = 12 + idx * 12;
    out.writeUInt16BE(rec.gid, recOff); // startGlyphID
    out.writeUInt16BE(rec.gid, recOff + 2); // endGlyphID
    out.writeUInt32BE(rec.offset, recOff + 4); // svgDocOffset relative to SVGDocumentList
    out.writeUInt32BE(rec.length, recOff + 8); // svgDocLength
    rec.doc.copy(out, 10 + rec.offset);
  });

  return Array.from(out);
}

/**
 * Builds OpenType 'CBLC' + 'CBDT' PNG Color Bitmap Strike tables (ppem=128) so
 * Chromium/DirectWrite/Android/Linux FreeType render raster glyphs natively without vectorizing.
 */
export function buildCblcCbdtTablesBytes(
  entries: BitmapGlyphEntry[],
  unitsPerEm: number,
  typoAscender: number,
  typoDescender: number
): { cblc: number[]; cbdt: number[] } | null {
  const ppem = 128;
  const scale = ppem / Math.max(100, unitsPerEm);

  interface PreparedBitmap {
    glyphId: number;
    width: number;
    height: number;
    bearingX: number;
    bearingY: number;
    advance: number;
    pngBuf: Buffer;
  }

  const sorted = [...entries].sort((a, b) => a.glyphId - b.glyphId);
  const prepared: PreparedBitmap[] = [];

  for (const e of sorted) {
    const rawPng = parseDataUriPng(e.rasterDataUrl);
    if (!rawPng) continue;
    const f = e.rasterFrame;
    const targetW = Math.max(1, Math.min(255, Math.round((f.maxX - f.minX) * scale)));
    const targetH = Math.max(1, Math.min(255, Math.round((f.maxY - f.minY) * scale)));
    const bearingX = Math.max(-128, Math.min(127, Math.round(f.minX * scale)));
    const bearingY = Math.max(-128, Math.min(127, Math.round(f.maxY * scale)));
    const advance = Math.max(1, Math.min(255, Math.round(e.advanceWidth * scale)));

    let finalPng = rawPng;
    const decoded = decodePngToRgba(rawPng);
    if (decoded && (decoded.width !== targetW || decoded.height !== targetH)) {
      const scaled = resizeRgbaBilinear(decoded, targetW, targetH);
      finalPng = encodeRgbaToPng(scaled);
    }

    prepared.push({
      glyphId: e.glyphId,
      width: targetW,
      height: targetH,
      bearingX,
      bearingY,
      advance,
      pngBuf: finalPng,
    });
  }

  if (prepared.length === 0) return null;

  // Group into contiguous glyphId runs
  const runs: PreparedBitmap[][] = [];
  let currentRun: PreparedBitmap[] = [];
  for (const item of prepared) {
    if (
      currentRun.length === 0 ||
      item.glyphId === currentRun[currentRun.length - 1].glyphId + 1
    ) {
      currentRun.push(item);
    } else {
      runs.push(currentRun);
      currentRun = [item];
    }
  }
  if (currentRun.length > 0) runs.push(currentRun);

  // Build CBDT binary payload (major=3, minor=0)
  const cbdtParts: Buffer[] = [];
  const cbdtHeader = Buffer.alloc(4);
  cbdtHeader.writeUInt16BE(3, 0);
  cbdtHeader.writeUInt16BE(0, 2);
  cbdtParts.push(cbdtHeader);
  let cbdtOffset = 4;

  const runSubtables: Array<{
    firstGid: number;
    lastGid: number;
    imageDataOffset: number;
    relOffsets: number[];
  }> = [];

  for (const run of runs) {
    const imageDataOffset = cbdtOffset;
    const relOffsets: number[] = [];
    for (const item of run) {
      relOffsets.push(cbdtOffset - imageDataOffset);
      const rec = Buffer.alloc(9 + item.pngBuf.length);
      rec.writeUInt8(item.height, 0);
      rec.writeUInt8(item.width, 1);
      rec.writeInt8(item.bearingX, 2);
      rec.writeInt8(item.bearingY, 3);
      rec.writeUInt8(item.advance, 4);
      rec.writeUInt32BE(item.pngBuf.length, 5);
      item.pngBuf.copy(rec, 9);
      cbdtParts.push(rec);
      cbdtOffset += rec.length;
    }
    // Sentinel offset for last glyph length computation
    relOffsets.push(cbdtOffset - imageDataOffset);
    runSubtables.push({
      firstGid: run[0].glyphId,
      lastGid: run[run.length - 1].glyphId,
      imageDataOffset,
      relOffsets,
    });
  }

  const cbdtBuf = Buffer.concat(cbdtParts);

  // Build CBLC binary table (major=3, minor=0, 1 BitmapSize record)
  const indexSubTableArrayOffset = 8 + 48; // 56
  const arrayEntriesSize = runSubtables.length * 8;
  let subtableCursor = arrayEntriesSize;
  const subtableBuffers: Buffer[] = [];
  const arrayEntries = Buffer.alloc(arrayEntriesSize);

  runSubtables.forEach((run, idx) => {
    const entryOff = idx * 8;
    arrayEntries.writeUInt16BE(run.firstGid, entryOff);
    arrayEntries.writeUInt16BE(run.lastGid, entryOff + 2);
    arrayEntries.writeUInt32BE(subtableCursor, entryOff + 4);

    // IndexSubTable1 (Format 1, 4-byte offsets)
    const subLen = 8 + run.relOffsets.length * 4;
    const subBuf = Buffer.alloc(subLen);
    subBuf.writeUInt16BE(1, 0); // indexFormat = 1
    subBuf.writeUInt16BE(17, 2); // imageFormat = 17 (PNG small metrics)
    subBuf.writeUInt32BE(run.imageDataOffset, 4);
    run.relOffsets.forEach((rel, oi) => {
      subBuf.writeUInt32BE(rel, 8 + oi * 4);
    });
    subtableBuffers.push(subBuf);
    subtableCursor += subLen;
  });

  const indexTablesSize = subtableCursor;
  const cblcHeaderAndSize = Buffer.alloc(indexSubTableArrayOffset);
  cblcHeaderAndSize.writeUInt16BE(3, 0); // majorVersion
  cblcHeaderAndSize.writeUInt16BE(0, 2); // minorVersion
  cblcHeaderAndSize.writeUInt32BE(1, 4); // numSizes = 1

  // BitmapSize (48 bytes starting at offset 8)
  const bsOff = 8;
  cblcHeaderAndSize.writeUInt32BE(indexSubTableArrayOffset, bsOff);
  cblcHeaderAndSize.writeUInt32BE(indexTablesSize, bsOff + 4);
  cblcHeaderAndSize.writeUInt32BE(runSubtables.length, bsOff + 8);
  cblcHeaderAndSize.writeUInt32BE(0, bsOff + 12); // colorRef

  const maxW = prepared.reduce((m, p) => Math.max(m, p.width), 1);
  const horiAsc = Math.max(-128, Math.min(127, Math.round(typoAscender * scale)));
  const horiDesc = Math.max(-128, Math.min(127, Math.round(typoDescender * scale)));

  // SbitLineMetrics hori (12 bytes at bsOff + 16)
  cblcHeaderAndSize.writeInt8(horiAsc, bsOff + 16);
  cblcHeaderAndSize.writeInt8(horiDesc, bsOff + 17);
  cblcHeaderAndSize.writeUInt8(Math.min(255, maxW), bsOff + 18);
  cblcHeaderAndSize.writeInt8(1, bsOff + 19); // caretSlopeNumerator
  // remaining hori fields and vert (12 bytes) left zeroed

  cblcHeaderAndSize.writeUInt16BE(prepared[0].glyphId, bsOff + 40); // startGlyphIndex
  cblcHeaderAndSize.writeUInt16BE(prepared[prepared.length - 1].glyphId, bsOff + 42); // endGlyphIndex
  cblcHeaderAndSize.writeUInt8(ppem, bsOff + 44); // ppemX
  cblcHeaderAndSize.writeUInt8(ppem, bsOff + 45); // ppemY
  cblcHeaderAndSize.writeUInt8(32, bsOff + 46); // bitDepth
  cblcHeaderAndSize.writeInt8(1, bsOff + 47); // flags = Horizontal

  const cblcBuf = Buffer.concat([cblcHeaderAndSize, arrayEntries, ...subtableBuffers]);
  return {
    cblc: Array.from(cblcBuf),
    cbdt: Array.from(cbdtBuf),
  };
}
