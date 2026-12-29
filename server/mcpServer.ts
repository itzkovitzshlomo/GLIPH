import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import svgpath from 'svgpath';
import { compileAllFontFormats } from './fontCompiler.ts';
import {
  attachMcpOAuthRoutes,
  createMcpCorsMiddleware,
  createRequireMcpAuthMiddleware,
  isSameOriginOrLoopback,
  McpOAuthManager,
} from './mcpOAuth.ts';
import type {
  McpActivityEntry,
  McpServerStatusSnapshot,
  McpUiAction,
  McpWorkspaceSnapshot,
  StudioTab,
} from './mcpTypes.ts';
import { DEFAULT_CLEANUP, DEFAULT_METADATA, DEFAULT_SMOOTH } from '../src/lib/defaults.ts';
import { parseGlyphCraftProjectJson, serializeProjectToGlyphCraftJson } from '../src/lib/localProjectFile.ts';
import type { ExtractedGlyph, FontFormat, GlyphContour } from '../src/types/font.ts';

const PROTOCOL_VERSION = '2024-11-05';
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18']);
const HEBREW_BASE_CHARS = Array.from('אבגדהוזחטיכלמנסעפצקרשת');
const HEBREW_SOFIOT_CHARS = Array.from('ךםןףץ');
const VALID_TABS = new Set<StudioTab>(['upload', 'glyphs', 'kerning', 'alternates', 'preview', 'export']);
const VALID_FORMATS = new Set<FontFormat>(['ttf', 'otf', 'woff2', 'woff', 'svg', 'eot']);
const ROUND_OVERSHOOT_CHARS = new Set([
  'ס', 'ם', 'ע', 'ט', 'O', 'C', 'G', 'Q', 'S', 'U', 'o', 'c', 'e', 's', '0', '3', '6', '8', '9',
]);

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

function createInitialSnapshot(): McpWorkspaceSnapshot {
  return {
    projectName: 'פרויקט פונט חדש',
    localFilePath: null,
    activeTab: 'upload',
    editingGlyphId: null,
    direction: 'rtl',
    singleGlyphMode: false,
    fontMode: 'vector',
    rasterRemoveBg: true,
    rasterBgTolerance: 52,
    targetOpticalGap: 125,
    metadata: { ...DEFAULT_METADATA },
    cleanup: { ...DEFAULT_CLEANUP },
    smooth: { ...DEFAULT_SMOOTH },
    glyphs: [],
    kerningPairs: [],
    sourceDataUrl: null,
    untouchedSourceDataUrl: null,
    qaScore: null,
    compiledAt: null,
    updatedAt: new Date().toISOString(),
  };
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function validateSafeFilePath(rawPath: unknown, allowedExts: string[]): string {
  const raw = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!raw || raw.includes('\0')) {
    throw new Error('נדרש נתיב קובץ תקין.');
  }
  const resolved = path.resolve(raw);
  const lower = resolved.toLowerCase();
  if (!allowedExts.some((ext) => lower.endsWith(ext))) {
    throw new Error(`סוג קובץ לא נתמך. סיומות מותרות: ${allowedExts.join(', ')}`);
  }
  return resolved;
}

function validateSafeDirectoryPath(rawDir: unknown): string {
  const raw = typeof rawDir === 'string' ? rawDir.trim() : '';
  if (!raw || raw.includes('\0')) {
    throw new Error('נדרש נתיב תיקייה תקין.');
  }
  const resolved = path.resolve(raw);
  fs.mkdirSync(resolved, { recursive: true });
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error('הנתיב שנבחר אינו תיקייה.');
  }
  return resolved;
}

function measurePathBoundsNode(d: string): {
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
  const track = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') continue;
    }
    if (cmd === 'M' || cmd === 'L') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      track(cx, cy);
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'H') {
      cx = Number(tokens[i++]);
      track(cx, cy);
    } else if (cmd === 'V') {
      cy = Number(tokens[i++]);
      track(cx, cy);
    } else if (cmd === 'C') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      track(x1, y1);
      track(x2, y2);
      track(cx, cy);
    } else if (cmd === 'Q') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      track(x1, y1);
      track(cx, cy);
    } else {
      i++;
    }
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
  }
  return { minX, minY, maxX, maxY, valid: true };
}

function rebuildFontPathDNode(
  glyph: ExtractedGlyph,
  globalSmooth: McpWorkspaceSnapshot['smooth']
): ExtractedGlyph {
  const settings = glyph.customSmooth ?? globalSmooth;
  const pad = 4;
  const safeRowCapH =
    typeof glyph.rowCapHeight === 'number' && Number.isFinite(glyph.rowCapHeight) && glyph.rowCapHeight > 0
      ? glyph.rowCapHeight
      : glyph.bbox.height;
  const effectiveCapH = settings.autoBaseline
    ? Math.max(16, safeRowCapH)
    : Math.max(16, glyph.bbox.height);
  const glyphMultiplier = Math.max(0.25, Math.min(2.5, (glyph.scalePercent || 100) / 100));
  const scale = (settings.targetCapHeight / effectiveCapH) * glyphMultiplier;
  const safeRowBaselineY =
    typeof glyph.rowBaselineY === 'number' && Number.isFinite(glyph.rowBaselineY)
      ? glyph.rowBaselineY
      : glyph.bbox.y + glyph.bbox.height;
  const baselinePixelY = settings.autoBaseline
    ? safeRowBaselineY
    : glyph.bbox.y + glyph.bbox.height;
  const y0 = Math.max(0, glyph.bbox.y - pad);
  const x0 = Math.max(0, glyph.bbox.x - pad);

  const lsb = clampNum(glyph.leftSideBearing, -500, 800, 48);
  const rsb =
    typeof glyph.rightSideBearing === 'number' && Number.isFinite(glyph.rightSideBearing)
      ? clampNum(glyph.rightSideBearing, -500, 800, 48)
      : Math.max(20, lsb);

  if (glyph.glyphMode === 'raster' || (!glyph.fontPathD && Boolean(glyph.rasterDataUrl))) {
    const minX = lsb;
    const widthUpm = Math.max(1, glyph.bbox.width * scale);
    const heightUpm = Math.max(1, glyph.bbox.height * scale);
    const minY = (baselinePixelY - (glyph.bbox.y + glyph.bbox.height)) * scale + (glyph.verticalOffset || 0);
    const maxX = minX + widthUpm;
    const maxY = minY + heightUpm;
    return {
      ...glyph,
      leftSideBearing: lsb,
      rightSideBearing: rsb,
      advanceWidth: Math.max(40, Math.round(lsb + widthUpm + rsb)),
      rasterFrame: {
        minX: Math.round(minX * 10) / 10,
        minY: Math.round(minY * 10) / 10,
        maxX: Math.round(maxX * 10) / 10,
        maxY: Math.round(maxY * 10) / 10,
      },
    };
  }

  const activePath = glyph.contours.length
    ? glyph.contours
        .filter((c) => c.enabled)
        .map((c) => c.d.trim())
        .filter(Boolean)
        .join(' ')
    : glyph.smoothSvgPath;

  if (!activePath.trim()) {
    return {
      ...glyph,
      smoothSvgPath: '',
      fontPathD: '',
      leftSideBearing: lsb,
      rightSideBearing: rsb,
      advanceWidth: Math.max(80, Math.round(lsb + rsb + 200)),
    };
  }

  const localBounds = measurePathBoundsNode(activePath);
  const contourMinX = localBounds.valid ? localBounds.minX : glyph.bbox.x - x0;
  const contourWidthPx = localBounds.valid
    ? Math.max(1, localBounds.maxX - localBounds.minX)
    : glyph.bbox.width;

  const glyphInnerW = contourWidthPx * scale;
  const advanceWidth = Math.max(40, Math.round(lsb + glyphInnerW + rsb));
  const translateX = lsb - contourMinX * scale;
  let translateY = (baselinePixelY - y0) * scale + (glyph.verticalOffset || 0);
  let scaleY = -scale;

  if ((settings.opticalOvershoot ?? true) && glyph.char && ROUND_OVERSHOOT_CHARS.has(glyph.char)) {
    const rawHeightUpm = localBounds.valid
      ? (localBounds.maxY - localBounds.minY) * scale
      : settings.targetCapHeight;
    if (rawHeightUpm > 120) {
      const targetOv = Math.max(8, Math.min(18, rawHeightUpm * 0.024));
      const ovFactor = (rawHeightUpm + targetOv * 2) / rawHeightUpm;
      const rawBottomY = localBounds.valid
        ? (baselinePixelY - (y0 + localBounds.maxY)) * scale + (glyph.verticalOffset || 0)
        : 0;
      const midY = rawBottomY + rawHeightUpm * 0.5;
      scaleY = -scale * ovFactor;
      translateY = midY + (translateY - midY) * ovFactor;
    }
  }

  const fontPathD = svgpath(activePath)
    .abs()
    .scale(scale, scaleY)
    .translate(translateX, translateY)
    .round(1)
    .toString();

  return {
    ...glyph,
    smoothSvgPath: activePath,
    fontPathD,
    leftSideBearing: lsb,
    rightSideBearing: rsb,
    advanceWidth,
  };
}

