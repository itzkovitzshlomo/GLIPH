import type { BoundingBox } from '../types/font';

interface RawComponent {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
}

export interface SegmentedGlyphBox {
  bbox: BoundingBox;
  rowBaselineY: number;
  rowCapHeight: number;
  lineIndex: number;
}

/**
 * 4-connected component labeling so diagonal 1px corner touches between neighboring letters
 * do not accidentally merge two separate characters into one bounding box.
 */
function findConnectedComponents(
  binary: Uint8Array,
  width: number,
  height: number,
  minArea: number
): RawComponent[] {
  const visited = new Uint8Array(binary.length);
  const components: RawComponent[] = [];
  const stack = new Int32Array(binary.length);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const startIdx = row + x;
      if (binary[startIdx] !== 1 || visited[startIdx] === 1) continue;

      let sp = 0;
      stack[sp++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;

      while (sp > 0) {
        const idx = stack[--sp];
        const cy = Math.floor(idx / width);
        const cx = idx - cy * width;
        area++;

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        // 4-connected neighbors: left, right, up, down
        if (cx > 0) {
          const nIdx = idx - 1;
          if (binary[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            stack[sp++] = nIdx;
          }
        }
        if (cx + 1 < width) {
          const nIdx = idx + 1;
          if (binary[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            stack[sp++] = nIdx;
          }
        }
        if (cy > 0) {
          const nIdx = idx - width;
          if (binary[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            stack[sp++] = nIdx;
          }
        }
        if (cy + 1 < height) {
          const nIdx = idx + width;
          if (binary[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            stack[sp++] = nIdx;
          }
        }
      }

      if (area >= minArea) {
        components.push({ minX, minY, maxX, maxY, area });
      }
    }
  }

  return components;
}

function boxesHorizontalOverlap(a: BoundingBox, b: BoundingBox): number {
  const start = Math.max(a.x, b.x);
  const end = Math.min(a.x + a.width, b.x + b.width);
  return Math.max(0, end - start);
}

function boxesVerticalOverlap(a: BoundingBox, b: BoundingBox): number {
  const start = Math.max(a.y, b.y);
  const end = Math.min(a.y + a.height, b.y + b.height);
  return Math.max(0, end - start);
}

export function mergeTwoBoxes(a: BoundingBox, b: BoundingBox): BoundingBox {
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxX = Math.max(a.x + a.width, b.x + b.width);
  const maxY = Math.max(a.y + a.height, b.y + b.height);
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Verifies that `large` actually has an overhead roof bar directly above `small`
 * (like Hebrew ה or ק over its detached inner leg), preventing accidental merging
 * of a nearby standalone letter under an overhanging stroke.
 */
function hasCeilingInkAbove(
  binary: Uint8Array,
  imgWidth: number,
  large: BoundingBox,
  small: BoundingBox
): boolean {
  if (small.y < large.y + Math.max(3, large.height * 0.12)) {
    return false;
  }
  const topY = large.y;
  const botY = Math.min(small.y - 1, large.y + Math.ceil(large.height * 0.38));
  if (botY <= topY) return false;

  let coveredCols = 0;
  for (let x = small.x; x < small.x + small.width; x++) {
    let colHasInk = false;
    for (let y = topY; y <= botY; y++) {
      if (binary[y * imgWidth + x] === 1) {
        colHasInk = true;
        break;
      }
    }
    if (colHasInk) coveredCols++;
  }

  return coveredCols >= Math.max(2, small.width * 0.45);
}

function computeColumnProfile(
  box: BoundingBox,
  binary: Uint8Array,
  imgWidth: number
): Int32Array {
  const counts = new Int32Array(box.width);
  for (let dx = 0; dx < box.width; dx++) {
    const x = box.x + dx;
    let c = 0;
    for (let y = box.y; y < box.y + box.height; y++) {
      c += binary[y * imgWidth + x];
    }
    counts[dx] = c;
  }
  return counts;
}

function tightBoundsForXRange(
  box: BoundingBox,
  binary: Uint8Array,
  imgWidth: number,
  xMin: number,
  xMax: number
): BoundingBox | null {
  let tMinX = xMax;
  let tMaxX = xMin;
  let tMinY = box.y + box.height;
  let tMaxY = box.y;
  let any = false;

  for (let y = box.y; y < box.y + box.height; y++) {
    const row = y * imgWidth;
    for (let x = xMin; x <= xMax; x++) {
      if (binary[row + x] === 1) {
        any = true;
        if (x < tMinX) tMinX = x;
        if (x > tMaxX) tMaxX = x;
        if (y < tMinY) tMinY = y;
        if (y > tMaxY) tMaxY = y;
      }
    }
  }
  if (!any) return null;
  return {
    x: tMinX,
    y: tMinY,
    width: Math.max(1, tMaxX - tMinX + 1),
    height: Math.max(1, tMaxY - tMinY + 1),
  };
}

/**
 * Splits a wide bounding box at its deepest ink valley if two or more adjacent glyphs
 * touched in a blurry/noisy scan, while protecting wide single letters (ש, מ, ח, ת, W, M).
 */
function splitBoxAtInkValley(
  box: BoundingBox,
  binary: Uint8Array,
  imgWidth: number,
  singleRefW: number,
  medianH: number,
  depth = 0
): BoundingBox[] {
  if (depth >= 3) return [box];
  const minSideW = Math.max(4, Math.round(Math.min(singleRefW, medianH) * 0.16));
  const startOffset = Math.max(minSideW, Math.floor(box.width * 0.12));
  const endOffset = Math.min(box.width - minSideW - 1, Math.ceil(box.width * 0.88));
  if (endOffset <= startOffset + 1) return [box];

  const counts = computeColumnProfile(box, binary, imgWidth);

  let bestDx = -1;
  let bestCount = Infinity;

  // Prefer valleys closer to the middle only on exact ties
  const centerDx = box.width / 2;
  for (let dx = startOffset; dx <= endOffset; dx++) {
    const c = counts[dx];
    if (
      c < bestCount ||
      (c === bestCount && Math.abs(dx - centerDx) < Math.abs(bestDx - centerDx))
    ) {
      bestCount = c;
      bestDx = dx;
    }
  }

  if (bestDx < 0) return [box];

  let leftPeak = 0;
  for (let dx = 0; dx < bestDx; dx++) {
    if (counts[dx] > leftPeak) leftPeak = counts[dx];
  }
  let rightPeak = 0;
  for (let dx = bestDx + 1; dx < box.width; dx++) {
    if (counts[dx] > rightPeak) rightPeak = counts[dx];
  }

  const minPeak = Math.min(leftPeak, rightPeak);
  const isVeryWide = box.width > Math.max(singleRefW * 1.48, medianH * 1.06);
  const isMediumOrWide = box.width > Math.max(singleRefW * 1.15, medianH * 0.72);

  const cleanGap = bestCount <= 1 && minPeak >= Math.max(4, box.height * 0.25);
  const hairlineBridge =
    bestCount <= Math.max(2, box.height * 0.08) &&
    minPeak >= box.height * 0.4 &&
    bestCount <= minPeak * 0.18;
  const narrowNeck =
    isMediumOrWide &&
    bestCount <= Math.max(3, box.height * 0.14) &&
    minPeak >= box.height * 0.36 &&
    bestCount <= minPeak * 0.26;
  const widePairNeck =
    isVeryWide &&
    bestCount <= Math.max(4, box.height * 0.24) &&
    minPeak >= box.height * 0.36 &&
    bestCount <= minPeak * 0.36;

  if (!cleanGap && !hairlineBridge && !narrowNeck && !widePairNeck) {
    return [box];
  }

  const splitX = box.x + bestDx;
  const left = tightBoundsForXRange(box, binary, imgWidth, box.x, Math.max(box.x, splitX - (bestCount === 0 ? 1 : 0)));
  const right = tightBoundsForXRange(box, binary, imgWidth, Math.min(box.x + box.width - 1, splitX + 1), box.x + box.width - 1);

  if (left && right && left.width >= minSideW && right.width >= minSideW) {
    const out: BoundingBox[] = [];
    const recurThreshold = Math.max(singleRefW * 1.1, medianH * 0.52);
    if (left.width > recurThreshold) {
      out.push(...splitBoxAtInkValley(left, binary, imgWidth, singleRefW, medianH, depth + 1));
    } else {
      out.push(left);
    }
    if (right.width > recurThreshold) {
      out.push(...splitBoxAtInkValley(right, binary, imgWidth, singleRefW, medianH, depth + 1));
    } else {
      out.push(right);
    }
    return out;
  }

  return [box];
}

export function findBestSplitRatio(
  box: BoundingBox,
  binary: Uint8Array,
  imgWidth: number
): number {
  const startDx = Math.max(2, Math.floor(box.width * 0.14));
  const endDx = Math.min(box.width - 3, Math.ceil(box.width * 0.86));
  if (endDx <= startDx) return 0.5;

  const counts = computeColumnProfile(box, binary, imgWidth);
  let bestDx = Math.floor(box.width / 2);
  let bestCount = Infinity;
  const center = box.width / 2;

  for (let dx = startDx; dx <= endDx; dx++) {
    if (
      counts[dx] < bestCount ||
      (counts[dx] === bestCount && Math.abs(dx - center) < Math.abs(bestDx - center))
    ) {
      bestCount = counts[dx];
      bestDx = dx;
    }
  }
  return Math.max(0.1, Math.min(0.9, bestDx / box.width));
}

export function forceSplitBox(
  box: BoundingBox,
  binary: Uint8Array,
  imgWidth: number,
  preferredRatio?: number
): [BoundingBox, BoundingBox] | null {
  if (box.width < 6) return null;

  let splitX: number;
  if (typeof preferredRatio === 'number' && Number.isFinite(preferredRatio)) {
    const clamped = Math.max(0.08, Math.min(0.92, preferredRatio));
    splitX = box.x + Math.max(1, Math.min(box.width - 2, Math.round(box.width * clamped)));
  } else {
    const bestRatio = findBestSplitRatio(box, binary, imgWidth);
    splitX = box.x + Math.max(1, Math.min(box.width - 2, Math.round(box.width * bestRatio)));
  }

  const left = tightBoundsForXRange(box, binary, imgWidth, box.x, splitX);
  const right = tightBoundsForXRange(box, binary, imgWidth, splitX + 1, box.x + box.width - 1);
  if (left && right) return [left, right];
  return null;
}

/**
 * Segments a cleaned binary image into character bounding boxes with true per-row baseline & cap-height.
 * Uses 4-connectivity, ceiling checks before merging inner strokes, and two-peak ink-valley splitting
 * so touching letters are cleanly separated while multi-part glyphs (ה, ק, i, j, !, ?) remain intact.
 */
export function extractGlyphBoundingBoxes(
  binary: Uint8Array,
  width: number,
  height: number,
  options: {
    singleGlyphMode: boolean;
    direction: 'rtl' | 'ltr';
    minArea?: number;
  }
): SegmentedGlyphBox[] {
  const minArea = options.minArea ?? Math.max(18, Math.round((width * height) / 24000));
  const raw = findConnectedComponents(binary, width, height, minArea);
  if (raw.length === 0) return [];

  if (options.singleGlyphMode) {
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    for (const c of raw) {
      if (c.minX < minX) minX = c.minX;
      if (c.minY < minY) minY = c.minY;
      if (c.maxX > maxX) maxX = c.maxX;
      if (c.maxY > maxY) maxY = c.maxY;
    }
    const singleBox = {
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    };
    return [
      {
        bbox: singleBox,
        rowBaselineY: singleBox.y + singleBox.height,
        rowCapHeight: singleBox.height,
        lineIndex: 0,
      },
    ];
  }

  let boxes: BoundingBox[] = raw.map((c) => ({
    x: c.minX,
    y: c.minY,
    width: c.maxX - c.minX + 1,
    height: c.maxY - c.minY + 1,
  }));

  const heights = boxes.map((b) => b.height).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length * 0.65)] || 40;

  // Merge ONLY true multi-part strokes belonging to the same character
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlapX = boxesHorizontalOverlap(a, b);
        const overlapY = boxesVerticalOverlap(a, b);
        const minW = Math.min(a.width, b.width);
        const minH = Math.min(a.height, b.height);

        const verticalGap = Math.max(
          0,
          Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height)
        );

        // Case 1: Small dot/accent strictly above or below a letter (i, j, !, ?, :, ;)
        const stackedMatch =
          minH <= medianH * 0.42 &&
          overlapY <= minH * 0.12 &&
          overlapX >= minW * 0.5 &&
          verticalGap <= medianH * 0.4;

        // Case 2: Inner detached stroke tucked strictly underneath a roof (Hebrew ה / ק inner leg)
        const [small, large] = a.width * a.height <= b.width * b.height ? [a, b] : [b, a];
        const strictlyContainedWithCeiling =
          small.x >= large.x + 2 &&
          small.x + small.width <= large.x + large.width - 2 &&
          small.width <= large.width * 0.5 &&
          verticalGap <= medianH * 0.18 &&
          hasCeilingInkAbove(binary, width, large, small);

        if (stackedMatch || strictlyContainedWithCeiling) {
          boxes[i] = mergeTwoBoxes(a, b);
          boxes.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }

  // Estimate single-letter width robustly using lower-third percentile + medianH cap
  // so even if half the letters in an uploaded image are merged pairs, singleRefW is NOT inflated!
  const widths = boxes.map((b) => b.width).sort((a, b) => a - b);
  const p35Width = widths[Math.floor(widths.length * 0.35)] || medianH * 0.65;
  const singleRefW = Math.min(p35Width, medianH * 0.85);
  const splitTriggerW = Math.max(18, Math.min(singleRefW * 1.15, medianH * 0.5));

  const splitResult: BoundingBox[] = [];
  for (const box of boxes) {
    if (box.width > splitTriggerW) {
      splitResult.push(...splitBoxAtInkValley(box, binary, width, singleRefW, medianH));
    } else {
      splitResult.push(box);
    }
  }
  boxes = splitResult;

  // Group into text rows
  const lineTolerance = Math.max(14, medianH * 0.6);
  boxes.sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2));

  const lines: BoundingBox[][] = [];
  for (const box of boxes) {
    const cy = box.y + box.height / 2;
    const targetLine = lines.find((line) => {
      const avgCy =
        line.reduce((acc, item) => acc + item.y + item.height / 2, 0) / line.length;
      return Math.abs(cy - avgCy) <= lineTolerance;
    });
    if (targetLine) {
      targetLine.push(box);
    } else {
      lines.push([box]);
    }
  }

  const lineMetrics = lines.map((line, lineIdx) => {
    line.sort((a, b) => (options.direction === 'rtl' ? b.x - a.x : a.x - b.x));

    const lineHeights = line.map((b) => b.height).sort((a, b) => a - b);
    const maxLineH = lineHeights[lineHeights.length - 1] || medianH;
    const bodyBoxes = line.filter((b) => b.height >= maxLineH * 0.52);
    const refBoxes = bodyBoxes.length > 0 ? bodyBoxes : line;

    const tops = refBoxes.map((b) => b.y).sort((a, b) => a - b);
    const bottoms = refBoxes.map((b) => b.y + b.height).sort((a, b) => a - b);

    const rowTopY = tops[Math.floor(tops.length * 0.5)];
    const rowBaselineY = bottoms[Math.floor(bottoms.length * 0.46)];
    const localCapHeight = Math.max(20, rowBaselineY - rowTopY);

    return { line, lineIdx, rowBaselineY, localCapHeight };
  });

  const sortedCaps = lineMetrics.map((m) => m.localCapHeight).sort((a, b) => a - b);
  const globalCapHeight =
    sortedCaps.length > 0 ? sortedCaps[Math.floor(sortedCaps.length * 0.5)] : medianH;

  const ordered: SegmentedGlyphBox[] = [];
  for (const m of lineMetrics) {
    for (const bbox of m.line) {
      ordered.push({
        bbox,
        rowBaselineY: m.rowBaselineY,
        rowCapHeight: globalCapHeight,
        lineIndex: m.lineIdx,
      });
    }
  }

  return ordered;
}

export function renderAnnotatedSpecimen(
  cleanedDataUrl: string,
  width: number,
  height: number,
  boxes: BoundingBox[]
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);

      const fontSize = Math.max(14, Math.min(26, Math.round(height / 28)));
      ctx.font = `bold ${fontSize}px monospace`;

      boxes.forEach((box, idx) => {
        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = Math.max(2, Math.round(fontSize / 8));
        ctx.strokeRect(
          Math.max(1, box.x - 3),
          Math.max(1, box.y - 3),
          box.width + 6,
          box.height + 6
        );

        const label = String(idx);
        const textWidth = ctx.measureText(label).width;
        const tagW = textWidth + 10;
        const tagH = fontSize + 6;
        const tagX = Math.max(0, box.x - 3);
        const tagY = Math.max(0, box.y - tagH - 2);

        ctx.fillStyle = '#2563EB';
        ctx.fillRect(tagX, tagY, tagW, tagH);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(label, tagX + 5, tagY + fontSize);
      });

      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Failed to render annotated specimen'));
    img.src = cleanedDataUrl;
  });
}
