import opentype from 'opentype.js';
import fonteditorCore, { createFont, woff2 } from 'fonteditor-core';
import svgpath from 'svgpath';
import type {
  BoundingBox,
  CompiledFontAsset,
  FontBuildMode,
  FontFormat,
  FontMetadata,
  FontQaReport,
  GlyphSubstitutionRule,
  RasterGlyphFrame,
} from '../src/types/font.ts';
import {
  buildCompanionPunctuationGlyphs,
  buildNiqqudAndBaseAnchors,
  computeFontEnvelopeMetrics,
} from './companionGlyphs.ts';
import {
  buildCblcCbdtTablesBytes,
  buildSvgTableBytes,
  type BitmapGlyphEntry,
} from './bitmapFontTables.ts';
import {
  buildCleanNameTableBytes,
  buildGdefTableBytes,
  buildGposKernTableBytes,
  buildKernTableBytes,
  buildMetaTableBytes,
  type ResolvedBaseAnchor,
  type ResolvedKernPair,
  type ResolvedMarkAnchor,
} from './kernTables.ts';
import {
  buildFullGsubTableBytes,
  buildOpenTypeFeatureFile,
  sanitizeOpenTypeGlyphName,
  type ResolvedGsubRule,
} from './gsubTables.ts';
import { runBinaryFontQa } from './fontQa.ts';

export interface GlyphInput {
  id?: string;
  char: string;
  unicode: number;
  name: string;
  isAlternate?: boolean;
  glyphMode?: FontBuildMode;
  fontPathD: string;
  rasterDataUrl?: string;
  rasterFrame?: RasterGlyphFrame;
  advanceWidth: number;
  leftSideBearing?: number;
  strokeWeightPx?: number;
  hasSelfIntersection?: boolean;
  selfIntersectionCount?: number;
  bbox?: BoundingBox;
}

export interface KerningPairInput {
  leftChar: string;
  rightChar: string;
  value: number;
}

let woff2ReadyPromise: Promise<void> | null = null;

async function ensureWoff2Ready(): Promise<void> {
  if (woff2.isInited()) return;
  if (!woff2ReadyPromise) {
    woff2ReadyPromise = woff2.init().then(() => undefined);
  }
  await woff2ReadyPromise;
}

function inferWeightClass(styleName: string): number {
  const s = styleName.toLowerCase();
  if (s.includes('thin')) return 100;
  if (s.includes('extralight') || s.includes('ultralight')) return 200;
  if (s.includes('light')) return 300;
  if (s.includes('medium')) return 500;
  if (s.includes('semibold') || s.includes('demibold')) return 600;
  if (s.includes('extrabold') || s.includes('ultrabold')) return 800;
  if (s.includes('bold')) return 700;
  if (s.includes('black') || s.includes('heavy')) return 900;
  return 400;
}

function sanitizeVendorId(raw?: string): string {
  const cleaned = (raw || 'GLYF')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);
  if (!cleaned || cleaned === 'UNDE' || cleaned === 'XXXX') return 'GLYF';
  return cleaned.padEnd(4, ' ');
}

function sanitizeFileSlug(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'glyphcraft-font';
}

function sanitizePostScriptName(family: string, style: string): string {
  const f = family.replace(/[^A-Za-z0-9]+/g, '') || 'GlyphCraftFont';
  const s = style.replace(/[^A-Za-z0-9]+/g, '') || 'Regular';
  return `${f}-${s}`.slice(0, 63);
}

function svgPathToOpentypePath(d: string): opentype.Path {
  const path = new opentype.Path();
  if (!d || !d.trim()) return path;

  const absPath = svgpath(d).abs().unshort().unarc().round(2).toString();
  const tokens = absPath.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return path;

  let i = 0;
  let cmd = '';
  while (i < tokens.length) {
    const token = tokens[i];
    if (/^[a-zA-Z]$/.test(token)) {
      cmd = token;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        path.close();
        continue;
      }
    }

    if (cmd === 'M') {
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      path.moveTo(x, y);
      cmd = 'L';
    } else if (cmd === 'L') {
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      path.lineTo(x, y);
    } else if (cmd === 'H') {
      const x = Number(tokens[i++]);
      const lastCmd = path.commands[path.commands.length - 1];
      const y = lastCmd && 'y' in lastCmd ? Number(lastCmd.y) : 0;
      path.lineTo(x, y);
    } else if (cmd === 'V') {
      const y = Number(tokens[i++]);
      const lastCmd = path.commands[path.commands.length - 1];
      const x = lastCmd && 'x' in lastCmd ? Number(lastCmd.x) : 0;
      path.lineTo(x, y);
    } else if (cmd === 'C') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      path.curveTo(x1, y1, x2, y2, x, y);
    } else if (cmd === 'Q') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      path.quadraticCurveTo(x1, y1, x, y);
    } else {
      i++;
    }
  }

  return path;
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function encodeUnicodeXmlAttr(unicode: number): string {
  return `&#x${unicode.toString(16).toUpperCase()};`;
}

function buildSvgFontXml(
  metadata: FontMetadata,
  glyphs: GlyphInput[],
  spaceAdvance: number,
  typoAscent: number,
  typoDescent: number
): string {
  const family = escapeXmlAttr(metadata.familyName || 'GlyphCraft Sans');
  const style = escapeXmlAttr(metadata.styleName || 'Regular');
  const unitsPerEm = metadata.unitsPerEm || 1000;

  const glyphElements = glyphs
    .filter((g) => g.unicode !== 32 && g.unicode !== 0)
    .map((g) => {
      const hasVector = Boolean(g.fontPathD && g.fontPathD.trim());
      if (!hasVector) {
        return `      <glyph unicode="${encodeUnicodeXmlAttr(g.unicode)}" glyph-name="${escapeXmlAttr(
          g.name
        )}" horiz-adv-x="${Math.max(0, Math.round(g.advanceWidth))}" />`;
      }
      const cleanD = svgpath(g.fontPathD).abs().unshort().unarc().round(2).toString();
      return `      <glyph unicode="${encodeUnicodeXmlAttr(g.unicode)}" glyph-name="${escapeXmlAttr(
        g.name
      )}" horiz-adv-x="${Math.max(0, Math.round(g.advanceWidth))}" d="${escapeXmlAttr(cleanD)}" />`;
    })
    .join('\n');

  return `<?xml version="1.0" standalone="no"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg">
  <metadata>${escapeXmlAttr(metadata.copyright || 'Generated by GlyphCraft Font Studio')}</metadata>
  <defs>
    <font id="${sanitizeFileSlug(family)}" horiz-adv-x="${Math.round(unitsPerEm * 0.6)}">
      <font-face
        font-family="${family}"
        font-weight="${inferWeightClass(style)}"
        font-style="${style.toLowerCase().includes('italic') ? 'italic' : 'normal'}"
        units-per-em="${unitsPerEm}"
        ascent="${typoAscent}"
        descent="${typoDescent}"
        alphabetic="0"
      />
      <missing-glyph horiz-adv-x="500" d="M80 0 L80 700 L420 700 L420 0 Z M130 50 L370 50 L370 650 L130 650 Z" />
      <glyph unicode=" " glyph-name="space" horiz-adv-x="${Math.round(spaceAdvance)}" />
      <glyph unicode="&#x00A0;" glyph-name="nbsp" horiz-adv-x="${Math.round(spaceAdvance)}" />
      <glyph unicode="&#x200F;" glyph-name="uni200F" horiz-adv-x="0" />
${glyphElements}
    </font>
  </defs>
</svg>`;
}