export const GLYPHCRAFT_MCP_TOOLS: McpToolDef[] = [
  {
    name: 'get_workspace_status',
    description:
      'Returns the active GlyphCraft Font Studio workspace overview: project name, mode (vector/raster), direction (rtl/ltr), active UI tab, Hebrew alphabet coverage, missing characters, QA score, and global metrics.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_glyphs',
    description:
      'Lists glyphs in the current font project with optional filtering by character, search string, enabled status, or geometry issues (self-intersections).',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Optional character or glyph name filter.' },
        onlyEnabled: { type: 'boolean', description: 'When true, returns only enabled glyphs.' },
        onlyIssues: {
          type: 'boolean',
          description: 'When true, returns only glyphs flagged with self-intersections.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_glyph',
    description:
      'Returns complete geometric & metric details for a single glyph by glyphId (e.g. "glyph-0") or assigned char (e.g. "ל"), including fontPathD (1000 UPM Y-up), smoothSvgPath, contours, sidebearings, verticalOffset, scalePercent, and bbox.',
    inputSchema: {
      type: 'object',
      properties: {
        glyphId: { type: 'string', description: 'Glyph ID such as "glyph-0".' },
        char: { type: 'string', description: 'Assigned character to look up if glyphId is omitted.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'update_glyph',
    description:
      'Updates properties of a glyph in real time (char assignment, enabled flag, leftSideBearing, rightSideBearing, advanceWidth, verticalOffset, scalePercent) and pushes changes live to the open GlyphCraft studio UI.',
    inputSchema: {
      type: 'object',
      properties: {
        glyphId: { type: 'string', description: 'Target glyph ID (e.g. "glyph-0").' },
        char: { type: 'string', description: 'New Unicode character (1-2 chars).' },
        enabled: { type: 'boolean' },
        leftSideBearing: { type: 'number', description: 'LSB in UPM (-500..800).' },
        rightSideBearing: { type: 'number', description: 'RSB in UPM (-500..800).' },
        advanceWidth: { type: 'number', description: 'Total advance width in UPM (40..2000).' },
        verticalOffset: { type: 'number', description: 'Vertical baseline offset in UPM (-600..700).' },
        scalePercent: { type: 'number', description: 'Per-glyph scale percentage (40..180).' },
      },
      required: ['glyphId'],
      additionalProperties: false,
    },
  },
  {
    name: 'batch_update_glyphs',
    description:
      'Applies metric, character mapping, scale, or enabled updates across multiple glyphs in a single atomic operation.',
    inputSchema: {
      type: 'object',
      properties: {
        updates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              glyphId: { type: 'string' },
              char: { type: 'string' },
              enabled: { type: 'boolean' },
              leftSideBearing: { type: 'number' },
              rightSideBearing: { type: 'number' },
              advanceWidth: { type: 'number' },
              verticalOffset: { type: 'number' },
              scalePercent: { type: 'number' },
            },
            required: ['glyphId'],
            additionalProperties: false,
          },
        },
      },
      required: ['updates'],
      additionalProperties: false,
    },
  },
  {
    name: 'edit_glyph_contours',
    description:
      'Inspects or modifies SVG contours of a vector glyph (toggle contours on/off, replace contours, or trigger a fresh single-glyph vector retrace with custom smoothing parameters).',
    inputSchema: {
      type: 'object',
      properties: {
        glyphId: { type: 'string' },
        toggleContourIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Contour IDs whose enabled state should be toggled.',
        },
        contours: {
          type: 'array',
          description: 'Full replacement array of contours (id, d, enabled, nodeCount, areaEstimate).',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              d: { type: 'string' },
              enabled: { type: 'boolean' },
              nodeCount: { type: 'number' },
              areaEstimate: { type: 'number' },
            },
            required: ['d'],
          },
        },
        retraceSmooth: {
          type: 'object',
          description: 'Optional smoothing overrides to retrace the glyph in the open UI.',
          properties: {
            turdSize: { type: 'number' },
            alphaMax: { type: 'number' },
            optTolerance: { type: 'number' },
            curveSimplifyTolerance: { type: 'number' },
            straightenThresholdDeg: { type: 'number' },
            fontWeightDelta: { type: 'number' },
            autoBaseline: { type: 'boolean' },
          },
        },
      },
      required: ['glyphId'],
      additionalProperties: false,
    },
  },
  {
    name: 'merge_split_or_delete_glyphs',
    description:
      'Performs structural segmentation edits in the live studio: merge fragmented glyph pieces into one letter, split a merged glyph into two, or delete unwanted specks/glyphs.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['merge', 'split', 'delete'],
          description: 'Structural operation to execute.',
        },
        glyphIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Target glyph IDs (2+ for merge, 1+ for delete, or 1 in glyphId for split).',
        },
        glyphId: {
          type: 'string',
          description: 'Single glyph ID for split operation.',
        },
        splitRatio: {
          type: 'number',
          description: 'Optional cut ratio (0.08..0.92) for split.',
        },
        splitAxis: {
          type: 'string',
          enum: ['vertical', 'horizontal'],
          description: 'Cut line orientation: vertical (right/left split) or horizontal (top/bottom split).',
        },
        splitSide: {
          type: 'string',
          enum: ['left', 'right', 'top', 'bottom'],
          description: 'Optional smart directional split side (top/bottom/right/left).',
        },
      },
      required: ['operation'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_kerning_pairs',
    description:
      'Lists current optical kerning pairs in the font with their raw optical gap, current kern adjustment, and resulting kerned gap.',
    inputSchema: {
      type: 'object',
      properties: {
        charFilter: { type: 'string', description: 'Optional character to filter leftChar or rightChar.' },
        limit: { type: 'number', description: 'Max pairs to return (default 80).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'update_kerning_and_spacing',
    description:
      'Updates specific kerning pairs, runs optical sidebearing optimization (all glyphs or one glyph), or recomputes automatic kerning pairs with a new target optical gap.',
    inputSchema: {
      type: 'object',
      properties: {
        pairs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              leftChar: { type: 'string' },
              rightChar: { type: 'string' },
              value: { type: 'number' },
            },
            required: ['leftChar', 'rightChar', 'value'],
          },
        },
        runAutoKern: { type: 'boolean' },
        targetOpticalGap: { type: 'number', description: 'Target gap in UPM (40..300).' },
        optimizeSidebearings: {
          type: 'boolean',
          description: 'When true, runs optical sidebearing balance across the font (or targetGlyphId).',
        },
        targetGlyphId: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'update_project_settings',
    description:
      'Updates font metadata (familyName, styleName, designer, version, ascender, descender, unitsPerEm, direction, includeAutoPunctuation, includeNiqqudGpos), global smoothing/cleanup settings, or project name.',
    inputSchema: {
      type: 'object',
      properties: {
        projectName: { type: 'string' },
        direction: { type: 'string', enum: ['rtl', 'ltr'] },
        fontMode: { type: 'string', enum: ['vector', 'raster'] },
        metadata: { type: 'object' },
        smooth: { type: 'object' },
        cleanup: { type: 'object' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'set_ui_navigation',
    description:
      'Switches the active studio tab in the open GlyphCraft window (upload, glyphs, kerning, preview, export) and/or opens or closes a specific glyph in the contour editor.',
    inputSchema: {
      type: 'object',
      properties: {
        activeTab: {
          type: 'string',
          enum: ['upload', 'glyphs', 'kerning', 'preview', 'export'],
        },
        editingGlyphId: {
          type: ['string', 'null'],
          description: 'Glyph ID to open in GlyphContourEditor, or null to close it.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'compile_and_qa_font',
    description:
      'Compiles the active font into TTF, OTF, WOFF2, WOFF, SVG, and EOT, runs full OpenType QA verification, refreshes the live browser preview, and optionally exports compiled font files to a local outputDir.',
    inputSchema: {
      type: 'object',
      properties: {
        outputDir: {
          type: 'string',
          description: 'Optional local folder path to write compiled font files.',
        },
        formats: {
          type: 'array',
          items: { type: 'string', enum: ['ttf', 'otf', 'woff2', 'woff', 'svg', 'eot'] },
          description: 'Formats to save when outputDir is specified (default ["ttf", "otf", "woff2"]).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'load_glyphcraft_project',
    description:
      'Loads a .glyphcraft project file from disk into the active MCP workspace and pushes it live into the open GlyphCraft studio UI.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute path to a .glyphcraft project file.' },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_glyphcraft_project',
    description:
      'Saves the current GlyphCraft workspace state to a .glyphcraft project file on disk.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
          description: 'Target path ending in .glyphcraft (defaults to current project local path if previously opened/saved).',
        },
      },
      additionalProperties: false,
    },
  },
];

export class McpWorkspaceHub {
  readonly oauth = new McpOAuthManager();
  private snapshot: McpWorkspaceSnapshot = createInitialSnapshot();
  private uiClients = new Set<Response>();
  private sseClients = new Map<string, Response>();
  private activityLog: McpActivityEntry[] = [];
  private lastUiSyncMs = 0;
  private hostInfo: {
    isDesktop: boolean;
    enabled: boolean;
    running: boolean;
    host: string;
    port: number;
    stdioScriptPath: string | null;
    appExecPath: string | null;
  } = {
    isDesktop: false,
    enabled: true,
    running: true,
    host: '127.0.0.1',
    port: 3000,
    stdioScriptPath: null,
    appExecPath: null,
  };

  constructor() {
    this.oauth.setOnChange(() => {
      this.broadcastUiEvent('status', this.getStatusSnapshot());
    });
  }

  setHostInfo(patch: Partial<typeof this.hostInfo>): void {
    this.hostInfo = { ...this.hostInfo, ...patch };
    this.broadcastUiEvent('status', this.getStatusSnapshot());
  }

  getSnapshot(): McpWorkspaceSnapshot {
    return this.snapshot;
  }

  updateSnapshotFromUi(incoming: Partial<McpWorkspaceSnapshot>): void {
    this.lastUiSyncMs = Date.now();
    this.snapshot = {
      ...this.snapshot,
      ...incoming,
      metadata: incoming.metadata
        ? { ...this.snapshot.metadata, ...incoming.metadata }
        : this.snapshot.metadata,
      cleanup: incoming.cleanup
        ? { ...this.snapshot.cleanup, ...incoming.cleanup }
        : this.snapshot.cleanup,
      smooth: incoming.smooth
        ? { ...this.snapshot.smooth, ...incoming.smooth }
        : this.snapshot.smooth,
      glyphs: Array.isArray(incoming.glyphs) ? incoming.glyphs : this.snapshot.glyphs,
      kerningPairs: Array.isArray(incoming.kerningPairs)
        ? incoming.kerningPairs
        : this.snapshot.kerningPairs,
      updatedAt: new Date().toISOString(),
    };
  }

  loadProjectFromDiskSync(filePath: string): McpWorkspaceSnapshot {
    const safePath = validateSafeFilePath(filePath, ['.glyphcraft', '.json']);
    const stat = fs.statSync(safePath);
    if (!stat.isFile()) {
      throw new Error('הנתיב שנבחר אינו קובץ.');
    }
    if (stat.size > 100 * 1024 * 1024) {
      throw new Error('קובץ הפרויקט גדול מדי (מעל 100MB).');
    }
    const rawText = fs.readFileSync(safePath, 'utf8');
    const parsed = parseGlyphCraftProjectJson(rawText);
    this.snapshot = {
      ...this.snapshot,
      projectName: parsed.name,
      localFilePath: safePath,
      activeTab: parsed.glyphs.length > 0 ? 'glyphs' : 'upload',
      editingGlyphId: null,
      direction: parsed.direction,
      singleGlyphMode: parsed.singleGlyphMode,
      fontMode: parsed.fontMode,
      rasterRemoveBg: parsed.rasterRemoveBg,
      rasterBgTolerance: parsed.rasterBgTolerance,
      targetOpticalGap: parsed.targetOpticalGap,
      metadata: parsed.metadata,
      cleanup: parsed.cleanup,
      smooth: parsed.smooth,
      glyphs: parsed.glyphs,
      kerningPairs: parsed.kerningPairs,
      sourceDataUrl: parsed.sourceDataUrl,
      untouchedSourceDataUrl: parsed.untouchedSourceDataUrl,
      updatedAt: new Date().toISOString(),
    };
    this.emitUiAction({
      id: crypto.randomUUID(),
      type: 'load_project_json',
      filePath: safePath,
      projectJson: rawText,
    });
    return this.snapshot;
  }

  getStatusSnapshot(): McpServerStatusSnapshot {
    const { isDesktop, enabled, running, host, port, stdioScriptPath, appExecPath } = this.hostInfo;
    const baseUrl = `http://${host}:${port}`;
    const enabledCount = this.snapshot.glyphs.filter((g) => g.enabled).length;
    return {
      enabled,
      running,
      isDesktop,
      host,
      port,
      httpUrl: `${baseUrl}/mcp`,
      sseUrl: `${baseUrl}/sse`,
      stdioScriptPath,
      appExecPath,
      uiConnected: this.uiClients.size > 0 || Date.now() - this.lastUiSyncMs < 30_000,
      mcpClientCount: this.sseClients.size,
      oauthEnabled: true,
      oauthClientCount: this.oauth.getConnectedClientCount(),
      lastActivityAt: this.activityLog[0]?.at ?? null,
      activityLog: this.activityLog.slice(0, 15),
      workspaceSummary: {
        projectName: this.snapshot.projectName,
        activeTab: this.snapshot.activeTab,
        glyphCount: this.snapshot.glyphs.length,
        enabledGlyphCount: enabledCount,
        kernPairCount: this.snapshot.kerningPairs.length,
        fontMode: this.snapshot.fontMode,
        direction: this.snapshot.direction,
        familyName: this.snapshot.metadata.familyName,
        qaScore: this.snapshot.qaScore ?? null,
      },
    };
  }

  private recordActivity(toolName: string, summary: string, ok: boolean): void {
    const entry: McpActivityEntry = {
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      toolName,
      summary,
      ok,
    };
    this.activityLog = [entry, ...this.activityLog].slice(0, 25);
    this.broadcastUiEvent('status', this.getStatusSnapshot());
  }

  private emitUiAction(action: McpUiAction): void {
    this.broadcastUiEvent('action', action);
  }

  private broadcastUiEvent(eventName: string, data: unknown): void {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.uiClients) {
      try {
        res.write(payload);
      } catch {
        this.uiClients.delete(res);
      }
    }
  }

  registerUiSseClient(res: Response): () => void {
    this.uiClients.add(res);
    this.broadcastUiEvent('status', this.getStatusSnapshot());
    return () => {
      this.uiClients.delete(res);
    };
  }

  registerMcpSseClient(res: Response): { sessionId: string; cleanup: () => void } {
    const sessionId = crypto.randomUUID();
    this.sseClients.set(sessionId, res);
    this.broadcastUiEvent('status', this.getStatusSnapshot());
    return {
      sessionId,
      cleanup: () => {
        this.sseClients.delete(sessionId);
        this.broadcastUiEvent('status', this.getStatusSnapshot());
      },
    };
  }

  sendToMcpSseClient(sessionId: string, payload: unknown): boolean {
    const client = this.sseClients.get(sessionId);
    if (!client) return false;
    client.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
    return true;
  }

  private applyGlyphPatch(
    glyph: ExtractedGlyph,
    patch: Partial<ExtractedGlyph>
  ): ExtractedGlyph {
    const next: ExtractedGlyph = { ...glyph };
    if (typeof patch.char === 'string' && patch.char.length > 0) {
      const ch = patch.char.slice(0, 2);
      const cp = ch.codePointAt(0) ?? glyph.unicode;
      next.char = ch;
      next.unicode = cp;
      next.name = `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`;
      next.manuallyLabeled = true;
    }
    if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
    if (typeof patch.leftSideBearing === 'number' && Number.isFinite(patch.leftSideBearing)) {
      next.leftSideBearing = clampNum(patch.leftSideBearing, -500, 800, glyph.leftSideBearing);
    }
    if (typeof patch.rightSideBearing === 'number' && Number.isFinite(patch.rightSideBearing)) {
      next.rightSideBearing = clampNum(patch.rightSideBearing, -500, 800, glyph.rightSideBearing ?? 48);
    }
    if (typeof patch.verticalOffset === 'number' && Number.isFinite(patch.verticalOffset)) {
      next.verticalOffset = clampNum(patch.verticalOffset, -600, 700, glyph.verticalOffset);
    }
    if (typeof patch.scalePercent === 'number' && Number.isFinite(patch.scalePercent)) {
      next.scalePercent = clampNum(patch.scalePercent, 40, 180, glyph.scalePercent || 100);
    }
    if (typeof patch.advanceWidth === 'number' && Number.isFinite(patch.advanceWidth) && patch.rightSideBearing === undefined) {
      const clampedAdv = clampNum(patch.advanceWidth, 40, 2000, glyph.advanceWidth);
      const bounds = next.rasterFrame
        ? { ...next.rasterFrame, valid: true }
        : measurePathBoundsNode(next.fontPathD);
      if (bounds.valid) {
        next.rightSideBearing = clampNum(Math.round(clampedAdv - bounds.maxX), -500, 800, 48);
      }
      next.advanceWidth = clampedAdv;
    }
    return rebuildFontPathDNode(next, this.snapshot.smooth);
  }

  async callTool(name: string, rawArgs: Record<string, unknown> = {}): Promise<{
    content: Array<{ type: 'text'; text: string }>;
    isError?: boolean;
  }> {
    try {
      const result = await this.executeToolInternal(name, rawArgs);
      this.recordActivity(name, result.summary, true);
      return {
        content: [{ type: 'text', text: JSON.stringify(result.data, null, 2) }],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Tool execution error';
      this.recordActivity(name, message, false);
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: message }) }],
      };
    }
  }

  private async executeToolInternal(
    name: string,
    args: Record<string, unknown>
  ): Promise<{ summary: string; data: unknown }> {
    switch (name) {
      case 'get_workspace_status': {
        const enabledChars = new Set(
          this.snapshot.glyphs.filter((g) => g.enabled).map((g) => g.char)
        );
        const missingHebrewBase = HEBREW_BASE_CHARS.filter((c) => !enabledChars.has(c));
        const missingHebrewSofiot = HEBREW_SOFIOT_CHARS.filter((c) => !enabledChars.has(c));
        const selfIntersectionCount = this.snapshot.glyphs.filter(
          (g) => g.enabled && g.hasSelfIntersection
        ).length;
        return {
          summary: `${this.snapshot.glyphs.length} גליפים (${this.snapshot.projectName})`,
          data: {
            projectName: this.snapshot.projectName,
            localFilePath: this.snapshot.localFilePath ?? null,
            activeTab: this.snapshot.activeTab,
            editingGlyphId: this.snapshot.editingGlyphId,
            direction: this.snapshot.direction,
            fontMode: this.snapshot.fontMode,
            singleGlyphMode: this.snapshot.singleGlyphMode,
            targetOpticalGap: this.snapshot.targetOpticalGap,
            metadata: this.snapshot.metadata,
            smooth: this.snapshot.smooth,
            cleanup: this.snapshot.cleanup,
            counts: {
              totalGlyphs: this.snapshot.glyphs.length,
              enabledGlyphs: enabledChars.size,
              kerningPairs: this.snapshot.kerningPairs.length,
              selfIntersectionGlyphs: selfIntersectionCount,
              hebrewBaseCovered: `${22 - missingHebrewBase.length}/22`,
              hebrewSofiotCovered: `${5 - missingHebrewSofiot.length}/5`,
            },
            missingHebrewChars: [...missingHebrewBase, ...missingHebrewSofiot],
            qaScore: this.snapshot.qaScore ?? null,
            compiledAt: this.snapshot.compiledAt ?? null,
            updatedAt: this.snapshot.updatedAt,
          },
        };
      }

      case 'list_glyphs': {
        const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
        const onlyEnabled = Boolean(args.onlyEnabled);
        const onlyIssues = Boolean(args.onlyIssues);
        const list = this.snapshot.glyphs
          .filter((g) => {
            if (onlyEnabled && !g.enabled) return false;
            if (onlyIssues && !g.hasSelfIntersection) return false;
            if (!search) return true;
            return g.char.toLowerCase().includes(search) || g.name.toLowerCase().includes(search) || g.id.toLowerCase().includes(search);
          })
          .map((g) => ({
            id: g.id,
            char: g.char,
            unicode: `U+${g.unicode.toString(16).toUpperCase().padStart(4, '0')}`,
            name: g.name,
            enabled: g.enabled,
            glyphMode: g.glyphMode || 'vector',
            advanceWidth: Math.round(g.advanceWidth),
            leftSideBearing: Math.round(g.leftSideBearing),
            rightSideBearing:
              typeof g.rightSideBearing === 'number' ? Math.round(g.rightSideBearing) : null,
            verticalOffset: Math.round(g.verticalOffset || 0),
            scalePercent: g.scalePercent || 100,
            contourCount: g.contours.length,
            nodeCount: g.nodeCountSmooth,
            strokeWeightPx: g.strokeWeightPx ?? null,
            hasSelfIntersection: Boolean(g.hasSelfIntersection),
            bbox: g.bbox,
          }));
        return {
          summary: `רשימת ${list.length} גליפים`,
          data: { total: list.length, glyphs: list },
        };
      }

      case 'get_glyph': {
        const glyphId = typeof args.glyphId === 'string' ? args.glyphId.trim() : '';
        const charQuery = typeof args.char === 'string' ? args.char.trim() : '';
        const target = glyphId
          ? this.snapshot.glyphs.find((g) => g.id === glyphId)
          : this.snapshot.glyphs.find((g) => g.char === charQuery);
        if (!target) {
          throw new Error(`לא נמצא גליף תואם (${glyphId || charQuery || 'empty'}).`);
        }
        return {
          summary: `נשלף גליף "${target.char}" (${target.id})`,
          data: {
            id: target.id,
            char: target.char,
            unicode: target.unicode,
            name: target.name,
            glyphMode: target.glyphMode || 'vector',
            enabled: target.enabled,
            bbox: target.bbox,
            rowBaselineY: target.rowBaselineY,
            rowCapHeight: target.rowCapHeight,
            advanceWidth: target.advanceWidth,
            leftSideBearing: target.leftSideBearing,
            rightSideBearing: target.rightSideBearing ?? null,
            verticalOffset: target.verticalOffset,
            scalePercent: target.scalePercent || 100,
            strokeWeightPx: target.strokeWeightPx ?? null,
            hasSelfIntersection: Boolean(target.hasSelfIntersection),
            selfIntersectionCount: target.selfIntersectionCount ?? 0,
            smoothSvgPath: target.smoothSvgPath,
            fontPathD: target.fontPathD,
            rasterFrame: target.rasterFrame ?? null,
            contours: target.contours,
          },
        };
      }

      case 'update_glyph': {
        const glyphId = typeof args.glyphId === 'string' ? args.glyphId : '';
        const idx = this.snapshot.glyphs.findIndex((g) => g.id === glyphId);
        if (idx < 0) {
          throw new Error(`גליף ${glyphId} לא נמצא.`);
        }
        const patch: Partial<ExtractedGlyph> = {};
        if (typeof args.char === 'string' && args.char.length > 0) patch.char = args.char.slice(0, 2);
        if (typeof args.enabled === 'boolean') patch.enabled = args.enabled;
        if (typeof args.leftSideBearing === 'number') patch.leftSideBearing = args.leftSideBearing;
        if (typeof args.rightSideBearing === 'number') patch.rightSideBearing = args.rightSideBearing;
        if (typeof args.advanceWidth === 'number') patch.advanceWidth = args.advanceWidth;
        if (typeof args.verticalOffset === 'number') patch.verticalOffset = args.verticalOffset;
        if (typeof args.scalePercent === 'number') patch.scalePercent = args.scalePercent;

        const updated = this.applyGlyphPatch(this.snapshot.glyphs[idx], patch);
        this.snapshot.glyphs = this.snapshot.glyphs.map((g, i) => (i === idx ? updated : g));
        this.snapshot.updatedAt = new Date().toISOString();

        this.emitUiAction({
          id: crypto.randomUUID(),
          type: 'update_glyph',
          glyphId,
          patch,
        });

        return {
          summary: `עודכן גליף "${updated.char}" (${updated.id})`,
          data: {
            ok: true,
            glyph: {
              id: updated.id,
              char: updated.char,
              enabled: updated.enabled,
              advanceWidth: updated.advanceWidth,
              leftSideBearing: updated.leftSideBearing,
              rightSideBearing: updated.rightSideBearing,
              verticalOffset: updated.verticalOffset,
              scalePercent: updated.scalePercent,
            },
          },
        };
      }

      case 'batch_update_glyphs': {
        const rawUpdates = Array.isArray(args.updates) ? args.updates : [];
        if (rawUpdates.length === 0) {
          throw new Error('נדרשת רשימת עדכונים לא ריקה.');
        }
        const applied: Array<{ glyphId: string; patch: Partial<ExtractedGlyph> }> = [];
        const byId = new Map(this.snapshot.glyphs.map((g) => [g.id, g]));

        for (const item of rawUpdates) {
          const u = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          const glyphId = typeof u.glyphId === 'string' ? u.glyphId : '';
          const existing = byId.get(glyphId);
          if (!existing) continue;
          const patch: Partial<ExtractedGlyph> = {};
          if (typeof u.char === 'string' && u.char.length > 0) patch.char = u.char.slice(0, 2);
          if (typeof u.enabled === 'boolean') patch.enabled = u.enabled;
          if (typeof u.leftSideBearing === 'number') patch.leftSideBearing = u.leftSideBearing;
          if (typeof u.rightSideBearing === 'number') patch.rightSideBearing = u.rightSideBearing;
          if (typeof u.advanceWidth === 'number') patch.advanceWidth = u.advanceWidth;
          if (typeof u.verticalOffset === 'number') patch.verticalOffset = u.verticalOffset;
          if (typeof u.scalePercent === 'number') patch.scalePercent = u.scalePercent;

          byId.set(glyphId, this.applyGlyphPatch(existing, patch));
          applied.push({ glyphId, patch });
        }

        this.snapshot.glyphs = this.snapshot.glyphs.map((g) => byId.get(g.id) ?? g);
        this.snapshot.updatedAt = new Date().toISOString();

        if (applied.length > 0) {
          this.emitUiAction({
            id: crypto.randomUUID(),
            type: 'batch_update_glyphs',
            updates: applied,
          });
        }

        return {
          summary: `עודכנו ${applied.length} גליפים`,
          data: { ok: true, updatedCount: applied.length },
        };
      }

      case 'edit_glyph_contours': {
        const glyphId = typeof args.glyphId === 'string' ? args.glyphId : '';
        const idx = this.snapshot.glyphs.findIndex((g) => g.id === glyphId);
        if (idx < 0) throw new Error(`גליף ${glyphId} לא נמצא.`);
        const target = this.snapshot.glyphs[idx];

        let nextContours: GlyphContour[] = target.contours;
        if (Array.isArray(args.contours)) {
          nextContours = args.contours.map((raw, cIdx) => {
            const c = (raw && typeof raw === 'object' ? raw : {}) as Partial<GlyphContour>;
            return {
              id: typeof c.id === 'string' && c.id ? c.id : `contour_${cIdx}`,
              d: typeof c.d === 'string' ? c.d : '',
              enabled: c.enabled !== false,
              nodeCount: typeof c.nodeCount === 'number' ? c.nodeCount : 0,
              areaEstimate: typeof c.areaEstimate === 'number' ? c.areaEstimate : 100,
            };
          });
        } else if (Array.isArray(args.toggleContourIds)) {
          const toggleSet = new Set(args.toggleContourIds.map(String));
          nextContours = target.contours.map((c) =>
            toggleSet.has(c.id) ? { ...c, enabled: !c.enabled } : c
          );
        }

        const retraceSmooth =
          args.retraceSmooth && typeof args.retraceSmooth === 'object'
            ? (args.retraceSmooth as Partial<McpWorkspaceSnapshot['smooth']>)
            : undefined;

        const updated = rebuildFontPathDNode(
          {
            ...target,
            contours: nextContours,
            contourCount: nextContours.filter((c) => c.enabled).length,
            enabled: nextContours.length > 0 ? nextContours.some((c) => c.enabled) : target.enabled,
          },
          this.snapshot.smooth
        );
        this.snapshot.glyphs = this.snapshot.glyphs.map((g, i) => (i === idx ? updated : g));
        this.snapshot.updatedAt = new Date().toISOString();

        this.emitUiAction({
          id: crypto.randomUUID(),
          type: 'update_contours',
          glyphId,
          contours: nextContours,
          retraceSmooth,
        });

        return {
          summary: `עודכנו קונטורים בגליף "${updated.char}"`,
          data: {
            ok: true,
            glyphId,
            contourCount: updated.contours.length,
            activeContours: updated.contours.filter((c) => c.enabled).length,
            fontPathD: updated.fontPathD,
          },
        };
      }

      case 'merge_split_or_delete_glyphs': {
        const op = String(args.operation || '');
        if (op === 'merge') {
          const ids = Array.isArray(args.glyphIds) ? args.glyphIds.map(String) : [];
          if (ids.length < 2) throw new Error('נדרשים לפחות 2 מזהי גליפים לחיבור.');
          this.emitUiAction({
            id: crypto.randomUUID(),
            type: 'merge_glyphs',
            glyphIds: ids,
          });
          return {
            summary: `חיבור ${ids.length} חלקים לאות אחת`,
            data: { ok: true, queuedAction: 'merge_glyphs', glyphIds: ids },
          };
        }
        if (op === 'split') {
          const glyphId =
            typeof args.glyphId === 'string'
              ? args.glyphId
              : Array.isArray(args.glyphIds) && args.glyphIds[0]
              ? String(args.glyphIds[0])
              : '';
          if (!glyphId) throw new Error('נדרש glyphId לפיצול.');
          const splitRatio =
            typeof args.splitRatio === 'number' && Number.isFinite(args.splitRatio)
              ? clampNum(args.splitRatio, 0.08, 0.92, 0.5)
              : undefined;
          const splitSide =
            args.splitSide === 'left' ||
            args.splitSide === 'right' ||
            args.splitSide === 'top' ||
            args.splitSide === 'bottom'
              ? args.splitSide
              : undefined;
          const splitAxis =
            args.splitAxis === 'horizontal' || args.splitAxis === 'vertical'
              ? args.splitAxis
              : splitSide === 'top' || splitSide === 'bottom'
              ? 'horizontal'
              : 'vertical';
          this.emitUiAction({
            id: crypto.randomUUID(),
            type: 'split_glyph',
            glyphId,
            splitRatio,
            splitAxis,
            splitSide,
          });
          return {
            summary: `פיצול גליף ${glyphId} (${splitSide || splitAxis})`,
            data: {
              ok: true,
              queuedAction: 'split_glyph',
              glyphId,
              splitAxis,
              splitSide: splitSide ?? null,
              splitRatio: splitRatio ?? 'auto',
            },
          };
        }
        if (op === 'delete') {
          const ids = Array.isArray(args.glyphIds)
            ? args.glyphIds.map(String)
            : typeof args.glyphId === 'string'
            ? [args.glyphId]
            : [];
          if (ids.length === 0) throw new Error('נדרשים מזהי גליפים למחיקה.');
          const idSet = new Set(ids);
          this.snapshot.glyphs = this.snapshot.glyphs
            .filter((g) => !idSet.has(g.id))
            .map((g, idx) => ({ ...g, id: `glyph-${idx}` }));
          this.snapshot.updatedAt = new Date().toISOString();
          this.emitUiAction({
            id: crypto.randomUUID(),
            type: 'delete_glyphs',
            glyphIds: ids,
          });
          return {
            summary: `נמחקו ${ids.length} גליפים`,
            data: { ok: true, deletedIds: ids, remainingCount: this.snapshot.glyphs.length },
          };
        }
        throw new Error('operation חייב להיות merge, split או delete.');
      }

      case 'list_kerning_pairs': {
        const charFilter = typeof args.charFilter === 'string' ? args.charFilter.trim() : '';
        const limit = clampNum(args.limit, 1, 500, 80);
        const filtered = this.snapshot.kerningPairs.filter((p) =>
          !charFilter ? true : p.leftChar === charFilter || p.rightChar === charFilter
        );
        return {
          summary: `נשלפו ${Math.min(filtered.length, limit)} זוגות קרנינג`,
          data: {
            total: filtered.length,
            targetOpticalGap: this.snapshot.targetOpticalGap,
            pairs: filtered.slice(0, limit),
          },
        };
      }

      case 'update_kerning_and_spacing': {
        const results: string[] = [];
        if (Array.isArray(args.pairs) && args.pairs.length > 0) {
          const normalized = args.pairs.map((p) => {
            const raw = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
            return {
              leftChar: String(raw.leftChar || ''),
              rightChar: String(raw.rightChar || ''),
              value: clampNum(raw.value, -250, 150, 0),
            };
          });
          const keyMap = new Map(normalized.map((n) => [`${n.leftChar}::${n.rightChar}`, n.value]));
          this.snapshot.kerningPairs = this.snapshot.kerningPairs.map((p) => {
            const key = `${p.leftChar}::${p.rightChar}`;
            if (!keyMap.has(key)) return p;
            const val = keyMap.get(key)!;
            return { ...p, value: val, kernedGap: p.rawGap + val };
          });
          this.emitUiAction({
            id: crypto.randomUUID(),
            type: 'update_kerning_pairs',
            pairs: normalized,
          });
          results.push(`updated ${normalized.length} kern pairs`);
        }

        if (args.optimizeSidebearings) {
          const glyphId = typeof args.targetGlyphId === 'string' ? args.targetGlyphId : undefined;
          this.emitUiAction({
            id: crypto.randomUUID(),
            type: 'optimize_sidebearings',
            glyphId,
          });
          results.push(glyphId ? `optimized sidebearings for ${glyphId}` : 'optimized all sidebearings');
        }

        if (args.runAutoKern || typeof args.targetOpticalGap === 'number') {
          const nextGap =
            typeof args.targetOpticalGap === 'number'
              ? clampNum(args.targetOpticalGap, 40, 300, this.snapshot.targetOpticalGap)
              : undefined;
          if (nextGap !== undefined) {
            this.snapshot.targetOpticalGap = nextGap;
          }
          this.emitUiAction({
            id: crypto.randomUUID(),
            type: 'run_auto_kern',
            targetOpticalGap: nextGap,
          });
          results.push(`ran auto-kern (gap=${nextGap ?? this.snapshot.targetOpticalGap})`);
        }

        this.snapshot.updatedAt = new Date().toISOString();
        return {
          summary: results.join(', ') || 'עודכן ריווח',
          data: { ok: true, actions: results },
        };
      }

      case 'update_project_settings': {
        const patch: McpUiAction['type'] extends never ? never : Record<string, unknown> = {};
        if (typeof args.projectName === 'string' && args.projectName.trim()) {
          patch.projectName = args.projectName.trim().slice(0, 120);
          this.snapshot.projectName = patch.projectName as string;
        }
        if (args.direction === 'rtl' || args.direction === 'ltr') {
          patch.direction = args.direction;
          this.snapshot.direction = args.direction;
        }
        if (args.fontMode === 'vector' || args.fontMode === 'raster') {
          patch.fontMode = args.fontMode;
          this.snapshot.fontMode = args.fontMode;
        }
        if (args.metadata && typeof args.metadata === 'object') {
          patch.metadata = args.metadata;
          this.snapshot.metadata = { ...this.snapshot.metadata, ...(args.metadata as Partial<typeof this.snapshot.metadata>) };
        }
        if (args.smooth && typeof args.smooth === 'object') {
          patch.smooth = args.smooth;
          this.snapshot.smooth = { ...this.snapshot.smooth, ...(args.smooth as Partial<typeof this.snapshot.smooth>) };
        }
        if (args.cleanup && typeof args.cleanup === 'object') {
          patch.cleanup = args.cleanup;
          this.snapshot.cleanup = { ...this.snapshot.cleanup, ...(args.cleanup as Partial<typeof this.snapshot.cleanup>) };
        }
        this.snapshot.updatedAt = new Date().toISOString();
        this.emitUiAction({
          id: crypto.randomUUID(),
          type: 'update_project_settings',
          patch,
        });
        return {
          summary: `עודכנו הגדרות (${this.snapshot.metadata.familyName})`,
          data: {
            ok: true,
            projectName: this.snapshot.projectName,
            metadata: this.snapshot.metadata,
            smooth: this.snapshot.smooth,
          },
        };
      }

      case 'set_ui_navigation': {
        let activeTab: StudioTab | undefined;
        if (typeof args.activeTab === 'string') {
          if (!VALID_TABS.has(args.activeTab as StudioTab)) {
            throw new Error('activeTab לא תקין.');
          }
          activeTab = args.activeTab as StudioTab;
          this.snapshot.activeTab = activeTab;
        }
        let editingGlyphId: string | null | undefined = undefined;
        if ('editingGlyphId' in args) {
          editingGlyphId = args.editingGlyphId === null ? null : String(args.editingGlyphId);
          this.snapshot.editingGlyphId = editingGlyphId;
        }
        this.emitUiAction({
          id: crypto.randomUUID(),
          type: 'navigate_ui',
          activeTab,
          editingGlyphId,
        });
        return {
          summary: `ניווט למסך ${activeTab ?? this.snapshot.activeTab}`,
          data: {
            ok: true,
            activeTab: this.snapshot.activeTab,
            editingGlyphId: this.snapshot.editingGlyphId,
          },
        };
      }

      case 'compile_and_qa_font': {
        const enabledGlyphs = this.snapshot.glyphs.filter((g) => g.enabled);
        if (enabledGlyphs.length === 0) {
          throw new Error('אין גליפים פעילים לקומפילציה בפונט.');
        }

        const compiled = await compileAllFontFormats(
          this.snapshot.metadata,
          enabledGlyphs,
          this.snapshot.kerningPairs
        );

        this.snapshot.qaScore = compiled.qaReport?.score ?? null;
        this.snapshot.compiledAt = new Date().toISOString();

        const writtenFiles: string[] = [];
        if (typeof args.outputDir === 'string' && args.outputDir.trim()) {
          const safeDir = validateSafeDirectoryPath(args.outputDir);
          const requestedFormats = Array.isArray(args.formats)
            ? (args.formats.map(String).filter((f) => VALID_FORMATS.has(f as FontFormat)) as FontFormat[])
            : (['ttf', 'otf', 'woff2'] as FontFormat[]);
          for (const fmt of requestedFormats) {
            const asset = compiled.assets[fmt];
            if (!asset) continue;
            const safeName = path.basename(asset.fileName);
            const targetFile = path.resolve(safeDir, safeName);
            if (!targetFile.startsWith(safeDir)) continue;
            fs.writeFileSync(targetFile, Buffer.from(asset.base64, 'base64'));
            writtenFiles.push(targetFile);
          }
        }

        this.emitUiAction({ id: crypto.randomUUID(), type: 'compile_font' });

        const assetSummary = Object.fromEntries(
          Object.entries(compiled.assets).map(([fmt, a]) => [
            fmt,
            { fileName: a.fileName, byteSize: a.byteSize },
          ])
        );

        return {
          summary: `קומפילציה הושלמה · ציון QA ${compiled.qaReport?.score ?? 100}%`,
          data: {
            familyName: compiled.familyName,
            styleName: compiled.styleName,
            glyphCount: compiled.glyphCount,
            kernPairCount: compiled.kernPairCount,
            assets: assetSummary,
            writtenFiles,
            qaReport: compiled.qaReport,
            cssSnippet: compiled.cssSnippet,
          },
        };
      }

      case 'load_glyphcraft_project': {
        const snap = this.loadProjectFromDiskSync(String(args.filePath || ''));
        return {
          summary: `נטען פרויקט "${snap.projectName}"`,
          data: {
            ok: true,
            projectName: snap.projectName,
            filePath: snap.localFilePath,
            glyphCount: snap.glyphs.length,
            fontMode: snap.fontMode,
            direction: snap.direction,
          },
        };
      }

      case 'save_glyphcraft_project': {
        const rawPath =
          typeof args.filePath === 'string' && args.filePath.trim()
            ? args.filePath.trim()
            : this.snapshot.localFilePath;
        if (!rawPath) {
          throw new Error('לא צוין נתיב יעד (.glyphcraft) ולא קיים נתיב פתוח בפרויקט.');
        }
        const safePath = validateSafeFilePath(rawPath, ['.glyphcraft']);
        fs.mkdirSync(path.dirname(safePath), { recursive: true });
        const json = serializeProjectToGlyphCraftJson({
          name: this.snapshot.projectName,
          direction: this.snapshot.direction,
          singleGlyphMode: this.snapshot.singleGlyphMode,
          fontMode: this.snapshot.fontMode,
          rasterRemoveBg: this.snapshot.rasterRemoveBg,
          rasterBgTolerance: this.snapshot.rasterBgTolerance,
          targetOpticalGap: this.snapshot.targetOpticalGap,
          metadata: this.snapshot.metadata,
          cleanup: this.snapshot.cleanup,
          smooth: this.snapshot.smooth,
          glyphs: this.snapshot.glyphs,
          kerningPairs: this.snapshot.kerningPairs,
          sourceDataUrl: this.snapshot.sourceDataUrl ?? null,
          untouchedSourceDataUrl: this.snapshot.untouchedSourceDataUrl ?? null,
        });
        fs.writeFileSync(safePath, json, 'utf8');
        this.snapshot.localFilePath = safePath;
        return {
          summary: `נשמר קובץ ${path.basename(safePath)}`,
          data: {
            ok: true,
            filePath: safePath,
            byteSize: Buffer.byteLength(json, 'utf8'),
          },
        };
      }

      default:
        throw new Error(`כלי לא מוכר: ${name}`);
    }
  }

  async handleJsonRpc(msg: JsonRpcRequest): Promise<Record<string, unknown> | null> {
    const method = msg.method || '';
    const hasId = msg.id !== undefined && msg.id !== null;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    const ok = (result: unknown) => ({
      jsonrpc: '2.0',
      id: msg.id ?? null,
      result,
    });

    const err = (code: number, message: string) => ({
      jsonrpc: '2.0',
      id: msg.id ?? null,
      error: { code, message },
    });

    if (method === 'initialize') {
      const requestedVersion =
        typeof params.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_VERSION;
      const negotiated = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
        ? requestedVersion
        : PROTOCOL_VERSION;
      return ok({
        protocolVersion: negotiated,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo: {
          name: 'glyphcraft-font-studio',
          version: '1.10.0',
        },
        instructions:
          'You are connected live to GlyphCraft Font Studio. Call get_workspace_status and list_glyphs to inspect the active font, edit glyphs/contours/kerning/metadata continuously, navigate the studio UI, and compile/QA OpenType fonts.',
      });
    }

    if (method === 'ping') {
      return ok({});
    }

    if (method === 'tools/list') {
      return ok({ tools: GLYPHCRAFT_MCP_TOOLS });
    }

    if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name : '';
      const toolArgs =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!toolName) {
        return err(-32602, 'Missing tool name');
      }
      const toolResult = await this.callTool(toolName, toolArgs);
      return ok(toolResult);
    }

    if (method === 'resources/list') {
      return ok({
        resources: [
          {
            uri: 'glyphcraft://workspace/summary',
            name: 'Active Font Workspace Summary',
            description: 'Live summary of the currently open GlyphCraft Font Studio project.',
            mimeType: 'application/json',
          },
          {
            uri: 'glyphcraft://workspace/glyphs',
            name: 'Active Font Glyph Catalog',
            description: 'Compact list of all glyphs and metrics in the active project.',
            mimeType: 'application/json',
          },
        ],
      });
    }

    if (method === 'resources/read') {
      const uri = typeof params.uri === 'string' ? params.uri : '';
      if (uri === 'glyphcraft://workspace/summary') {
        const res = await this.executeToolInternal('get_workspace_status', {});
        return ok({
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(res.data, null, 2),
            },
          ],
        });
      }
      if (uri === 'glyphcraft://workspace/glyphs') {
        const res = await this.executeToolInternal('list_glyphs', {});
        return ok({
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(res.data, null, 2),
            },
          ],
        });
      }
      return err(-32602, `Unknown resource URI: ${uri}`);
    }

    if (!hasId) {
      return null;
    }
    return err(-32601, `Method not found: ${method}`);
  }
}

