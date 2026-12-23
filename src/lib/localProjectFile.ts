import { DEFAULT_CLEANUP, DEFAULT_METADATA, DEFAULT_SMOOTH } from './defaults';
import type {
  ExtractedGlyph,
  FontBuildMode,
  FontMetadata,
  GlyphContour,
  GlyphSubstitutionRule,
  ImageCleanupSettings,
  KerningPair,
  OpenTypeFeatureTag,
  RasterGlyphFrame,
  RasterGlyphMask,
  VectorSmoothSettings,
} from '../types/font';

export const GLYPHCRAFT_FILE_EXTENSION = 'glyphcraft';
export const GLYPHCRAFT_FORMAT_ID = 'glyphcraft-project';
export const GLYPHCRAFT_FORMAT_VERSION = 1;

export interface GlyphCraftProjectFileV1 {
  format: typeof GLYPHCRAFT_FORMAT_ID;
  version: number;
  savedAt: string;
  name: string;
  direction: 'rtl' | 'ltr';
  singleGlyphMode: boolean;
  fontMode: FontBuildMode;
  rasterRemoveBg: boolean;
  rasterBgTolerance: number;
  targetOpticalGap: number;
  metadata: FontMetadata;
  cleanup: ImageCleanupSettings;
  smooth: VectorSmoothSettings;
  glyphs: ExtractedGlyph[];
  kerningPairs: KerningPair[];
  gsubRules?: GlyphSubstitutionRule[];
  sourceDataUrl: string | null;
  untouchedSourceDataUrl: string | null;
}

export interface BuildProjectFileInput {
  name: string;
  direction: 'rtl' | 'ltr';
  singleGlyphMode: boolean;
  fontMode: FontBuildMode;
  rasterRemoveBg: boolean;
  rasterBgTolerance: number;
  targetOpticalGap: number;
  metadata: FontMetadata;
  cleanup: ImageCleanupSettings;
  smooth: VectorSmoothSettings;
  glyphs: ExtractedGlyph[];
  kerningPairs: KerningPair[];
  gsubRules?: GlyphSubstitutionRule[];
  sourceDataUrl: string | null;
  untouchedSourceDataUrl: string | null;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNum(val, min, max, fallback));
}

export function sanitizeProjectFilename(rawName: string): string {
  const cleaned = String(rawName || 'glyphcraft-project')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/\.glyphcraft$/i, '')
    .slice(0, 64);
  return `${cleaned || 'glyphcraft-project'}.${GLYPHCRAFT_FILE_EXTENSION}`;
}

function sanitizeContours(raw: unknown): GlyphContour[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).map((item, idx) => {
    const c = (item && typeof item === 'object' ? item : {}) as Partial<GlyphContour>;
    return {
      id: typeof c.id === 'string' && c.id ? c.id : `contour_${idx}`,
      d: typeof c.d === 'string' ? c.d : '',
      nodeCount: clampInt(c.nodeCount, 0, 100000, 0),
      areaEstimate: clampNum(c.areaEstimate, 0, 1e9, 0),
      enabled: Boolean(c.enabled ?? true),
      selfIntersectionCount:
        typeof c.selfIntersectionCount === 'number'
          ? clampInt(c.selfIntersectionCount, 0, 10000, 0)
          : undefined,
    };
  });
}

function sanitizeMask(raw: unknown): RasterGlyphMask | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Partial<RasterGlyphMask>;
  if (
    typeof r.cols === 'number' &&
    typeof r.rows === 'number' &&
    typeof r.bitsHex === 'string' &&
    r.cols > 0 &&
    r.rows > 0
  ) {
    return {
      cols: clampInt(r.cols, 4, 128, 48),
      rows: clampInt(r.rows, 4, 128, 48),
      bitsHex: r.bitsHex,
    };
  }
  return undefined;
}

function sanitizeFrame(raw: unknown): RasterGlyphFrame | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const f = raw as Partial<RasterGlyphFrame>;
  if (
    Number.isFinite(f.minX) &&
    Number.isFinite(f.minY) &&
    Number.isFinite(f.maxX) &&
    Number.isFinite(f.maxY)
  ) {
    return {
      minX: Number(f.minX),
      minY: Number(f.minY),
      maxX: Number(f.maxX),
      maxY: Number(f.maxY),
    };
  }
  return undefined;
}

