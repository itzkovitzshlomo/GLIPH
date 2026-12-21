import { Bitmap, getPaths, getSVG, traceBitmap } from '@cadit-app/potrace-ts';
import type { PathSegment } from '@cadit-app/potrace-ts';
import svgpath from 'svgpath';
import type {
  BoundingBox,
  ExtractedGlyph,
  GlyphContour,
  VectorSmoothSettings,
} from '../types/font';

interface Point2D {
  x: number;
  y: number;
}

interface CubicSegment {
  type: 'L' | 'C';
  p0: Point2D;
  c1?: Point2D;
  c2?: Point2D;
  p1: Point2D;
}

const ROUND_OVERSHOOT_CHARS = new Set([
  'ס',
  'ם',
  'ע',
  'ט',
  'O',
  'C',
  'G',
  'Q',
  'S',
  'U',
  'o',
  'c',
  'e',
  's',
  '0',
  '3',
  '6',
  '8',
  '9',
]);

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pointToLineDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

function flattenSvgPathToSubpaths(d: string, curveSteps = 10): Point2D[][] {
  if (!d || !d.trim()) return [];
  const abs = svgpath(d).abs().unshort().unarc().toString();
  const tokens = abs.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return [];

  const subpaths: Point2D[][] = [];
  let current: Point2D[] = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  const pushPt = (x: number, y: number) => {
    const last = current[current.length - 1];
    if (!last || Math.hypot(x - last.x, y - last.y) > 0.05) {
      current.push({ x, y });
    }
  };

  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        if (current.length > 0) {
          pushPt(sx, sy);
          subpaths.push(current);
          current = [];
        }
        cx = sx;
        cy = sy;
        continue;
      }
    }

    if (cmd === 'M') {
      if (current.length > 0) {
        subpaths.push(current);
        current = [];
      }
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      sx = cx;
      sy = cy;
      pushPt(cx, cy);
      cmd = 'L';
    } else if (cmd === 'L') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      pushPt(cx, cy);
    } else if (cmd === 'H') {
      cx = Number(tokens[i++]);
      pushPt(cx, cy);
    } else if (cmd === 'V') {
      cy = Number(tokens[i++]);
      pushPt(cx, cy);
    } else if (cmd === 'C') {
      const x0 = cx;
      const y0 = cy;
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      const x3 = Number(tokens[i++]);
      const y3 = Number(tokens[i++]);
      for (let s = 1; s <= curveSteps; s++) {
        const u = s / curveSteps;
        const mu = 1 - u;
        const x =
          mu * mu * mu * x0 + 3 * mu * mu * u * x1 + 3 * mu * u * u * x2 + u * u * u * x3;
        const y =
          mu * mu * mu * y0 + 3 * mu * mu * u * y1 + 3 * mu * u * u * y2 + u * u * u * y3;
        pushPt(x, y);
      }
      cx = x3;
      cy = y3;
    } else if (cmd === 'Q') {
      const x0 = cx;
      const y0 = cy;
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      for (let s = 1; s <= curveSteps; s++) {
        const u = s / curveSteps;
        const mu = 1 - u;
        const x = mu * mu * x0 + 2 * mu * u * x1 + u * u * x2;
        const y = mu * mu * y0 + 2 * mu * u * y1 + u * u * y2;
        pushPt(x, y);
      }
      cx = x2;
      cy = y2;
    } else {
      i++;
    }
  }

  if (current.length > 0) {
    subpaths.push(current);
  }
  return subpaths;
}

function cubicExtremaT(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -3 * p0 + 9 * p1 - 9 * p2 + 3 * p3;
  const b = 6 * p0 - 12 * p1 + 6 * p2;
  const c = 3 * (p1 - p0);
  const ts: number[] = [];

  if (Math.abs(a) < 1e-8) {
    if (Math.abs(b) > 1e-8) {
      const t = -c / b;
      if (t > 0 && t < 1) ts.push(t);
    }
    return ts;
  }

  const disc = b * b - 4 * a * c;
  if (disc < 0) return ts;
  const sqrtD = Math.sqrt(disc);
  const t1 = (-b + sqrtD) / (2 * a);
  const t2 = (-b - sqrtD) / (2 * a);
  if (t1 > 0 && t1 < 1) ts.push(t1);
  if (t2 > 0 && t2 < 1 && Math.abs(t2 - t1) > 1e-7) ts.push(t2);
  return ts;
}

function evalCubic1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

function quadExtremaT(p0: number, p1: number, p2: number): number[] {
  const denom = p0 - 2 * p1 + p2;
  if (Math.abs(denom) < 1e-8) return [];
  const t = (p0 - p1) / denom;
  return t > 0 && t < 1 ? [t] : [];
}

function evalQuad1D(p0: number, p1: number, p2: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
}

export function measureSvgPathBounds(d: string): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  valid: boolean;
} {
  if (!d || !d.trim()) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
  }
  const abs = svgpath(d).abs().unshort().unarc().toString();
  const tokens = abs.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let count = 0;

  const track = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    count++;
  };

  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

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
      const x0 = cx;
      const y0 = cy;
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      const x3 = Number(tokens[i++]);
      const y3 = Number(tokens[i++]);
      track(x0, y0);
      track(x3, y3);
      for (const tx of cubicExtremaT(x0, x1, x2, x3)) {
        track(evalCubic1D(x0, x1, x2, x3, tx), evalCubic1D(y0, y1, y2, y3, tx));
      }
      for (const ty of cubicExtremaT(y0, y1, y2, y3)) {
        track(evalCubic1D(x0, x1, x2, x3, ty), evalCubic1D(y0, y1, y2, y3, ty));
      }
      cx = x3;
      cy = y3;
    } else if (cmd === 'Q') {
      const x0 = cx;
      const y0 = cy;
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      track(x0, y0);
      track(x2, y2);
      for (const tx of quadExtremaT(x0, x1, x2)) {
        track(evalQuad1D(x0, x1, x2, tx), evalQuad1D(y0, y1, y2, tx));
      }
      for (const ty of quadExtremaT(y0, y1, y2)) {
        track(evalQuad1D(x0, x1, x2, ty), evalQuad1D(y0, y1, y2, ty));
      }
      cx = x2;
      cy = y2;
    } else {
      i++;
    }
  }

  if (count === 0 || !Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
  }
  return { minX, minY, maxX, maxY, valid: true };
}

function segmentsProperlyIntersect(
  a1: Point2D,
  a2: Point2D,
  b1: Point2D,
  b2: Point2D
): boolean {
  if (
    Math.max(a1.x, a2.x) <= Math.min(b1.x, b2.x) ||
    Math.max(b1.x, b2.x) <= Math.min(a1.x, a2.x) ||
    Math.max(a1.y, a2.y) <= Math.min(b1.y, b2.y) ||
    Math.max(b1.y, b2.y) <= Math.min(a1.y, a2.y)
  ) {
    return false;
  }

  const orient = (p: Point2D, q: Point2D, r: Point2D) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

  const o1 = orient(a1, a2, b1);
  const o2 = orient(a1, a2, b2);
  const o3 = orient(b1, b2, a1);
  const o4 = orient(b1, b2, a2);

  return ((o1 > 1e-4 && o2 < -1e-4) || (o1 < -1e-4 && o2 > 1e-4)) &&
    ((o3 > 1e-4 && o4 < -1e-4) || (o3 < -1e-4 && o4 > 1e-4));
}

export function countContourSelfIntersections(d: string): number {
  const polys = flattenSvgPathToSubpaths(d, 8);
  let hits = 0;

  for (const pts of polys) {
    if (pts.length < 4) continue;
    const edgeCount = pts.length - 1;
    for (let i = 0; i < edgeCount; i++) {
      const a1 = pts[i];
      const a2 = pts[i + 1];
      for (let j = i + 2; j < edgeCount; j++) {
        if (i === 0 && j === edgeCount - 1) continue;
        const b1 = pts[j];
        const b2 = pts[j + 1];
        if (segmentsProperlyIntersect(a1, a2, b1, b2)) {
          hits++;
          if (hits >= 25) return hits;
        }
      }
    }
  }
  return hits;
}