function toNodeBuffer(data: ArrayBuffer | Buffer | Uint8Array | string): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(data);
}

/**
 * Ensures OTF 'cmap' includes both (0,3) Unicode BMP and (3,1) Windows Unicode BMP encoding records.
 */
function ensureCmapUnicodeAndWindows(cmapBuf: Buffer): Buffer {
  if (cmapBuf.length < 12) return cmapBuf;
  const view = new DataView(cmapBuf.buffer, cmapBuf.byteOffset, cmapBuf.byteLength);
  const version = view.getUint16(0);
  const numTables = view.getUint16(2);

  const records: Array<{ platformId: number; encodingId: number; offset: number }> = [];
  for (let i = 0; i < numTables; i++) {
    const r = 4 + i * 8;
    records.push({
      platformId: view.getUint16(r),
      encodingId: view.getUint16(r + 2),
      offset: view.getUint32(r + 4),
    });
  }

  const has03 = records.some((r) => r.platformId === 0 && r.encodingId === 3);
  const win31 = records.find((r) => r.platformId === 3 && r.encodingId === 1);
  if (has03 || !win31) return cmapBuf;

  const newRecords = [
    ...records.map((r) => ({ ...r, offset: r.offset + 8 })),
    { platformId: 0, encodingId: 3, offset: win31.offset + 8 },
  ].sort((a, b) =>
    a.platformId !== b.platformId ? a.platformId - b.platformId : a.encodingId - b.encodingId
  );

  const subtableData = cmapBuf.subarray(4 + numTables * 8);
  const out = Buffer.alloc(4 + newRecords.length * 8 + subtableData.length);
  out.writeUInt16BE(version, 0);
  out.writeUInt16BE(newRecords.length, 2);

  newRecords.forEach((rec, idx) => {
    const pos = 4 + idx * 8;
    out.writeUInt16BE(rec.platformId, pos);
    out.writeUInt16BE(rec.encodingId, pos + 2);
    out.writeUInt32BE(rec.offset, pos + 4);
  });
  subtableData.copy(out, 4 + newRecords.length * 8);
  return out;
}

/**
 * Patches & injects binary SFNT tables on an OTF/TTF buffer and recomputes directory + head checksum.
 */