export function serializeProjectToGlyphCraftJson(input: BuildProjectFileInput): string {
  const payload: GlyphCraftProjectFileV1 = {
    format: GLYPHCRAFT_FORMAT_ID,
    version: GLYPHCRAFT_FORMAT_VERSION,
    savedAt: new Date().toISOString(),
    name: (input.name || input.metadata.familyName || 'פרויקט פונט').trim().slice(0, 120),
    direction: input.direction === 'ltr' ? 'ltr' : 'rtl',
    singleGlyphMode: Boolean(input.singleGlyphMode),
    fontMode: input.fontMode === 'raster' ? 'raster' : 'vector',
    rasterRemoveBg: Boolean(input.rasterRemoveBg),
    rasterBgTolerance: clampInt(input.rasterBgTolerance, 10, 140, 52),
    targetOpticalGap: clampNum(input.targetOpticalGap, 0, 500, 125),
    metadata: { ...DEFAULT_METADATA, ...input.metadata },
    cleanup: { ...DEFAULT_CLEANUP, ...input.cleanup },
    smooth: { ...DEFAULT_SMOOTH, ...input.smooth },
    glyphs: input.glyphs,
    kerningPairs: input.kerningPairs,
    gsubRules: Array.isArray(input.gsubRules) ? input.gsubRules : [],
    sourceDataUrl: input.sourceDataUrl,
    untouchedSourceDataUrl: input.untouchedSourceDataUrl,
  };
  return JSON.stringify(payload);
}

