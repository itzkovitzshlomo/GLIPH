export type FontFormat = 'otf' | 'ttf' | 'woff' | 'woff2' | 'svg' | 'eot';
export type FontBuildMode = 'vector' | 'raster';

export interface RasterGlyphMask {
  cols: number;
  rows: number;
  bitsHex: string;
}

export interface RasterGlyphFrame {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ImageCleanupSettings {
  upscaleFactor: number; // 1 | 2 | 3 | 4
  denoiseRadius: number; // 0..4 Gaussian/bilateral pre-blur
  sharpenAmount: number; // 0..2.5 unsharp mask strength
  thresholdMode: 'otsu' | 'adaptive' | 'manual';
  manualThreshold: number; // 0..255
  adaptiveBlockSize: number; // odd 11..51
  adaptiveBias: number; // -30..30
  despeckleStrength: number; // 0..3 morphological opening/closing passes
  invert: boolean; // white-on-dark source image
}

export interface VectorSmoothSettings {
  turdSize: number; // 2..80 min speckle area in upscaled pixels
  alphaMax: number; // 0..1.334 corner smoothness
  optTolerance: number; // 0.05..1.5 Potrace Bezier optimization tolerance
  curveSimplifyTolerance: number; // 0..8 post-trace wobble/bump removal
  straightenThresholdDeg: number; // 0..6 snap near-vertical/horizontal stems
  autoBaseline: boolean; // align glyphs to typographic baseline
  opticalOvershoot: boolean; // overshoot round glyphs (ס, ע, ם, O, C) slightly past baseline/cap
  targetCapHeight: number; // e.g. 700 in 1000 UPM space
  sideBearing: number; // horizontal padding in UPM units (e.g. 60)
  fontWeightDelta: number; // global glyph thickness (-5..6, 0 = original)
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GlyphContour {
  id: string;
  d: string;
  nodeCount: number;
  areaEstimate: number;
  enabled: boolean;
  selfIntersectionCount?: number;
}

export type OpenTypeFeatureTag = 'liga' | 'dlig' | 'calt' | 'salt' | 'swsh' | 'fina';

export interface GlyphSubstitutionRule {
  id: string;
  feature: OpenTypeFeatureTag;
  sequence: string; // e.g. "שנה+", "על+", "המפ+יל", "המפיל++", or plain "אל" / "ל"
  targetGlyphId: string;
  enabled: boolean;
  note?: string;
}

export interface ExtractedGlyph {
  id: string;
  char: string; // e.g. "א", "A", "1"
  unicode: number; // charCodeAt(0)
  name: string; // e.g. "uni05D0" or "lam.swash" or "he_mem_pe.liga"
  isAlternate?: boolean; // true for swashes / ligatures / stylistic alternates
  alternateLabel?: string; // optional human note e.g. "שנה+ סיומת מסולסלת"
  glyphMode?: FontBuildMode; // 'vector' (default) or 'raster' (non-vectorized original image)
  bbox: BoundingBox; // in preprocessed upscaled image coordinates
  rowBaselineY: number; // baseline Y in preprocessed image coords
  rowCapHeight: number; // reference cap height in preprocessed image coords
  verticalOffset: number; // manual UPM vertical nudge
  scalePercent: number; // per-glyph size multiplier in percent (40..180, default 100)
  rawSvgPath: string; // SVG path in local glyph pixel coords (Y-down)
  contours: GlyphContour[]; // individual toggleable subpaths
  smoothSvgPath: string; // SVG path after de-bumping in local glyph pixel coords (Y-down)
  fontPathD: string; // Normalized SVG path in 1000 UPM coords (Y-up, baseline at 0)
  rasterDataUrl?: string; // Transparent or original PNG cropped from upscaled source image
  rasterWidthPx?: number;
  rasterHeightPx?: number;
  rasterMask?: RasterGlyphMask; // 48x48 occupancy bitmask for synchronous spacing/kerning
  rasterFrame?: RasterGlyphFrame; // Target 1000 UPM Y-up placement frame
  advanceWidth: number; // in UPM (1000 scale)
  leftSideBearing: number;
  rightSideBearing?: number;
  nodeCountRaw: number;
  nodeCountSmooth: number;
  contourCount: number;
  strokeWeightPx?: number; // median interior stroke width in upscaled pixels
  hasSelfIntersection?: boolean;
  selfIntersectionCount?: number;
  previewDataUrl: string; // cropped cleaned raster preview
  rawPreviewDataUrl: string; // cropped original blurry raster preview for before/after comparison
  customSmooth?: VectorSmoothSettings; // per-glyph override
  enabled: boolean;
  aiConfidence?: string;
  manuallyLabeled?: boolean;
}

export interface KerningPair {
  id: string;
  leftChar: string;
  rightChar: string;
  value: number; // current kern adjustment in UPM (-250..150)
  autoValue: number; // auto-calculated optical value
  rawGap: number; // optical gap before kerning
  kernedGap: number; // optical gap after kerning
}

export interface FontMetadata {
  familyName: string;
  styleName: string;
  designer: string;
  vendorId: string; // 4-char OpenType achVendID (e.g. 'GLYF')
  copyright: string;
  license: string;
  licenseUrl: string;
  version: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  direction: 'rtl' | 'ltr';
  includeAutoPunctuation: boolean;
  includeNiqqudGpos: boolean;
}

export interface FontQaCheckItem {
  id: string;
  category: 'tables' | 'unicode' | 'metrics' | 'geometry' | 'metadata';
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface FontQaReport {
  score: number;
  passedCount: number;
  warnCount: number;
  failCount: number;
  otfReparseOk: boolean;
  ttfReparseOk: boolean;
  hebrewBasePresent: number;
  hebrewBaseTotal: number;
  hebrewSofiotPresent: number;
  hebrewSofiotTotal: number;
  missingHebrewChars: string[];
  checks: FontQaCheckItem[];
}

export interface CompiledFontAsset {
  format: FontFormat;
  fileName: string;
  mimeType: string;
  base64: string;
  byteSize: number;
}

export interface CompileFontResponse {
  familyName: string;
  styleName: string;
  glyphCount: number;
  kernPairCount: number;
  gsubRuleCount?: number;
  featureCode?: string;
  assets: Record<FontFormat, CompiledFontAsset>;
  cssSnippet: string;
  qaReport?: FontQaReport;
}

export interface CustomGuideLine {
  id: string;
  axis: 'horizontal' | 'vertical';
  value: number; // Font UPM coordinate (Y-up for horizontal, X for vertical)
}

export interface TypographicGuides {
  ascender: number;
  capHeight: number;
  baseline: number;
  descender: number;
  customGuides: CustomGuideLine[];
}
