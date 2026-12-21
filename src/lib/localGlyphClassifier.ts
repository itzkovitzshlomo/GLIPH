import svgpath from 'svgpath';
import type { ExtractedGlyph } from '../types/font';
import { isMaskBitSet } from './rasterGlyphExtractor';
import { measureSvgPathBounds } from './vectorSmoother';

const GRID = 24;
const HEBREW_SET = Array.from('אבגדהוזחטיכךלמםנןסעפףצץקרשת');
const LATIN_UPPER = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
const DIGITS = Array.from('0123456789');

const DESCENDER_CHARS = new Set(['ך', 'ן', 'ף', 'ץ', 'ק', 'g', 'j', 'p', 'q', 'y']);
const ASCENDER_CHARS = new Set(['ל']);
const NARROW_CHARS = new Set(['ו', 'י', 'ז', 'ן', 'I', 'i', 'l', '1']);
const MULTI_PART_CHARS = new Set(['ה', 'ק', 'i', 'j']);

interface ShapeDescriptor {
  grid: Float32Array; // 24x24 normalized L2 vector
  xProj: Float32Array; // 24 horizontal profile
  yProj: Float32Array; // 24 vertical profile
  aspect: number; // width / height
  hasDescender: boolean;
  hasAscender: boolean;
  multiPart: boolean;
}

const templateCache = new Map<string, ShapeDescriptor[]>();

function drawSvgPathToCtx(ctx: CanvasRenderingContext2D, d: string): void {
  const abs = svgpath(d).abs().unshort().unarc().toString();
  const tokens = abs.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return;
  ctx.beginPath();
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        ctx.closePath();
        continue;
      }
    }
    if (cmd === 'M') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.moveTo(cx, cy);
      cmd = 'L';
    } else if (cmd === 'L') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.lineTo(cx, cy);
    } else if (cmd === 'H') {
      cx = Number(tokens[i++]);
      ctx.lineTo(cx, cy);
    } else if (cmd === 'V') {
      cy = Number(tokens[i++]);
      ctx.lineTo(cx, cy);
    } else if (cmd === 'C') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.bezierCurveTo(x1, y1, x2, y2, cx, cy);
    } else if (cmd === 'Q') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.quadraticCurveTo(x1, y1, cx, cy);
    } else {
      i++;
    }
  }
}

function extractDescriptorFromCanvas(
  canvas: HTMLCanvasElement,
  hasDescender: boolean,
  hasAscender: boolean,
  multiPart: boolean,
  aspectOverride?: number
): ShapeDescriptor | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const w = canvas.width;
  const h = canvas.height;
  const data = ctx.getImageData(0, 0, w, h).data;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const alpha = data[(y * w + x) * 4 + 3];
      const lum = 255 - data[(y * w + x) * 4];
      const ink = alpha > 40 ? lum * (alpha / 255) : 0;
      if (ink > 35) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const aspect = aspectOverride ?? bw / Math.max(1, bh);

  // Normalize cropped ink box into 24x24 with padding & light blur
  const norm = document.createElement('canvas');
  norm.width = GRID;
  norm.height = GRID;
  const nctx = norm.getContext('2d', { willReadFrequently: true });
  if (!nctx) return null;

  const pad = 2;
  const avail = GRID - pad * 2;
  const scale = Math.min(avail / bw, avail / bh);
  const drawW = bw * scale;
  const drawH = bh * scale;
  const ox = (GRID - drawW) * 0.5;
  const oy = (GRID - drawH) * 0.5;

  nctx.clearRect(0, 0, GRID, GRID);
  nctx.filter = 'blur(0.6px)';
  nctx.drawImage(canvas, minX, minY, bw, bh, ox, oy, drawW, drawH);
  nctx.filter = 'none';

  const nd = nctx.getImageData(0, 0, GRID, GRID).data;
  const grid = new Float32Array(GRID * GRID);
  const xProj = new Float32Array(GRID);
  const yProj = new Float32Array(GRID);

  let normSum = 0;
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const idx = y * GRID + x;
      const a = nd[idx * 4 + 3] / 255;
      const darkness = (255 - nd[idx * 4]) / 255;
      const val = Math.max(0, Math.min(1, a * Math.max(darkness, 0.2)));
      grid[idx] = val;
      xProj[x] += val;
      yProj[y] += val;
      normSum += val * val;
    }
  }

  const invNorm = normSum > 1e-6 ? 1 / Math.sqrt(normSum) : 1;
  for (let i = 0; i < grid.length; i++) grid[i] *= invNorm;

  const normalizeVec = (v: Float32Array) => {
    let s = 0;
    for (let i = 0; i < v.length; i++) s += v[i] * v[i];
    const inv = s > 1e-6 ? 1 / Math.sqrt(s) : 1;
    for (let i = 0; i < v.length; i++) v[i] *= inv;
  };
  normalizeVec(xProj);
  normalizeVec(yProj);

  return { grid, xProj, yProj, aspect, hasDescender, hasAscender, multiPart };
}