function smoothContour(
  segments: PathSegment[],
  curveSimplifyTolerance: number,
  straightenThresholdDeg: number
): { d: string; areaEstimate: number; nodeCount: number; selfIntersectionCount: number } {
  if (!segments || segments.length === 0) {
    return { d: '', areaEstimate: 0, nodeCount: 0, selfIntersectionCount: 0 };
  }

  const steps: CubicSegment[] = [];
  const first = segments[0];
  const startPt: Point2D = { x: first.x, y: first.y };
  let currPt: Point2D = { ...startPt };

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.type === 'POINT') {
      const next = { x: seg.x, y: seg.y };
      if (dist(currPt, next) > 0.25) {
        steps.push({ type: 'L', p0: { ...currPt }, p1: next });
        currPt = next;
      }
    } else if (seg.type === 'CURVE') {
      const next = { x: seg.x, y: seg.y };
      const c1 = { x: seg.x1, y: seg.y1 };
      const c2 = { x: seg.x2, y: seg.y2 };
      const d1 = pointToLineDistance(c1, currPt, next);
      const d2 = pointToLineDistance(c2, currPt, next);
      if (Math.max(d1, d2) <= Math.max(0.45, curveSimplifyTolerance * 0.55)) {
        steps.push({ type: 'L', p0: { ...currPt }, p1: next });
      } else {
        steps.push({ type: 'C', p0: { ...currPt }, c1, c2, p1: next });
      }
      currPt = next;
    }
  }

  if (dist(currPt, startPt) > 0.25) {
    steps.push({ type: 'L', p0: { ...currPt }, p1: { ...startPt } });
  }

  if (steps.length === 0) {
    return { d: '', areaEstimate: 0, nodeCount: 0, selfIntersectionCount: 0 };
  }

  // Merge nearly-collinear consecutive line segments only (preserves Bezier curves and sharp corners)
  const merged: CubicSegment[] = [];
  const lineTol = Math.max(0.4, curveSimplifyTolerance);

  for (const step of steps) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === 'L' && step.type === 'L') {
      const lenPrev = dist(prev.p0, prev.p1);
      const lenStep = dist(step.p0, step.p1);
      const dx1 = prev.p1.x - prev.p0.x;
      const dy1 = prev.p1.y - prev.p0.y;
      const dx2 = step.p1.x - step.p0.x;
      const dy2 = step.p1.y - step.p0.y;
      const dot = dx1 * dx2 + dy1 * dy2;
      const cos = lenPrev > 0.1 && lenStep > 0.1 ? dot / (lenPrev * lenStep) : 1;
      // Preserve sharp corners (~90 deg or acute) while merging shallow bumps along straight edges
      if (cos > 0.72) {
        const deviation = pointToLineDistance(prev.p1, prev.p0, step.p1);
        if (deviation <= lineTol) {
          prev.p1 = { ...step.p1 };
          continue;
        }
      }
    }
    merged.push({
      ...step,
      p0: { ...step.p0 },
      p1: { ...step.p1 },
      c1: step.c1 ? { ...step.c1 } : undefined,
      c2: step.c2 ? { ...step.c2 } : undefined,
    });
  }

  if (straightenThresholdDeg > 0) {
    const tanMax = Math.tan((straightenThresholdDeg * Math.PI) / 180);
    for (let i = 0; i < merged.length; i++) {
      const seg = merged[i];
      if (seg.type !== 'L') continue;
      const dx = seg.p1.x - seg.p0.x;
      const dy = seg.p1.y - seg.p0.y;
      const len = Math.hypot(dx, dy);
      if (len < 6) continue;

      if (Math.abs(dy) <= Math.abs(dx) * tanMax) {
        const midY = (seg.p0.y + seg.p1.y) / 2;
        seg.p0.y = midY;
        seg.p1.y = midY;
        const prev = merged[(i - 1 + merged.length) % merged.length];
        const next = merged[(i + 1) % merged.length];
        prev.p1.y = midY;
        next.p0.y = midY;
      } else if (Math.abs(dx) <= Math.abs(dy) * tanMax) {
        const midX = (seg.p0.x + seg.p1.x) / 2;
        seg.p0.x = midX;
        seg.p1.x = midX;
        const prev = merged[(i - 1 + merged.length) % merged.length];
        const next = merged[(i + 1) % merged.length];
        prev.p1.x = midX;
        next.p0.x = midX;
      }
    }
  }

  let area2 = 0;
  for (const s of merged) {
    area2 += s.p0.x * s.p1.y - s.p1.x * s.p0.y;
  }
  const areaEstimate = Math.abs(area2) * 0.5;

  const parts: string[] = [`M ${merged[0].p0.x.toFixed(2)} ${merged[0].p0.y.toFixed(2)}`];
  for (const s of merged) {
    if (s.type === 'L') {
      parts.push(`L ${s.p1.x.toFixed(2)} ${s.p1.y.toFixed(2)}`);
    } else if (s.c1 && s.c2) {
      parts.push(
        `C ${s.c1.x.toFixed(2)} ${s.c1.y.toFixed(2)} ${s.c2.x.toFixed(2)} ${s.c2.y.toFixed(
          2
        )} ${s.p1.x.toFixed(2)} ${s.p1.y.toFixed(2)}`
      );
    }
  }
  parts.push('Z');
  const d = parts.join(' ');
  const selfIntersectionCount = countContourSelfIntersections(d);
  return { d, areaEstimate, nodeCount: merged.length, selfIntersectionCount };
}

function countPathCommands(d: string): number {
  const matches = d.match(/[MLCQZ]/gi);
  return matches ? matches.length : 0;
}

function cropImageDataUrl(
  sourceImg: HTMLImageElement | null,
  x: number,
  y: number,
  w: number,
  h: number
): string {
  if (!sourceImg) return '';
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(sourceImg, x, y, w, h, 0, 0, w, h);
  return c.toDataURL('image/png');
}

/**
 * Computes 1000 UPM Y-up fontPathD using shared row cap-height & baseline,
 * exact smoothed contour bounding box for rhythmic sidebearings,
 * and optional optical overshoot for rounded Hebrew/Latin glyphs (ס, ע, ם, O, C).
 */
export function computeNormalizedFontPathD(
  smoothSvgPath: string,
  bbox: BoundingBox,
  rowBaselineY: number,
  rowCapHeight: number,
  leftSideBearing: number,
  verticalOffset: number,
  scalePercent: number,
  settings: VectorSmoothSettings,
  char = '',
  rightSideBearing?: number
): { fontPathD: string; advanceWidth: number; resolvedRightSideBearing: number } {
  const pad = 4;
  const effectiveCapH = settings.autoBaseline
    ? Math.max(16, rowCapHeight)
    : Math.max(16, bbox.height);
  const glyphMultiplier = Math.max(0.25, Math.min(2.5, (scalePercent || 100) / 100));
  const scale = (settings.targetCapHeight / effectiveCapH) * glyphMultiplier;

  const baselinePixelY = settings.autoBaseline ? rowBaselineY : bbox.y + bbox.height;
  const y0 = Math.max(0, bbox.y - pad);
  const x0 = Math.max(0, bbox.x - pad);

  const lsb = Math.max(-500, Math.min(800, leftSideBearing));
  const fallbackRsb =
    typeof rightSideBearing === 'number' && Number.isFinite(rightSideBearing)
      ? Math.max(-500, Math.min(800, rightSideBearing))
      : Math.max(20, lsb);

  if (!smoothSvgPath.trim()) {
    return {
      fontPathD: '',
      advanceWidth: Math.max(80, Math.round(lsb + fallbackRsb + 200)),
      resolvedRightSideBearing: fallbackRsb,
    };
  }

  // Measure actual smoothed SVG path bounds so sidebearings match true vector ink edges
  const localBounds = measureSvgPathBounds(smoothSvgPath);
  const contourMinX = localBounds.valid ? localBounds.minX : bbox.x - x0;
  const contourWidthPx = localBounds.valid ? Math.max(1, localBounds.maxX - localBounds.minX) : bbox.width;

  const glyphInnerW = contourWidthPx * scale;
  const rsb = fallbackRsb;
  const advanceWidth = Math.max(40, Math.round(lsb + glyphInnerW + rsb));

  const translateX = lsb - contourMinX * scale;
  let translateY = (baselinePixelY - y0) * scale + verticalOffset;
  let scaleY = -scale;

  // Optical overshoot: round characters slightly exceed baseline/capHeight (+14 / -14 UPM)
  if ((settings.opticalOvershoot ?? true) && char && ROUND_OVERSHOOT_CHARS.has(char)) {
    const rawHeightUpm = localBounds.valid ? (localBounds.maxY - localBounds.minY) * scale : settings.targetCapHeight;
    if (rawHeightUpm > 120) {
      const targetOv = Math.max(8, Math.min(18, rawHeightUpm * 0.024));
      const ovFactor = (rawHeightUpm + targetOv * 2) / rawHeightUpm;
      const rawBottomY = localBounds.valid
        ? (baselinePixelY - (y0 + localBounds.maxY)) * scale + verticalOffset
        : 0;
      const midY = rawBottomY + rawHeightUpm * 0.5;
      scaleY = -scale * ovFactor;
      translateY = midY + (translateY - midY) * ovFactor;
    }
  }

  const fontPathD = svgpath(smoothSvgPath)
    .abs()
    .scale(scale, scaleY)
    .translate(translateX, translateY)
    .round(1)
    .toString();

  return { fontPathD, advanceWidth, resolvedRightSideBearing: rsb };
}

