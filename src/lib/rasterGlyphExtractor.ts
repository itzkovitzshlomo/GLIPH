import type {
  BoundingBox,
  ExtractedGlyph,
  RasterGlyphFrame,
  RasterGlyphMask,
  VectorSmoothSettings,
} from '../types/font';

const MASK_GRID = 48;
const MAX_RASTER_SIDE_PX = 360;

export function encodeMaskBitsHex(bits: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bits.length; i += 4) {
    const nibble =
      ((bits[i] ? 8 : 0) |
        (bits[i + 1] ? 4 : 0) |
        (bits[i + 2] ? 2 : 0) |
        (bits[i + 3] ? 1 : 0)) &
      0xf;
    out += nibble.toString(16);
  }
  return out;
}

export function isMaskBitSet(mask: RasterGlyphMask, col: number, row: number): boolean {
  if (col < 0 || row < 0 || col >= mask.cols || row >= mask.rows) return false;
  const bitIdx = row * mask.cols + col;
  const hexIdx = Math.floor(bitIdx / 4);
  if (hexIdx >= mask.bitsHex.length) return false;
  const nibble = parseInt(mask.bitsHex[hexIdx], 16);
  if (Number.isNaN(nibble)) return false;
  const shift = 3 - (bitIdx % 4);
  return ((nibble >> shift) & 1) === 1;
}

function medianSorted(arr: number[]): number {
  if (arr.length === 0) return 255;
  const copy = [...arr].sort((a, b) => a - b);
  return copy[Math.floor(copy.length * 0.5)];
}

export interface ExtractedRasterPatch {
  rasterDataUrl: string;
  rasterWidthPx: number;
  rasterHeightPx: number;
  rasterMask: RasterGlyphMask;
}

/**
 * Crops the original (upscaled color/grayscale) image for a glyph bounding box
 * WITHOUT Potrace vectorization. Preserves full original pixels, textures, gradients,
 * and colors, optionally knocking out uniform background into crisp transparent PNG.
 */
