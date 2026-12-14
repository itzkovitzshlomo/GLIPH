import type {
  FontMetadata,
  ImageCleanupSettings,
  VectorSmoothSettings,
} from '../types/font';

export const DEFAULT_CLEANUP: ImageCleanupSettings = {
  upscaleFactor: 3,
  denoiseRadius: 0.65,
  sharpenAmount: 1.25,
  thresholdMode: 'adaptive',
  manualThreshold: 128,
  adaptiveBlockSize: 31,
  adaptiveBias: 6,
  despeckleStrength: 1,
  invert: false,
};

export const DEFAULT_SMOOTH: VectorSmoothSettings = {
  turdSize: 16,
  alphaMax: 0.95,
  optTolerance: 0.28,
  curveSimplifyTolerance: 0.9,
  straightenThresholdDeg: 2.5,
  autoBaseline: true,
  opticalOvershoot: true,
  targetCapHeight: 700,
  sideBearing: 48,
  fontWeightDelta: 0,
};

export const DEFAULT_METADATA: FontMetadata = {
  familyName: 'GlyphCraft Sans',
  styleName: 'Regular',
  designer: 'GlyphCraft Studio',
  vendorId: 'GLYF',
  copyright: 'Copyright (c) 2026 GlyphCraft Studio. All rights reserved.',
  license: 'SIL Open Font License 1.1 (OFL-1.1)',
  licenseUrl: 'https://scripts.sil.org/OFL',
  version: '1.000',
  unitsPerEm: 1000,
  ascender: 880,
  descender: -220,
  direction: 'rtl',
  includeAutoPunctuation: true,
  includeNiqqudGpos: false,
};