/**
 * Estimates optical left/right overhang of an already-normalized 1000 UPM glyph path
 * so hollow/open glyphs (e.g. ר, ד, ל, כ, ה) start cleanly spaced even when kerning is disabled.
 */
function computeOpticalAutoBearings(
  fontPathD: string,
  baseSideBearing: number,
  advanceWidth: number,
  targetCapHeight = 700,
  char = ''
): { leftSideBearing: number; rightSideBearing: number } {
  const safeBase = Math.max(24, Math.round(baseSideBearing));
  if (!fontPathD.trim() || typeof document === 'undefined') {
    return { leftSideBearing: safeBase, rightSideBearing: safeBase };
  }

  const bounds = measureSvgPathBounds(fontPathD);
  if (!bounds.valid) {
    return { leftSideBearing: safeBase, rightSideBearing: safeBase };
  }

  const SIZE = 144;
  // Tight dynamic X/Y bounds so tall ascenders (like ל > 860 UPM) and deep descenders are never clipped
  const padX = Math.max(40, Math.round((bounds.maxX - bounds.minX) * 0.12));
  const xMin = Math.floor(Math.min(bounds.minX, 0)) - padX;
  const xMax = Math.ceil(Math.max(bounds.maxX, advanceWidth)) + padX;
  const X_RANGE = Math.max(240, xMax - xMin);

  const yMin = Math.floor(Math.min(bounds.minY, -80)) - 20;
  const yMax = Math.ceil(Math.max(bounds.maxY, targetCapHeight + 60)) + 20;
  const Y_RANGE = Math.max(240, yMax - yMin);

  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { leftSideBearing: safeBase, rightSideBearing: safeBase };

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SIZE, SIZE);

  const abs = svgpath(fontPathD).abs().unshort().unarc().toString();
  const tokens = abs.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return { leftSideBearing: safeBase, rightSideBearing: safeBase };

  ctx.save();
  ctx.translate(0, SIZE);
  ctx.scale(SIZE / X_RANGE, -(SIZE / Y_RANGE));
  ctx.translate(-xMin, -yMin);
  ctx.fillStyle = '#000000';
  ctx.beginPath();
  let i = 0;
  let cmd = '';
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
      ctx.moveTo(Number(tokens[i++]), Number(tokens[i++]));
      cmd = 'L';
    } else if (cmd === 'L') {
      ctx.lineTo(Number(tokens[i++]), Number(tokens[i++]));
    } else if (cmd === 'C') {
      ctx.bezierCurveTo(
        Number(tokens[i++]),
        Number(tokens[i++]),
        Number(tokens[i++]),
        Number(tokens[i++]),
        Number(tokens[i++]),
        Number(tokens[i++])
      );
    } else if (cmd === 'Q') {
      ctx.quadraticCurveTo(
        Number(tokens[i++]),
        Number(tokens[i++]),
        Number(tokens[i++]),
        Number(tokens[i++])
      );
    } else {
      i++;
    }
  }
  ctx.fill('evenodd');
  ctx.restore();

  const data = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const bodyLeftEdges: number[] = [];
  const bodyRightEdges: number[] = [];
  const allLeftEdges: number[] = [];
  const allRightEdges: number[] = [];

  // Restrict optical overhang profiling to the core body band so tall ascenders (ל)
  // or deep descenders (ך, ן, ף, ץ, ק) do not distort the main glyph's sidebearings.
  const coreLowY = 0;
  const coreHighY = Math.max(240, targetCapHeight);
  const slices = 48;

  for (let s = 0; s < slices; s++) {
    const py0 = Math.floor((s / slices) * SIZE);
    const py1 = Math.max(py0 + 1, Math.floor(((s + 1) / slices) * SIZE));
    let minPx = SIZE;
    let maxPx = -1;
    for (let y = py0; y < py1; y++) {
      const row = y * SIZE;
      for (let x = 0; x < SIZE; x++) {
        if (data[(row + x) * 4] < 128) {
          if (x < minPx) minPx = x;
          if (x > maxPx) maxPx = x;
        }
      }
    }
    if (maxPx >= minPx) {
      const leftUpm = xMin + (minPx / SIZE) * X_RANGE;
      const rightUpm = xMin + (maxPx / SIZE) * X_RANGE;
      const distL = leftUpm - bounds.minX;
      const distR = bounds.maxX - rightUpm;
      allLeftEdges.push(distL);
      allRightEdges.push(distR);

      const midPy = (py0 + py1) * 0.5;
      const sliceY = yMax - (midPy / SIZE) * Y_RANGE;
      if (sliceY >= coreLowY && sliceY <= coreHighY) {
        bodyLeftEdges.push(distL);
        bodyRightEdges.push(distR);
      }
    }
  }

  const useLeft = bodyLeftEdges.length >= 6 ? bodyLeftEdges : allLeftEdges;
  const useRight = bodyRightEdges.length >= 6 ? bodyRightEdges : allRightEdges;

  if (useLeft.length === 0 || useRight.length === 0) {
    return { leftSideBearing: safeBase, rightSideBearing: safeBase };
  }

  useLeft.sort((a, b) => a - b);
  useRight.sort((a, b) => a - b);
  const pLeft = useLeft[Math.floor(useLeft.length * 0.25)] ?? 0;
  const pRight = useRight[Math.floor(useRight.length * 0.25)] ?? 0;

  // Measure overhang strictly relative to the core body's true left/right edge
  const overhangL = Math.max(0, pLeft - useLeft[0]);
  const overhangR = Math.max(0, pRight - useRight[0]);

  // Extra protection for ascender/curved glyphs like ל so the curved belly never jams into neighbors
  const isLamed = char === 'ל';
  const maxPull = isLamed ? Math.min(18, safeBase * 0.22) : Math.min(28, safeBase * 0.35);
  const pullWeight = isLamed ? 0.14 : 0.24;
  const minBearing = isLamed
    ? Math.max(24, Math.round(safeBase * 0.65))
    : Math.max(18, Math.round(safeBase * 0.45));

  const lsb = Math.max(minBearing, Math.round(safeBase - Math.min(maxPull, overhangL * pullWeight)));
  const rsb = Math.max(minBearing, Math.round(safeBase - Math.min(maxPull, overhangR * pullWeight)));
  return { leftSideBearing: lsb, rightSideBearing: rsb };
}

/**
 * Estimates median interior stroke width (in pixels) via Chamfer 3-4 distance to background
 * so we can report stroke-weight consistency across the font and style punctuation/Niqqud.
 */