export function parseGlyphCraftProjectJson(rawText: string): GlyphCraftProjectFileV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('קובץ הפרויקט אינו תקין (שגיאה בפענוח JSON).');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('מבנה קובץ הפרויקט אינו תקין.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.format !== GLYPHCRAFT_FORMAT_ID && !Array.isArray(obj.glyphs)) {
    throw new Error('קובץ זה אינו קובץ פרויקט של GlyphCraft.');
  }

  const rawGlyphs = Array.isArray(obj.glyphs) ? obj.glyphs : [];
  const glyphs: ExtractedGlyph[] = rawGlyphs.map((item, idx) => {
    const g = (item && typeof item === 'object' ? item : {}) as Partial<ExtractedGlyph>;
    const rawBox = (g.bbox && typeof g.bbox === 'object' ? g.bbox : {}) as Partial<ExtractedGlyph['bbox']>;
    const glyphMode: FontBuildMode = g.glyphMode === 'raster' ? 'raster' : 'vector';
    return {
      id: typeof g.id === 'string' && g.id ? g.id : `glyph-${idx}`,
      char: typeof g.char === 'string' && g.char.length > 0 ? g.char : '?',
      unicode: clampInt(g.unicode, 0, 1114111, 63),
      name: typeof g.name === 'string' && g.name ? g.name : `glyph_${idx}`,
      isAlternate: Boolean(g.isAlternate),
      alternateLabel: typeof g.alternateLabel === 'string' ? g.alternateLabel : undefined,
      glyphMode,
      bbox: {
        x: clampNum(rawBox.x, 0, 40000, 0),
        y: clampNum(rawBox.y, 0, 40000, 0),
        width: clampNum(rawBox.width, 1, 40000, 40),
        height: clampNum(rawBox.height, 1, 40000, 40),
      },
      rowBaselineY: clampNum(g.rowBaselineY, -20000, 40000, 0),
      rowCapHeight: clampNum(g.rowCapHeight, 1, 40000, 50),
      verticalOffset: clampNum(g.verticalOffset, -1000, 1000, 0),
      scalePercent: clampNum(g.scalePercent, 10, 300, 100),
      rawSvgPath: typeof g.rawSvgPath === 'string' ? g.rawSvgPath : '',
      contours: sanitizeContours(g.contours),
      smoothSvgPath: typeof g.smoothSvgPath === 'string' ? g.smoothSvgPath : '',
      fontPathD: typeof g.fontPathD === 'string' ? g.fontPathD : '',
      rasterDataUrl: typeof g.rasterDataUrl === 'string' ? g.rasterDataUrl : undefined,
      rasterWidthPx:
        typeof g.rasterWidthPx === 'number' && Number.isFinite(g.rasterWidthPx)
          ? g.rasterWidthPx
          : undefined,
      rasterHeightPx:
        typeof g.rasterHeightPx === 'number' && Number.isFinite(g.rasterHeightPx)
          ? g.rasterHeightPx
          : undefined,
      rasterMask: sanitizeMask(g.rasterMask),
      rasterFrame: sanitizeFrame(g.rasterFrame),
      advanceWidth: clampNum(g.advanceWidth, 0, 4096, 600),
      leftSideBearing: clampNum(g.leftSideBearing, -1000, 2000, 60),
      rightSideBearing:
        typeof g.rightSideBearing === 'number' && Number.isFinite(g.rightSideBearing)
          ? g.rightSideBearing
          : undefined,
      nodeCountRaw: clampInt(g.nodeCountRaw, 0, 200000, 0),
      nodeCountSmooth: clampInt(g.nodeCountSmooth, 0, 200000, 0),
      contourCount: clampInt(g.contourCount, 0, 1000, 0),
      strokeWeightPx:
        typeof g.strokeWeightPx === 'number' && Number.isFinite(g.strokeWeightPx)
          ? g.strokeWeightPx
          : undefined,
      hasSelfIntersection:
        typeof g.hasSelfIntersection === 'boolean' ? g.hasSelfIntersection : undefined,
      selfIntersectionCount:
        typeof g.selfIntersectionCount === 'number' ? g.selfIntersectionCount : undefined,
      previewDataUrl:
        typeof g.previewDataUrl === 'string'
          ? g.previewDataUrl
          : typeof g.rasterDataUrl === 'string'
            ? g.rasterDataUrl
            : '',
      rawPreviewDataUrl:
        typeof g.rawPreviewDataUrl === 'string'
          ? g.rawPreviewDataUrl
          : typeof g.rasterDataUrl === 'string'
            ? g.rasterDataUrl
            : '',
      customSmooth:
        g.customSmooth && typeof g.customSmooth === 'object'
          ? { ...DEFAULT_SMOOTH, ...g.customSmooth }
          : undefined,
      enabled: Boolean(g.enabled ?? true),
      aiConfidence: typeof g.aiConfidence === 'string' ? g.aiConfidence : undefined,
      manuallyLabeled: Boolean(g.manuallyLabeled ?? true),
    };
  });

  const rawPairs = Array.isArray(obj.kerningPairs) ? obj.kerningPairs : [];
  const kerningPairs: KerningPair[] = rawPairs.map((item) => {
    const p = (item && typeof item === 'object' ? item : {}) as Partial<KerningPair>;
    const leftChar = typeof p.leftChar === 'string' ? p.leftChar : '?';
    const rightChar = typeof p.rightChar === 'string' ? p.rightChar : '?';
    return {
      id: typeof p.id === 'string' && p.id ? p.id : `${leftChar}::${rightChar}`,
      leftChar,
      rightChar,
      value: clampNum(p.value, -500, 500, 0),
      autoValue: clampNum(p.autoValue, -500, 500, 0),
      rawGap: clampNum(p.rawGap, -1000, 2000, 120),
      kernedGap: clampNum(p.kernedGap, -1000, 2000, 120),
    };
  });

  const metaIn = (obj.metadata && typeof obj.metadata === 'object' ? obj.metadata : {}) as Partial<FontMetadata>;
  const cleanupIn = (
    obj.cleanup && typeof obj.cleanup === 'object' ? obj.cleanup : {}
  ) as Partial<ImageCleanupSettings>;
  const smoothIn = (
    obj.smooth && typeof obj.smooth === 'object' ? obj.smooth : {}
  ) as Partial<VectorSmoothSettings>;

  const inferredRaster = glyphs.some((g) => g.glyphMode === 'raster' || Boolean(g.rasterDataUrl));
  const fontMode: FontBuildMode =
    obj.fontMode === 'raster' || (obj.fontMode !== 'vector' && inferredRaster)
      ? 'raster'
      : 'vector';

  const validTags = new Set<OpenTypeFeatureTag>(['liga', 'dlig', 'calt', 'salt', 'swsh', 'fina']);
  const rawGsubRules = Array.isArray(obj.gsubRules) ? obj.gsubRules : [];
  const gsubRules: GlyphSubstitutionRule[] = rawGsubRules
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((r, idx) => {
      const feature =
        typeof r.feature === 'string' && validTags.has(r.feature as OpenTypeFeatureTag)
          ? (r.feature as OpenTypeFeatureTag)
          : 'liga';
      return {
        id: typeof r.id === 'string' && r.id ? r.id : `gsub_${idx}`,
        feature,
        sequence: typeof r.sequence === 'string' ? r.sequence : '',
        targetGlyphId: typeof r.targetGlyphId === 'string' ? r.targetGlyphId : '',
        enabled: r.enabled !== false,
        note: typeof r.note === 'string' ? r.note : undefined,
      };
    })
    .filter((r) => r.sequence.length > 0 && r.targetGlyphId.length > 0);

  return {
    format: GLYPHCRAFT_FORMAT_ID,
    version: Number(obj.version ?? GLYPHCRAFT_FORMAT_VERSION),
    savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : new Date().toISOString(),
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : metaIn.familyName || 'פרויקט פונט',
    direction: obj.direction === 'ltr' ? 'ltr' : 'rtl',
    singleGlyphMode: Boolean(obj.singleGlyphMode),
    fontMode,
    rasterRemoveBg: typeof obj.rasterRemoveBg === 'boolean' ? obj.rasterRemoveBg : true,
    rasterBgTolerance: clampInt(obj.rasterBgTolerance, 10, 140, 52),
    targetOpticalGap: clampNum(obj.targetOpticalGap, 0, 500, 125),
    metadata: { ...DEFAULT_METADATA, ...metaIn },
    cleanup: { ...DEFAULT_CLEANUP, ...cleanupIn },
    smooth: { ...DEFAULT_SMOOTH, ...smoothIn },
    glyphs,
    kerningPairs,
    gsubRules,
    sourceDataUrl: typeof obj.sourceDataUrl === 'string' ? obj.sourceDataUrl : null,
    untouchedSourceDataUrl:
      typeof obj.untouchedSourceDataUrl === 'string' ? obj.untouchedSourceDataUrl : null,
  };
}

