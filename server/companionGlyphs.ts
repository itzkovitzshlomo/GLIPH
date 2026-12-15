import svgpath from 'svgpath';
import type { GlyphInput } from './fontCompiler.ts';

export interface BaseGlyphAnchors {
  unicode: number;
  centerX: number;
  topY: number;
  bottomY: number;
  midY: number;
}

export interface MarkGlyphAttachment {
  unicode: number;
  anchorClass: 0 | 1 | 2; // 0 = bottom, 1 = top, 2 = center (dagesh)
  markX: number;
  markY: number;
}

function evalCubic1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function cubicExtremaT(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = 3 * (-p0 + 3 * p1 - 3 * p2 + p3);
  const b = 6 * (p0 - 2 * p1 + p2);
  const c = 3 * (p1 - p0);
  const ts: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) {
      const t = -c / b;
      if (t > 0 && t < 1) ts.push(t);
    }
    return ts;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return ts;
  const sq = Math.sqrt(disc);
  const t1 = (-b + sq) / (2 * a);
  const t2 = (-b - sq) / (2 * a);
  if (t1 > 0 && t1 < 1) ts.push(t1);
  if (t2 > 0 && t2 < 1 && Math.abs(t2 - t1) > 1e-9) ts.push(t2);
  return ts;
}

function evalQuad1D(p0: number, p1: number, p2: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
}

function quadExtremaT(p0: number, p1: number, p2: number): number[] {
  const denom = p0 - 2 * p1 + p2;
  if (Math.abs(denom) < 1e-9) return [];
  const t = (p0 - p1) / denom;
  return t > 0 && t < 1 ? [t] : [];
}

function measureFontPathBounds(fontPathD: string): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  valid: boolean;
} {
  if (!fontPathD || !fontPathD.trim()) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
  }
  const abs = svgpath(fontPathD).abs().unshort().unarc().toString();
  const tokens = abs.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  const track = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        cx = sx;
        cy = sy;
        continue;
      }
    }
    if (cmd === 'M') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      sx = cx;
      sy = cy;
      track(cx, cy);
      cmd = 'L';
    } else if (cmd === 'L') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      track(cx, cy);
    } else if (cmd === 'H') {
      cx = Number(tokens[i++]);
      track(cx, cy);
    } else if (cmd === 'V') {
      cy = Number(tokens[i++]);
      track(cx, cy);
    } else if (cmd === 'C') {
      const p0x = cx;
      const p0y = cy;
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      track(cx, cy);
      for (const et of cubicExtremaT(p0x, x1, x2, cx)) {
        track(evalCubic1D(p0x, x1, x2, cx, et), evalCubic1D(p0y, y1, y2, cy, et));
      }
      for (const et of cubicExtremaT(p0y, y1, y2, cy)) {
        track(evalCubic1D(p0x, x1, x2, cx, et), evalCubic1D(p0y, y1, y2, cy, et));
      }
    } else if (cmd === 'Q') {
      const p0x = cx;
      const p0y = cy;
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      track(cx, cy);
      for (const et of quadExtremaT(p0x, x1, cx)) {
        track(evalQuad1D(p0x, x1, cx, et), evalQuad1D(p0y, y1, cy, et));
      }
      for (const et of quadExtremaT(p0y, y1, cy)) {
        track(evalQuad1D(p0x, x1, cx, et), evalQuad1D(p0y, y1, cy, et));
      }
    } else {
      i++;
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
  }
  return { minX, minY, maxX, maxY, valid: true };
}

function rectPath(x0: number, y0: number, x1: number, y1: number): string {
  const rx0 = Math.round(x0);
  const ry0 = Math.round(y0);
  const rx1 = Math.round(x1);
  const ry1 = Math.round(y1);
  return `M ${rx0} ${ry0} L ${rx0} ${ry1} L ${rx1} ${ry1} L ${rx1} ${ry0} Z`;
}