function estimateBitmapStrokeWeight(src: Uint8Array | number[], w: number, h: number): number {
  const INF = 1e6;
  const dist = new Int32Array(w * h);

  for (let i = 0; i < w * h; i++) {
    dist[i] = src[i] === 0 ? 0 : INF;
  }

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[idx - 1] + 3);
      if (y > 0) {
        d = Math.min(d, dist[idx - w] + 3);
        if (x > 0) d = Math.min(d, dist[idx - w - 1] + 4);
        if (x + 1 < w) d = Math.min(d, dist[idx - w + 1] + 4);
      }
      dist[idx] = d;
    }
  }

  for (let y = h - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x--) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x + 1 < w) d = Math.min(d, dist[idx + 1] + 3);
      if (y + 1 < h) {
        d = Math.min(d, dist[idx + w] + 3);
        if (x + 1 < w) d = Math.min(d, dist[idx + w + 1] + 4);
        if (x > 0) d = Math.min(d, dist[idx + w - 1] + 4);
      }
      dist[idx] = d;
    }
  }

  // Collect ridge / local-maximum interior half-widths
  const ridgeValues: number[] = [];
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const d = dist[idx];
      if (d <= 0 || d >= INF) continue;
      if (
        d >= dist[idx - 1] &&
        d >= dist[idx + 1] &&
        d >= dist[idx - w] &&
        d >= dist[idx + w]
      ) {
        ridgeValues.push((d / 3) * 2);
      }
    }
  }

  if (ridgeValues.length === 0) return 0;
  ridgeValues.sort((a, b) => a - b);
  return Number(ridgeValues[Math.floor(ridgeValues.length * 0.55)].toFixed(1));
}

/**
 * Adjusts stroke thickness on a single isolated glyph bitmap using a 2-pass Chamfer 3-4 distance
 * transform so strokes thicken/thin uniformly in all directions without bridging neighboring glyphs.
 */
function applyFontWeightMorphology(
  src: Uint8Array,
  w: number,
  h: number,
  fontWeightDelta: number
): Uint8Array {
  if (!fontWeightDelta || Math.abs(fontWeightDelta) < 0.1) return src;
  const radiusPx = 0.55 + Math.abs(fontWeightDelta) * 0.65;
  const thresh = Math.round(radiusPx * 3);
  const INF = 1e6;
  const dist = new Int32Array(w * h);

  const runWeight = (isDilate: boolean, cutoff: number): Uint8Array => {
    const targetVal = isDilate ? 1 : 0;
    for (let i = 0; i < w * h; i++) {
      dist[i] = src[i] === targetVal ? 0 : INF;
    }

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x;
        let d = dist[idx];
        if (d === 0) continue;
        if (x > 0) d = Math.min(d, dist[idx - 1] + 3);
        if (y > 0) {
          d = Math.min(d, dist[idx - w] + 3);
          if (x > 0) d = Math.min(d, dist[idx - w - 1] + 4);
          if (x + 1 < w) d = Math.min(d, dist[idx - w + 1] + 4);
        }
        dist[idx] = d;
      }
    }

    for (let y = h - 1; y >= 0; y--) {
      const row = y * w;
      for (let x = w - 1; x >= 0; x--) {
        const idx = row + x;
        let d = dist[idx];
        if (x + 1 < w) d = Math.min(d, dist[idx + 1] + 3);
        if (y + 1 < h) {
          d = Math.min(d, dist[idx + w] + 3);
          if (x + 1 < w) d = Math.min(d, dist[idx + w + 1] + 4);
          if (x > 0) d = Math.min(d, dist[idx + w - 1] + 4);
        }
        dist[idx] = d;
      }
    }

    const out = new Uint8Array(w * h);
    if (isDilate) {
      for (let i = 0; i < w * h; i++) {
        out[i] = dist[i] <= cutoff ? 1 : 0;
      }
    } else {
      for (let i = 0; i < w * h; i++) {
        out[i] = src[i] === 1 && dist[i] > cutoff ? 1 : 0;
      }
    }
    return out;
  };

  if (fontWeightDelta > 0) {
    return runWeight(true, thresh);
  }

  let origInk = 0;
  for (let i = 0; i < src.length; i++) origInk += src[i];
  for (let t = thresh; t >= 3; t -= 1) {
    const eroded = runWeight(false, t);
    let remInk = 0;
    for (let i = 0; i < eroded.length; i++) remInk += eroded[i];
    if (remInk >= Math.max(8, origInk * 0.2)) {
      return eroded;
    }
  }
  return src;
}

export function vectorizeGlyphFromBinary(
  binary: Uint8Array,
  imgWidth: number,
  imgHeight: number,
  bbox: BoundingBox,
  rowBaselineY: number,
  rowCapHeight: number,
  index: number,
  assignedChar: string,
  settings: VectorSmoothSettings,
  originalImageEl?: HTMLImageElement | null,
  verticalOffset = 0,
  scalePercent = 100
): ExtractedGlyph {
  const weightDelta = settings.fontWeightDelta ?? 0;
  const workPad =
    weightDelta > 0
      ? Math.max(6, Math.ceil(0.6 + weightDelta * 0.65) + 5)
      : 4;

  const baseX0 = Math.max(0, bbox.x - 4);
  const baseY0 = Math.max(0, bbox.y - 4);
  const x0 = Math.max(0, bbox.x - workPad);
  const y0 = Math.max(0, bbox.y - workPad);
  const x1 = Math.min(imgWidth, bbox.x + bbox.width + workPad);
  const y1 = Math.min(imgHeight, bbox.y + bbox.height + workPad);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const shiftX = x0 - baseX0;
  const shiftY = y0 - baseY0;

  const baseBitmap = new Bitmap(w, h);
  for (let y = 0; y < h; y++) {
    const srcRow = (y0 + y) * imgWidth;
    const dstRow = y * w;
    for (let x = 0; x < w; x++) {
      baseBitmap.data[dstRow + x] = binary[srcRow + x0 + x];
    }
  }

  const rawPaths = traceBitmap(baseBitmap, {
    turnpolicy: 'minority',
    turdsize: 2,
    optcurve: false,
    alphamax: 0.4,
    opttolerance: 0.05,
  });
  const rawSvgMarkup = getSVG(rawPaths, 1);
  const rawMatch = rawSvgMarkup.match(/d="([^"]*)"/);
  const rawTraceD = rawMatch ? rawMatch[1] : '';
  const rawSvgPath =
    rawTraceD && (shiftX !== 0 || shiftY !== 0)
      ? svgpath(rawTraceD).translate(shiftX, shiftY).round(2).toString()
      : rawTraceD;

  const weightedData = applyFontWeightMorphology(
    baseBitmap.data instanceof Uint8Array ? baseBitmap.data : new Uint8Array(baseBitmap.data),
    w,
    h,
    weightDelta
  );
  const strokeWeightPx = estimateBitmapStrokeWeight(weightedData, w, h);

  const bitmap = new Bitmap(w, h);
  for (let i = 0; i < weightedData.length; i++) {
    bitmap.data[i] = weightedData[i];
  }

  const smoothPaths = traceBitmap(bitmap, {
    turnpolicy: 'minority',
    turdsize: settings.turdSize,
    optcurve: true,
    alphamax: settings.alphaMax,
    opttolerance: settings.optTolerance,
  });

  const subpaths = getPaths(smoothPaths);
  const contours: GlyphContour[] = subpaths
    .map((sp, cIdx) => {
      const res = smoothContour(
        sp,
        settings.curveSimplifyTolerance,
        settings.straightenThresholdDeg
      );
      const shiftedD =
        res.d && (shiftX !== 0 || shiftY !== 0)
          ? svgpath(res.d).translate(shiftX, shiftY).round(2).toString()
          : res.d;
      return {
        id: `c-${cIdx}`,
        d: shiftedD,
        nodeCount: res.nodeCount,
        areaEstimate: res.areaEstimate,
        enabled: Boolean(shiftedD),
        selfIntersectionCount: res.selfIntersectionCount,
      };
    })
    .filter((c) => c.d.length > 0);

  const smoothSvgPath = contours
    .filter((c) => c.enabled)
    .map((c) => c.d)
    .join(' ');

  const totalSelfIntersections = contours
    .filter((c) => c.enabled)
    .reduce((acc, c) => acc + (c.selfIntersectionCount ?? 0), 0);

  const char = assignedChar || String.fromCharCode(65 + (index % 26));
  const unicode = char.codePointAt(0) ?? 65;

  const baseLsb = settings.sideBearing;
  const initialNorm = computeNormalizedFontPathD(
    smoothSvgPath,
    bbox,
    rowBaselineY,
    rowCapHeight,
    baseLsb,
    verticalOffset,
    scalePercent,
    settings,
    char
  );
  const optical = computeOpticalAutoBearings(
    initialNorm.fontPathD,
    baseLsb,
    initialNorm.advanceWidth,
    settings.targetCapHeight,
    char
  );
  const lsb = optical.leftSideBearing;
  const rsb = optical.rightSideBearing;
  const { fontPathD, advanceWidth } = computeNormalizedFontPathD(
    smoothSvgPath,
    bbox,
    rowBaselineY,
    rowCapHeight,
    lsb,
    verticalOffset,
    scalePercent,
    settings,
    char,
    rsb
  );

  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = w;
  previewCanvas.height = h;
  const pCtx = previewCanvas.getContext('2d');
  let previewDataUrl = '';
  if (pCtx) {
    const imgData = pCtx.createImageData(w, h);
    for (let i = 0; i < bitmap.data.length; i++) {
      const v = bitmap.data[i] === 1 ? 20 : 255;
      imgData.data[i * 4] = v;
      imgData.data[i * 4 + 1] = v;
      imgData.data[i * 4 + 2] = v;
      imgData.data[i * 4 + 3] = 255;
    }
    pCtx.putImageData(imgData, 0, 0);
    previewDataUrl = previewCanvas.toDataURL('image/png');
  }

  const rawPreviewDataUrl = cropImageDataUrl(originalImageEl ?? null, x0, y0, w, h) || previewDataUrl;

  return {
    id: `glyph-${index}`,
    char,
    unicode,
    name: `uni${unicode.toString(16).toUpperCase().padStart(4, '0')}`,
    bbox,
    rowBaselineY,
    rowCapHeight,
    verticalOffset,
    scalePercent,
    rawSvgPath,
    contours,
    smoothSvgPath,
    fontPathD,
    advanceWidth,
    leftSideBearing: lsb,
    rightSideBearing: rsb,
    nodeCountRaw: countPathCommands(rawSvgPath),
    nodeCountSmooth: countPathCommands(smoothSvgPath),
    contourCount: contours.filter((c) => c.enabled).length,
    strokeWeightPx,
    hasSelfIntersection: totalSelfIntersections > 0,
    selfIntersectionCount: totalSelfIntersections,
    previewDataUrl,
    rawPreviewDataUrl,
    enabled: Boolean(fontPathD && bbox.height > 0),
  };
}