export async function saveProjectToComputer(
  input: BuildProjectFileInput,
  existingFilePath?: string | null
): Promise<{ ok: boolean; canceled?: boolean; fileName: string; filePath?: string }> {
  const jsonText = serializeProjectToGlyphCraftJson(input);
  const fileName = sanitizeProjectFilename(input.name || input.metadata.familyName || 'glyphcraft-project');

  const bridge = typeof window !== 'undefined' ? window.glyphCraftDesktop : undefined;
  if (bridge?.isDesktop && typeof bridge.saveProjectFile === 'function') {
    const res = await bridge.saveProjectFile(jsonText, fileName, existingFilePath);
    if (!res.ok) {
      if (res.canceled) return { ok: false, canceled: true, fileName };
      throw new Error(res.error || 'שמירת קובץ הפרויקט נכשלה.');
    }
    return {
      ok: true,
      fileName: res.filePath ? res.filePath.split(/[\\/]/).pop() || fileName : fileName,
      filePath: res.filePath,
    };
  }

  // Browser download fallback
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { ok: true, fileName };
}

export async function openProjectFileFromComputerViaDialog(): Promise<{
  canceled?: boolean;
  filePath?: string;
  project?: GlyphCraftProjectFileV1;
}> {
  const bridge = typeof window !== 'undefined' ? window.glyphCraftDesktop : undefined;
  if (bridge?.isDesktop && typeof bridge.openProjectFile === 'function') {
    const res = await bridge.openProjectFile();
    if (!res.ok) {
      if (res.canceled) return { canceled: true };
      throw new Error(res.error || 'פתיחת קובץ הפרויקט נכשלה.');
    }
    if (!res.content) {
      throw new Error('קובץ הפרויקט ריק.');
    }
    return {
      filePath: res.filePath,
      project: parseGlyphCraftProjectJson(res.content),
    };
  }
  return { canceled: true };
}

export async function readProjectFromBrowserFile(file: File): Promise<GlyphCraftProjectFileV1> {
  const text = await file.text();
  return parseGlyphCraftProjectJson(text);
}