function getTemplatesForChar(ch: string): ShapeDescriptor[] {
  const cached = templateCache.get(ch);
  if (cached) return cached;
  if (typeof document === 'undefined') return [];

  const fonts = [
    'Arial, sans-serif',
    '"David Libre", David, serif',
    '"Frank Ruhl Libre", "Frank Ruehl CLM", Georgia, serif',
    '"Heebo", "Noto Sans Hebrew", Tahoma, sans-serif',
    'Courier New, monospace',
  ];

  const list: ShapeDescriptor[] = [];
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  for (const fontFam of fonts) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.fillStyle = '#000000';
    ctx.font = `600 44px ${fontFam}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, 32, 34);

    const desc = extractDescriptorFromCanvas(
      canvas,
      DESCENDER_CHARS.has(ch),
      ASCENDER_CHARS.has(ch),
      MULTI_PART_CHARS.has(ch)
    );
    if (desc) list.push(desc);
  }

  templateCache.set(ch, list);
  return list;
}

function extractDescriptorsForGlyph(glyph: ExtractedGlyph): ShapeDescriptor[] {
  if (typeof document === 'undefined') return [];

  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = 64;
  baseCanvas.height = 64;
  const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  let hasDescender = false;
  let hasAscender = false;
  let multiPart = false;
  let aspectOverride: number | undefined;

  if (!glyph.smoothSvgPath.trim()) {
    if (!glyph.rasterMask) return [];
    const { cols, rows } = glyph.rasterMask;
    const cw = Math.max(1, glyph.bbox.width);
    const ch = Math.max(1, glyph.bbox.height);
    const scale = Math.min(48 / cw, 48 / ch);
    const dw = cw * scale;
    const dh = ch * scale;
    const ox = (64 - dw) * 0.5;
    const oy = (64 - dh) * 0.5;
    const cellW = dw / cols;
    const cellH = dh / rows;

    ctx.clearRect(0, 0, 64, 64);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (isMaskBitSet(glyph.rasterMask, c, r)) {
          ctx.fillRect(ox + c * cellW, oy + r * cellH, Math.ceil(cellW), Math.ceil(cellH));
        }
      }
    }

    const rf = glyph.rasterFrame;
    hasDescender = Boolean(rf && rf.minY < -75);
    hasAscender = Boolean(rf && rf.maxY > 770);
    aspectOverride = cw / ch;
  } else {
    const bounds = measureSvgPathBounds(glyph.smoothSvgPath);
    if (!bounds.valid) return [];

    const bw = Math.max(1, bounds.maxX - bounds.minX);
    const bh = Math.max(1, bounds.maxY - bounds.minY);
    const scale = Math.min(48 / bw, 48 / bh);

    ctx.clearRect(0, 0, 64, 64);
    ctx.save();
    ctx.translate(32 - (bounds.minX + bw * 0.5) * scale, 32 - (bounds.minY + bh * 0.5) * scale);
    ctx.scale(scale, scale);
    ctx.fillStyle = '#000000';
    drawSvgPathToCtx(ctx, glyph.smoothSvgPath);
    ctx.fill('evenodd');
    ctx.restore();

    const fontBounds = glyph.fontPathD ? measureSvgPathBounds(glyph.fontPathD) : null;
    hasDescender = Boolean(fontBounds && fontBounds.valid && fontBounds.minY < -75);
    hasAscender = Boolean(fontBounds && fontBounds.valid && fontBounds.maxY > 770);
    multiPart = glyph.contours.filter((c) => c.enabled).length >= 2;
    aspectOverride = bw / Math.max(1, bh);
  }

  const primary = extractDescriptorFromCanvas(
    baseCanvas,
    hasDescender,
    hasAscender,
    multiPart,
    aspectOverride
  );
  if (!primary) return [];

  // Add slight angle variants (-10°, +10°) so tilted/scattered glyphs anywhere on the page still match accurately
  const variants: ShapeDescriptor[] = [primary];
  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = 64;
  rotCanvas.height = 64;
  const rctx = rotCanvas.getContext('2d', { willReadFrequently: true });
  if (rctx) {
    for (const deg of [-10, 10]) {
      rctx.clearRect(0, 0, 64, 64);
      rctx.save();
      rctx.translate(32, 32);
      rctx.rotate((deg * Math.PI) / 180);
      rctx.drawImage(baseCanvas, -32, -32);
      rctx.restore();
      const v = extractDescriptorFromCanvas(rotCanvas, hasDescender, hasAscender, multiPart);
      if (v) variants.push(v);
    }
  }

  return variants;
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function scorePair(
  g: ShapeDescriptor,
  t: ShapeDescriptor,
  ch: string,
  trustBaselineMetrics: boolean
): number {
  const gridSim = dot(g.grid, t.grid);
  const xSim = dot(g.xProj, t.xProj);
  const ySim = dot(g.yProj, t.yProj);
  const aspectRatioDiff = Math.abs(Math.log((g.aspect + 0.08) / (t.aspect + 0.08)));
  const aspectScore = Math.max(0, 1 - aspectRatioDiff * 0.85);

  let bonus = 0;
  if (trustBaselineMetrics) {
    if (g.hasDescender && DESCENDER_CHARS.has(ch)) bonus += 0.14;
    else if (!g.hasDescender && DESCENDER_CHARS.has(ch)) bonus -= 0.07;

    if (g.hasAscender && ASCENDER_CHARS.has(ch)) bonus += 0.16;
    else if (g.hasAscender && !ASCENDER_CHARS.has(ch)) bonus -= 0.09;
  } else {
    // Unaligned/scattered layout: only apply gentle shape-only hints, never penalize
    if (g.hasAscender && ASCENDER_CHARS.has(ch)) bonus += 0.05;
    if (g.hasDescender && DESCENDER_CHARS.has(ch)) bonus += 0.04;
  }

  if (g.aspect < 0.45 && NARROW_CHARS.has(ch)) bonus += 0.08;
  if (g.multiPart && MULTI_PART_CHARS.has(ch)) bonus += 0.05;

  return gridSim * 0.56 + xSim * 0.16 + ySim * 0.14 + aspectScore * 0.14 + bonus;
}

export interface LocalRecognitionHit {
  id: string;
  char: string;
  confidence: 'high' | 'medium' | 'low';
}

/**
 * Checks whether glyphs sit in coherent horizontal rows (reliable baseline)
 * vs scattered at arbitrary X/Y coordinates across the canvas.
 */
function detectAlignedRowsLayout(glyphs: ExtractedGlyph[]): boolean {
  if (glyphs.length < 4) return false;
  const baselineGroups = new Map<number, number>();
  for (const g of glyphs) {
    const key = Math.round(g.rowBaselineY / 18);
    baselineGroups.set(key, (baselineGroups.get(key) ?? 0) + 1);
  }
  let alignedCount = 0;
  for (const count of baselineGroups.values()) {
    if (count >= 3) alignedCount += count;
  }
  return alignedCount / glyphs.length >= 0.6;
}

/**
 * Position-independent shape-based offline classifier for extracted glyphs.
 * Recognizes characters accurately regardless of where they are placed or rotated on the image.
 */
export function recognizeGlyphsLocally(
  glyphs: ExtractedGlyph[],
  direction: 'rtl' | 'ltr',
  targetIds?: Set<string>
): LocalRecognitionHit[] {
  if (glyphs.length === 0) return [];

  const isAlignedLayout = detectAlignedRowsLayout(glyphs);

  const pool =
    direction === 'rtl'
      ? glyphs.length > HEBREW_SET.length
        ? [...HEBREW_SET, ...DIGITS, '.', ',', '?', '!', '-', '"', "'"]
        : HEBREW_SET
      : glyphs.length > LATIN_UPPER.length
        ? [...LATIN_UPPER, ...DIGITS, '.', ',', '?', '!', '-', '"', "'"]
        : LATIN_UPPER;

  // Characters already locked manually by the user shouldn't be reassigned to other auto glyphs
  const lockedChars = new Set<string>();
  for (const g of glyphs) {
    if (g.manuallyLabeled && g.char && (!targetIds || !targetIds.has(g.id))) {
      lockedChars.add(g.char);
    }
  }

  const targetGlyphs = glyphs.filter((g) => !targetIds || targetIds.has(g.id));
  const candidateChars = pool.filter((ch) => !lockedChars.has(ch));
  const activePool = candidateChars.length >= targetGlyphs.length ? candidateChars : pool;

  const descriptorMap = new Map<string, ShapeDescriptor[]>();
  for (const g of targetGlyphs) {
    const descs = extractDescriptorsForGlyph(g);
    if (descs.length > 0) descriptorMap.set(g.id, descs);
  }

  // Compute full similarity matrix purely by shape (rotation-tolerant)
  const candidates: Array<{ glyphId: string; char: string; score: number }> = [];
  for (let gi = 0; gi < targetGlyphs.length; gi++) {
    const g = targetGlyphs[gi];
    const descs = descriptorMap.get(g.id);
    if (!descs) continue;

    for (let ci = 0; ci < activePool.length; ci++) {
      const ch = activePool[ci];
      const templates = getTemplatesForChar(ch);
      let bestSim = -1;
      for (const tpl of templates) {
        for (let di = 0; di < descs.length; di++) {
          const anglePenalty = di === 0 ? 0 : 0.015;
          const s = scorePair(descs[di], tpl, ch, isAlignedLayout) - anglePenalty;
          if (s > bestSim) bestSim = s;
        }
      }
      candidates.push({ glyphId: g.id, char: ch, score: bestSim });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  const assignedGlyphs = new Set<string>();
  const usedChars = new Set<string>();
  const hits: LocalRecognitionHit[] = [];

  // First pass: one-to-one highest shape similarity matching (completely position-independent)
  for (const cand of candidates) {
    if (assignedGlyphs.has(cand.glyphId) || usedChars.has(cand.char)) continue;
    assignedGlyphs.add(cand.glyphId);
    usedChars.add(cand.char);
    hits.push({
      id: cand.glyphId,
      char: cand.char,
      confidence: cand.score >= 0.62 ? 'high' : cand.score >= 0.44 ? 'medium' : 'low',
    });
  }

  // Fallback for any remaining glyph if pool was exhausted
  for (const cand of candidates) {
    if (assignedGlyphs.has(cand.glyphId)) continue;
    assignedGlyphs.add(cand.glyphId);
    hits.push({
      id: cand.glyphId,
      char: cand.char,
      confidence: 'low',
    });
  }

  return hits;
}
