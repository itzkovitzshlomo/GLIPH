import type { ImageCleanupSettings } from '../types/font';

export interface ProcessedRaster {
  binary: Uint8Array; // 0 = background, 1 = ink foreground
  grayscale: Uint8Array; // 0..255 preprocessed luminance
  width: number;
  height: number;
  thresholdUsed: number;
  cleanedDataUrl: string;
  originalUpscaledDataUrl: string;
}

export async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('לא ניתן לטעון את קובץ התמונה.'));
    img.src = src;
  });
}

/**
 * Separable Gaussian blur on grayscale Float32Array.
 */
function gaussianBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0.2) return src.slice();
  const sigma = Math.max(0.5, radius * 0.85);
  const half = Math.max(1, Math.ceil(sigma * 2.2));
  const kernelSize = half * 2 + 1;
  const kernel = new Float32Array(kernelSize);
  let sum = 0;
  for (let i = -half; i <= half; i++) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + half] = w;
    sum += w;
  }
  for (let i = 0; i < kernelSize; i++) kernel[i] /= sum;

  const temp = new Float32Array(width * height);
  const out = new Float32Array(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -half; k <= half; k++) {
        const sx = Math.min(width - 1, Math.max(0, x + k));
        acc += src[rowOffset + sx] * kernel[k + half];
      }
      temp[rowOffset + x] = acc;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -half; k <= half; k++) {
        const sy = Math.min(height - 1, Math.max(0, y + k));
        acc += temp[sy * width + x] * kernel[k + half];
      }
      out[y * width + x] = acc;
    }
  }

  return out;
}

/**
 * Unsharp mask to restore crisp letter boundaries from blurry images.
 */
function applyUnsharpMask(
  gray: Float32Array,
  width: number,
  height: number,
  amount: number
): Float32Array {
  if (amount <= 0.05) return gray;
  const blurred = gaussianBlur(gray, width, height, 2.2);
  const out = new Float32Array(gray.length);
  for (let i = 0; i < gray.length; i++) {
    const val = gray[i] + amount * (gray[i] - blurred[i]);
    out[i] = val < 0 ? 0 : val > 255 ? 255 : val;
  }
  return out;
}

function computeOtsuThreshold(gray: Uint8Array): number {
  const hist = new Int32Array(256);
  for (let i = 0; i < gray.length; i++) {
    hist[gray[i]]++;
  }
  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Fast integral-image adaptive threshold for uneven lighting / shadows.
 */
function adaptiveThreshold(
  gray: Uint8Array,
  width: number,
  height: number,
  blockSize: number,
  bias: number,
  invert: boolean
): Uint8Array {
  const integral = new Float64Array((width + 1) * (height + 1));
  const stride = width + 1;

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += gray[y * width + x];
      integral[(y + 1) * stride + (x + 1)] = integral[y * stride + (x + 1)] + rowSum;
    }
  }

  const r = Math.max(3, Math.floor(blockSize / 2));
  const bin = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const localMean = sum / area;
      const val = gray[y * width + x];
      const isInk = invert ? val > localMean - bias : val < localMean - bias;
      bin[y * width + x] = isInk ? 1 : 0;
    }
  }
  return bin;
}

/**
 * 3x3 majority smoothing filter to remove jagged staircase bumps and single-pixel speckles.
 */
function majorityDespeckle(bin: Uint8Array, width: number, height: number, passes: number): Uint8Array {
  let curr = bin.slice();
  for (let p = 0; p < passes; p++) {
    const next = curr.slice();
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        const center = curr[idx];
        const neighbors =
          curr[idx - width - 1] +
          curr[idx - width] +
          curr[idx - width + 1] +
          curr[idx - 1] +
          curr[idx + 1] +
          curr[idx + width - 1] +
          curr[idx + width] +
          curr[idx + width + 1];

        if (center === 1 && neighbors <= 2) {
          // Remove isolated stray speckles / thin staircase spikes
          next[idx] = 0;
        } else if (center === 0 && neighbors >= 7) {
          // Fill only truly enclosed 1px pinholes; never bridge 1-2px gaps between neighboring letters
          next[idx] = 1;
        }
      }
    }
    curr = next;
  }
  return curr;
}