function patchAndInjectSfntTables(
  sfntBuffer: Buffer,
  options: {
    extraTables: Array<{ tag: string; bytes: number[] }>;
    removeTags?: string[];
    patchOtfMetrics?: {
      weightClass: number;
      widthClass: number;
      panoseWeight: number;
      vendorId: string;
      unicodeRange1: number;
      unicodeRange2: number;
      unicodeRange3: number;
      unicodeRange4: number;
      codePageRange1: number;
      codePageRange2: number;
      typoAscender: number;
      typoDescender: number;
      typoLineGap: number;
      winAscent: number;
      winDescent: number;
      capHeight: number;
      xHeight: number;
      xMin: number;
      yMin: number;
      xMax: number;
      yMax: number;
      isBold: boolean;
      isItalic: boolean;
      maxContext: number;
    };
    ensureCmap03?: boolean;
  }
): Buffer {
  const view = new DataView(sfntBuffer.buffer, sfntBuffer.byteOffset, sfntBuffer.byteLength);
  const sfntVersion = view.getUint32(0);
  const numTables = view.getUint16(4);

  const tableMap = new Map<string, Buffer>();
  for (let i = 0; i < numTables; i++) {
    const recOff = 12 + i * 16;
    const tag = sfntBuffer.toString('ascii', recOff, recOff + 4);
    const offset = view.getUint32(recOff + 8);
    const length = view.getUint32(recOff + 12);
    tableMap.set(tag, Buffer.from(sfntBuffer.subarray(offset, offset + length)));
  }

  if (options.removeTags) {
    for (const tag of options.removeTags) {
      tableMap.delete(tag);
    }
  }

  for (const extra of options.extraTables) {
    tableMap.set(extra.tag, Buffer.from(extra.bytes));
  }

  if (options.ensureCmap03) {
    const cmapBuf = tableMap.get('cmap');
    if (cmapBuf) {
      tableMap.set('cmap', ensureCmapUnicodeAndWindows(cmapBuf));
    }
  }

  if (options.patchOtfMetrics) {
    const m = options.patchOtfMetrics;
    const os2 = tableMap.get('OS/2');
    if (os2 && os2.length >= 90) {
      os2.writeUInt16BE(m.weightClass, 4);
      os2.writeUInt16BE(m.widthClass, 6);
      // PANOSE: [Family=2 (Latin Text), Serif=0, Weight, Proportion=3 (Modern), 0..]
      const panose = [2, 0, m.panoseWeight, 3, 0, 0, 0, 0, 0, 0];
      for (let pi = 0; pi < 10; pi++) {
        os2.writeUInt8(panose[pi], 32 + pi);
      }
      os2.writeUInt32BE(m.unicodeRange1 >>> 0, 42);
      os2.writeUInt32BE(m.unicodeRange2 >>> 0, 46);
      os2.writeUInt32BE(m.unicodeRange3 >>> 0, 50);
      os2.writeUInt32BE(m.unicodeRange4 >>> 0, 54);
      os2.write(m.vendorId.slice(0, 4).padEnd(4, ' '), 58, 4, 'ascii');
      let fsSelection = 1 << 7; // USE_TYPO_METRICS
      if (m.isItalic) fsSelection |= 1 << 0;
      if (m.isBold) fsSelection |= 1 << 5;
      if (!m.isBold && !m.isItalic) fsSelection |= 1 << 6; // REGULAR
      os2.writeUInt16BE(fsSelection, 62);
      os2.writeInt16BE(m.typoAscender, 68);
      os2.writeInt16BE(m.typoDescender, 70);
      os2.writeInt16BE(m.typoLineGap, 72);
      os2.writeUInt16BE(Math.max(0, m.winAscent), 74);
      os2.writeUInt16BE(Math.max(0, m.winDescent), 76);
      os2.writeUInt32BE(m.codePageRange1 >>> 0, 78);
      os2.writeUInt32BE(m.codePageRange2 >>> 0, 82);
      os2.writeInt16BE(m.xHeight, 86);
      os2.writeInt16BE(m.capHeight, 88);
      if (os2.length >= 96) {
        os2.writeUInt16BE(0, 90); // usDefaultChar
        os2.writeUInt16BE(32, 92); // usBreakChar
        os2.writeUInt16BE(m.maxContext, 94); // usMaxContext
      }
    }

    const hhea = tableMap.get('hhea');
    if (hhea && hhea.length >= 10) {
      hhea.writeInt16BE(m.typoAscender, 4);
      hhea.writeInt16BE(m.typoDescender, 6);
      hhea.writeInt16BE(m.typoLineGap, 8);
    }

    const head = tableMap.get('head');
    if (head && head.length >= 44) {
      head.writeInt16BE(m.xMin, 36);
      head.writeInt16BE(m.yMin, 38);
      head.writeInt16BE(m.xMax, 40);
      head.writeInt16BE(m.yMax, 42);
    }
  }

  const tags = Array.from(tableMap.keys()).sort();
  const newNumTables = tags.length;

  const headBuf = tableMap.get('head');
  if (headBuf && headBuf.length >= 12) {
    headBuf.writeUInt32BE(0, 8);
  }

  const headerSize = 12 + newNumTables * 16;
  let dataOffset = headerSize;
  const records: Array<{
    tag: string;
    checksum: number;
    offset: number;
    length: number;
    data: Buffer;
    paddedLen: number;
  }> = [];

  const calcChecksum = (buf: Buffer): number => {
    let sum = 0;
    const len = buf.length;
    for (let i = 0; i < len; i += 4) {
      const b0 = buf[i] ?? 0;
      const b1 = buf[i + 1] ?? 0;
      const b2 = buf[i + 2] ?? 0;
      const b3 = buf[i + 3] ?? 0;
      const word = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
      sum = (sum + word) >>> 0;
    }
    return sum;
  };

  for (const tag of tags) {
    const data = tableMap.get(tag)!;
    const paddedLen = (data.length + 3) & ~3;
    records.push({
      tag,
      checksum: calcChecksum(data),
      offset: dataOffset,
      length: data.length,
      data,
      paddedLen,
    });
    dataOffset += paddedLen;
  }

  const out = Buffer.alloc(dataOffset);
  out.writeUInt32BE(sfntVersion, 0);
  out.writeUInt16BE(newNumTables, 4);
  const maxPow2 = Math.pow(2, Math.floor(Math.log2(newNumTables)));
  const searchRange = maxPow2 * 16;
  const entrySelector = Math.floor(Math.log2(maxPow2));
  const rangeShift = newNumTables * 16 - searchRange;
  out.writeUInt16BE(searchRange, 6);
  out.writeUInt16BE(entrySelector, 8);
  out.writeUInt16BE(rangeShift, 10);

  let recPos = 12;
  for (const r of records) {
    out.write(r.tag, recPos, 4, 'ascii');
    out.writeUInt32BE(r.checksum, recPos + 4);
    out.writeUInt32BE(r.offset, recPos + 8);
    out.writeUInt32BE(r.length, recPos + 12);
    recPos += 16;
    r.data.copy(out, r.offset);
  }

  const headRec = records.find((r) => r.tag === 'head');
  if (headRec) {
    const wholeSum = calcChecksum(out);
    const adj = (0xb1b0afba - wholeSum) >>> 0;
    out.writeUInt32BE(adj, headRec.offset + 8);
  }

  return out;
}