export function rebuildGlyphFromContours(
  glyph: ExtractedGlyph,
  contours: GlyphContour[],
  settings: VectorSmoothSettings
): Partial<ExtractedGlyph> {
  const activeContours = contours.filter((c) => c.enabled);
  const smoothSvgPath = activeContours.map((c) => c.d).join(' ');
  const totalSelfIntersections = activeContours.reduce(
    (acc, c) => acc + (c.selfIntersectionCount ?? countContourSelfIntersections(c.d)),
    0
  );

  const { fontPathD, advanceWidth, resolvedRightSideBearing } = computeNormalizedFontPathD(
    smoothSvgPath,
    glyph.bbox,
    glyph.rowBaselineY,
    glyph.rowCapHeight,
    glyph.leftSideBearing,
    glyph.verticalOffset,
    glyph.scalePercent,
    settings,
    glyph.char,
    glyph.rightSideBearing
  );

  return {
    contours,
    smoothSvgPath,
    fontPathD,
    advanceWidth,
    rightSideBearing: resolvedRightSideBearing,
    nodeCountSmooth: countPathCommands(smoothSvgPath),
    contourCount: activeContours.length,
    hasSelfIntersection: totalSelfIntersections > 0,
    selfIntersectionCount: totalSelfIntersections,
  };
}

export function rebuildFontPathD(
  glyph: ExtractedGlyph,
  settings: VectorSmoothSettings
): { fontPathD: string; advanceWidth: number; resolvedRightSideBearing: number } {
  return computeNormalizedFontPathD(
    glyph.smoothSvgPath,
    glyph.bbox,
    glyph.rowBaselineY,
    glyph.rowCapHeight,
    glyph.leftSideBearing,
    glyph.verticalOffset,
    glyph.scalePercent,
    settings,
    glyph.char,
    glyph.rightSideBearing
  );
}

export function extractVisualNodes(d: string): {
  anchors: Array<{ x: number; y: number }>;
  handles: Array<{ ax: number; ay: number; hx: number; hy: number }>;
} {
  const anchors: Array<{ x: number; y: number }> = [];
  const handles: Array<{ ax: number; ay: number; hx: number; hy: number }> = [];
  if (!d) return { anchors, handles };

  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)/g);
  if (!tokens) return { anchors, handles };

  let i = 0;
  let cmd = '';
  let currX = 0;
  let currY = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') continue;
    }

    if (cmd === 'M' || cmd === 'L') {
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      anchors.push({ x, y });
      currX = x;
      currY = y;
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'C') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      handles.push({ ax: currX, ay: currY, hx: x1, hy: y1 });
      handles.push({ ax: x, ay: y, hx: x2, hy: y2 });
      anchors.push({ x, y });
      currX = x;
      currY = y;
    } else {
      i++;
    }
  }

  return { anchors, handles };
}

export interface EditableAnchor {
  contourId: string;
  anchorIndex: number;
  x: number;
  y: number;
}

function parseClosedContourSegments(d: string): CubicSegment[] {
  if (!d || !d.trim()) return [];
  const abs = svgpath(d).abs().unshort().unarc().toString();
  const tokens = abs.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return [];

  const segs: CubicSegment[] = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let started = false;

  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        if (started && dist({ x: cx, y: cy }, { x: sx, y: sy }) > 0.25) {
          segs.push({ type: 'L', p0: { x: cx, y: cy }, p1: { x: sx, y: sy } });
        }
        break;
      }
    }

    if (cmd === 'M') {
      if (started) break;
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      sx = cx;
      sy = cy;
      started = true;
      cmd = 'L';
    } else if (cmd === 'L') {
      const nx = Number(tokens[i++]);
      const ny = Number(tokens[i++]);
      if (dist({ x: cx, y: cy }, { x: nx, y: ny }) > 0.15) {
        segs.push({ type: 'L', p0: { x: cx, y: cy }, p1: { x: nx, y: ny } });
        cx = nx;
        cy = ny;
      }
    } else if (cmd === 'H') {
      const nx = Number(tokens[i++]);
      if (Math.abs(nx - cx) > 0.15) {
        segs.push({ type: 'L', p0: { x: cx, y: cy }, p1: { x: nx, y: cy } });
        cx = nx;
      }
    } else if (cmd === 'V') {
      const ny = Number(tokens[i++]);
      if (Math.abs(ny - cy) > 0.15) {
        segs.push({ type: 'L', p0: { x: cx, y: cy }, p1: { x: cx, y: ny } });
        cy = ny;
      }
    } else if (cmd === 'C') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      const nx = Number(tokens[i++]);
      const ny = Number(tokens[i++]);
      segs.push({
        type: 'C',
        p0: { x: cx, y: cy },
        c1: { x: x1, y: y1 },
        c2: { x: x2, y: y2 },
        p1: { x: nx, y: ny },
      });
      cx = nx;
      cy = ny;
    } else if (cmd === 'Q') {
      const qx = Number(tokens[i++]);
      const qy = Number(tokens[i++]);
      const nx = Number(tokens[i++]);
      const ny = Number(tokens[i++]);
      segs.push({
        type: 'C',
        p0: { x: cx, y: cy },
        c1: { x: cx + ((qx - cx) * 2) / 3, y: cy + ((qy - cy) * 2) / 3 },
        c2: { x: nx + ((qx - nx) * 2) / 3, y: ny + ((qy - ny) * 2) / 3 },
        p1: { x: nx, y: ny },
      });
      cx = nx;
      cy = ny;
    } else {
      i++;
    }
  }

  return segs;
}