export function attachMcpRoutes(
  app: Express,
  hub: McpWorkspaceHub,
  options?: { exposeUiSyncRoutes?: boolean }
): void {
  const exposeUiSync = options?.exposeUiSyncRoutes !== false;
  const mcpCors = createMcpCorsMiddleware();
  const requireMcpAuth = createRequireMcpAuthMiddleware(hub.oauth);

  // OAuth 2.1 Discovery, Dynamic Client Registration, Consent & Token endpoints
  attachMcpOAuthRoutes(app, hub.oauth, () => hub.getSnapshot());

  if (exposeUiSync) {
    app.get('/api/mcp/status', (_req: Request, res: Response) => {
      res.json(hub.getStatusSnapshot());
    });

    app.post('/api/mcp/oauth/revoke-all', (req: Request, res: Response) => {
      if (!isSameOriginOrLoopback(req)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const revoked = hub.oauth.revokeAll();
      res.json({ ok: true, revoked, status: hub.getStatusSnapshot() });
    });

    app.post('/api/mcp/state', (req: Request, res: Response) => {
      if (req.body && typeof req.body === 'object') {
        hub.updateSnapshotFromUi(req.body as Partial<McpWorkspaceSnapshot>);
      }
      res.json({ ok: true });
    });

    app.get('/api/mcp/events', (req: Request, res: Response) => {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const cleanup = hub.registerUiSseClient(res);
      res.write(`event: status\ndata: ${JSON.stringify(hub.getStatusSnapshot())}\n\n`);

      const keepAlive = setInterval(() => {
        try {
          res.write(': keepalive\n\n');
        } catch {
          clearInterval(keepAlive);
        }
      }, 20_000);

      req.on('close', () => {
        clearInterval(keepAlive);
        cleanup();
      });
    });
  }

  // CORS preflight on MCP transport routes (before auth)
  app.options('/mcp', mcpCors);
  app.options('/sse', mcpCors);
  app.options('/messages', mcpCors);

  // Streamable HTTP MCP Endpoint (standard for Claude Custom Connectors & Claude Code)
  app.post('/mcp', mcpCors, requireMcpAuth, async (req: Request, res: Response) => {
    try {
      const body = req.body;
      if (Array.isArray(body)) {
        const replies: unknown[] = [];
        for (const item of body) {
          if (item && typeof item === 'object') {
            const out = await hub.handleJsonRpc(item as JsonRpcRequest);
            if (out) replies.push(out);
          }
        }
        if (replies.length === 0) {
          res.status(202).end();
          return;
        }
        res.json(replies);
        return;
      }

      if (!body || typeof body !== 'object') {
        res.status(400).json({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid JSON-RPC request' },
        });
        return;
      }

      const reply = await hub.handleJsonRpc(body as JsonRpcRequest);
      if (!reply) {
        res.status(202).end();
        return;
      }
      res.json(reply);
    } catch (err) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal MCP error',
        },
      });
    }
  });

  app.get('/mcp', mcpCors, requireMcpAuth, (_req: Request, res: Response) => {
    res.json({
      name: 'glyphcraft-font-studio',
      version: '1.10.0',
      protocolVersion: PROTOCOL_VERSION,
      transport: 'streamable-http',
      sseEndpoint: '/sse',
    });
  });

  app.delete('/mcp', mcpCors, requireMcpAuth, (_req: Request, res: Response) => {
    res.status(204).end();
  });

  // Legacy HTTP + SSE MCP Transport (compatible with SSE-based MCP connectors)
  app.get('/sse', mcpCors, requireMcpAuth, (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const { sessionId, cleanup } = hub.registerMcpSseClient(res);
    res.write(`event: endpoint\ndata: /messages?sessionId=${encodeURIComponent(sessionId)}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      cleanup();
    });
  });

  app.post('/messages', mcpCors, requireMcpAuth, async (req: Request, res: Response) => {
    try {
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
      const reply = await hub.handleJsonRpc((req.body ?? {}) as JsonRpcRequest);
      if (reply && sessionId) {
        hub.sendToMcpSseClient(sessionId, reply);
      }
      if (reply && !sessionId) {
        res.json(reply);
        return;
      }
      res.status(202).end();
    } catch (err) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal SSE message error',
        },
      });
    }
  });
}