export function extractRasterGlyphFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  bbox: BoundingBox,
  options: {
    removeBg: boolean;
    bgTolerance: number;
  }
): ExtractedRasterPatch {
  const sx = Math.max(0, Math.floor(bbox.x));
  const sy = Math.max(0, Math.floor(bbox.y));
  const sw = Math.max(1, Math.min(sourceCanvas.width - sx, Math.ceil(bbox.width)));
  const sh = Math.max(1, Math.min(sourceCanvas.height - sy, Math.ceil(bbox.height)));

  const downScale = Math.min(1, MAX_RASTER_SIDE_PX / Math.max(sw, sh));
  const dw = Math.max(2, Math.round(sw * downScale));
  const dh = Math.max(2, Math.round(sh * downScale));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = dw;
  outCanvas.height = dh;
  const ctx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      rasterDataUrl: '',
      rasterWidthPx: dw,
      rasterHeightPx: dh,
      rasterMask: { cols: MASK_GRID, rows: MASK_GRID, bitsHex: '' },
    };
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, dw, dh);
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, dw, dh);

  const imgData = ctx.getImageData(0, 0, dw, dh);
  const d = imgData.data;

  // Sample border ring from slightly padded area in sourceCanvas if available, else crop border
  const padSample = 3;
  const bx0 = Math.max(0, sx - padSample);
  const by0 = Math.max(0, sy - padSample);
  const bx1 = Math.min(sourceCanvas.width - 1, sx + sw - 1 + padSample);
  const by1 = Math.min(sourceCanvas.height - 1, sy + sh - 1 + padSample);
  const sCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });

  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];

  if (sCtx && bx1 > bx0 && by1 > by0) {
    const bw = bx1 - bx0 + 1;
    const bh = by1 - by0 + 1;
    const bPixels = sCtx.getImageData(bx0, by0, bw, bh).data;
    const samplePixel = (px: number, py: number) => {
      const idx = (py * bw + px) * 4;
      if (bPixels[idx + 3] > 200) {
        borderR.push(bPixels[idx]);
        borderG.push(bPixels[idx + 1]);
        borderB.push(bPixels[idx + 2]);
      }
    };
    const stepX = Math.max(1, Math.floor(bw / 24));
    const stepY = Math.max(1, Math.floor(bh / 24));
    for (let x = 0; x < bw; x += stepX) {
      samplePixel(x, 0);
      samplePixel(x, bh - 1);
    }
    for (let y = 0; y < bh; y += stepY) {
      samplePixel(0, y);
      samplePixel(bw - 1, y);
    }
  }

  const bgR = borderR.length > 0 ? medianSorted(borderR) : 255;
  const bgG = borderG.length > 0 ? medianSorted(borderG) : 255;
  const bgB = borderB.length > 0 ? medianSorted(borderB) : 255;

  const tol = Math.max(10, Math.min(140, options.bgTolerance));
  const lowDist = tol * 0.65;
  const highDist = Math.max(lowDist + 10, tol * 1.45);

  if (options.removeBg) {
    for (let i = 0; i < d.length; i += 4) {
      const origA = d[i + 3];
      if (origA === 0) continue;
      const dr = d[i] - bgR;
      const dg = d[i + 1] - bgG;
      const db = d[i + 2] - bgB;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist <= lowDist) {
        d[i + 3] = 0;
      } else if (dist < highDist) {
        const factor = (dist - lowDist) / (highDist - lowDist);
        d[i + 3] = Math.round(origA * factor);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // Build 48x48 occupancy mask for synchronous optical spacing/kerning and classification
  const bits = new Uint8Array(MASK_GRID * MASK_GRID);
  for (let mr = 0; mr < MASK_GRID; mr++) {
    const py0 = Math.floor((mr / MASK_GRID) * dh);
    const py1 = Math.max(py0 + 1, Math.floor(((mr + 1) / MASK_GRID) * dh));
    for (let mc = 0; mc < MASK_GRID; mc++) {
      const px0 = Math.floor((mc / MASK_GRID) * dw);
      const px1 = Math.max(px0 + 1, Math.floor(((mc + 1) / MASK_GRID) * dw));
      let hasInk = false;
      for (let py = py0; py < py1 && !hasInk; py++) {
        for (let px = px0; px < px1; px++) {
          const idx = (py * dw + px) * 4;
          const alpha = d[idx + 3];
          if (options.removeBg) {
            if (alpha > 45) {
              hasInk = true;
              break;
            }
          } else {
            const dr = d[idx] - bgR;
            const dg = d[idx + 1] - bgG;
            const db = d[idx + 2] - bgB;
            const dist = Math.sqrt(dr * dr + dg * dg + db * db);
            if (alpha > 45 && dist > lowDist) {
              hasInk = true;
              break;
            }
          }
        }
      }
      if (hasInk) {
        bits[mr * MASK_GRID + mc] = 1;
      }
    }
  }

  return {
    rasterDataUrl: outCanvas.toDataURL('image/png'),
    rasterWidthPx: dw,
    rasterHeightPx: dh,
    rasterMask: {
      cols: MASK_GRID,
      rows: MASK_GRID,
      bitsHex: encodeMaskBitsHex(bits),
    },
  };
}

export function computeRasterGlyphPlacement(params: {
  bbox: BoundingBox;
  rowBaselineY: number;
  rowCapHeight: number;
  verticalOffset: number;
  scalePercent: number;
  leftSideBearing: number;
  rightSideBearing: number;
  settings: VectorSmoothSettings;
}): {
  rasterFrame: RasterGlyphFrame;
  advanceWidth: number;
} {
  const {
    bbox,
    rowBaselineY,
    rowCapHeight,
    verticalOffset,
    scalePercent,
    leftSideBearing,
    rightSideBearing,
    settings,
  } = params;

  const effectiveCapH = settings.autoBaseline
    ? Math.max(16, rowCapHeight)
    : Math.max(16, bbox.height);
  const glyphScale = Math.max(0.25, Math.min(2.5, (scalePercent || 100) / 100));
  const scale = (settings.targetCapHeight / effectiveCapH) * glyphScale;

  const baselinePixelY = settings.autoBaseline ? rowBaselineY : bbox.y + bbox.height;

  const widthUpm = Math.max(10, Math.round(bbox.width * scale * 10) / 10);
  const heightUpm = Math.max(10, Math.round(bbox.height * scale * 10) / 10);

  const minX = Math.round(leftSideBearing * 10) / 10;
  const maxX = Math.round((leftSideBearing + widthUpm) * 10) / 10;
  const maxY = Math.round(((baselinePixelY - bbox.y) * scale + verticalOffset) * 10) / 10;
  const minY = Math.round((maxY - heightUpm) * 10) / 10;

  const advanceWidth = Math.max(40, Math.round(maxX + rightSideBearing));

  return {
    rasterFrame: { minX, minY, maxX, maxY },
    advanceWidth,
  };
}

export function updateRasterGlyphMetrics(
  glyph: ExtractedGlyph,
  globalSmooth: VectorSmoothSettings,
  overrides?: {
    leftSideBearing?: number;
    rightSideBearing?: number;
    verticalOffset?: number;
    scalePercent?: number;
  }
): ExtractedGlyph {
  const effectiveSettings = glyph.customSmooth ?? globalSmooth;
  const lsb = overrides?.leftSideBearing ?? glyph.leftSideBearing;
  const rsb = overrides?.rightSideBearing ?? glyph.rightSideBearing ?? glyph.leftSideBearing;
  const vOff = overrides?.verticalOffset ?? glyph.verticalOffset;
  const sPct = overrides?.scalePercent ?? glyph.scalePercent ?? 100;

  const placement = computeRasterGlyphPlacement({
    bbox: glyph.bbox,
    rowBaselineY: glyph.rowBaselineY,
    rowCapHeight: glyph.rowCapHeight,
    verticalOffset: vOff,
    scalePercent: sPct,
    leftSideBearing: lsb,
    rightSideBearing: rsb,
    settings: effectiveSettings,
  });

  return {
    ...glyph,
    leftSideBearing: lsb,
    rightSideBearing: rsb,
    verticalOffset: vOff,
    scalePercent: sPct,
    rasterFrame: placement.rasterFrame,
    advanceWidth: placement.advanceWidth,
  };
}