export async function preprocessImageForFont(
  imageSrc: string,
  settings: ImageCleanupSettings
): Promise<ProcessedRaster> {
  const img = await loadImageElement(imageSrc);

  // Cap max working dimension to keep interactive processing snappy (<150ms)
  const maxDim = 2200;
  const desiredScale = Math.max(1, Math.min(4, settings.upscaleFactor));
  const rawW = img.naturalWidth || img.width;
  const rawH = img.naturalHeight || img.height;
  const scaleCap = Math.min(desiredScale, maxDim / Math.max(rawW, rawH, 1));
  const effectiveScale = Math.max(1, scaleCap);

  const width = Math.max(16, Math.round(rawW * effectiveScale));
  const height = Math.max(16, Math.round(rawH * effectiveScale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  // Fill white background to composite transparent PNGs cleanly
  ctx.fillStyle = settings.invert ? '#000000' : '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  const originalUpscaledDataUrl = canvas.toDataURL('image/png');
  const imgData = ctx.getImageData(0, 0, width, height);
  const rgba = imgData.data;

  // Convert RGBA to luminance Float32Array
  let grayF: Float32Array<ArrayBufferLike> = new Float32Array(width * height);
  for (let i = 0, p = 0; i < grayF.length; i++, p += 4) {
    grayF[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  }

  // 1. Gaussian pre-denoise (smooths blur artifacts & pixel stair steps)
  if (settings.denoiseRadius > 0) {
    grayF = gaussianBlur(grayF, width, height, settings.denoiseRadius);
  }

  // 2. Unsharp mask (sharpens fuzzy character edges)
  if (settings.sharpenAmount > 0) {
    grayF = applyUnsharpMask(grayF, width, height, settings.sharpenAmount);
  }

  // Normalize contrast subtly to spread dynamic range
  let minVal = 255;
  let maxVal = 0;
  for (let i = 0; i < grayF.length; i++) {
    if (grayF[i] < minVal) minVal = grayF[i];
    if (grayF[i] > maxVal) maxVal = grayF[i];
  }
  const range = maxVal - minVal;
  const grayscale = new Uint8Array(grayF.length);
  if (range > 18) {
    for (let i = 0; i < grayF.length; i++) {
      grayscale[i] = Math.min(255, Math.max(0, Math.round(((grayF[i] - minVal) / range) * 255)));
    }
  } else {
    for (let i = 0; i < grayF.length; i++) {
      grayscale[i] = Math.min(255, Math.max(0, Math.round(grayF[i])));
    }
  }

  // 3. Binarization
  let thresholdUsed = settings.manualThreshold;
  let binary: Uint8Array;

  if (settings.thresholdMode === 'adaptive') {
    const scaledBlock = Math.min(
      141,
      Math.max(settings.adaptiveBlockSize, Math.round(Math.min(width, height) / 9))
    );
    const oddBlock = scaledBlock % 2 === 0 ? scaledBlock + 1 : scaledBlock;
    binary = adaptiveThreshold(
      grayscale,
      width,
      height,
      oddBlock,
      settings.adaptiveBias,
      settings.invert
    );
    thresholdUsed = computeOtsuThreshold(grayscale);
  } else {
    if (settings.thresholdMode === 'otsu') {
      thresholdUsed = computeOtsuThreshold(grayscale);
    }
    binary = new Uint8Array(grayscale.length);
    for (let i = 0; i < grayscale.length; i++) {
      const isInk = settings.invert
        ? grayscale[i] > thresholdUsed
        : grayscale[i] < thresholdUsed;
      binary[i] = isInk ? 1 : 0;
    }
  }

  // 4. Morphological despeckle & edge bump removal
  if (settings.despeckleStrength > 0) {
    binary = majorityDespeckle(binary, width, height, settings.despeckleStrength);
  }

  // Render cleaned binary preview back to canvas
  const outImg = ctx.createImageData(width, height);
  const outData = outImg.data;
  for (let i = 0, p = 0; i < binary.length; i++, p += 4) {
    const v = binary[i] === 1 ? 15 : 255;
    outData[p] = v;
    outData[p + 1] = v;
    outData[p + 2] = v;
    outData[p + 3] = 255;
  }
  ctx.putImageData(outImg, 0, 0);
  const cleanedDataUrl = canvas.toDataURL('image/png');

  return {
    binary,
    grayscale,
    width,
    height,
    thresholdUsed,
    cleanedDataUrl,
    originalUpscaledDataUrl,
  };
}