function serializeClosedSegments(segs: CubicSegment[]): {
  d: string;
  areaEstimate: number;
  nodeCount: number;
  selfIntersectionCount: number;
} {
  if (segs.length < 3) {
    return { d: '', areaEstimate: 0, nodeCount: 0, selfIntersectionCount: 0 };
  }
  const parts: string[] = [`M ${segs[0].p0.x.toFixed(2)} ${segs[0].p0.y.toFixed(2)}`];
  let area2 = 0;
  for (const s of segs) {
    area2 += s.p0.x * s.p1.y - s.p1.x * s.p0.y;
    if (s.type === 'L' || !s.c1 || !s.c2) {
      parts.push(`L ${s.p1.x.toFixed(2)} ${s.p1.y.toFixed(2)}`);
    } else {
      parts.push(
        `C ${s.c1.x.toFixed(2)} ${s.c1.y.toFixed(2)} ${s.c2.x.toFixed(2)} ${s.c2.y.toFixed(
          2
        )} ${s.p1.x.toFixed(2)} ${s.p1.y.toFixed(2)}`
      );
    }
  }
  parts.push('Z');
  const d = parts.join(' ');
  return {
    d,
    areaEstimate: Math.abs(area2) * 0.5,
    nodeCount: segs.length,
    selfIntersectionCount: countContourSelfIntersections(d),
  };
}

function bridgeSegmentsAfterRemovingVertex(prevSeg: CubicSegment, nextSeg: CubicSegment): CubicSegment {
  if (prevSeg.type === 'L' && nextSeg.type === 'L') {
    return { type: 'L', p0: { ...prevSeg.p0 }, p1: { ...nextSeg.p1 } };
  }
  if (prevSeg.type === 'C' && nextSeg.type === 'C' && prevSeg.c1 && nextSeg.c2) {
    return {
      type: 'C',
      p0: { ...prevSeg.p0 },
      c1: { ...prevSeg.c1 },
      c2: { ...nextSeg.c2 },
      p1: { ...nextSeg.p1 },
    };
  }
  if (prevSeg.type === 'C' && prevSeg.c1) {
    return {
      type: 'C',
      p0: { ...prevSeg.p0 },
      c1: { ...prevSeg.c1 },
      c2: {
        x: nextSeg.p1.x + (prevSeg.p1.x - nextSeg.p1.x) * 0.35,
        y: nextSeg.p1.y + (prevSeg.p1.y - nextSeg.p1.y) * 0.35,
      },
      p1: { ...nextSeg.p1 },
    };
  }
  return {
    type: 'C',
    p0: { ...prevSeg.p0 },
    c1: {
      x: prevSeg.p0.x + (nextSeg.p0.x - prevSeg.p0.x) * 0.35,
      y: prevSeg.p0.y + (nextSeg.p0.y - prevSeg.p0.y) * 0.35,
    },
    c2: nextSeg.c2 ? { ...nextSeg.c2 } : { ...nextSeg.p1 },
    p1: { ...nextSeg.p1 },
  };
}

export function extractEditableAnchors(contours: GlyphContour[]): EditableAnchor[] {
  const result: EditableAnchor[] = [];
  for (const c of contours) {
    if (!c.enabled) continue;
    const segs = parseClosedContourSegments(c.d);
    segs.forEach((s, idx) => {
      result.push({
        contourId: c.id,
        anchorIndex: idx,
        x: s.p0.x,
        y: s.p0.y,
      });
    });
  }
  return result;
}

export function deleteAnchorPointFromContours(
  contours: GlyphContour[],
  contourId: string,
  anchorIndex: number
): GlyphContour[] {
  const nextContours: GlyphContour[] = [];

  for (const c of contours) {
    if (c.id !== contourId) {
      nextContours.push(c);
      continue;
    }
    const segs = parseClosedContourSegments(c.d);
    if (segs.length <= 3) {
      // Removing a point from a 3-point polygon removes the collapsed contour completely
      continue;
    }

    const idx = ((anchorIndex % segs.length) + segs.length) % segs.length;
    const prevIdx = (idx - 1 + segs.length) % segs.length;
    const bridged = bridgeSegmentsAfterRemovingVertex(segs[prevIdx], segs[idx]);

    let updatedSegs: CubicSegment[];
    if (idx === 0) {
      updatedSegs = [bridged, ...segs.slice(1, segs.length - 1)];
    } else {
      updatedSegs = [...segs];
      updatedSegs.splice(prevIdx, 2, bridged);
    }

    const serialized = serializeClosedSegments(updatedSegs);
    if (serialized.d) {
      nextContours.push({
        ...c,
        d: serialized.d,
        nodeCount: serialized.nodeCount,
        areaEstimate: serialized.areaEstimate,
        selfIntersectionCount: serialized.selfIntersectionCount,
      });
    }
  }

  return nextContours;
}

export function deleteAnchorsNearPoint(
  contours: GlyphContour[],
  x: number,
  y: number,
  radius: number
): GlyphContour[] {
  let current = contours;
  let safety = 0;

  while (safety < 24) {
    safety++;
    const anchors = extractEditableAnchors(current);
    let closest: EditableAnchor | null = null;
    let closestDist = radius;
    for (const a of anchors) {
      const d = Math.hypot(a.x - x, a.y - y);
      if (d <= closestDist) {
        closestDist = d;
        closest = a;
      }
    }
    if (!closest) break;
    current = deleteAnchorPointFromContours(current, closest.contourId, closest.anchorIndex);
  }

  return current;
}

export interface EditableAnchorNode {
  contourId: string;
  anchorIndex: number;
  x: number;
  y: number;
  inHandle: { x: number; y: number } | null;
  outHandle: { x: number; y: number } | null;
  inSegmentType: 'L' | 'C';
  outSegmentType: 'L' | 'C';
}

export function extractEditableNodesWithHandles(contours: GlyphContour[]): EditableAnchorNode[] {
  const result: EditableAnchorNode[] = [];
  for (const c of contours) {
    if (!c.enabled) continue;
    const segs = parseClosedContourSegments(c.d);
    if (segs.length === 0) continue;
    for (let idx = 0; idx < segs.length; idx++) {
      const seg = segs[idx];
      const prevSeg = segs[(idx - 1 + segs.length) % segs.length];
      result.push({
        contourId: c.id,
        anchorIndex: idx,
        x: seg.p0.x,
        y: seg.p0.y,
        inHandle: prevSeg.type === 'C' && prevSeg.c2 ? { ...prevSeg.c2 } : null,
        outHandle: seg.type === 'C' && seg.c1 ? { ...seg.c1 } : null,
        inSegmentType: prevSeg.type,
        outSegmentType: seg.type,
      });
    }
  }
  return result;
}

export function moveAnchorPointInContours(
  contours: GlyphContour[],
  contourId: string,
  anchorIndex: number,
  nextX: number,
  nextY: number,
  moveAttachedHandles = true
): GlyphContour[] {
  return contours.map((c) => {
    if (c.id !== contourId) return c;
    const segs = parseClosedContourSegments(c.d);
    if (segs.length === 0) return c;
    const idx = ((anchorIndex % segs.length) + segs.length) % segs.length;
    const prevIdx = (idx - 1 + segs.length) % segs.length;

    const dx = nextX - segs[idx].p0.x;
    const dy = nextY - segs[idx].p0.y;

    segs[idx].p0 = { x: nextX, y: nextY };
    segs[prevIdx].p1 = { x: nextX, y: nextY };

    if (moveAttachedHandles) {
      if (segs[idx].type === 'C' && segs[idx].c1) {
        segs[idx].c1 = {
          x: segs[idx].c1!.x + dx,
          y: segs[idx].c1!.y + dy,
        };
      }
      if (segs[prevIdx].type === 'C' && segs[prevIdx].c2) {
        segs[prevIdx].c2 = {
          x: segs[prevIdx].c2!.x + dx,
          y: segs[prevIdx].c2!.y + dy,
        };
      }
    }

    const serialized = serializeClosedSegments(segs);
    if (!serialized.d) return c;
    return {
      ...c,
      d: serialized.d,
      nodeCount: serialized.nodeCount,
      areaEstimate: serialized.areaEstimate,
      selfIntersectionCount: serialized.selfIntersectionCount,
    };
  });
}