export async function compileAllFontFormats(
  metadata: FontMetadata,
  rawGlyphs: GlyphInput[],
  kerningPairs: KerningPairInput[] = [],
  gsubRules: GlyphSubstitutionRule[] = []
): Promise<{
  familyName: string;
  styleName: string;
  glyphCount: number;
  kernPairCount: number;
  gsubRuleCount: number;
  featureCode: string;
  assets: Record<FontFormat, CompiledFontAsset>;
  cssSnippet: string;
  qaReport: FontQaReport;
}> {
  const familyName = metadata.familyName.trim() || 'GlyphCraft Sans';
  const styleName = metadata.styleName.trim() || 'Regular';
  const unitsPerEm = metadata.unitsPerEm || 1000;
  const baseAscender = metadata.ascender || 800;
  const baseDescender = metadata.descender || -200;
  const vendorId = sanitizeVendorId(metadata.vendorId);
  const copyrightText =
    (metadata.copyright || '').trim() ||
    `Copyright (c) ${new Date().getFullYear()} ${metadata.designer || familyName}. All rights reserved.`;
  const licenseText = (metadata.license || '').trim() || 'SIL Open Font License 1.1 (OFL-1.1)';
  const licenseUrl = (metadata.licenseUrl || '').trim() || 'https://scripts.sil.org/OFL';
  const designerText = (metadata.designer || '').trim() || 'GlyphCraft Studio';
  const versionText = (metadata.version || '').trim() || '1.000';
  const weightClass = inferWeightClass(styleName);
  const isBold = weightClass >= 700 || styleName.toLowerCase().includes('bold');
  const isItalic = styleName.toLowerCase().includes('italic');
  const slug = sanitizeFileSlug(familyName);
  const psName = sanitizePostScriptName(familyName, styleName);

  const activeGsubRules = Array.isArray(gsubRules)
    ? gsubRules.filter((r) => r && r.enabled && typeof r.sequence === 'string' && r.sequence.length > 0 && r.targetGlyphId)
    : [];
  const referencedTargetIds = new Set(activeGsubRules.map((r) => r.targetGlyphId));

  const seenUnicodes = new Set<number>();
  const usedGlyphNames = new Set<string>(['.notdef', 'space', 'nbsp', 'uni200F']);
  const compiledUnicodeByGlyphId = new Map<string, number>();
  const glyphNameById = new Map<string, string>();
  const charNameByUnicode = new Map<number, string>();
  let nextPuaCode = 0xe000;

  const allocUniqueName = (raw: string, fallback: string): string => {
    const base = sanitizeOpenTypeGlyphName(raw, fallback);
    if (!usedGlyphNames.has(base)) {
      usedGlyphNames.add(base);
      return base;
    }
    let idx = 1;
    while (usedGlyphNames.has(`${base}.${idx}`)) idx++;
    const unique = `${base}.${idx}`;
    usedGlyphNames.add(unique);
    return unique;
  };

  const userGlyphs: GlyphInput[] = [];
  // First pass: regular (non-alternate) glyphs keep their real Unicode mappings
  for (const g of rawGlyphs) {
    if (g.isAlternate) continue;
    const hasVector = Boolean(g.fontPathD && g.fontPathD.trim());
    const hasRaster = Boolean(g.rasterDataUrl && g.rasterFrame);
    if (!hasVector && !hasRaster) continue;
    if (seenUnicodes.has(g.unicode)) {
      // If a duplicate glyph is explicitly targeted by a GSUB rule, promote it to a PUA alternate slot
      if (g.id && referencedTargetIds.has(g.id)) {
        while (seenUnicodes.has(nextPuaCode) && nextPuaCode <= 0xf8ff) nextPuaCode++;
        const pua = nextPuaCode++;
        seenUnicodes.add(pua);
        const safeName = allocUniqueName(
          g.name && !g.name.startsWith('uni') ? g.name : `${g.name || 'glyph'}.alt`,
          `alt_${pua.toString(16).toUpperCase()}`
        );
        compiledUnicodeByGlyphId.set(g.id, pua);
        glyphNameById.set(g.id, safeName);
        userGlyphs.push({ ...g, unicode: pua, name: safeName, isAlternate: true });
      }
      continue;
    }
    seenUnicodes.add(g.unicode);
    const safeName = allocUniqueName(
      g.name || `uni${g.unicode.toString(16).toUpperCase().padStart(4, '0')}`,
      `uni${g.unicode.toString(16).toUpperCase().padStart(4, '0')}`
    );
    if (g.id) {
      compiledUnicodeByGlyphId.set(g.id, g.unicode);
      glyphNameById.set(g.id, safeName);
    }
    charNameByUnicode.set(g.unicode, safeName);
    userGlyphs.push({ ...g, name: safeName });
  }

  // Second pass: explicit alternate/swash/ligature glyphs always get unique PUA codepoints
  for (const g of rawGlyphs) {
    if (!g.isAlternate) continue;
    const hasVector = Boolean(g.fontPathD && g.fontPathD.trim());
    const hasRaster = Boolean(g.rasterDataUrl && g.rasterFrame);
    if (!hasVector && !hasRaster) continue;
    while (seenUnicodes.has(nextPuaCode) && nextPuaCode <= 0xf8ff) nextPuaCode++;
    const pua = nextPuaCode++;
    seenUnicodes.add(pua);
    const safeName = allocUniqueName(
      g.name || `alt_${pua.toString(16).toUpperCase()}`,
      `alt_${pua.toString(16).toUpperCase()}`
    );
    if (g.id) {
      compiledUnicodeByGlyphId.set(g.id, pua);
      glyphNameById.set(g.id, safeName);
    }
    userGlyphs.push({ ...g, unicode: pua, name: safeName, isAlternate: true });
  }

  if (userGlyphs.length === 0) {
    throw new Error('לא נמצאו גליפים תקינים (וקטור או תמונה) לקומפילציה');
  }

  const initialEnv = computeFontEnvelopeMetrics(userGlyphs);
  const spaceAdvance = Math.max(
    220,
    Math.min(450, Math.round(initialEnv.medianAdvance * 0.48))
  );

  // Build companion punctuation (.,:;!?- ׳ ״ ־) & optional Niqqud + MarkToBase anchors
  const companionGlyphs =
    metadata.includeAutoPunctuation !== false
      ? buildCompanionPunctuationGlyphs(
          seenUnicodes,
          initialEnv.capHeight,
          initialEnv.strokeWidthUpm
        )
      : [];
  for (const cg of companionGlyphs) {
    seenUnicodes.add(cg.unicode);
    charNameByUnicode.set(cg.unicode, cg.name);
  }

  // Ensure '+' (U+002B) trigger glyph exists when any active GSUB rule uses '+'
  const extraTriggerGlyphs: GlyphInput[] = [];
  const rulesUsePlus = activeGsubRules.some((r) => r.sequence.includes('+'));
  if (rulesUsePlus && !seenUnicodes.has(0x002b)) {
    const stroke = Math.max(36, Math.min(84, Math.round(initialEnv.strokeWidthUpm * 0.85)));
    const half = Math.round(Math.min(180, Math.max(120, initialEnv.capHeight * 0.24)));
    const cx = half + 65;
    const cy = Math.round(initialEnv.capHeight * 0.42);
    const t = Math.round(stroke / 2);
    const plusPath = [
      `M ${cx - t} ${cy - half} L ${cx + t} ${cy - half} L ${cx + t} ${cy - t} L ${cx + half} ${cy - t}`,
      `L ${cx + half} ${cy + t} L ${cx + t} ${cy + t} L ${cx + t} ${cy + half} L ${cx - t} ${cy + half}`,
      `L ${cx - t} ${cy + t} L ${cx - half} ${cy + t} L ${cx - half} ${cy - t} L ${cx - t} ${cy - t} Z`,
    ].join(' ');
    seenUnicodes.add(0x002b);
    charNameByUnicode.set(0x002b, 'plus');
    usedGlyphNames.add('plus');
    extraTriggerGlyphs.push({
      char: '+',
      unicode: 0x002b,
      name: 'plus',
      glyphMode: 'vector',
      fontPathD: plusPath,
      advanceWidth: cx * 2,
      leftSideBearing: 65,
    });
  }

  const niqqudBundle = metadata.includeNiqqudGpos
    ? buildNiqqudAndBaseAnchors(
        userGlyphs.filter((g) => !g.isAlternate),
        initialEnv.capHeight,
        initialEnv.strokeWidthUpm
      )
    : null;
  for (const mg of niqqudBundle?.markGlyphs ?? []) {
    charNameByUnicode.set(mg.unicode, mg.name);
  }

  const allGlyphs: GlyphInput[] = [
    ...userGlyphs,
    ...companionGlyphs,
    ...extraTriggerGlyphs,
    ...(niqqudBundle?.markGlyphs ?? []),
  ];

  // Resolve GSUB rules against a given Unicode->GlyphID table (OTF and TTF assign distinct GIDs)
  const resolveGsubRules = (gidByUnicode: Map<number, number>): ResolvedGsubRule[] => {
    const out: ResolvedGsubRule[] = [];
    for (const r of activeGsubRules) {
      const targetUnicode = compiledUnicodeByGlyphId.get(r.targetGlyphId);
      if (targetUnicode === undefined) continue;
      const targetGid = gidByUnicode.get(targetUnicode);
      if (targetGid === undefined) continue;
      const chars = Array.from(r.sequence);
      const inputGids: number[] = [];
      const inputNames: string[] = [];
      let allFound = true;
      for (const ch of chars) {
        const cp = ch.codePointAt(0);
        if (cp === undefined) {
          allFound = false;
          break;
        }
        const gid = gidByUnicode.get(cp);
        if (gid === undefined) {
          allFound = false;
          break;
        }
        inputGids.push(gid);
        inputNames.push(charNameByUnicode.get(cp) ?? `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`);
      }
      if (!allFound || inputGids.length === 0) continue;
      out.push({
        id: r.id,
        feature: r.feature,
        sequence: r.sequence,
        inputGids,
        targetGid,
        inputNames,
        targetName: glyphNameById.get(r.targetGlyphId) ?? 'alt.glyph',
        note: r.note,
      });
    }
    return out;
  };

  const featureCode = buildOpenTypeFeatureFile(
    activeGsubRules,
    glyphNameById,
    charNameByUnicode,
    familyName
  );

  // Script & code-page classification based strictly on actual compiled glyph coverage
  const allUnicodes = new Set<number>([32, 0x00a0, 0x200f, ...allGlyphs.map((g) => g.unicode)]);
  const hasHebrew = Array.from(allUnicodes).some((u) => u >= 0x0590 && u <= 0x05ff);
  const hasLatinLetters = Array.from(allUnicodes).some(
    (u) => (u >= 0x0041 && u <= 0x005a) || (u >= 0x0061 && u <= 0x007a)
  );
  const hasWesternLatinSup = Array.from(allUnicodes).some((u) => u >= 0x00c0 && u <= 0x00ff);
  const hasBasicLatin = Array.from(allUnicodes).some((u) => u >= 0x0020 && u <= 0x007e);
  const hasGeneralPunct = Array.from(allUnicodes).some((u) => u >= 0x2000 && u <= 0x206f);

  const unicodeRange1 =
    ((hasBasicLatin ? 1 << 0 : 0) |
      (hasWesternLatinSup ? 1 << 1 : 0) |
      (hasHebrew ? 1 << 11 : 0) |
      (hasGeneralPunct ? 1 << 31 : 0)) >>>
    0;
  // Critical for Word/Windows GDI: set Bit 5 (CP1255 Hebrew) when Hebrew exists, and ONLY set
  // Bit 0 (CP1252 Latin 1) when real Latin alphabetic glyphs (A-Z/a-z) exist; otherwise Windows GDI
  // registers the font strictly as HEBREW_CHARSET (177) so Word selects it automatically for Hebrew.
  const codePageRange1 =
    ((hasHebrew ? 1 << 5 : 0) | (hasLatinLetters || hasWesternLatinSup || !hasHebrew ? 1 << 0 : 0)) >>>
    0;

  const panoseWeight = Math.max(2, Math.min(10, Math.round(weightClass / 100) + 1));

  // Compute REAL bounding envelope across all glyphs so OS/2, WinAscent/Descent, hhea & head match cleanly
  const envelope = computeFontEnvelopeMetrics(allGlyphs);
  const winAscent = Math.max(baseAscender, Math.ceil(envelope.yMax), 750);
  const winDescent = Math.max(
    Math.abs(baseDescender),
    Math.ceil(Math.abs(Math.min(0, envelope.yMin))),
    180
  );
  const typoAscender = winAscent;
  const typoDescender = -winDescent;
  const typoLineGap = Math.round(unitsPerEm * 0.09);

  const metaTableBytes = buildMetaTableBytes({ hasHebrew, hasLatinLetters });
  const cleanNameBytes = buildCleanNameTableBytes({
    copyright: copyrightText,
    familyName,
    styleName,
    uniqueId: `${vendorId}:${familyName} ${styleName}`,
    fullName: `${familyName} ${styleName}`,
    version: `Version ${versionText}`,
    postScriptName: psName,
    manufacturer: designerText,
    designer: designerText,
    license: licenseText,
    licenseUrl,
  });

  // 1. Compile OTF (OpenType CFF cubic Bezier) via opentype.js
  const notdefPath = new opentype.Path();
  notdefPath.moveTo(80, 0);
  notdefPath.lineTo(80, 700);
  notdefPath.lineTo(420, 700);
  notdefPath.lineTo(420, 0);
  notdefPath.close();
  notdefPath.moveTo(130, 50);
  notdefPath.lineTo(370, 50);
  notdefPath.lineTo(370, 650);
  notdefPath.lineTo(130, 650);
  notdefPath.close();

  const spacePath = new opentype.Path();

  const otGlyphs: opentype.Glyph[] = [
    new opentype.Glyph({
      name: '.notdef',
      unicode: 0,
      advanceWidth: 500,
      path: notdefPath,
    }),
    new opentype.Glyph({
      name: 'space',
      unicode: 32,
      advanceWidth: spaceAdvance,
      path: spacePath,
    }),
  ];

  const otIndexByUnicode = new Map<number, number>();
  otIndexByUnicode.set(32, 1);

  if (!seenUnicodes.has(0x00a0)) {
    otIndexByUnicode.set(0x00a0, otGlyphs.length);
    otGlyphs.push(
      new opentype.Glyph({
        name: 'nbsp',
        unicode: 0x00a0,
        advanceWidth: spaceAdvance,
        path: new opentype.Path(),
      })
    );
  }
  if (!seenUnicodes.has(0x200f)) {
    otIndexByUnicode.set(0x200f, otGlyphs.length);
    otGlyphs.push(
      new opentype.Glyph({
        name: 'uni200F',
        unicode: 0x200f,
        advanceWidth: 0,
        path: new opentype.Path(),
      })
    );
  }

  const otBaseGids = new Set<number>();
  const otMarkGids = new Set<number>();
  const otHebrewAllGids: number[] = [];

  const otBitmapEntries: BitmapGlyphEntry[] = [];
  const rasterGlyphByUnicode = new Map<number, GlyphInput>();

  for (const g of allGlyphs) {
    if (g.unicode === 32 || g.unicode === 0) continue;
    const isMark =
      (g.unicode >= 0x0591 && g.unicode <= 0x05bd) ||
      g.unicode === 0x05bf ||
      g.unicode === 0x05c1 ||
      g.unicode === 0x05c2 ||
      g.unicode === 0x05c4 ||
      g.unicode === 0x05c5 ||
      g.unicode === 0x05c7;
    const isRtlControl = g.unicode === 0x200e || g.unicode === 0x200f;
    const otPath = svgPathToOpentypePath(g.fontPathD);
    const otBbox = otPath.getBoundingBox();
    const otLsb = Number.isFinite(otBbox.x1)
      ? Math.round(otBbox.x1)
      : Math.round(g.leftSideBearing ?? 0);
    const advWidth = isMark || isRtlControl ? 0 : Math.max(40, Math.round(g.advanceWidth));
    const gid = otGlyphs.length;
    otIndexByUnicode.set(g.unicode, gid);
    if (g.rasterDataUrl && g.rasterFrame) {
      rasterGlyphByUnicode.set(g.unicode, g);
      otBitmapEntries.push({
        glyphId: gid,
        advanceWidth: advWidth,
        rasterDataUrl: g.rasterDataUrl,
        rasterFrame: g.rasterFrame,
      });
    }
    if (g.unicode >= 0x0590 && g.unicode <= 0x05ff) {
      otHebrewAllGids.push(gid);
    }
    if (isMark) {
      otMarkGids.add(gid);
    } else if (g.unicode >= 0x05d0 && g.unicode <= 0x05ea) {
      otBaseGids.add(gid);
    }
    otGlyphs.push(
      new opentype.Glyph({
        name: g.name || `uni${g.unicode.toString(16).toUpperCase().padStart(4, '0')}`,
        unicode: g.unicode,
        advanceWidth: advWidth,
        leftSideBearing: isMark || isRtlControl ? 0 : otLsb,
        path: otPath,
      })
    );
  }

  const otFont = new opentype.Font({
    familyName,
    styleName,
    unitsPerEm,
    ascender: typoAscender,
    descender: typoDescender,
    designer: designerText,
    manufacturer: designerText,
    copyright: copyrightText,
    license: licenseText,
    licenseURL: licenseUrl,
    version: `Version ${versionText}`,
    glyphs: otGlyphs,
  });

  // Override PostScript name strictly to ASCII
  if (otFont.names.postScriptName) {
    otFont.names.postScriptName = { en: psName };
  }

  const otResolvedPairs: ResolvedKernPair[] = [];
  for (const kp of kerningPairs) {
    if (!kp.value || !kp.leftChar || !kp.rightChar) continue;
    const lCode = kp.leftChar.codePointAt(0);
    const rCode = kp.rightChar.codePointAt(0);
    if (lCode === undefined || rCode === undefined) continue;
    const lid = otIndexByUnicode.get(lCode);
    const rid = otIndexByUnicode.get(rCode);
    if (lid !== undefined && rid !== undefined) {
      otResolvedPairs.push({ leftId: lid, rightId: rid, value: Math.round(kp.value) });
    }
  }

  const otMarkData = niqqudBundle
    ? {
        bases: niqqudBundle.baseAnchors
          .map((b): ResolvedBaseAnchor | null => {
            const gid = otIndexByUnicode.get(b.unicode);
            return gid !== undefined
              ? { glyphId: gid, centerX: b.centerX, topY: b.topY, bottomY: b.bottomY, midY: b.midY }
              : null;
          })
          .filter((x): x is ResolvedBaseAnchor => x !== null),
        marks: niqqudBundle.markAttachments
          .map((m): ResolvedMarkAnchor | null => {
            const gid = otIndexByUnicode.get(m.unicode);
            return gid !== undefined
              ? {
                  glyphId: gid,
                  anchorClass: m.anchorClass,
                  markX: m.markX,
                  markY: m.markY,
                }
              : null;
          })
          .filter((x): x is ResolvedMarkAnchor => x !== null),
      }
    : undefined;

  const extraOtTables: Array<{ tag: string; bytes: number[] }> = [];
  const otLegacyKernPairs =
    metadata.direction === 'rtl'
      ? otResolvedPairs.map((p) => ({ leftId: p.rightId, rightId: p.leftId, value: p.value }))
      : otResolvedPairs;
  const otKernBytes = buildKernTableBytes(otLegacyKernPairs);
  const otGposBytes = buildGposKernTableBytes(otResolvedPairs, otMarkData, {
    fallbackGlyphIds: otHebrewAllGids,
    includeLatinScript: hasLatinLetters,
  });
  const otResolvedGsubRules = resolveGsubRules(otIndexByUnicode);
  const otGsubBundle = buildFullGsubTableBytes({
    hebrewGlyphIds: otHebrewAllGids,
    includeLatinScript: hasLatinLetters,
    resolvedRules: otResolvedGsubRules,
  });
  const otGsubBytes = otGsubBundle.bytes;
  const otGdefBytes =
    otMarkData && otMarkGids.size > 0
      ? buildGdefTableBytes(otGlyphs.length, otBaseGids, otMarkGids)
      : null;

  const otSvgBytes = otBitmapEntries.length > 0 ? buildSvgTableBytes(otBitmapEntries) : null;
  if (otKernBytes) extraOtTables.push({ tag: 'kern', bytes: otKernBytes });
  if (otGposBytes) extraOtTables.push({ tag: 'GPOS', bytes: otGposBytes });
  extraOtTables.push({ tag: 'GSUB', bytes: otGsubBytes });
  if (otGdefBytes) extraOtTables.push({ tag: 'GDEF', bytes: otGdefBytes });
  if (otSvgBytes) extraOtTables.push({ tag: 'SVG ', bytes: otSvgBytes });
  extraOtTables.push({ tag: 'meta', bytes: metaTableBytes });
  extraOtTables.push({ tag: 'name', bytes: cleanNameBytes });

  const sharedMetricPatch = {
    weightClass,
    widthClass: 5,
    panoseWeight,
    vendorId,
    unicodeRange1,
    unicodeRange2: 0,
    unicodeRange3: 0,
    unicodeRange4: 0,
    codePageRange1,
    codePageRange2: 0,
    typoAscender,
    typoDescender,
    typoLineGap,
    winAscent,
    winDescent,
    capHeight: envelope.capHeight,
    xHeight: Math.round(envelope.capHeight * 0.72),
    xMin: Math.min(0, envelope.xMin),
    yMin: Math.min(0, envelope.yMin),
    xMax: envelope.xMax,
    yMax: envelope.yMax,
    isBold,
    isItalic,
    maxContext: Math.max(otResolvedPairs.length > 0 ? 2 : 1, otGsubBundle.maxSequenceLen),
  };

  const otfBuffer = patchAndInjectSfntTables(toNodeBuffer(otFont.toArrayBuffer()), {
    extraTables: extraOtTables,
    removeTags: ['ltag'],
    ensureCmap03: true,
    patchOtfMetrics: sharedMetricPatch,
  });

  // 2. Compile TTF, WOFF, WOFF2, EOT, SVG via fonteditor-core
  await ensureWoff2Ready();

  const svgXml = buildSvgFontXml(
    { ...metadata, familyName, styleName, unitsPerEm, ascender: typoAscender, descender: typoDescender },
    allGlyphs,
    spaceAdvance,
    typoAscender,
    typoDescender
  );

  const feFont = createFont(svgXml, {
    type: 'svg',
    combinePath: false,
  });

  const helper = feFont.getHelper();
  helper.setName({
    copyright: copyrightText,
    fontFamily: familyName,
    fontSubFamily: styleName,
    uniqueSubFamily: `${vendorId}:${familyName} ${styleName}`,
    version: `Version ${versionText}`,
    fullName: `${familyName} ${styleName}`,
    postScriptName: psName,
    manufacturer: designerText,
    designer: designerText,
    license: licenseText,
    licenseURL: licenseUrl,
  });
  helper.setHhea({
    ascent: typoAscender,
    descent: typoDescender,
    lineGap: typoLineGap,
  });
  helper.setOS2({
    usWeightClass: weightClass,
    usWidthClass: 5,
    achVendID: vendorId,
    ulUnicodeRange1: unicodeRange1,
    ulUnicodeRange2: 0,
    ulUnicodeRange3: 0,
    ulUnicodeRange4: 0,
    ulCodePageRange1: codePageRange1,
    ulCodePageRange2: 0,
    fsSelection:
      ((1 << 7) | (isItalic ? 1 << 0 : 0) | (isBold ? 1 << 5 : 0) | (!isBold && !isItalic ? 1 << 6 : 0)) >>> 0,
    sTypoAscender: typoAscender,
    sTypoDescender: typoDescender,
    sTypoLineGap: typoLineGap,
    usWinAscent: winAscent,
    usWinDescent: winDescent,
    sCapHeight: envelope.capHeight,
    sxHeight: Math.round(envelope.capHeight * 0.72),
  });

  feFont.sort();

  const ttfObj = feFont.get() as unknown as {
    glyf: Array<{ unicode?: number[]; advanceWidth?: number }>;
    head: { xMin: number; yMin: number; xMax: number; yMax: number };
    kern?: number[];
    GPOS?: number[];
    GSUB?: number[];
    GDEF?: number[];
  };
  ttfObj.head.xMin = Math.min(0, envelope.xMin);
  ttfObj.head.yMin = Math.min(0, envelope.yMin);
  ttfObj.head.xMax = envelope.xMax;
  ttfObj.head.yMax = envelope.yMax;

  const feIndexByUnicode = new Map<number, number>();
  const feBaseGids = new Set<number>();
  const feMarkGids = new Set<number>();
  const feHebrewAllGids: number[] = [];
  const feBitmapEntries: BitmapGlyphEntry[] = [];

  ttfObj.glyf.forEach((g, idx) => {
    if (Array.isArray(g.unicode)) {
      for (const u of g.unicode) {
        feIndexByUnicode.set(u, idx);
        const srcRaster = rasterGlyphByUnicode.get(u);
        if (srcRaster && srcRaster.rasterDataUrl && srcRaster.rasterFrame) {
          feBitmapEntries.push({
            glyphId: idx,
            advanceWidth: Math.max(40, Math.round(srcRaster.advanceWidth)),
            rasterDataUrl: srcRaster.rasterDataUrl,
            rasterFrame: srcRaster.rasterFrame,
          });
        }
        if (u >= 0x0590 && u <= 0x05ff) {
          feHebrewAllGids.push(idx);
        }
        if ((u >= 0x05b0 && u <= 0x05c7) || u === 0x200e || u === 0x200f) {
          g.advanceWidth = 0;
          if (u >= 0x05b0 && u <= 0x05c7) feMarkGids.add(idx);
        } else if (u >= 0x05d0 && u <= 0x05ea) {
          feBaseGids.add(idx);
        }
      }
    }
  });

  const feResolvedPairs: ResolvedKernPair[] = [];
  for (const kp of kerningPairs) {
    if (!kp.value || !kp.leftChar || !kp.rightChar) continue;
    const lCode = kp.leftChar.codePointAt(0);
    const rCode = kp.rightChar.codePointAt(0);
    if (lCode === undefined || rCode === undefined) continue;
    const lid = feIndexByUnicode.get(lCode);
    const rid = feIndexByUnicode.get(rCode);
    if (lid !== undefined && rid !== undefined) {
      feResolvedPairs.push({ leftId: lid, rightId: rid, value: Math.round(kp.value) });
    }
  }

  const feMarkData = niqqudBundle
    ? {
        bases: niqqudBundle.baseAnchors
          .map((b): ResolvedBaseAnchor | null => {
            const gid = feIndexByUnicode.get(b.unicode);
            return gid !== undefined
              ? { glyphId: gid, centerX: b.centerX, topY: b.topY, bottomY: b.bottomY, midY: b.midY }
              : null;
          })
          .filter((x): x is ResolvedBaseAnchor => x !== null),
        marks: niqqudBundle.markAttachments
          .map((m): ResolvedMarkAnchor | null => {
            const gid = feIndexByUnicode.get(m.unicode);
            return gid !== undefined
              ? {
                  glyphId: gid,
                  anchorClass: m.anchorClass,
                  markX: m.markX,
                  markY: m.markY,
                }
              : null;
          })
          .filter((x): x is ResolvedMarkAnchor => x !== null),
      }
    : undefined;

  let hasKerning = false;
  if (feResolvedPairs.length > 0) {
    const feLegacyKernPairs =
      metadata.direction === 'rtl'
        ? feResolvedPairs.map((p) => ({ leftId: p.rightId, rightId: p.leftId, value: p.value }))
        : feResolvedPairs;
    const kernBytes = buildKernTableBytes(feLegacyKernPairs);
    if (kernBytes) {
      ttfObj.kern = kernBytes;
      hasKerning = true;
    }
  }
  const feGposBytes = buildGposKernTableBytes(feResolvedPairs, feMarkData, {
    fallbackGlyphIds: feHebrewAllGids,
    includeLatinScript: hasLatinLetters,
  });
  const feResolvedGsubRules = resolveGsubRules(feIndexByUnicode);
  const feGsubBundle = buildFullGsubTableBytes({
    hebrewGlyphIds: feHebrewAllGids,
    includeLatinScript: hasLatinLetters,
    resolvedRules: feResolvedGsubRules,
  });
  const feGsubBytes = feGsubBundle.bytes;
  const feGdefBytes =
    feMarkData && feMarkGids.size > 0
      ? buildGdefTableBytes(ttfObj.glyf.length, feBaseGids, feMarkGids)
      : null;
  if (feGposBytes) {
    ttfObj.GPOS = feGposBytes;
    hasKerning = true;
  }
  if (feGdefBytes) {
    ttfObj.GDEF = feGdefBytes;
  }

  const rawTtfBuf = toNodeBuffer(feFont.write({ type: 'ttf', toBuffer: true, kerning: hasKerning }));
  const feSvgBytes = feBitmapEntries.length > 0 ? buildSvgTableBytes(feBitmapEntries) : null;
  const feCblcCbdt =
    feBitmapEntries.length > 0
      ? buildCblcCbdtTablesBytes(feBitmapEntries, unitsPerEm, typoAscender, typoDescender)
      : null;

  const extraTtfTables: Array<{ tag: string; bytes: number[] }> = [
    { tag: 'GSUB', bytes: feGsubBytes },
    { tag: 'meta', bytes: metaTableBytes },
    { tag: 'name', bytes: cleanNameBytes },
  ];
  if (feGposBytes) {
    extraTtfTables.push({ tag: 'GPOS', bytes: feGposBytes });
  }
  if (feSvgBytes) {
    extraTtfTables.push({ tag: 'SVG ', bytes: feSvgBytes });
  }
  if (feCblcCbdt) {
    extraTtfTables.push({ tag: 'CBLC', bytes: feCblcCbdt.cblc });
    extraTtfTables.push({ tag: 'CBDT', bytes: feCblcCbdt.cbdt });
  }
  const ttfBuf = patchAndInjectSfntTables(rawTtfBuf, {
    extraTables: extraTtfTables,
    ensureCmap03: true,
    patchOtfMetrics: sharedMetricPatch,
  });
  const ttfArrayBuffer = ttfBuf.buffer.slice(ttfBuf.byteOffset, ttfBuf.byteOffset + ttfBuf.byteLength) as ArrayBuffer;
  const woffBuf = toNodeBuffer(fonteditorCore.ttf2woff(ttfArrayBuffer));
  const woff2Buf = toNodeBuffer(fonteditorCore.ttftowoff2(ttfArrayBuffer));
  const eotBuf = toNodeBuffer(fonteditorCore.ttf2eot(ttfArrayBuffer));
  const svgOutStr = feFont.write({ type: 'svg' });
  const svgBuf = toNodeBuffer(typeof svgOutStr === 'string' ? svgOutStr : svgXml);

  // 3. Real round-trip binary QA inspection before returning
  const qaReport = runBinaryFontQa({
    otfBuffer,
    ttfBuffer: ttfBuf,
    compiledGlyphs: allGlyphs,
    userSourceGlyphs: userGlyphs,
    metadata: {
      ...metadata,
      familyName,
      styleName,
      vendorId,
      copyright: copyrightText,
      license: licenseText,
      licenseUrl,
      designer: designerText,
      version: versionText,
      unitsPerEm,
      ascender: typoAscender,
      descender: typoDescender,
    },
    envelope: {
      xMin: Math.min(0, envelope.xMin),
      yMin: Math.min(0, envelope.yMin),
      xMax: envelope.xMax,
      yMax: envelope.yMax,
    },
    kernPairCount: feResolvedPairs.length,
    hasGposMarkToBase: Boolean(feGposBytes && feGdefBytes),
    gsubRuleCount: feResolvedGsubRules.length,
    gsubFeatureTags: feGsubBundle.activeFeatures,
  });

  const assets: Record<FontFormat, CompiledFontAsset> = {
    otf: {
      format: 'otf',
      fileName: `${slug}.otf`,
      mimeType: 'font/otf',
      base64: otfBuffer.toString('base64'),
      byteSize: otfBuffer.byteLength,
    },
    ttf: {
      format: 'ttf',
      fileName: `${slug}.ttf`,
      mimeType: 'font/ttf',
      base64: ttfBuf.toString('base64'),
      byteSize: ttfBuf.byteLength,
    },
    woff: {
      format: 'woff',
      fileName: `${slug}.woff`,
      mimeType: 'font/woff',
      base64: woffBuf.toString('base64'),
      byteSize: woffBuf.byteLength,
    },
    woff2: {
      format: 'woff2',
      fileName: `${slug}.woff2`,
      mimeType: 'font/woff2',
      base64: woff2Buf.toString('base64'),
      byteSize: woff2Buf.byteLength,
    },
    eot: {
      format: 'eot',
      fileName: `${slug}.eot`,
      mimeType: 'application/vnd.ms-fontobject',
      base64: eotBuf.toString('base64'),
      byteSize: eotBuf.byteLength,
    },
    svg: {
      format: 'svg',
      fileName: `${slug}.svg`,
      mimeType: 'image/svg+xml',
      base64: svgBuf.toString('base64'),
      byteSize: svgBuf.byteLength,
    },
  };

  const cssSnippet = `@font-face {
  font-family: '${familyName}';
  src: url('./${slug}.eot');
  src: url('./${slug}.eot?#iefix') format('embedded-opentype'),
       url('./${slug}.woff2') format('woff2'),
       url('./${slug}.woff') format('woff'),
       url('./${slug}.otf') format('opentype'),
       url('./${slug}.ttf') format('truetype'),
       url('./${slug}.svg#${slug}') format('svg');
  font-weight: ${weightClass};
  font-style: ${isItalic ? 'italic' : 'normal'};
  font-display: swap;
}`;

  return {
    familyName,
    styleName,
    glyphCount: allGlyphs.length,
    kernPairCount: feResolvedPairs.length,
    gsubRuleCount: feResolvedGsubRules.length,
    featureCode,
    assets,
    cssSnippet,
    qaReport,
  };
}
