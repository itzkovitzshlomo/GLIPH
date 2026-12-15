import svgpath from 'svgpath';
import type { ExtractedGlyph, KerningPair } from '../types/font';
import { isMaskBitSet } from './rasterGlyphExtractor';

const SLICES = 36;
const RASTER_SIZE = 120;
const Y_MIN = -220;
const Y_MAX = 860;
const X_MIN_DEFAULT = -360;
const X_MAX_DEFAULT = 1350;

export interface GlyphContourProfile {
  char: string;
  advanceWidth: number;
  leftEdges: number[]; // distance from x=0 to leftmost ink at each slice (Infinity if empty; negative if overhanging left)
  rightEdges: number[]; // distance from rightmost ink to x=advanceWidth at each slice (Infinity if empty)
}

function drawPathOnCanvas(ctx: CanvasRenderingContext2D, fontPathD: string): void {
  if (!fontPathD.trim()) return;
  const abs = svgpath(fontPathD).abs().unshort().unarc().toString();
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

export function computeGlyphProfile(glyph: ExtractedGlyph): GlyphContourProfile {
  const leftEdges = new Array<number>(SLICES).fill(Infinity);
  const rightEdges = new Array<number>(SLICES).fill(Infinity);

  // Fast synchronous optical profile for non-vectorized raster image glyphs
  if (!glyph.fontPathD.trim() && glyph.rasterMask && glyph.rasterFrame) {
    const { cols, rows } = glyph.rasterMask;
    const frame = glyph.rasterFrame;
    const frameW = Math.max(1, frame.maxX - frame.minX);
    const frameH = Math.max(1, frame.maxY - frame.minY);
    const ySpan = Y_MAX - Y_MIN;

    for (let s = 0; s < SLICES; s++) {
      // Slice s maps top-down in Y-up coordinate space (consistent with canvas rendering above)
      const sliceTopY = Y_MAX - (s / SLICES) * ySpan;
      const sliceBotY = Y_MAX - ((s + 1) / SLICES) * ySpan;
      if (sliceTopY < frame.minY || sliceBotY > frame.maxY) continue;

      const rStart = Math.max(0, Math.floor(((frame.maxY - Math.min(frame.maxY, sliceTopY)) / frameH) * rows));
      const rEnd = Math.min(rows, Math.max(rStart + 1, Math.ceil(((frame.maxY - Math.max(frame.minY, sliceBotY)) / frameH) * rows)));

      let minCol = cols;
      let maxCol = -1;
      for (let r = rStart; r < rEnd; r++) {
        for (let c = 0; c < cols; c++) {
          if (isMaskBitSet(glyph.rasterMask, c, r)) {
            if (c < minCol) minCol = c;
            if (c > maxCol) maxCol = c;
          }
        }
      }
      if (maxCol >= minCol) {
        const leftUpm = frame.minX + (minCol / cols) * frameW;
        const rightUpm = frame.minX + ((maxCol + 1) / cols) * frameW;
        leftEdges[s] = leftUpm;
        rightEdges[s] = glyph.advanceWidth - rightUpm;
      }
    }

    return {
      char: glyph.char,
      advanceWidth: glyph.advanceWidth,
      leftEdges,
      rightEdges,
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = RASTER_SIZE;
  canvas.height = RASTER_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  if (!ctx || !glyph.fontPathD.trim()) {
    return {
      char: glyph.char,
      advanceWidth: glyph.advanceWidth,
      leftEdges,
      rightEdges,
    };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, RASTER_SIZE, RASTER_SIZE);

  const xMin = Math.min(X_MIN_DEFAULT, Math.floor(glyph.leftSideBearing) - 60);
  const xMax = Math.max(X_MAX_DEFAULT, glyph.advanceWidth + 240);
  const xRange = Math.max(600, xMax - xMin);

  // Map font space (x: xMin..xMax, y: Y_MIN..Y_MAX Y-up) onto RASTER_SIZE x RASTER_SIZE
  const scaleX = RASTER_SIZE / xRange;
  const scaleY = RASTER_SIZE / (Y_MAX - Y_MIN);

  ctx.save();
  ctx.translate(0, RASTER_SIZE);
  ctx.scale(scaleX, -scaleY);
  ctx.translate(-xMin, -Y_MIN);
  ctx.fillStyle = '#000000';
  drawPathOnCanvas(ctx, glyph.fontPathD);
  ctx.fill('evenodd');
  ctx.restore();

  const data = ctx.getImageData(0, 0, RASTER_SIZE, RASTER_SIZE).data;

  for (let s = 0; s < SLICES; s++) {
    const yStart = Math.floor((s / SLICES) * RASTER_SIZE);
    const yEnd = Math.max(yStart + 1, Math.floor(((s + 1) / SLICES) * RASTER_SIZE));
    let minPx = RASTER_SIZE;
    let maxPx = -1;

    for (let y = yStart; y < yEnd; y++) {
      const row = y * RASTER_SIZE;
      for (let x = 0; x < RASTER_SIZE; x++) {
        if (data[(row + x) * 4] < 128) {
          if (x < minPx) minPx = x;
          if (x > maxPx) maxPx = x;
        }
      }
    }

    if (maxPx >= minPx) {
      const leftUpm = xMin + (minPx / RASTER_SIZE) * xRange;
      const rightUpm = xMin + (maxPx / RASTER_SIZE) * xRange;
      leftEdges[s] = leftUpm;
      rightEdges[s] = glyph.advanceWidth - rightUpm;
    }
  }

  return {
    char: glyph.char,
    advanceWidth: glyph.advanceWidth,
    leftEdges,
    rightEdges,
  };
}

/**
 * Computes the minimum optical horizontal contour distance across matching vertical slices.
 * Uses slight vertical dilation (+/- 1 slice) so diagonal overhangs like 'A' & 'V' or 'ר' & 'י' don't collide.
 */
export function measureOpticalPairGap(
  first: GlyphContourProfile,
  second: GlyphContourProfile,
  direction: 'rtl' | 'ltr'
): number {
  let minGap = Infinity;

  for (let s = 0; s < SLICES; s++) {
    const firstEdge = direction === 'rtl' ? first.leftEdges[s] : first.rightEdges[s];
    if (!Number.isFinite(firstEdge)) continue;

    for (let ds = -1; ds <= 1; ds++) {
      const ns = s + ds;
      if (ns < 0 || ns >= SLICES) continue;
      const secondEdge = direction === 'rtl' ? second.rightEdges[ns] : second.leftEdges[ns];
      if (!Number.isFinite(secondEdge)) continue;
      const gap = firstEdge + secondEdge;
      if (gap < minGap) {
        minGap = gap;
      }
    }
  }

  if (!Number.isFinite(minGap)) {
    // Fallback if slices don't overlap vertically (e.g. quote + period)
    const minFirst = Math.min(
      ...(direction === 'rtl' ? first.leftEdges : first.rightEdges).filter(Number.isFinite)
    );
    const minSecond = Math.min(
      ...(direction === 'rtl' ? second.rightEdges : second.leftEdges).filter(Number.isFinite)
    );
    if (Number.isFinite(minFirst) && Number.isFinite(minSecond)) {
      return minFirst + minSecond;
    }
    return 120;
  }

  return minGap;
}

/**
 * Generates optical pair kerning adjustments for all enabled glyphs.
 */
export function generateAutomaticKerningPairs(
  glyphs: ExtractedGlyph[],
  options: {
    direction: 'rtl' | 'ltr';
    targetOpticalGap?: number; // ideal visual space between contours in UPM (default ~125)
    maxPairs?: number;
  }
): KerningPair[] {
  const active = glyphs.filter(
    (g) =>
      g.enabled &&
      g.char.trim().length > 0 &&
      (g.fontPathD.trim().length > 0 || (g.glyphMode === 'raster' && Boolean(g.rasterMask && g.rasterFrame)))
  );
  if (active.length < 2) return [];

  const targetGap = options.targetOpticalGap ?? 125;
  const maxPairs = options.maxPairs ?? 240;

  // Deduplicate by char
  const uniqueGlyphs: ExtractedGlyph[] = [];
  const seen = new Set<string>();
  for (const g of active) {
    if (!seen.has(g.char)) {
      seen.add(g.char);
      uniqueGlyphs.push(g);
    }
  }

  const profiles = uniqueGlyphs.map((g) => computeGlyphProfile(g));
  const candidates: KerningPair[] = [];

  for (let i = 0; i < profiles.length; i++) {
    for (let j = 0; j < profiles.length; j++) {
      const left = profiles[i];
      const right = profiles[j];
      const rawGap = measureOpticalPairGap(left, right, options.direction);

      // Desired delta so optical contour distance approaches targetGap
      let delta = Math.round(targetGap - rawGap);
      // Clamp extreme adjustments to keep kerning natural and readable
      delta = Math.max(-185, Math.min(95, delta));

      // Round to nearest 5 UPM for clean typographic increments
      delta = Math.round(delta / 5) * 5;

      if (Math.abs(delta) >= 10) {
        candidates.push({
          id: `${left.char}::${right.char}`,
          leftChar: left.char,
          rightChar: right.char,
          value: delta,
          autoValue: delta,
          rawGap: Math.round(rawGap),
          kernedGap: Math.round(rawGap + delta),
        });
      }
    }
  }

  // Sort by most visually impactful adjustments first
  candidates.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  return candidates.slice(0, maxPairs);
}

/**
 * Adjusts glyph left/right sidebearings optically based on average contour edge density.
 */
export function optimizeOpticalSidebearings(
  glyph: ExtractedGlyph,
  targetSideBearing: number
): { leftSideBearing: number; rightSideBearing: number; advanceWidth: number } {
  const prof = computeGlyphProfile(glyph);
  const validLeft = prof.leftEdges.filter(Number.isFinite);
  const validRight = prof.rightEdges.filter(Number.isFinite);

  if (validLeft.length === 0 || validRight.length === 0) {
    return {
      leftSideBearing: glyph.leftSideBearing,
      rightSideBearing: glyph.rightSideBearing ?? glyph.leftSideBearing,
      advanceWidth: glyph.advanceWidth,
    };
  }

  // Median of left/right contour distances gives optical balance rather than extreme tip box
  validLeft.sort((a, b) => a - b);
  validRight.sort((a, b) => a - b);
  const minL = validLeft[0];
  const medL = validLeft[Math.floor(validLeft.length * 0.35)];
  const minR = validRight[0];
  const medR = validRight[Math.floor(validRight.length * 0.35)];

  // Optical compensation: curved/diagonal overhanging sides pull closer to targetSideBearing
  const overhangL = Math.max(0, medL - minL);
  const overhangR = Math.max(0, medR - minR);

  const newLsb = Math.max(-140, Math.round(targetSideBearing - Math.min(90, overhangL * 0.35)));
  const rsbTarget = Math.max(-140, Math.round(targetSideBearing - Math.min(90, overhangR * 0.35)));

  const contourWidth = glyph.advanceWidth - minL - minR;
  const newAdvance = Math.max(80, Math.round(newLsb + contourWidth + rsbTarget));

  return {
    leftSideBearing: newLsb,
    rightSideBearing: rsbTarget,
    advanceWidth: newAdvance,
  };
}