export function moveBezierHandleInContours(
  contours: GlyphContour[],
  contourId: string,
  anchorIndex: number,
  which: 'in' | 'out',
  nextX: number,
  nextY: number
): GlyphContour[] {
  return contours.map((c) => {
    if (c.id !== contourId) return c;
    const segs = parseClosedContourSegments(c.d);
    if (segs.length === 0) return c;
    const idx = ((anchorIndex % segs.length) + segs.length) % segs.length;
    const prevIdx = (idx - 1 + segs.length) % segs.length;

    if (which === 'out') {
      const seg = segs[idx];
      if (seg.type !== 'C') {
        seg.type = 'C';
        seg.c2 = {
          x: seg.p1.x + (seg.p0.x - seg.p1.x) / 3,
          y: seg.p1.y + (seg.p0.y - seg.p1.y) / 3,
        };
      }
      seg.c1 = { x: nextX, y: nextY };
    } else {
      const prevSeg = segs[prevIdx];
      if (prevSeg.type !== 'C') {
        prevSeg.type = 'C';
        prevSeg.c1 = {
          x: prevSeg.p0.x + (prevSeg.p1.x - prevSeg.p0.x) / 3,
          y: prevSeg.p0.y + (prevSeg.p1.y - prevSeg.p0.y) / 3,
        };
      }
      prevSeg.c2 = { x: nextX, y: nextY };
    }

    const serialized = serializeClosedSegments(segs);
    if (!serialized.d) return c;
    return {
      ...c,
      d: serialized.d,
      nodeCount: serialized.nodeCount,
      areaEstimate: serialized.areaEstimate,
      selfIntersectionCount: serialized.selfIntersectionCount,
    };
  });
}

export function toggleAnchorCurveTypeInContours(
  contours: GlyphContour[],
  contourId: string,
  anchorIndex: number
): GlyphContour[] {
  return contours.map((c) => {
    if (c.id !== contourId) return c;
    const segs = parseClosedContourSegments(c.d);
    if (segs.length < 2) return c;
    const idx = ((anchorIndex % segs.length) + segs.length) % segs.length;
    const prevIdx = (idx - 1 + segs.length) % segs.length;

    const seg = segs[idx];
    const prevSeg = segs[prevIdx];

    if (seg.type === 'C' || prevSeg.type === 'C') {
      // Collapse handles to sharp corner
      seg.type = 'L';
      delete seg.c1;
      delete seg.c2;
      prevSeg.type = 'L';
      delete prevSeg.c1;
      delete prevSeg.c2;
    } else {
      // Convert corner into smooth Bezier curves with tangent along chord (prevSeg.p0 -> seg.p1)
      const anchor = seg.p0;
      const tanX = seg.p1.x - prevSeg.p0.x;
      const tanY = seg.p1.y - prevSeg.p0.y;
      const tanLen = Math.hypot(tanX, tanY) || 1;
      const ux = tanX / tanLen;
      const uy = tanY / tanLen;
      const lenIn = dist(prevSeg.p0, anchor) * 0.3;
      const lenOut = dist(anchor, seg.p1) * 0.3;

      prevSeg.type = 'C';
      prevSeg.c1 = {
        x: prevSeg.p0.x + (anchor.x - prevSeg.p0.x) * 0.33,
        y: prevSeg.p0.y + (anchor.y - prevSeg.p0.y) * 0.33,
      };
      prevSeg.c2 = {
        x: anchor.x - ux * lenIn,
        y: anchor.y - uy * lenIn,
      };

      seg.type = 'C';
      seg.c1 = {
        x: anchor.x + ux * lenOut,
        y: anchor.y + uy * lenOut,
      };
      seg.c2 = {
        x: seg.p1.x - (seg.p1.x - anchor.x) * 0.33,
        y: seg.p1.y - (seg.p1.y - anchor.y) * 0.33,
      };
    }

    const serialized = serializeClosedSegments(segs);
    if (!serialized.d) return c;
    return {
      ...c,
      d: serialized.d,
      nodeCount: serialized.nodeCount,
      areaEstimate: serialized.areaEstimate,
      selfIntersectionCount: serialized.selfIntersectionCount,
    };
  });
}

function evalCubicAt(
  p0: Point2D,
  c1: Point2D,
  c2: Point2D,
  p1: Point2D,
  t: number
): Point2D {
  const mt = 1 - t;
  return {
    x: mt * mt * mt * p0.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * p1.x,
    y: mt * mt * mt * p0.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * p1.y,
  };
}

function splitCubicDeCasteljau(
  p0: Point2D,
  c1: Point2D,
  c2: Point2D,
  p1: Point2D,
  t: number
): [CubicSegment, CubicSegment] {
  const lerp = (a: Point2D, b: Point2D, u: number): Point2D => ({
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
  });
  const q0 = lerp(p0, c1, t);
  const q1 = lerp(c1, c2, t);
  const q2 = lerp(c2, p1, t);
  const r0 = lerp(q0, q1, t);
  const r1 = lerp(q1, q2, t);
  const mid = lerp(r0, r1, t);

  return [
    { type: 'C', p0: { ...p0 }, c1: q0, c2: r0, p1: mid },
    { type: 'C', p0: { ...mid }, c1: r1, c2: q2, p1: { ...p1 } },
  ];
}

export function addAnchorPointAtPosition(
  contours: GlyphContour[],
  x: number,
  y: number,
  maxDist = 14
): { contours: GlyphContour[]; inserted: { contourId: string; anchorIndex: number } | null } {
  let bestContourIdx = -1;
  let bestSegIdx = -1;
  let bestT = 0.5;
  let bestDist = maxDist;
  let bestSegs: CubicSegment[] = [];

  for (let ci = 0; ci < contours.length; ci++) {
    const c = contours[ci];
    if (!c.enabled) continue;
    const segs = parseClosedContourSegments(c.d);
    for (let si = 0; si < segs.length; si++) {
      const seg = segs[si];
      if (seg.type === 'L' || !seg.c1 || !seg.c2) {
        const dx = seg.p1.x - seg.p0.x;
        const dy = seg.p1.y - seg.p0.y;
        const lenSq = dx * dx + dy * dy;
        if (lenSq < 1e-4) continue;
        const t = Math.max(0.05, Math.min(0.95, ((x - seg.p0.x) * dx + (y - seg.p0.y) * dy) / lenSq));
        const px = seg.p0.x + t * dx;
        const py = seg.p0.y + t * dy;
        const d = Math.hypot(x - px, y - py);
        if (d < bestDist) {
          bestDist = d;
          bestContourIdx = ci;
          bestSegIdx = si;
          bestT = t;
          bestSegs = segs;
        }
      } else {
        for (let k = 1; k <= 19; k++) {
          const t = k / 20;
          const pt = evalCubicAt(seg.p0, seg.c1, seg.c2, seg.p1, t);
          const d = Math.hypot(x - pt.x, y - pt.y);
          if (d < bestDist) {
            bestDist = d;
            bestContourIdx = ci;
            bestSegIdx = si;
            bestT = t;
            bestSegs = segs;
          }
        }
      }
    }
  }

  if (bestContourIdx < 0 || bestSegIdx < 0) {
    return { contours, inserted: null };
  }

  const targetContour = contours[bestContourIdx];
  const seg = bestSegs[bestSegIdx];
  let replacement: [CubicSegment, CubicSegment];
  if (seg.type === 'C' && seg.c1 && seg.c2) {
    replacement = splitCubicDeCasteljau(seg.p0, seg.c1, seg.c2, seg.p1, bestT);
  } else {
    const mid: Point2D = {
      x: seg.p0.x + (seg.p1.x - seg.p0.x) * bestT,
      y: seg.p0.y + (seg.p1.y - seg.p0.y) * bestT,
    };
    replacement = [
      { type: 'L', p0: { ...seg.p0 }, p1: mid },
      { type: 'L', p0: { ...mid }, p1: { ...seg.p1 } },
    ];
  }

  const updatedSegs = [...bestSegs];
  updatedSegs.splice(bestSegIdx, 1, replacement[0], replacement[1]);
  const serialized = serializeClosedSegments(updatedSegs);
  if (!serialized.d) return { contours, inserted: null };

  const nextContours = contours.map((c, idx) =>
    idx === bestContourIdx
      ? {
          ...c,
          d: serialized.d,
          nodeCount: serialized.nodeCount,
          areaEstimate: serialized.areaEstimate,
          selfIntersectionCount: serialized.selfIntersectionCount,
        }
      : c
  );

  return {
    contours: nextContours,
    inserted: { contourId: targetContour.id, anchorIndex: bestSegIdx + 1 },
  };
}