function circlePath(cx: number, cy: number, r: number): string {
  const k = 0.55228475 * r;
  const x0 = (cx - r).toFixed(1);
  const x1 = (cx + r).toFixed(1);
  const y0 = (cy - r).toFixed(1);
  const y1 = (cy + r).toFixed(1);
  const sx = cx.toFixed(1);
  const sy = cy.toFixed(1);
  return [
    `M ${sx} ${y1}`,
    `C ${(cx + k).toFixed(1)} ${y1} ${x1} ${(cy + k).toFixed(1)} ${x1} ${sy}`,
    `C ${x1} ${(cy - k).toFixed(1)} ${(cx + k).toFixed(1)} ${y0} ${sx} ${y0}`,
    `C ${(cx - k).toFixed(1)} ${y0} ${x0} ${(cy - k).toFixed(1)} ${x0} ${sy}`,
    `C ${x0} ${(cy + k).toFixed(1)} ${(cx - k).toFixed(1)} ${y1} ${sx} ${y1} Z`,
  ].join(' ');
}

export function computeFontEnvelopeMetrics(glyphs: GlyphInput[]): {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  capHeight: number;
  medianAdvance: number;
  strokeWidthUpm: number;
} {
  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;

  const advs: number[] = [];
  const heights: number[] = [];
  const strokes: number[] = [];

  for (const g of glyphs) {
    if (g.advanceWidth > 0) advs.push(g.advanceWidth);
    const b = g.fontPathD && g.fontPathD.trim()
      ? measureFontPathBounds(g.fontPathD)
      : g.rasterFrame
        ? {
            minX: g.rasterFrame.minX,
            minY: g.rasterFrame.minY,
            maxX: g.rasterFrame.maxX,
            maxY: g.rasterFrame.maxY,
            valid: true,
          }
        : { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
    if (b.valid) {
      if (b.minX < xMin) xMin = b.minX;
      if (b.minY < yMin) yMin = b.minY;
      if (b.maxX > xMax) xMax = b.maxX;
      if (b.maxY > yMax) yMax = b.maxY;
      const h = b.maxY - b.minY;
      if (h > 150) heights.push(h);
      if (g.strokeWeightPx && g.bbox?.height && g.bbox.height > 10 && h > 100) {
        strokes.push((g.strokeWeightPx / g.bbox.height) * h);
      }
    }
  }

  advs.sort((a, b) => a - b);
  heights.sort((a, b) => a - b);
  strokes.sort((a, b) => a - b);

  const medianAdvance = advs.length > 0 ? advs[Math.floor(advs.length * 0.5)] : 560;
  const capHeight = heights.length > 0 ? Math.round(heights[Math.floor(heights.length * 0.5)]) : 700;
  const strokeWidthUpm =
    strokes.length > 0
      ? Math.max(48, Math.min(130, Math.round(strokes[Math.floor(strokes.length * 0.5)])))
      : 78;

  return {
    xMin: Number.isFinite(xMin) ? Math.round(xMin) : 0,
    yMin: Number.isFinite(yMin) ? Math.round(yMin) : 0,
    xMax: Number.isFinite(xMax) ? Math.round(xMax) : 600,
    yMax: Number.isFinite(yMax) ? Math.round(yMax) : capHeight,
    capHeight,
    medianAdvance,
    strokeWidthUpm,
  };
}

/**
 * Generates missing essential Hebrew punctuation (including U+05F3 Geresh & U+05F4 Gershayim)
 * styled to match the font's median stroke weight and cap height.
 */
export function buildCompanionPunctuationGlyphs(
  existingUnicodes: Set<number>,
  capHeight: number,
  strokeUpm: number
): GlyphInput[] {
  const out: GlyphInput[] = [];
  const sw = Math.max(48, Math.min(115, strokeUpm));
  const dotR = Math.max(34, Math.round(sw * 0.62));
  const lsb = Math.max(40, Math.round(sw * 0.56));
  const cx = lsb + dotR;

  const addIfMissing = (
    unicode: number,
    char: string,
    name: string,
    advanceWidth: number,
    fontPathD: string
  ) => {
    if (existingUnicodes.has(unicode)) return;
    existingUnicodes.add(unicode);
    out.push({
      char,
      unicode,
      name,
      fontPathD,
      advanceWidth: Math.round(advanceWidth),
      leftSideBearing: lsb,
    });
  };

  // Period (.) U+002E
  addIfMissing(0x002e, '.', 'period', cx * 2, circlePath(cx, dotR, dotR));

  // Comma (,) U+002C
  const commaD = [
    circlePath(cx, dotR, dotR),
    `M ${Math.round(cx + dotR * 0.85)} ${dotR} C ${Math.round(cx + dotR)} ${Math.round(
      -dotR * 0.55
    )} ${Math.round(cx - dotR * 0.15)} ${Math.round(-dotR * 1.45)} ${Math.round(
      cx - dotR * 0.85
    )} ${Math.round(-dotR * 1.65)} L ${Math.round(cx - dotR * 0.95)} ${Math.round(
      -dotR * 1.05
    )} C ${Math.round(cx - dotR * 0.25)} ${Math.round(-dotR * 0.85)} ${Math.round(
      cx + dotR * 0.2
    )} 0 ${Math.round(cx)} ${dotR} Z`,
  ].join(' ');
  addIfMissing(0x002c, ',', 'comma', cx * 2, commaD);

  // Colon (:) U+003A
  const topDotY = Math.round(capHeight * 0.62);
  addIfMissing(
    0x003a,
    ':',
    'colon',
    cx * 2,
    `${circlePath(cx, dotR, dotR)} ${circlePath(cx, topDotY, dotR)}`
  );

  // Semicolon (;) U+003B
  addIfMissing(
    0x003b,
    ';',
    'semicolon',
    cx * 2,
    `${commaD} ${circlePath(cx, topDotY, dotR)}`
  );

  // Exclamation (!) U+0021
  const exTop = Math.round(capHeight);
  const exStemBot = Math.round(dotR * 2.8 + 45);
  const halfSw = sw * 0.5;
  const exD = [
    circlePath(cx, dotR, dotR),
    `M ${Math.round(cx - halfSw * 0.72)} ${exStemBot} L ${Math.round(
      cx - halfSw
    )} ${exTop} L ${Math.round(cx + halfSw)} ${exTop} L ${Math.round(
      cx + halfSw * 0.72
    )} ${exStemBot} Z`,
  ].join(' ');
  addIfMissing(0x0021, '!', 'exclam', cx * 2, exD);

  // Question (?) U+003F
  const qW = Math.round(capHeight * 0.56);
  const qCx = lsb + qW * 0.5;
  const qD = [
    circlePath(qCx, dotR, dotR),
    `M ${Math.round(qCx - halfSw * 0.75)} ${exStemBot} L ${Math.round(qCx - halfSw * 0.75)} ${Math.round(
      capHeight * 0.44
    )} C ${Math.round(qCx - halfSw * 0.75)} ${Math.round(capHeight * 0.62)} ${Math.round(
      qCx + qW * 0.26
    )} ${Math.round(capHeight * 0.64)} ${Math.round(qCx + qW * 0.26)} ${Math.round(
      capHeight * 0.76
    )} C ${Math.round(qCx + qW * 0.26)} ${Math.round(capHeight * 0.87)} ${Math.round(
      qCx + qW * 0.12
    )} ${Math.round(capHeight * 0.91)} ${Math.round(qCx)} ${Math.round(
      capHeight * 0.91
    )} C ${Math.round(qCx - qW * 0.16)} ${Math.round(capHeight * 0.91)} ${Math.round(
      qCx - qW * 0.28
    )} ${Math.round(capHeight * 0.84)} ${Math.round(qCx - qW * 0.34)} ${Math.round(
      capHeight * 0.75
    )} L ${Math.round(qCx - qW * 0.48)} ${Math.round(capHeight * 0.84)} C ${Math.round(
      qCx - qW * 0.36
    )} ${Math.round(capHeight * 0.98)} ${Math.round(qCx - qW * 0.16)} ${Math.round(
      capHeight * 1.02
    )} ${Math.round(qCx + qW * 0.02)} ${Math.round(capHeight * 1.02)} C ${Math.round(
      qCx + qW * 0.32
    )} ${Math.round(capHeight * 1.02)} ${Math.round(qCx + qW * 0.48)} ${Math.round(
      capHeight * 0.9
    )} ${Math.round(qCx + qW * 0.48)} ${Math.round(capHeight * 0.75)} C ${Math.round(
      qCx + qW * 0.48
    )} ${Math.round(capHeight * 0.56)} ${Math.round(qCx + halfSw * 0.85)} ${Math.round(
      capHeight * 0.54
    )} ${Math.round(qCx + halfSw * 0.85)} ${Math.round(capHeight * 0.42)} L ${Math.round(
      qCx + halfSw * 0.85
    )} ${exStemBot} Z`,
  ].join(' ');
  addIfMissing(0x003f, '?', 'question', lsb * 2 + qW, qD);

  // Hyphen (-) U+002D
  const dashW = Math.round(capHeight * 0.36);
  const dashMidY = Math.round(capHeight * 0.44);
  addIfMissing(
    0x002d,
    '-',
    'hyphen',
    lsb * 2 + dashW,
    rectPath(lsb, dashMidY - sw * 0.45, lsb + dashW, dashMidY + sw * 0.45)
  );

  // Hebrew Maqaf (־) U+05BE (elevated high horizontal hyphen at top of capHeight!)
  const maqafY = Math.round(capHeight * 0.86);
  addIfMissing(
    0x05be,
    '־',
    'uni05BE',
    lsb * 2 + dashW,
    rectPath(lsb, maqafY - sw * 0.42, lsb + dashW, maqafY + sw * 0.42)
  );

  // Hebrew Geresh (׳) U+05F3
  const gereshTop = Math.round(capHeight * 1.04);
  const gereshBot = Math.round(capHeight * 0.74);
  const gereshW = Math.round(sw * 1.35);
  const gereshD = `M ${lsb} ${gereshBot} L ${Math.round(lsb + gereshW * 0.35)} ${gereshTop} L ${Math.round(
    lsb + gereshW
  )} ${gereshTop} L ${Math.round(lsb + gereshW * 0.55)} ${gereshBot} Z`;
  addIfMissing(0x05f3, '׳', 'uni05F3', lsb * 2 + gereshW, gereshD);

  // Hebrew Gershayim (״) U+05F4
  const gapG = Math.max(42, Math.round(sw * 0.75));
  const secondX = lsb + gereshW + gapG;
  const gershayimD = [
    gereshD,
    `M ${secondX} ${gereshBot} L ${Math.round(secondX + gereshW * 0.35)} ${gereshTop} L ${Math.round(
      secondX + gereshW
    )} ${gereshTop} L ${Math.round(secondX + gereshW * 0.55)} ${gereshBot} Z`,
  ].join(' ');
  addIfMissing(0x05f4, '״', 'uni05F4', lsb * 2 + gereshW * 2 + gapG, gershayimD);

  return out;
}

/**
 * Generates geometric Hebrew Niqqud marks (advanceWidth = 0) and computes per-glyph GPOS
 * MarkToBase anchors for Hebrew base letters U+05D0..U+05EA.
 */
export function buildNiqqudAndBaseAnchors(
  glyphs: GlyphInput[],
  capHeight: number,
  strokeUpm: number
): {
  markGlyphs: GlyphInput[];
  baseAnchors: BaseGlyphAnchors[];
  markAttachments: MarkGlyphAttachment[];
} {
  const existing = new Set(glyphs.map((g) => g.unicode));
  const sw = Math.max(46, Math.min(95, strokeUpm));
  const dotR = Math.max(30, Math.round(sw * 0.56));
  const belowY = -Math.round(dotR * 2.1 + 35);
  const aboveY = Math.round(capHeight + dotR * 2 + 40);
  const centerY = Math.round(capHeight * 0.5);

  const markDefs: Array<{
    unicode: number;
    char: string;
    name: string;
    anchorClass: 0 | 1 | 2;
    markX: number;
    markY: number;
    d: string;
  }> = [
    {
      unicode: 0x05b0,
      char: '\u05B0',
      name: 'uni05B0',
      anchorClass: 0,
      markX: 0,
      markY: belowY + dotR * 1.4,
      d: `${circlePath(0, belowY, dotR)} ${circlePath(0, belowY - dotR * 2.7, dotR)}`,
    },
    {
      unicode: 0x05b4,
      char: '\u05B4',
      name: 'uni05B4',
      anchorClass: 0,
      markX: 0,
      markY: belowY + dotR,
      d: circlePath(0, belowY, dotR),
    },
    {
      unicode: 0x05b5,
      char: '\u05B5',
      name: 'uni05B5',
      anchorClass: 0,
      markX: 0,
      markY: belowY + dotR,
      d: `${circlePath(-dotR * 1.5, belowY, dotR)} ${circlePath(dotR * 1.5, belowY, dotR)}`,
    },
    {
      unicode: 0x05b6,
      char: '\u05B6',
      name: 'uni05B6',
      anchorClass: 0,
      markX: 0,
      markY: belowY + dotR,
      d: `${circlePath(-dotR * 1.5, belowY, dotR)} ${circlePath(dotR * 1.5, belowY, dotR)} ${circlePath(
        0,
        belowY - dotR * 2.6,
        dotR
      )}`,
    },
    {
      unicode: 0x05b7,
      char: '\u05B7',
      name: 'uni05B7',
      anchorClass: 0,
      markX: 0,
      markY: belowY + dotR,
      d: rectPath(-dotR * 2.4, belowY - sw * 0.4, dotR * 2.4, belowY + sw * 0.4),
    },
    {
      unicode: 0x05b8,
      char: '\u05B8',
      name: 'uni05B8',
      anchorClass: 0,
      markX: 0,
      markY: belowY + dotR,
      d: `${rectPath(-dotR * 2.4, belowY - sw * 0.4, dotR * 2.4, belowY + sw * 0.4)} ${rectPath(
        -sw * 0.42,
        belowY - dotR * 2.6,
        sw * 0.42,
        belowY
      )}`,
    },
    {
      unicode: 0x05b9,
      char: '\u05B9',
      name: 'uni05B9',
      anchorClass: 1,
      markX: 0,
      markY: aboveY - dotR,
      d: circlePath(0, aboveY, dotR),
    },
    {
      unicode: 0x05bb,
      char: '\u05BB',
      name: 'uni05BB',
      anchorClass: 0,
      markX: 0,
      markY: belowY + dotR,
      d: `${circlePath(-dotR * 2.0, belowY, dotR)} ${circlePath(0, belowY - dotR * 1.8, dotR)} ${circlePath(
        dotR * 2.0,
        belowY - dotR * 3.6,
        dotR
      )}`,
    },
    {
      unicode: 0x05bc,
      char: '\u05BC',
      name: 'uni05BC',
      anchorClass: 2,
      markX: 0,
      markY: centerY,
      d: circlePath(0, centerY, Math.round(dotR * 1.05)),
    },
    {
      unicode: 0x05c1,
      char: '\u05C1',
      name: 'uni05C1',
      anchorClass: 1,
      markX: -dotR * 2,
      markY: aboveY - dotR,
      d: circlePath(0, aboveY, dotR),
    },
    {
      unicode: 0x05c2,
      char: '\u05C2',
      name: 'uni05C2',
      anchorClass: 1,
      markX: dotR * 2,
      markY: aboveY - dotR,
      d: circlePath(0, aboveY, dotR),
    },
  ];

  const markGlyphs: GlyphInput[] = [];
  const markAttachments: MarkGlyphAttachment[] = [];

  for (const m of markDefs) {
    if (!existing.has(m.unicode)) {
      markGlyphs.push({
        char: m.char,
        unicode: m.unicode,
        name: m.name,
        fontPathD: m.d,
        advanceWidth: 0,
        leftSideBearing: 0,
      });
    }
    markAttachments.push({
      unicode: m.unicode,
      anchorClass: m.anchorClass,
      markX: m.markX,
      markY: m.markY,
    });
  }

  const baseAnchors: BaseGlyphAnchors[] = [];
  for (const g of glyphs) {
    if (g.unicode < 0x05d0 || g.unicode > 0x05ea) continue;
    const b =
      g.fontPathD && g.fontPathD.trim()
        ? measureFontPathBounds(g.fontPathD)
        : g.rasterFrame
          ? {
              minX: g.rasterFrame.minX,
              minY: g.rasterFrame.minY,
              maxX: g.rasterFrame.maxX,
              maxY: g.rasterFrame.maxY,
              valid: true,
            }
          : { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
    if (!b.valid) continue;
    baseAnchors.push({
      unicode: g.unicode,
      centerX: Math.round((b.minX + b.maxX) * 0.5),
      topY: Math.round(b.maxY + 45),
      bottomY: Math.round(b.minY - 45),
      midY: Math.round((b.minY + b.maxY) * 0.5),
    });
  }

  return { markGlyphs, baseAnchors, markAttachments };
}