export interface ContourTransformOptions {
  rotateDeg?: number;
  scaleX?: number;
  scaleY?: number;
  flipH?: boolean;
  flipV?: boolean;
  translateX?: number;
  translateY?: number;
}

/**
 * Measures the combined bounding box center of enabled contours.
 */
export function measureContoursCenter(contours: GlyphContour[]): {
  cx: number;
  cy: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  valid: boolean;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let valid = false;
  for (const c of contours) {
    if (!c.enabled || !c.d.trim()) continue;
    const b = measureSvgPathBounds(c.d);
    if (!b.valid) continue;
    valid = true;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  if (!valid) {
    return { cx: 0, cy: 0, minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
  }
  return {
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
    minX,
    minY,
    maxX,
    maxY,
    valid: true,
  };
}

/**
 * Adobe Illustrator transform (Rotate / Scale / Reflect / Move) applied cleanly around a pivot.
 */
export function transformContours(
  contours: GlyphContour[],
  options: ContourTransformOptions,
  pivot?: Point2D
): GlyphContour[] {
  const bounds = measureContoursCenter(contours);
  if (!bounds.valid) return contours;
  const cx = pivot?.x ?? bounds.cx;
  const cy = pivot?.y ?? bounds.cy;
  const sx = (options.scaleX ?? 1) * (options.flipH ? -1 : 1);
  const sy = (options.scaleY ?? 1) * (options.flipV ? -1 : 1);
  const rot = options.rotateDeg ?? 0;
  const tx = options.translateX ?? 0;
  const ty = options.translateY ?? 0;

  return contours.map((c) => {
    if (!c.enabled || !c.d.trim()) return c;
    let p = svgpath(c.d).abs().unshort().unarc().translate(-cx, -cy);
    if (sx !== 1 || sy !== 1) p = p.scale(sx, sy);
    if (rot !== 0) p = p.rotate(rot);
    p = p.translate(cx + tx, cy + ty).round(2);
    const nextD = p.toString();
    const selfIntersectionCount = countContourSelfIntersections(nextD);
    const segs = parseClosedContourSegments(nextD);
    const serialized = serializeClosedSegments(segs);
    return {
      ...c,
      d: serialized.d || nextD,
      nodeCount: serialized.nodeCount || c.nodeCount,
      areaEstimate: serialized.areaEstimate || c.areaEstimate,
      selfIntersectionCount,
    };
  });
}

/**
 * Adobe Illustrator Convert Anchor Point Tool (Shift+C):
 * Toggles a specific anchor point between a sharp corner and a smooth cubic bezier curve.
 */
export function toggleAnchorSmoothCorner(
  contours: GlyphContour[],
  contourId: string,
  anchorIndex: number
): GlyphContour[] {
  return contours.map((c) => {
    if (c.id !== contourId || !c.enabled) return c;
    const segs = parseClosedContourSegments(c.d);
    const n = segs.length;
    if (n < 2) return c;

    const idx = ((anchorIndex % n) + n) % n;
    const prevIdx = (idx - 1 + n) % n;
    const prevSeg = segs[prevIdx];
    const nextSeg = segs[idx];

    const isCurrentlyCurve = prevSeg.type === 'C' || nextSeg.type === 'C';
    const updated: CubicSegment[] = segs.map((s) => ({
      ...s,
      p0: { ...s.p0 },
      p1: { ...s.p1 },
      c1: s.c1 ? { ...s.c1 } : undefined,
      c2: s.c2 ? { ...s.c2 } : undefined,
    }));

    if (isCurrentlyCurve) {
      // Snap adjacent handles into a crisp sharp corner
      updated[prevIdx] = {
        type: 'L',
        p0: updated[prevIdx].p0,
        p1: updated[prevIdx].p1,
      };
      updated[idx] = {
        type: 'L',
        p0: updated[idx].p0,
        p1: updated[idx].p1,
      };
    } else {
      // Smooth corner using tangent vector between predecessor and successor anchors
      const pPrev = updated[prevIdx].p0;
      const pCurr = updated[idx].p0;
      const pNext = updated[idx].p1;
      const vx = pNext.x - pPrev.x;
      const vy = pNext.y - pPrev.y;
      const vLen = Math.hypot(vx, vy) || 1;
      const tx = vx / vLen;
      const ty = vy / vLen;

      const dIn = Math.hypot(pCurr.x - pPrev.x, pCurr.y - pPrev.y) * 0.32;
      const dOut = Math.hypot(pNext.x - pCurr.x, pNext.y - pCurr.y) * 0.32;

      updated[prevIdx] = {
        type: 'C',
        p0: pPrev,
        c1: {
          x: pPrev.x + (pCurr.x - pPrev.x) * 0.33,
          y: pPrev.y + (pCurr.y - pPrev.y) * 0.33,
        },
        c2: {
          x: pCurr.x - tx * dIn,
          y: pCurr.y - ty * dIn,
        },
        p1: pCurr,
      };
      updated[idx] = {
        type: 'C',
        p0: pCurr,
        c1: {
          x: pCurr.x + tx * dOut,
          y: pCurr.y + ty * dOut,
        },
        c2: {
          x: pNext.x - (pNext.x - pCurr.x) * 0.33,
          y: pNext.y - (pNext.y - pCurr.y) * 0.33,
        },
        p1: pNext,
      };
    }

    const serialized = serializeClosedSegments(updated);
    if (!serialized.d) return c;
    return {
      ...c,
      d: serialized.d,
      nodeCount: serialized.nodeCount,
      areaEstimate: serialized.areaEstimate,
      selfIntersectionCount: serialized.selfIntersectionCount,
    };
  });
}

/**
 * Adobe Illustrator Path > Simplify: reduces redundant near-collinear segments while preserving silhouette.
 */
export function simplifyContours(contours: GlyphContour[], tolerance = 2.0): GlyphContour[] {
  return contours.map((c) => {
    if (!c.enabled || !c.d.trim()) return c;
    const segs = parseClosedContourSegments(c.d);
    if (segs.length <= 4) return c;

    const kept: CubicSegment[] = segs.map((s) => ({
      ...s,
      p0: { ...s.p0 },
      p1: { ...s.p1 },
      c1: s.c1 ? { ...s.c1 } : undefined,
      c2: s.c2 ? { ...s.c2 } : undefined,
    }));

    let changed = true;
    while (changed && kept.length > 4) {
      changed = false;
      for (let i = 0; i < kept.length; i++) {
        if (kept.length <= 4) break;
        const prev = kept[i];
        const next = kept[(i + 1) % kept.length];
        const dx = next.p1.x - prev.p0.x;
        const dy = next.p1.y - prev.p0.y;
        const len = Math.hypot(dx, dy);
        if (len < 1e-4) {
          kept.splice((i + 1) % kept.length, 1);
          changed = true;
          break;
        }
        const distToLine =
          Math.abs(dy * prev.p1.x - dx * prev.p1.y + next.p1.x * prev.p0.y - next.p1.y * prev.p0.x) /
          len;
        const segLen = Math.hypot(prev.p1.x - prev.p0.x, prev.p1.y - prev.p0.y);
        if (distToLine <= tolerance || segLen <= Math.max(0.8, tolerance * 0.6)) {
          const isCurve = prev.type === 'C' || next.type === 'C';
          const merged: CubicSegment = isCurve
            ? {
                type: 'C',
                p0: prev.p0,
                c1: prev.c1 ?? {
                  x: prev.p0.x + dx * 0.33,
                  y: prev.p0.y + dy * 0.33,
                },
                c2: next.c2 ?? {
                  x: next.p1.x - dx * 0.33,
                  y: next.p1.y - dy * 0.33,
                },
                p1: next.p1,
              }
            : { type: 'L', p0: prev.p0, p1: next.p1 };
          const nextIdx = (i + 1) % kept.length;
          if (nextIdx === 0) {
            kept[i] = merged;
            kept.shift();
          } else {
            kept.splice(i, 2, merged);
          }
          changed = true;
          break;
        }
      }
    }

    const serialized = serializeClosedSegments(kept);
    if (!serialized.d) return c;
    return {
      ...c,
      d: serialized.d,
      nodeCount: serialized.nodeCount,
      areaEstimate: serialized.areaEstimate,
      selfIntersectionCount: serialized.selfIntersectionCount,
    };
  });
}
