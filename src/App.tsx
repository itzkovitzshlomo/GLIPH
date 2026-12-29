import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  AlignHorizontalSpaceAround,
  Check,
  Download,
  Eye,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Layers,
  LogIn,
  MousePointer2,
  PenTool,
  Plug,
  Redo2,
  RefreshCw,
  Save,
  Sparkles,
  Type,
  Undo2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useI18n } from './lib/i18n';
import { auth, googleProvider } from './firebase';
import {
  deleteProjectFromCloud,
  listUserProjects,
  loadProjectFromCloud,
  renameProjectInCloud,
  saveProjectToCloud,
  type SavedProjectSummary,
} from './lib/projectStorage';
import {
  DEFAULT_CLEANUP,
  DEFAULT_METADATA,
  DEFAULT_SMOOTH,
} from './lib/defaults';
import {
  loadImageElement,
  preprocessImageForFont,
  type ProcessedRaster,
} from './lib/imageProcessor';
import {
  extractGlyphBoundingBoxes,
  findBestSplitRatio,
  findDirectionalSplit,
  forceSplitBox,
  mergeTwoBoxes,
  renderAnnotatedSpecimen,
  type SplitAxis,
  type SplitDirection,
} from './lib/glyphExtractor';
import {
  measureSvgPathBounds,
  rebuildFontPathD,
  rebuildGlyphFromContours,
  vectorizeGlyphFromBinary,
} from './lib/vectorSmoother';
import {
  computeRasterGlyphPlacement,
  extractRasterGlyphFromCanvas,
  updateRasterGlyphMetrics,
} from './lib/rasterGlyphExtractor';
import {
  openProjectFileFromComputerViaDialog,
  parseGlyphCraftProjectJson,
  readProjectFromBrowserFile,
  saveProjectToComputer,
  type GlyphCraftProjectFileV1,
} from './lib/localProjectFile';
import {
  computeGlyphProfile,
  computeSmartTargetOpticalGap,
  generateAutomaticKerningPairs,
  measureOpticalPairGap,
  optimizeOpticalSidebearings,
} from './lib/autoKerning';
import { recognizeGlyphsLocally } from './lib/localGlyphClassifier';
import { computeFontCoverage } from './lib/glyphCoverage';
import { isHebrewCombiningMark } from './lib/unicodeCatalog';
import { generateBlurrySampleSpecimen } from './lib/sampleGenerator';
import { loadCompiledFontIntoDocument, requestCompileFont } from './lib/fontExporter';
import { StageUploadAndClean } from './components/StageUploadAndClean';
import { StageGlyphGrid } from './components/StageGlyphGrid';
import { StageKerningAndCompare } from './components/StageKerningAndCompare';
import { StageLiveTester } from './components/StageLiveTester';
import { StageExportFormats } from './components/StageExportFormats';
import { StageAlternatesAndLigatures } from './components/StageAlternatesAndLigatures';
import { GlyphContourEditor } from './components/GlyphContourEditor';
import { ProjectsModal } from './components/ProjectsModal';
import { GitHubUpdaterModal } from './components/GitHubUpdaterModal';
import { McpConnectModal } from './components/McpConnectModal';
import type { DesktopUpdaterState } from './types/desktop';
import type { McpServerStatusSnapshot, McpUiAction } from '../server/mcpTypes';
import type {
  BoundingBox,
  CompileFontResponse,
  ExtractedGlyph,
  FontBuildMode,
  FontMetadata,
  GlyphContour,
  GlyphSubstitutionRule,
  ImageCleanupSettings,
  KerningPair,
  TypographicGuides,
  VectorSmoothSettings,
} from './types/font';

type StudioTab = 'upload' | 'glyphs' | 'kerning' | 'alternates' | 'preview' | 'export';

interface AppHistorySnapshot {
  glyphs: ExtractedGlyph[];
  kerningPairs: KerningPair[];
  gsubRules: GlyphSubstitutionRule[];
  smooth: VectorSmoothSettings;
  metadata: FontMetadata;
  boxes: BoundingBox[];
  direction: 'rtl' | 'ltr';
  sourceDataUrl: string | null;
}

const MAX_UNDO_HISTORY = 30;

const DEFAULT_HEBREW_FALLBACK = 'אבגדהוזחטיכלמנסעפצקרשת';
const DEFAULT_LATIN_FALLBACK = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function findBestMatchingPrevGlyph(
  bbox: BoundingBox,
  prevGlyphs: ExtractedGlyph[],
  usedIds: Set<string>
): ExtractedGlyph | null {
  let best: ExtractedGlyph | null = null;
  let bestScore = 0;
  const cx = bbox.x + bbox.width * 0.5;
  const cy = bbox.y + bbox.height * 0.5;
  const areaA = Math.max(1, bbox.width * bbox.height);

  for (const pg of prevGlyphs) {
    if (usedIds.has(pg.id)) continue;
    const pb = pg.bbox;
    const xOverlap = Math.max(0, Math.min(bbox.x + bbox.width, pb.x + pb.width) - Math.max(bbox.x, pb.x));
    const yOverlap = Math.max(0, Math.min(bbox.y + bbox.height, pb.y + pb.height) - Math.max(bbox.y, pb.y));
    const inter = xOverlap * yOverlap;
    const union = Math.max(1, areaA + pb.width * pb.height - inter);
    const iou = inter / union;

    const pcx = pb.x + pb.width * 0.5;
    const pcy = pb.y + pb.height * 0.5;
    const dist = Math.hypot(cx - pcx, cy - pcy);
    const maxDim = Math.max(bbox.width, bbox.height, pb.width, pb.height, 16);
    const proxScore = Math.max(0, 1 - dist / (maxDim * 0.9));
    const score = iou * 0.7 + proxScore * 0.3;

    if ((iou >= 0.3 || dist <= maxDim * 0.42) && score > bestScore) {
      bestScore = score;
      best = pg;
    }
  }
  return best;
}

function isRasterGlyph(glyph: Pick<ExtractedGlyph, 'glyphMode' | 'fontPathD' | 'rasterDataUrl'>): boolean {
  return glyph.glyphMode === 'raster' || (!glyph.fontPathD && Boolean(glyph.rasterDataUrl));
}

function canvasFromImageElement(img: HTMLImageElement | null): HTMLCanvasElement | null {
  if (!img) return null;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

function buildRasterGlyphFromBox(params: {
  sourceCanvas: HTMLCanvasElement;
  bbox: BoundingBox;
  rowBaselineY: number;
  rowCapHeight: number;
  index: number;
  char: string;
  settings: VectorSmoothSettings;
  removeBg: boolean;
  bgTolerance: number;
  verticalOffset?: number;
  scalePercent?: number;
  leftSideBearing?: number;
  rightSideBearing?: number;
}): ExtractedGlyph {
  const {
    sourceCanvas,
    bbox,
    rowBaselineY,
    rowCapHeight,
    index,
    char,
    settings,
    removeBg,
    bgTolerance,
    verticalOffset = 0,
    scalePercent = 100,
    leftSideBearing,
    rightSideBearing,
  } = params;

  const patch = extractRasterGlyphFromCanvas(sourceCanvas, bbox, {
    removeBg,
    bgTolerance,
  });
  const lsb = leftSideBearing ?? settings.sideBearing;
  const rsb = rightSideBearing ?? settings.sideBearing;
  const placement = computeRasterGlyphPlacement({
    bbox,
    rowBaselineY,
    rowCapHeight,
    verticalOffset,
    scalePercent,
    leftSideBearing: lsb,
    rightSideBearing: rsb,
    settings,
  });

  const cp = char.codePointAt(0) ?? 63;
  return {
    id: `glyph-${index}`,
    char,
    unicode: cp,
    name: `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`,
    glyphMode: 'raster',
    bbox,
    rowBaselineY,
    rowCapHeight,
    verticalOffset,
    scalePercent,
    rawSvgPath: '',
    contours: [],
    smoothSvgPath: '',
    fontPathD: '',
    rasterDataUrl: patch.rasterDataUrl,
    rasterWidthPx: patch.rasterWidthPx,
    rasterHeightPx: patch.rasterHeightPx,
    rasterMask: patch.rasterMask,
    rasterFrame: placement.rasterFrame,
    advanceWidth: placement.advanceWidth,
    leftSideBearing: lsb,
    rightSideBearing: rsb,
    nodeCountRaw: 0,
    nodeCountSmooth: 0,
    contourCount: 0,
    previewDataUrl: patch.rasterDataUrl,
    rawPreviewDataUrl: patch.rasterDataUrl,
    enabled: true,
  };
}

export default function App() {
  const { isEn, toggleLang, tr } = useI18n();
  const [activeTab, setActiveTab] = useState<StudioTab>('upload');
  const [sourceDataUrl, setSourceDataUrl] = useState<string | null>(null);
  const [untouchedSourceDataUrl, setUntouchedSourceDataUrl] = useState<string | null>(null);
  const [sourceEraseHistory, setSourceEraseHistory] = useState<string[]>([]);
  const [cleanup, setCleanup] = useState<ImageCleanupSettings>(DEFAULT_CLEANUP);
  const [smooth, setSmooth] = useState<VectorSmoothSettings>(DEFAULT_SMOOTH);
  const [fontMode, setFontMode] = useState<FontBuildMode>('vector');
  const [rasterRemoveBg, setRasterRemoveBg] = useState<boolean>(true);
  const [rasterBgTolerance, setRasterBgTolerance] = useState<number>(52);
  const [singleGlyphMode, setSingleGlyphMode] = useState(false);
  const [direction, setDirection] = useState<'rtl' | 'ltr'>('rtl');
  const [metadata, setMetadata] = useState<FontMetadata>(DEFAULT_METADATA);

  const [processed, setProcessed] = useState<ProcessedRaster | null>(null);
  const [boxes, setBoxes] = useState<BoundingBox[]>([]);
  const [glyphs, setGlyphs] = useState<ExtractedGlyph[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processError, setProcessError] = useState<string | null>(null);

  const [editingGlyphId, setEditingGlyphId] = useState<string | null>(null);
  const [guides, setGuides] = useState<TypographicGuides>({
    ascender: 880,
    capHeight: DEFAULT_SMOOTH.targetCapHeight,
    baseline: 0,
    descender: -220,
    customGuides: [],
  });

  const [kerningPairs, setKerningPairs] = useState<KerningPair[]>([]);
  const [gsubRules, setGsubRules] = useState<GlyphSubstitutionRule[]>([]);
  const [targetOpticalGap, setTargetOpticalGap] = useState<number>(125);

  const [isRecognizingAi, setIsRecognizingAi] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  const [compiled, setCompiled] = useState<CompileFontResponse | null>(null);
  const [liveFontFamily, setLiveFontFamily] = useState<string | null>(null);
  const [isCompiling, setIsCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [currentProjectName, setCurrentProjectName] = useState<string>(() =>
    typeof window !== 'undefined' && window.localStorage.getItem('glyphcraft_ui_lang') === 'en'
      ? 'New Font Project'
      : 'פרויקט פונט חדש'
  );
  const [currentLocalFilePath, setCurrentLocalFilePath] = useState<string | null>(null);
  const [currentLocalFileName, setCurrentLocalFileName] = useState<string | null>(null);
  const [isProjectsModalOpen, setIsProjectsModalOpen] = useState(false);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [loadingProjectId, setLoadingProjectId] = useState<string | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [projectNotice, setProjectNotice] = useState<string | null>(null);
  const [isUpdaterModalOpen, setIsUpdaterModalOpen] = useState(false);
  const [desktopUpdater, setDesktopUpdater] = useState<DesktopUpdaterState | null>(null);
  const [isMcpModalOpen, setIsMcpModalOpen] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<McpServerStatusSnapshot | null>(null);

  const [undoStack, setUndoStack] = useState<AppHistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<AppHistorySnapshot[]>([]);
  const lastUndoKeyRef = useRef<{ key: string; at: number } | null>(null);

  const assignedCharsRef = useRef<string[]>([]);
  const verticalOffsetsRef = useRef<Record<number, number>>({});
  const scalePercentsRef = useRef<Record<number, number>>({});
  const leftBearingsRef = useRef<Record<number, number>>({});
  const rightBearingsRef = useRef<Record<number, number>>({});
  const skipNextPipelineRef = useRef(false);
  const previewCounterRef = useRef(0);
  const originalUpscaledImgRef = useRef<HTMLImageElement | null>(null);
  const glyphsRef = useRef<ExtractedGlyph[]>([]);
  const pendingAutoRecognizeRef = useRef(false);
  const recognizeSeqRef = useRef(0);
  const localFileInputRef = useRef<HTMLInputElement>(null);
  const appendImageInputRef = useRef<HTMLInputElement>(null);
  const appendAsAlternatesRef = useRef<boolean>(false);
  const segmentationSigRef = useRef<string>('');
  const smoothTraceSigRef = useRef<string>('');
  const lastSentSourceRef = useRef<string | null | undefined>(undefined);
  const mcpActionHandlerRef = useRef<(action: McpUiAction) => void>(() => undefined);

  const captureSnapshot = useCallback(
    (): AppHistorySnapshot => ({
      glyphs,
      kerningPairs,
      gsubRules,
      smooth,
      metadata,
      boxes,
      direction,
      sourceDataUrl,
    }),
    [glyphs, kerningPairs, gsubRules, smooth, metadata, boxes, direction, sourceDataUrl]
  );

  const restoreSnapshot = useCallback((snap: AppHistorySnapshot) => {
    skipNextPipelineRef.current = true;
    assignedCharsRef.current = snap.glyphs.map((g) => g.char);
    const vMap: Record<number, number> = {};
    const sMap: Record<number, number> = {};
    const lMap: Record<number, number> = {};
    const rMap: Record<number, number> = {};
    snap.glyphs.forEach((g, idx) => {
      vMap[idx] = g.verticalOffset ?? 0;
      sMap[idx] = g.scalePercent ?? 100;
      lMap[idx] = g.leftSideBearing ?? snap.smooth.sideBearing;
      if (typeof g.rightSideBearing === 'number') {
        rMap[idx] = g.rightSideBearing;
      }
    });
    verticalOffsetsRef.current = vMap;
    scalePercentsRef.current = sMap;
    leftBearingsRef.current = lMap;
    rightBearingsRef.current = rMap;

    setGlyphs(snap.glyphs);
    setKerningPairs(snap.kerningPairs);
    setGsubRules(snap.gsubRules ?? []);
    setSmooth(snap.smooth);
    setMetadata(snap.metadata);
    setBoxes(snap.boxes);
    setDirection(snap.direction);
    if (snap.sourceDataUrl !== sourceDataUrl) {
      setSourceDataUrl(snap.sourceDataUrl);
    }
    setCompiled(null);
  }, [sourceDataUrl]);

  const pushUndoSnapshot = useCallback(
    (debounceKey?: string) => {
      const now = Date.now();
      if (
        debounceKey &&
        lastUndoKeyRef.current &&
        lastUndoKeyRef.current.key === debounceKey &&
        now - lastUndoKeyRef.current.at < 450
      ) {
        lastUndoKeyRef.current.at = now;
        return;
      }
      lastUndoKeyRef.current = debounceKey ? { key: debounceKey, at: now } : null;
      const snap = captureSnapshot();
      setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), snap]);
      setRedoStack([]);
    },
    [captureSnapshot]
  );

  const handleGlobalUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    const currentSnap = captureSnapshot();
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), currentSnap]);
    restoreSnapshot(prevSnap);
  }, [undoStack, captureSnapshot, restoreSnapshot]);

  const handleGlobalRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const nextSnap = redoStack[redoStack.length - 1];
    const currentSnap = captureSnapshot();
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), currentSnap]);
    restoreSnapshot(nextSnap);
  }, [redoStack, captureSnapshot, restoreSnapshot]);

  // Global keyboard shortcuts: Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y (uses e.code so it works in Hebrew layout too!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editingGlyphId) return; // GlyphContourEditor handles its own modal undo/redo
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const isZ = e.code === 'KeyZ' || e.key.toLowerCase() === 'z';
      const isY = e.code === 'KeyY' || e.key.toLowerCase() === 'y';
      if (isZ && e.shiftKey) {
        e.preventDefault();
        handleGlobalRedo();
      } else if (isZ) {
        e.preventDefault();
        handleGlobalUndo();
      } else if (isY) {
        e.preventDefault();
        handleGlobalRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingGlyphId, handleGlobalUndo, handleGlobalRedo]);

  useEffect(() => {
    glyphsRef.current = glyphs;
  }, [glyphs]);

  useEffect(() => {
    const bridge = window.glyphCraftDesktop;
    if (!bridge) return;
    let active = true;
    void bridge
      .getUpdaterState()
      .then((st) => {
        if (active) setDesktopUpdater(st);
      })
      .catch(() => undefined);
    const unsubscribe = bridge.onUpdaterState((st) => {
      setDesktopUpdater(st);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const applyHitsToGlyphList = useCallback(
    (
      list: ExtractedGlyph[],
      hitById: Map<string, { char: string; confidence: string }>,
      options?: { forceAll?: boolean; targetIds?: Set<string> }
    ): ExtractedGlyph[] => {
      const next = list.map((g, idx) => {
        const eligible =
          options?.forceAll || !g.manuallyLabeled || Boolean(options?.targetIds?.has(g.id));
        if (!eligible) return g;
        const hit = hitById.get(g.id) ?? hitById.get(String(idx));
        if (!hit || !hit.char || hit.char === '?') return g;
        assignedCharsRef.current[idx] = hit.char;
        const cp = hit.char.codePointAt(0) ?? g.unicode;
        return {
          ...g,
          char: hit.char,
          unicode: cp,
          name: `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`,
          aiConfidence: hit.confidence || g.aiConfidence,
          manuallyLabeled: false,
        };
      });
      return next;
    },
    []
  );

  const runSmartAutoRecognition = useCallback(
    async (
      sourceGlyphs: ExtractedGlyph[],
      procRaster: ProcessedRaster | null,
      dir: 'rtl' | 'ltr',
      options?: { forceAll?: boolean; targetIds?: Set<string>; silent?: boolean }
    ) => {
      if (sourceGlyphs.length === 0) return;
      const eligibleIds = new Set<string>();
      for (const g of sourceGlyphs) {
        if (options?.forceAll || !g.manuallyLabeled || options?.targetIds?.has(g.id)) {
          eligibleIds.add(g.id);
        }
      }
      if (eligibleIds.size === 0) return;

      // 1. Instant local shape-based classification so letters immediately match their visual shapes even offline
      const localHits = recognizeGlyphsLocally(
        sourceGlyphs,
        dir,
        options?.forceAll ? undefined : eligibleIds
      );
      const localMap = new Map<string, { char: string; confidence: string }>();
      for (const h of localHits) {
        localMap.set(h.id, { char: h.char, confidence: h.confidence });
      }
      const locallyUpdated = applyHitsToGlyphList(sourceGlyphs, localMap, {
        forceAll: options?.forceAll,
        targetIds: eligibleIds,
      });
      setGlyphs(locallyUpdated);
      setKerningPairs(
        generateAutomaticKerningPairs(locallyUpdated, {
          direction: dir,
          targetOpticalGap,
        })
      );
      setCompiled(null);

      if (!procRaster) {
        if (!options?.silent) {
          setAiMessage(
            tr(
              `זוהו והותאמו ${localMap.size} תווים לפי צורת האות.`,
              `Matched ${localMap.size} characters locally by glyph shape.`
            )
          );
        }
        return;
      }

      // 2. Refine with Gemini Vision when available (fails gracefully offline / without API key)
      const seq = ++recognizeSeqRef.current;
      if (!options?.silent) {
        setIsRecognizingAi(true);
        setAiMessage(null);
      }
      try {
        const currentBoxes = locallyUpdated.map((g) => g.bbox);
        const annotatedUrl = await renderAnnotatedSpecimen(
          procRaster.cleanedDataUrl,
          procRaster.width,
          procRaster.height,
          currentBoxes
        );
        const expectedIds = currentBoxes.map((_, i) => String(i));
        const res = await fetch('/api/recognize-glyphs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: annotatedUrl,
            mimeType: 'image/png',
            expectedIds,
            hintLanguage: dir === 'rtl' ? 'Hebrew (and Latin/digits if present)' : 'English/Latin',
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'local-fallback');
        }
        if (recognizeSeqRef.current !== seq) return;

        const aiMap = new Map<string, { char: string; confidence: string }>();
        for (const item of data.labels || []) {
          if (item && item.id != null && item.char) {
            const ch = String(item.char).trim().slice(0, 2);
            if (ch && ch !== '?') {
              aiMap.set(String(item.id), {
                char: ch,
                confidence: item.confidence || 'high',
              });
            }
          }
        }

        if (aiMap.size > 0) {
          setGlyphs((prev) => {
            const refined = applyHitsToGlyphList(prev, aiMap, {
              forceAll: options?.forceAll,
              targetIds: eligibleIds,
            });
            setKerningPairs(
              generateAutomaticKerningPairs(refined, {
                direction: dir,
                targetOpticalGap,
              })
            );
            return refined;
          });
          setCompiled(null);
          if (!options?.silent) {
            setAiMessage(
              tr(
                `זוהו והוקצו ${aiMap.size} תווים באופן אוטומטי.`,
                `Automatically recognized and assigned ${aiMap.size} characters.`
              )
            );
          }
        }
      } catch {
        if (!options?.silent && recognizeSeqRef.current === seq) {
          setAiMessage(
            tr(
              `זוהו והוקצו ${localMap.size} תווים אוטומטית לפי צורה.`,
              `Assigned ${localMap.size} characters automatically by shape.`
            )
          );
        }
      } finally {
        if (!options?.silent && recognizeSeqRef.current === seq) {
          setIsRecognizingAi(false);
        }
      }
    },
    [applyHitsToGlyphList, targetOpticalGap]
  );

  const runPipeline = useCallback(
    async (
      imgUrl: string,
      cleanupCfg: ImageCleanupSettings,
      smoothCfg: VectorSmoothSettings,
      isSingle: boolean,
      dir: 'rtl' | 'ltr',
      kernGap: number,
      mode: FontBuildMode,
      removeBg: boolean,
      bgTolerance: number
    ) => {
      setIsProcessing(true);
      setProcessError(null);
      try {
        const proc = await preprocessImageForFont(imgUrl, cleanupCfg);
        const origImg =
          (await loadImageElement(proc.originalUpscaledDataUrl).catch(() => null)) ??
          (await loadImageElement(proc.cleanedDataUrl).catch(() => null));
        originalUpscaledImgRef.current = origImg;
        const origCanvas = mode === 'raster' ? canvasFromImageElement(origImg) : null;

        const segments = extractGlyphBoundingBoxes(proc.binary, proc.width, proc.height, {
          singleGlyphMode: isSingle,
          direction: dir,
        });

        const fallbackPool = dir === 'rtl' ? DEFAULT_HEBREW_FALLBACK : DEFAULT_LATIN_FALLBACK;
        const shouldAutoRecognize = pendingAutoRecognizeRef.current;
        pendingAutoRecognizeRef.current = false;

        const prevGlyphs = glyphsRef.current;
        const usedPrevIds = new Set<string>();
        const nextChars: string[] = [];
        const nextOffsets: Record<number, number> = {};
        const nextScales: Record<number, number> = {};
        const nextLsb: Record<number, number> = {};
        const nextRsb: Record<number, number> = {};

        const builtGlyphs = segments.map((seg, idx) => {
          const matchedPrev = !shouldAutoRecognize
            ? findBestMatchingPrevGlyph(seg.bbox, prevGlyphs, usedPrevIds)
            : null;
          if (matchedPrev) usedPrevIds.add(matchedPrev.id);

          const assigned =
            matchedPrev?.char ||
            assignedCharsRef.current[idx] ||
            fallbackPool[idx % fallbackPool.length] ||
            String.fromCharCode(65 + (idx % 26));
          const savedOffset = matchedPrev?.verticalOffset ?? verticalOffsetsRef.current[idx] ?? 0;
          const savedScale = matchedPrev?.scalePercent ?? scalePercentsRef.current[idx] ?? 100;
          const activeSmooth = matchedPrev?.customSmooth ?? smoothCfg;

          nextChars[idx] = assigned;
          if (savedOffset !== 0) nextOffsets[idx] = savedOffset;
          if (savedScale !== 100) nextScales[idx] = savedScale;

          const savedLsb = matchedPrev ? matchedPrev.leftSideBearing : leftBearingsRef.current[idx];
          const savedRsb = matchedPrev ? matchedPrev.rightSideBearing : rightBearingsRef.current[idx];

          if (mode === 'raster' && origCanvas) {
            const rasterGlyph = buildRasterGlyphFromBox({
              sourceCanvas: origCanvas,
              bbox: seg.bbox,
              rowBaselineY: seg.rowBaselineY,
              rowCapHeight: seg.rowCapHeight,
              index: idx,
              char: assigned,
              settings: activeSmooth,
              removeBg,
              bgTolerance,
              verticalOffset: savedOffset,
              scalePercent: savedScale,
              leftSideBearing: savedLsb,
              rightSideBearing: savedRsb,
            });
            nextLsb[idx] = rasterGlyph.leftSideBearing;
            if (typeof rasterGlyph.rightSideBearing === 'number') {
              nextRsb[idx] = rasterGlyph.rightSideBearing;
            }
            return {
              ...rasterGlyph,
              enabled: matchedPrev ? matchedPrev.enabled : true,
              customSmooth: matchedPrev?.customSmooth,
              manuallyLabeled: matchedPrev?.manuallyLabeled,
              aiConfidence: matchedPrev?.aiConfidence,
            };
          }

          const baseGlyph = vectorizeGlyphFromBinary(
            proc.binary,
            proc.width,
            proc.height,
            seg.bbox,
            seg.rowBaselineY,
            seg.rowCapHeight,
            idx,
            assigned,
            activeSmooth,
            origImg,
            savedOffset,
            savedScale
          );

          let finalGlyph: ExtractedGlyph = {
            ...baseGlyph,
            glyphMode: 'vector',
            enabled: matchedPrev ? matchedPrev.enabled : baseGlyph.enabled,
            customSmooth: matchedPrev?.customSmooth,
            manuallyLabeled: matchedPrev?.manuallyLabeled,
            aiConfidence: matchedPrev?.aiConfidence,
          };

          if (savedLsb !== undefined || savedRsb !== undefined) {
            const nextLsbVal = savedLsb ?? finalGlyph.leftSideBearing;
            const nextRsbVal = savedRsb ?? finalGlyph.rightSideBearing;
            const updated: ExtractedGlyph = {
              ...finalGlyph,
              leftSideBearing: nextLsbVal,
              rightSideBearing: nextRsbVal,
            };
            const rebuilt = rebuildFontPathD(updated, activeSmooth);
            finalGlyph = {
              ...updated,
              fontPathD: rebuilt.fontPathD,
              advanceWidth: rebuilt.advanceWidth,
              rightSideBearing: rebuilt.resolvedRightSideBearing,
            };
            nextLsb[idx] = finalGlyph.leftSideBearing;
            if (typeof finalGlyph.rightSideBearing === 'number') {
              nextRsb[idx] = finalGlyph.rightSideBearing;
            }
          }
          return finalGlyph;
        });

        assignedCharsRef.current = nextChars;
        verticalOffsetsRef.current = nextOffsets;
        scalePercentsRef.current = nextScales;
        leftBearingsRef.current = nextLsb;
        rightBearingsRef.current = nextRsb;

        setProcessed(proc);
        setBoxes(segments.map((s) => s.bbox));
        setGlyphs(builtGlyphs);
        setKerningPairs(
          generateAutomaticKerningPairs(builtGlyphs, {
            direction: dir,
            targetOpticalGap: kernGap,
          })
        );
        setCompiled(null);

        if (shouldAutoRecognize && builtGlyphs.length > 0 && !isSingle) {
          void runSmartAutoRecognition(builtGlyphs, proc, dir, { silent: false });
        }
      } catch (err) {
        setProcessError(
          err instanceof Error ? err.message : tr('שגיאה בעיבוד התמונה', 'Error processing image')
        );
      } finally {
        setIsProcessing(false);
      }
    },
    [runSmartAutoRecognition]
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const refreshSavedProjects = useCallback(async () => {
    if (!auth.currentUser) {
      setSavedProjects([]);
      return;
    }
    setIsLoadingProjects(true);
    setProjectError(null);
    try {
      const list = await listUserProjects();
      setSavedProjects(list);
    } catch (err) {
      setProjectError(
        err instanceof Error
          ? err.message
          : tr('שגיאה בטעינת רשימת הפרויקטים', 'Failed to load project list')
      );
    } finally {
      setIsLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (user) {
      void refreshSavedProjects();
    } else {
      setSavedProjects([]);
    }
  }, [authReady, user, refreshSavedProjects]);

  useEffect(() => {
    if (!projectNotice) return;
    const timer = setTimeout(() => setProjectNotice(null), 4500);
    return () => clearTimeout(timer);
  }, [projectNotice]);

  const handleSignInGoogle = async () => {
    setProjectError(null);
    setProjectNotice(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : tr('ההתחברות עם Google נכשלה', 'Google sign-in failed')
      );
    }
  };

  const handleSignOutGoogle = async () => {
    setProjectError(null);
    setProjectNotice(null);
    try {
      await signOut(auth);
      setCurrentProjectId(null);
      setSavedProjects([]);
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : tr('שגיאה בהתנתקות', 'Sign-out failed')
      );
    }
  };

  const handleSaveCloudProject = async (nameInput?: string, saveAsNew = false) => {
    if (!auth.currentUser) {
      await handleSignInGoogle();
      if (!auth.currentUser) return;
    }
    if (glyphs.length === 0) {
      setProjectError(
        tr('יש ליצור או לטעון גליפים לפני שמירת הפרויקט.', 'Create or load glyphs before saving the project.')
      );
      setIsProjectsModalOpen(true);
      return;
    }
    setIsSavingProject(true);
    setProjectError(null);
    setProjectNotice(null);
    try {
      const resolvedName =
        (nameInput ?? currentProjectName).trim() || metadata.familyName || tr('פרויקט פונט', 'Font Project');
      const savedId = await saveProjectToCloud({
        existingProjectId: saveAsNew ? null : currentProjectId,
        name: resolvedName,
        direction,
        singleGlyphMode,
        targetOpticalGap,
        metadata,
        cleanup,
        smooth,
        glyphs,
        kerningPairs,
        gsubRules,
        sourceDataUrl,
      });
      setCurrentProjectId(savedId);
      setCurrentProjectName(resolvedName);
      setProjectNotice(tr('הפרויקט נשמר בהצלחה בענן.', 'Project saved to cloud.'));
      await refreshSavedProjects();
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : tr('שגיאה בשמירת הפרויקט', 'Failed to save project')
      );
    } finally {
      setIsSavingProject(false);
    }
  };

  const handleLoadCloudProject = async (projectId: string) => {
    setLoadingProjectId(projectId);
    setProjectError(null);
    setProjectNotice(null);
    try {
      const loaded = await loadProjectFromCloud(projectId);
      skipNextPipelineRef.current = Boolean(
        loaded.sourceDataUrl && loaded.sourceDataUrl !== sourceDataUrl
      );

      assignedCharsRef.current = loaded.glyphs.map((g) => g.char);
      const nextOffsets: Record<number, number> = {};
      const nextScales: Record<number, number> = {};
      const nextLsb: Record<number, number> = {};
      const nextRsb: Record<number, number> = {};
      loaded.glyphs.forEach((g, idx) => {
        nextOffsets[idx] = g.verticalOffset ?? 0;
        nextScales[idx] = g.scalePercent ?? 100;
        nextLsb[idx] = g.leftSideBearing;
        if (typeof g.rightSideBearing === 'number') {
          nextRsb[idx] = g.rightSideBearing;
        }
      });
      verticalOffsetsRef.current = nextOffsets;
      scalePercentsRef.current = nextScales;
      leftBearingsRef.current = nextLsb;
      rightBearingsRef.current = nextRsb;

      setDirection(loaded.direction);
      setSingleGlyphMode(loaded.singleGlyphMode);
      setFontMode(loaded.glyphs.some((g) => isRasterGlyph(g)) ? 'raster' : 'vector');
      setTargetOpticalGap(loaded.targetOpticalGap);
      setMetadata(loaded.metadata);
      setCleanup(loaded.cleanup);
      setSmooth(loaded.smooth);
      setGlyphs(loaded.glyphs);
      setBoxes(loaded.glyphs.map((g) => g.bbox));
      setKerningPairs(loaded.kerningPairs);
      setGsubRules(loaded.gsubRules ?? []);
      setCurrentProjectId(loaded.id);
      setCurrentProjectName(loaded.name);
      setCurrentLocalFilePath(null);
      setCurrentLocalFileName(null);
      setCompiled(null);
      setEditingGlyphId(null);
      setAiMessage(null);
      setSourceEraseHistory([]);
      setUntouchedSourceDataUrl(loaded.sourceDataUrl);
      setSourceDataUrl(loaded.sourceDataUrl);
      setIsProjectsModalOpen(false);
      setProjectNotice(
        tr(`הפרויקט "${loaded.name}" נטען בהצלחה.`, `Loaded project "${loaded.name}".`)
      );
      if (loaded.glyphs.length > 0) {
        setActiveTab('glyphs');
      }

      if (loaded.sourceDataUrl) {
        try {
          const proc = await preprocessImageForFont(loaded.sourceDataUrl, loaded.cleanup);
          originalUpscaledImgRef.current = await loadImageElement(
            proc.originalUpscaledDataUrl
          ).catch(() => null);
          setProcessed(proc);
        } catch {
          setProcessed(null);
        }
      } else {
        setProcessed(null);
      }
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : tr('שגיאה בטעינת הפרויקט', 'Failed to load project')
      );
    } finally {
      setLoadingProjectId(null);
    }
  };

  const applyLoadedGlyphCraftFile = useCallback(
    async (loaded: GlyphCraftProjectFileV1, filePath?: string | null) => {
      skipNextPipelineRef.current = Boolean(
        loaded.sourceDataUrl && loaded.sourceDataUrl !== sourceDataUrl
      );

      assignedCharsRef.current = loaded.glyphs.map((g) => g.char);
      const nextOffsets: Record<number, number> = {};
      const nextScales: Record<number, number> = {};
      const nextLsb: Record<number, number> = {};
      const nextRsb: Record<number, number> = {};
      loaded.glyphs.forEach((g, idx) => {
        nextOffsets[idx] = g.verticalOffset ?? 0;
        nextScales[idx] = g.scalePercent ?? 100;
        nextLsb[idx] = g.leftSideBearing;
        if (typeof g.rightSideBearing === 'number') {
          nextRsb[idx] = g.rightSideBearing;
        }
      });
      verticalOffsetsRef.current = nextOffsets;
      scalePercentsRef.current = nextScales;
      leftBearingsRef.current = nextLsb;
      rightBearingsRef.current = nextRsb;

      setDirection(loaded.direction);
      setSingleGlyphMode(loaded.singleGlyphMode);
      setFontMode(loaded.fontMode);
      setRasterRemoveBg(loaded.rasterRemoveBg);
      setRasterBgTolerance(loaded.rasterBgTolerance);
      setTargetOpticalGap(loaded.targetOpticalGap);
      setMetadata(loaded.metadata);
      setCleanup(loaded.cleanup);
      setSmooth(loaded.smooth);
      setGlyphs(loaded.glyphs);
      setBoxes(loaded.glyphs.map((g) => g.bbox));
      setKerningPairs(loaded.kerningPairs);
      setGsubRules(loaded.gsubRules ?? []);
      setCurrentProjectId(null);
      setCurrentProjectName(loaded.name);
      setCurrentLocalFilePath(filePath ?? null);
      setCurrentLocalFileName(
        filePath ? filePath.split(/[\\/]/).pop() || `${loaded.name}.glyphcraft` : `${loaded.name}.glyphcraft`
      );
      setCompiled(null);
      setEditingGlyphId(null);
      setAiMessage(null);
      setProcessError(null);
      setProjectError(null);
      setSourceEraseHistory([]);
      setUntouchedSourceDataUrl(loaded.untouchedSourceDataUrl ?? loaded.sourceDataUrl);
      setSourceDataUrl(loaded.sourceDataUrl);
      setIsProjectsModalOpen(false);
      setProjectNotice(
        tr(`הפרויקט "${loaded.name}" נפתח בהצלחה.`, `Opened project "${loaded.name}".`)
      );
      if (loaded.glyphs.length > 0) {
        setActiveTab('glyphs');
      } else {
        setActiveTab('upload');
      }

      if (loaded.sourceDataUrl) {
        try {
          const proc = await preprocessImageForFont(loaded.sourceDataUrl, loaded.cleanup);
          originalUpscaledImgRef.current = await loadImageElement(
            proc.originalUpscaledDataUrl
          ).catch(() => null);
          setProcessed(proc);
        } catch {
          setProcessed(null);
        }
      } else {
        originalUpscaledImgRef.current = null;
        setProcessed(null);
      }
    },
    [sourceDataUrl]
  );

  const handleSaveLocalProjectFile = async () => {
    if (glyphs.length === 0 && !sourceDataUrl) {
      setProjectError(
        tr(
          'יש להעלות תמונה או ליצור אותיות לפני שמירת קובץ פרויקט.',
          'Upload an image or create glyphs before saving a project file.'
        )
      );
      return;
    }
    setProjectError(null);
    setProjectNotice(null);
    try {
      const res = await saveProjectToComputer(
        {
          name: currentProjectName,
          direction,
          singleGlyphMode,
          fontMode,
          rasterRemoveBg,
          rasterBgTolerance,
          targetOpticalGap,
          metadata,
          cleanup,
          smooth,
          glyphs,
          kerningPairs,
          gsubRules,
          sourceDataUrl,
          untouchedSourceDataUrl,
        },
        currentLocalFilePath
      );
      if (res.canceled) return;
      if (res.filePath) setCurrentLocalFilePath(res.filePath);
      setCurrentLocalFileName(res.fileName);
      setProjectNotice(
        tr(`קובץ הפרויקט "${res.fileName}" נשמר במחשב.`, `Saved project file "${res.fileName}".`)
      );
    } catch (err) {
      setProjectError(
        err instanceof Error
          ? err.message
          : tr('שגיאה בשמירת קובץ הפרויקט למחשב', 'Failed to save project file')
      );
    }
  };

  const handleOpenLocalProjectFile = async () => {
    setProjectError(null);
    setProjectNotice(null);
    const bridge = window.glyphCraftDesktop;
    if (bridge?.isDesktop && typeof bridge.openProjectFile === 'function') {
      try {
        const res = await openProjectFileFromComputerViaDialog();
        if (res.canceled || !res.project) return;
        await applyLoadedGlyphCraftFile(res.project, res.filePath);
      } catch (err) {
        setProjectError(
          err instanceof Error
            ? err.message
            : tr('שגיאה בפתיחת קובץ הפרויקט', 'Failed to open project file')
        );
      }
      return;
    }
    localFileInputRef.current?.click();
  };

  const handleLocalProjectBrowserFileSelected = async (file: File) => {
    setProjectError(null);
    setProjectNotice(null);
    try {
      const parsed = await readProjectFromBrowserFile(file);
      await applyLoadedGlyphCraftFile(parsed, file.name);
    } catch (err) {
      setProjectError(
        err instanceof Error
          ? err.message
          : tr('קובץ הפרויקט שנבחר אינו תקין', 'Selected project file is invalid')
      );
    }
  };

  useEffect(() => {
    const bridge = window.glyphCraftDesktop;
    if (!bridge?.isDesktop) return;
    let active = true;

    if (typeof bridge.consumePendingProjectFile === 'function') {
      void bridge
        .consumePendingProjectFile()
        .then((res) => {
          if (!active || !res?.ok || !res.content) return;
          try {
            const parsed = parseGlyphCraftProjectJson(res.content);
            void applyLoadedGlyphCraftFile(parsed, res.filePath);
          } catch (err) {
            setProjectError(
              err instanceof Error
                ? err.message
                : tr('שגיאה בפתיחת קובץ הפרויקט', 'Failed to open project file')
            );
          }
        })
        .catch(() => undefined);
    }

    if (typeof bridge.onOpenProjectFile === 'function') {
      const unsub = bridge.onOpenProjectFile((res) => {
        if (!res?.content) return;
        try {
          const parsed = parseGlyphCraftProjectJson(res.content);
          void applyLoadedGlyphCraftFile(parsed, res.filePath);
        } catch (err) {
          setProjectError(
            err instanceof Error
              ? err.message
              : tr('שגיאה בפתיחת קובץ הפרויקט', 'Failed to open project file')
          );
        }
      });
      return () => {
        active = false;
        unsub();
      };
    }

    return () => {
      active = false;
    };
  }, [applyLoadedGlyphCraftFile, tr]);

  const handleRenameCloudProject = async (projectId: string, nextName: string) => {
    setProjectError(null);
    try {
      await renameProjectInCloud(projectId, nextName);
      if (projectId === currentProjectId) {
        setCurrentProjectName(nextName);
      }
      await refreshSavedProjects();
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : tr('שגיאה בשינוי שם הפרויקט', 'Failed to rename project')
      );
    }
  };

  const handleDeleteCloudProject = async (projectId: string) => {
    setProjectError(null);
    try {
      await deleteProjectFromCloud(projectId);
      if (projectId === currentProjectId) {
        setCurrentProjectId(null);
      }
      setProjectNotice(tr('הפרויקט נמחק.', 'Project deleted.'));
      await refreshSavedProjects();
    } catch (err) {
      setProjectError(
        err instanceof Error ? err.message : tr('שגיאה במחיקת הפרויקט', 'Failed to delete project')
      );
    }
  };

  useEffect(() => {
    if (!sourceDataUrl) {
      segmentationSigRef.current = '';
      return;
    }
    if (skipNextPipelineRef.current) {
      skipNextPipelineRef.current = false;
      segmentationSigRef.current = `${sourceDataUrl.length}:${sourceDataUrl.slice(0, 48)}|${JSON.stringify(cleanup)}|${singleGlyphMode}|${direction}|${fontMode}|${rasterRemoveBg}|${rasterBgTolerance}`;
      smoothTraceSigRef.current = `${smooth.turdSize}|${smooth.alphaMax}|${smooth.optTolerance}|${smooth.curveSimplifyTolerance}|${smooth.straightenThresholdDeg}|${smooth.fontWeightDelta}`;
      return;
    }

    const nextSegSig = `${sourceDataUrl.length}:${sourceDataUrl.slice(0, 48)}|${JSON.stringify(cleanup)}|${singleGlyphMode}|${direction}|${fontMode}|${rasterRemoveBg}|${rasterBgTolerance}`;
    const nextTraceSig = `${smooth.turdSize}|${smooth.alphaMax}|${smooth.optTolerance}|${smooth.curveSimplifyTolerance}|${smooth.straightenThresholdDeg}|${smooth.fontWeightDelta}`;

    const timer = setTimeout(() => {
      const canPreserveExisting =
        segmentationSigRef.current === nextSegSig &&
        processed !== null &&
        glyphsRef.current.length > 0 &&
        !pendingAutoRecognizeRef.current;

      if (canPreserveExisting) {
        const needsVectorRetrace = smoothTraceSigRef.current !== nextTraceSig;
        smoothTraceSigRef.current = nextTraceSig;

        setGlyphs((prev) => {
          const next = prev.map((g, idx) => {
            const activeSmooth = g.customSmooth ?? smooth;
            if (isRasterGlyph(g)) {
              return updateRasterGlyphMetrics(g, activeSmooth);
            }
            if (needsVectorRetrace && !g.customSmooth) {
              const retraced = vectorizeGlyphFromBinary(
                processed.binary,
                processed.width,
                processed.height,
                g.bbox,
                g.rowBaselineY,
                g.rowCapHeight,
                idx,
                g.char,
                smooth,
                originalUpscaledImgRef.current,
                g.verticalOffset,
                g.scalePercent
              );
              const rebuilt = rebuildFontPathD(
                {
                  ...retraced,
                  id: g.id,
                  enabled: g.enabled,
                  leftSideBearing: g.leftSideBearing,
                  rightSideBearing: g.rightSideBearing ?? retraced.rightSideBearing,
                  manuallyLabeled: g.manuallyLabeled,
                  aiConfidence: g.aiConfidence,
                },
                smooth
              );
              return {
                ...retraced,
                glyphMode: 'vector' as const,
                id: g.id,
                enabled: g.enabled,
                leftSideBearing: g.leftSideBearing,
                rightSideBearing: rebuilt.resolvedRightSideBearing,
                fontPathD: rebuilt.fontPathD,
                advanceWidth: rebuilt.advanceWidth,
                manuallyLabeled: g.manuallyLabeled,
                aiConfidence: g.aiConfidence,
              };
            }
            const rebuilt = rebuildFontPathD(g, activeSmooth);
            return {
              ...g,
              fontPathD: rebuilt.fontPathD,
              advanceWidth: rebuilt.advanceWidth,
              rightSideBearing: rebuilt.resolvedRightSideBearing,
            };
          });
          setKerningPairs(
            generateAutomaticKerningPairs(next, {
              direction,
              targetOpticalGap,
            })
          );
          return next;
        });
        setCompiled(null);
        return;
      }

      segmentationSigRef.current = nextSegSig;
      smoothTraceSigRef.current = nextTraceSig;
      runPipeline(
        sourceDataUrl,
        cleanup,
        smooth,
        singleGlyphMode,
        direction,
        targetOpticalGap,
        fontMode,
        rasterRemoveBg,
        rasterBgTolerance
      );
    }, 110);
    return () => clearTimeout(timer);
    // Intentionally exclude targetOpticalGap so adjusting kern gap doesn't re-binarize the whole image
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    sourceDataUrl,
    cleanup,
    smooth,
    singleGlyphMode,
    direction,
    fontMode,
    rasterRemoveBg,
    rasterBgTolerance,
    runPipeline,
  ]);

  const handleUploadFile = (file: File) => {
    if (file.name.toLowerCase().endsWith('.glyphcraft')) {
      void handleLocalProjectBrowserFileSelected(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : null;
      if (result) {
        assignedCharsRef.current = [];
        verticalOffsetsRef.current = {};
        scalePercentsRef.current = {};
        leftBearingsRef.current = {};
        rightBearingsRef.current = {};
        glyphsRef.current = [];
        pendingAutoRecognizeRef.current = true;
        setCurrentProjectId(null);
        setCurrentLocalFilePath(null);
        setCurrentLocalFileName(null);
        setCurrentProjectName(file.name.replace(/\.[^.]+$/, '') || tr('פרויקט פונט חדש', 'New Font Project'));
        setProjectNotice(null);
        setAiMessage(null);
        setEditingGlyphId(null);
        setSourceEraseHistory([]);
        setUntouchedSourceDataUrl(result);
        setSourceDataUrl(result);
      }
    };
    reader.readAsDataURL(file);
  };

  /**
   * Appends glyphs extracted from an additional image WITHOUT deleting or overwriting existing glyphs
   * (e.g. combining letters from image 1 with numbers, punctuation, or Niqqud from image 2).
   */
  const handleAppendImageFile = (file: File) => {
    if (!file || file.name.toLowerCase().endsWith('.glyphcraft')) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      if (!dataUrl) return;

      pushUndoSnapshot('append-image');
      setIsProcessing(true);
      setProcessError(null);
      try {
        const proc = await preprocessImageForFont(dataUrl, cleanup);
        const extraImg =
          (await loadImageElement(proc.originalUpscaledDataUrl).catch(() => null)) ??
          (await loadImageElement(proc.cleanedDataUrl).catch(() => null));
        const extraCanvas = fontMode === 'raster' ? canvasFromImageElement(extraImg) : null;

        const segments = extractGlyphBoundingBoxes(proc.binary, proc.width, proc.height, {
          singleGlyphMode,
          direction,
        });

        if (segments.length === 0) {
          setProcessError(
            tr(
              'לא זוהו תווים בתמונה הנוספת. נסה להגביר ניגודיות או להקטין רעש.',
              'No characters were detected in the additional image. Try increasing contrast or reducing noise.'
            )
          );
          return;
        }

        const stamp = Date.now().toString(36);
        const baseIdx = glyphsRef.current.length;
        const addedGlyphs: ExtractedGlyph[] = segments.map((seg, i) => {
          const uniqueId = `glyph-${baseIdx + i}-${stamp}`;
          const fallbackChar =
            direction === 'rtl'
              ? DEFAULT_HEBREW_FALLBACK[(baseIdx + i) % DEFAULT_HEBREW_FALLBACK.length]
              : DEFAULT_LATIN_FALLBACK[(baseIdx + i) % DEFAULT_LATIN_FALLBACK.length];

          if (fontMode === 'raster' && extraCanvas) {
            const rg = buildRasterGlyphFromBox({
              sourceCanvas: extraCanvas,
              bbox: seg.bbox,
              rowBaselineY: seg.rowBaselineY,
              rowCapHeight: seg.rowCapHeight,
              index: baseIdx + i,
              char: fallbackChar,
              settings: smooth,
              removeBg: rasterRemoveBg,
              bgTolerance: rasterBgTolerance,
            });
            return { ...rg, id: uniqueId, enabled: true, manuallyLabeled: false };
          }

          const vg = vectorizeGlyphFromBinary(
            proc.binary,
            proc.width,
            proc.height,
            seg.bbox,
            seg.rowBaselineY,
            seg.rowCapHeight,
            baseIdx + i,
            fallbackChar,
            smooth,
            extraImg,
            0,
            100
          );
          return {
            ...vg,
            id: uniqueId,
            contours: vg.contours.map((c, ci) => ({ ...c, id: `c-${stamp}-${i}-${ci}` })),
            enabled: true,
            manuallyLabeled: false,
          };
        });

        const appendAsAlternates = appendAsAlternatesRef.current;
        appendAsAlternatesRef.current = false;

        // Lock existing glyphs so local offline recognition only labels the newly appended glyphs
        const existingLocked = glyphsRef.current.map((g) => ({
          ...g,
          manuallyLabeled: true,
        }));
        const combinedRaw = [...existingLocked, ...addedGlyphs];
        const newIdSet = new Set(addedGlyphs.map((g) => g.id));

        const hits = appendAsAlternates ? [] : recognizeGlyphsLocally(combinedRaw, direction, newIdSet);
        const hitMap = new Map(hits.map((h) => [h.id, h]));

        let altCounter = glyphsRef.current.filter((g) => g.isAlternate).length + 1;
        const combinedLabeled = [...glyphsRef.current, ...addedGlyphs].map((g) => {
          if (appendAsAlternates && newIdSet.has(g.id)) {
            const altIdx = altCounter++;
            return {
              ...g,
              isAlternate: true,
              name: `swash_${altIdx}.liga`,
              alternateLabel: `${file.name.replace(/\.[^.]+$/, '')} #${altIdx}`,
              manuallyLabeled: true,
            };
          }
          const hit = hitMap.get(g.id);
          if (!hit) return g;
          const cp = hit.char.codePointAt(0) ?? g.unicode;
          const isMark = isHebrewCombiningMark(hit.char);
          return {
            ...g,
            char: hit.char,
            unicode: cp,
            name: `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`,
            aiConfidence: hit.confidence,
            ...(isMark ? { leftSideBearing: 0, rightSideBearing: 0, advanceWidth: 0 } : {}),
          };
        });

        // Keep refs synchronized and run adaptive offline spacing across the combined font
        const spaced = combinedLabeled.map((g, idx) => {
          assignedCharsRef.current[idx] = g.char;
          if (!g.enabled) return g;
          if (isHebrewCombiningMark(g.char) && !g.isAlternate) {
            leftBearingsRef.current[idx] = 0;
            rightBearingsRef.current[idx] = 0;
            return { ...g, leftSideBearing: 0, rightSideBearing: 0, advanceWidth: 0 };
          }
          const opt = optimizeOpticalSidebearings(g, (g.customSmooth ?? smooth).sideBearing);
          leftBearingsRef.current[idx] = opt.leftSideBearing;
          rightBearingsRef.current[idx] = opt.rightSideBearing;
          const updated: ExtractedGlyph = {
            ...g,
            leftSideBearing: opt.leftSideBearing,
            rightSideBearing: opt.rightSideBearing,
          };
          if (isRasterGlyph(updated)) {
            return updateRasterGlyphMetrics(updated, g.customSmooth ?? smooth);
          }
          const rebuilt = rebuildFontPathD(updated, g.customSmooth ?? smooth);
          return {
            ...updated,
            fontPathD: rebuilt.fontPathD,
            advanceWidth: opt.advanceWidth,
            rightSideBearing: opt.rightSideBearing,
          };
        });

        const smartGap = computeSmartTargetOpticalGap(spaced, targetOpticalGap);
        setTargetOpticalGap(smartGap);
        setGlyphs(spaced);
        setBoxes(spaced.map((g) => g.bbox));
        setKerningPairs(
          generateAutomaticKerningPairs(spaced, { direction, targetOpticalGap: smartGap })
        );
        setCompiled(null);
        setProjectNotice(
          appendAsAlternates
            ? tr(
                `נוספו ${addedGlyphs.length} גליפים חלופיים/סלסולים מהתמונה "${file.name}".`,
                `Added ${addedGlyphs.length} alternate/swash glyphs from "${file.name}".`
              )
            : tr(
                `נוספו ${addedGlyphs.length} תווים מהתמונה "${file.name}" בלי למחוק את התווים הקודמים.`,
                `Added ${addedGlyphs.length} characters from "${file.name}" without deleting existing glyphs.`
              )
        );
        setActiveTab(appendAsAlternates ? 'alternates' : 'glyphs');
      } catch (err) {
        setProcessError(
          err instanceof Error
            ? err.message
            : tr('שגיאה בעיבוד התמונה הנוספת.', 'Error processing the additional image.')
        );
      } finally {
        setIsProcessing(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLoadSample = (mode: 'hebrew' | 'latin') => {
    const sample = generateBlurrySampleSpecimen(mode);
    assignedCharsRef.current = sample.chars;
    verticalOffsetsRef.current = {};
    scalePercentsRef.current = {};
    leftBearingsRef.current = {};
    rightBearingsRef.current = {};
    glyphsRef.current = [];
    pendingAutoRecognizeRef.current = false;
    setCurrentProjectId(null);
    setCurrentProjectName(mode === 'hebrew' ? 'HadarCraft Sans' : 'FormaCraft Serif');
    setProjectNotice(null);
    setDirection(mode === 'hebrew' ? 'rtl' : 'ltr');
    setMetadata((prev) => ({
      ...prev,
      direction: mode === 'hebrew' ? 'rtl' : 'ltr',
      familyName: mode === 'hebrew' ? 'HadarCraft Sans' : 'FormaCraft Serif',
    }));
    setSingleGlyphMode(false);
    setEditingGlyphId(null);
    setAiMessage(
      tr(
        'נטענה תמונת דוגמה מטושטשת ועם רעש לבחינת ניקוי, עריכת קווי מתאר וקרנינג אוטומטי.',
        'Loaded a blurry, noisy sample image to test cleanup, contour editing, and automatic kerning.'
      )
    );
    setSourceEraseHistory([]);
    setUntouchedSourceDataUrl(sample.dataUrl);
    setSourceDataUrl(sample.dataUrl);
  };

  const handleApplyErasedSourceImage = (nextDataUrl: string) => {
    if (!nextDataUrl || nextDataUrl === sourceDataUrl) return;
    pushUndoSnapshot('erase-source');
    if (sourceDataUrl) {
      setSourceEraseHistory((prev) => [...prev.slice(-19), sourceDataUrl]);
    }
    setSourceDataUrl(nextDataUrl);
    setCompiled(null);
  };

  const handleUndoErasedSourceImage = () => {
    setSourceEraseHistory((prev) => {
      if (prev.length === 0) return prev;
      pushUndoSnapshot('undo-erase-source');
      const last = prev[prev.length - 1];
      setSourceDataUrl(last);
      setCompiled(null);
      return prev.slice(0, -1);
    });
  };

  const handleResetErasedSourceImage = () => {
    if (!untouchedSourceDataUrl || untouchedSourceDataUrl === sourceDataUrl) return;
    pushUndoSnapshot('reset-erase-source');
    if (sourceDataUrl) {
      setSourceEraseHistory((prev) => [...prev.slice(-19), sourceDataUrl]);
    }
    setSourceDataUrl(untouchedSourceDataUrl);
    setCompiled(null);
  };

  const handleRunAiRecognize = async () => {
    pushUndoSnapshot('auto-recognize');
    await runSmartAutoRecognition(glyphs, processed, direction, {
      forceAll: true,
      silent: false,
    });
  };

  const handleUpdateGlyph = (id: string, patch: Partial<ExtractedGlyph>) => {
    pushUndoSnapshot(`update-glyph:${id}:${Object.keys(patch).sort().join(',')}`);
    let editedGlyph: ExtractedGlyph | null = null;
    setGlyphs((prev) =>
      prev.map((g, idx) => {
        if (g.id !== id) return g;
        const nextGlyph: ExtractedGlyph = { ...g, ...patch };
        if (patch.char !== undefined) {
          assignedCharsRef.current[idx] = patch.char;
          if (patch.manuallyLabeled === undefined) {
            nextGlyph.manuallyLabeled = true;
          }
          // Combining marks (Niqqud & Ta'amim) sit directly over/under letters with zero advance width
          if (
            isHebrewCombiningMark(patch.char) &&
            patch.advanceWidth === undefined &&
            patch.leftSideBearing === undefined
          ) {
            nextGlyph.leftSideBearing = 0;
            nextGlyph.rightSideBearing = 0;
            nextGlyph.advanceWidth = 0;
            leftBearingsRef.current[idx] = 0;
            rightBearingsRef.current[idx] = 0;
          }
        }
        if (patch.verticalOffset !== undefined) {
          verticalOffsetsRef.current[idx] = patch.verticalOffset;
        }
        if (patch.scalePercent !== undefined) {
          scalePercentsRef.current[idx] = patch.scalePercent;
        }
        if (patch.leftSideBearing !== undefined) {
          leftBearingsRef.current[idx] = patch.leftSideBearing;
        }
        if (patch.rightSideBearing !== undefined) {
          rightBearingsRef.current[idx] = patch.rightSideBearing;
        }

        const glyphIsRaster = isRasterGlyph(nextGlyph);

        if (patch.advanceWidth !== undefined && patch.rightSideBearing === undefined) {
          if (glyphIsRaster && g.rasterFrame) {
            const nextRsb = Math.max(
              -500,
              Math.min(800, Math.round(patch.advanceWidth - g.rasterFrame.maxX))
            );
            nextGlyph.rightSideBearing = nextRsb;
            rightBearingsRef.current[idx] = nextRsb;
          } else if (g.fontPathD) {
            const b = measureSvgPathBounds(g.fontPathD);
            if (b.valid) {
              const nextRsb = Math.max(
                -500,
                Math.min(800, Math.round(patch.advanceWidth - b.maxX))
              );
              nextGlyph.rightSideBearing = nextRsb;
              rightBearingsRef.current[idx] = nextRsb;
            }
          }
        }

        if (
          patch.leftSideBearing !== undefined ||
          patch.rightSideBearing !== undefined ||
          patch.verticalOffset !== undefined ||
          patch.scalePercent !== undefined
        ) {
          if (glyphIsRaster) {
            const updatedRaster = updateRasterGlyphMetrics(
              nextGlyph,
              nextGlyph.customSmooth ?? smooth
            );
            nextGlyph.rasterFrame = updatedRaster.rasterFrame;
            nextGlyph.rightSideBearing = updatedRaster.rightSideBearing;
            if (
              patch.rightSideBearing !== undefined &&
              typeof updatedRaster.rightSideBearing === 'number'
            ) {
              rightBearingsRef.current[idx] = updatedRaster.rightSideBearing;
            }
            if (
              (patch.leftSideBearing !== undefined ||
                patch.rightSideBearing !== undefined ||
                patch.scalePercent !== undefined) &&
              patch.advanceWidth === undefined
            ) {
              nextGlyph.advanceWidth = updatedRaster.advanceWidth;
            }
          } else {
            const rebuilt = rebuildFontPathD(nextGlyph, nextGlyph.customSmooth ?? smooth);
            nextGlyph.fontPathD = rebuilt.fontPathD;
            nextGlyph.rightSideBearing = rebuilt.resolvedRightSideBearing;
            if (patch.rightSideBearing !== undefined) {
              rightBearingsRef.current[idx] = rebuilt.resolvedRightSideBearing;
            }
            if (
              (patch.leftSideBearing !== undefined ||
                patch.rightSideBearing !== undefined ||
                patch.scalePercent !== undefined) &&
              patch.advanceWidth === undefined
            ) {
              nextGlyph.advanceWidth = rebuilt.advanceWidth;
            }
          }
        }
        editedGlyph = nextGlyph;
        return nextGlyph;
      })
    );

    if (
      editedGlyph &&
      (patch.leftSideBearing !== undefined ||
        patch.rightSideBearing !== undefined ||
        patch.advanceWidth !== undefined ||
        patch.scalePercent !== undefined ||
        patch.verticalOffset !== undefined)
    ) {
      const updatedChar = (editedGlyph as ExtractedGlyph).char;
      const updatedProfile = computeGlyphProfile(editedGlyph as ExtractedGlyph);
      const profileByChar = new Map<string, ReturnType<typeof computeGlyphProfile>>();
      for (const g of glyphs) {
        if (g.enabled && g.char && !profileByChar.has(g.char)) {
          profileByChar.set(g.char, g.id === id ? updatedProfile : computeGlyphProfile(g));
        }
      }
      profileByChar.set(updatedChar, updatedProfile);
      setKerningPairs((prevPairs) =>
        prevPairs.map((p) => {
          if (p.leftChar !== updatedChar && p.rightChar !== updatedChar) return p;
          const lp = profileByChar.get(p.leftChar);
          const rp = profileByChar.get(p.rightChar);
          if (!lp || !rp) return p;
          const nextRawGap = Math.round(measureOpticalPairGap(lp, rp, direction));
          return {
            ...p,
            rawGap: nextRawGap,
            kernedGap: nextRawGap + p.value,
          };
        })
      );
    }

    setCompiled(null);
  };

  const handleShiftAllGlyphsBaseline = (deltaY: number) => {
    const roundedDelta = Math.round(deltaY);
    if (!Number.isFinite(roundedDelta) || roundedDelta === 0 || glyphs.length === 0) return;
    pushUndoSnapshot('shift-all-baseline');
    setGlyphs((prev) =>
      prev.map((g, idx) => {
        const nextOffset = Math.max(-600, Math.min(700, Math.round(g.verticalOffset + roundedDelta)));
        verticalOffsetsRef.current[idx] = nextOffset;
        const nextGlyph: ExtractedGlyph = { ...g, verticalOffset: nextOffset };
        if (isRasterGlyph(nextGlyph)) {
          const updatedRaster = updateRasterGlyphMetrics(
            nextGlyph,
            nextGlyph.customSmooth ?? smooth
          );
          nextGlyph.rasterFrame = updatedRaster.rasterFrame;
          nextGlyph.rightSideBearing = updatedRaster.rightSideBearing;
        } else {
          const rebuilt = rebuildFontPathD(nextGlyph, nextGlyph.customSmooth ?? smooth);
          nextGlyph.fontPathD = rebuilt.fontPathD;
          nextGlyph.rightSideBearing = rebuilt.resolvedRightSideBearing;
        }
        return nextGlyph;
      })
    );
    setGuides((prev) => ({
      ascender: Math.max(-450, Math.min(1200, prev.ascender + roundedDelta)),
      capHeight: Math.max(-450, Math.min(1200, prev.capHeight + roundedDelta)),
      baseline: 0,
      descender: Math.max(-600, Math.min(900, prev.descender + roundedDelta)),
      customGuides: prev.customGuides.map((cg) =>
        cg.axis === 'horizontal'
          ? { ...cg, value: Math.max(-600, Math.min(1200, cg.value + roundedDelta)) }
          : cg
      ),
    }));
    setCompiled(null);
  };

  const handleToggleContour = (glyphId: string, contourId: string) => {
    pushUndoSnapshot(`toggle-contour:${glyphId}`);
    setGlyphs((prev) =>
      prev.map((g) => {
        if (g.id !== glyphId) return g;
        const nextContours = g.contours.map((c) =>
          c.id === contourId ? { ...c, enabled: !c.enabled } : c
        );
        const rebuilt = rebuildGlyphFromContours(
          g,
          nextContours,
          g.customSmooth ?? smooth
        );
        return {
          ...g,
          ...rebuilt,
          enabled: nextContours.some((c) => c.enabled),
        };
      })
    );
    setCompiled(null);
  };

  const handleUpdateGlyphContours = (glyphId: string, nextContours: GlyphContour[]) => {
    pushUndoSnapshot(`update-contours:${glyphId}`);
    setGlyphs((prev) =>
      prev.map((g) => {
        if (g.id !== glyphId) return g;
        const rebuilt = rebuildGlyphFromContours(
          g,
          nextContours,
          g.customSmooth ?? smooth
        );
        return {
          ...g,
          ...rebuilt,
          enabled: nextContours.some((c) => c.enabled),
        };
      })
    );
    setCompiled(null);
  };

  const handleDeleteGlyphs = (glyphIds: string[]) => {
    const idSet = new Set(glyphIds);
    if (idSet.size === 0) return;

    const remainingEntries = glyphs
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => !idSet.has(item.id));
    if (remainingEntries.length === glyphs.length) return;
    pushUndoSnapshot('delete-glyphs');

    const rebuildMap = (rec: Record<number, number>): Record<number, number> => {
      const next: Record<number, number> = {};
      remainingEntries.forEach(({ idx }, newIdx) => {
        if (rec[idx] !== undefined) next[newIdx] = rec[idx];
      });
      return next;
    };

    verticalOffsetsRef.current = rebuildMap(verticalOffsetsRef.current);
    scalePercentsRef.current = rebuildMap(scalePercentsRef.current);
    leftBearingsRef.current = rebuildMap(leftBearingsRef.current);
    rightBearingsRef.current = rebuildMap(rightBearingsRef.current);

    const remaining = remainingEntries.map(({ item }, newIdx) => ({
      ...item,
      id: `glyph-${newIdx}`,
    }));

    assignedCharsRef.current = remaining.map((g) => g.char);
    setBoxes(remaining.map((g) => g.bbox));
    setGlyphs(remaining);
    setKerningPairs(
      generateAutomaticKerningPairs(remaining, {
        direction,
        targetOpticalGap,
      })
    );

    if (editingGlyphId) {
      if (remaining.length === 0) {
        setEditingGlyphId(null);
      } else if (idSet.has(editingGlyphId)) {
        const prevEditIdx = glyphs.findIndex((g) => g.id === editingGlyphId);
        const clampedIdx = Math.min(Math.max(0, prevEditIdx), remaining.length - 1);
        setEditingGlyphId(remaining[clampedIdx].id);
      } else {
        const newIdx = remainingEntries.findIndex(({ item }) => item.id === editingGlyphId);
        setEditingGlyphId(newIdx >= 0 ? `glyph-${newIdx}` : null);
      }
    }
    setCompiled(null);

    if (remaining.some((g) => !g.manuallyLabeled)) {
      void runSmartAutoRecognition(remaining, processed, direction, { silent: true });
    }
  };

  const handleDeleteGlyph = (glyphId: string) => {
    handleDeleteGlyphs([glyphId]);
  };

  const handleRemoveSmallContours = (glyphId: string) => {
    pushUndoSnapshot(`remove-specks:${glyphId}`);
    setGlyphs((prev) =>
      prev.map((g) => {
        if (g.id !== glyphId || g.contours.length <= 1) return g;
        const maxArea = Math.max(...g.contours.map((c) => c.areaEstimate), 1);
        const nextContours = g.contours.map((c) => ({
          ...c,
          enabled: c.areaEstimate >= maxArea * 0.08,
        }));
        if (nextContours.every((c) => !c.enabled)) {
          const largestIdx = nextContours.reduce(
            (best, c, i, arr) => (c.areaEstimate > arr[best].areaEstimate ? i : best),
            0
          );
          nextContours[largestIdx].enabled = true;
        }
        const rebuilt = rebuildGlyphFromContours(
          g,
          nextContours,
          g.customSmooth ?? smooth
        );
        return { ...g, ...rebuilt };
      })
    );
    setCompiled(null);
  };

  const handleRetraceSingleGlyph = (glyphId: string, customSmooth: VectorSmoothSettings) => {
    if (!processed) return;
    pushUndoSnapshot(`retrace:${glyphId}`);
    const rasterCanvas = canvasFromImageElement(originalUpscaledImgRef.current);
    setGlyphs((prev) =>
      prev.map((g, idx) => {
        if (g.id !== glyphId) return g;
        if (isRasterGlyph(g) && rasterCanvas) {
          const updated = updateRasterGlyphMetrics(
            { ...g, customSmooth },
            customSmooth
          );
          return updated;
        }
        const retraced = vectorizeGlyphFromBinary(
          processed.binary,
          processed.width,
          processed.height,
          g.bbox,
          g.rowBaselineY,
          g.rowCapHeight,
          idx,
          g.char,
          customSmooth,
          originalUpscaledImgRef.current,
          g.verticalOffset,
          g.scalePercent
        );
        const preservedLsb = g.leftSideBearing;
        const preservedRsb = g.rightSideBearing ?? retraced.rightSideBearing;
        const withBearings: ExtractedGlyph = {
          ...retraced,
          glyphMode: 'vector',
          id: g.id,
          enabled: g.enabled,
          leftSideBearing: preservedLsb,
          rightSideBearing: preservedRsb,
          customSmooth,
        };
        const rebuilt = rebuildFontPathD(withBearings, customSmooth);
        return {
          ...withBearings,
          fontPathD: rebuilt.fontPathD,
          advanceWidth: rebuilt.advanceWidth,
          rightSideBearing: rebuilt.resolvedRightSideBearing,
        };
      })
    );
    setCompiled(null);
  };

  const handleSplitGlyph = (
    glyphId: string,
    splitRatio?: number,
    splitAxis: SplitAxis = 'vertical',
    splitSide?: SplitDirection
  ) => {
    if (!processed) return;
    const idx = glyphs.findIndex((g) => g.id === glyphId);
    if (idx < 0) return;
    pushUndoSnapshot('split-glyph');
    const target = glyphs[idx];

    let effectiveAxis: SplitAxis = splitAxis;
    let effectiveRatio = splitRatio;
    if (splitSide && effectiveRatio === undefined) {
      const resolved = findDirectionalSplit(target.bbox, processed.binary, processed.width, splitSide);
      effectiveAxis = resolved.axis;
      effectiveRatio = resolved.ratio;
    }

    const splitPair = forceSplitBox(
      target.bbox,
      processed.binary,
      processed.width,
      effectiveRatio,
      effectiveAxis
    );
    if (!splitPair) return;

    // Order halves in reading order (vertical cut: right first in RTL; horizontal cut: top first)
    const orderedHalves =
      effectiveAxis === 'horizontal'
        ? [splitPair[0], splitPair[1]]
        : direction === 'rtl'
          ? [splitPair[1], splitPair[0]]
          : [splitPair[0], splitPair[1]];
    const fallbackPool = direction === 'rtl' ? DEFAULT_HEBREW_FALLBACK : DEFAULT_LATIN_FALLBACK;
    const secondChar = fallbackPool[(idx + 1) % fallbackPool.length] || '?';

    // Shift assigned chars & bearing refs to stay aligned with inserted glyph
    const nextChars = [...assignedCharsRef.current];
    nextChars.splice(idx, 1, target.char, secondChar);
    assignedCharsRef.current = nextChars;

    const shiftForSplit = (rec: Record<number, number>, keepFirst?: number): Record<number, number> => {
      const next: Record<number, number> = {};
      for (const [keyStr, val] of Object.entries(rec)) {
        const k = Number(keyStr);
        if (k < idx) next[k] = val;
        else if (k > idx) next[k + 1] = val;
      }
      if (keepFirst !== undefined) next[idx] = keepFirst;
      return next;
    };
    verticalOffsetsRef.current = shiftForSplit(verticalOffsetsRef.current, target.verticalOffset);
    scalePercentsRef.current = shiftForSplit(scalePercentsRef.current, target.scalePercent);
    leftBearingsRef.current = shiftForSplit(leftBearingsRef.current, target.leftSideBearing);
    rightBearingsRef.current = shiftForSplit(rightBearingsRef.current, target.rightSideBearing);

    const rasterCanvas =
      (fontMode === 'raster' || isRasterGlyph(target))
        ? canvasFromImageElement(originalUpscaledImgRef.current)
        : null;

    const firstGlyph = rasterCanvas
      ? buildRasterGlyphFromBox({
          sourceCanvas: rasterCanvas,
          bbox: orderedHalves[0],
          rowBaselineY: target.rowBaselineY,
          rowCapHeight: target.rowCapHeight,
          index: idx,
          char: target.char,
          settings: target.customSmooth ?? smooth,
          removeBg: rasterRemoveBg,
          bgTolerance: rasterBgTolerance,
          verticalOffset: target.verticalOffset,
          scalePercent: target.scalePercent,
          leftSideBearing: target.leftSideBearing,
          rightSideBearing: target.rightSideBearing,
        })
      : {
          ...vectorizeGlyphFromBinary(
            processed.binary,
            processed.width,
            processed.height,
            orderedHalves[0],
            target.rowBaselineY,
            target.rowCapHeight,
            idx,
            target.char,
            target.customSmooth ?? smooth,
            originalUpscaledImgRef.current,
            target.verticalOffset,
            target.scalePercent
          ),
          glyphMode: 'vector' as const,
        };

    const secondGlyph = rasterCanvas
      ? buildRasterGlyphFromBox({
          sourceCanvas: rasterCanvas,
          bbox: orderedHalves[1],
          rowBaselineY: target.rowBaselineY,
          rowCapHeight: target.rowCapHeight,
          index: idx + 1,
          char: secondChar,
          settings: smooth,
          removeBg: rasterRemoveBg,
          bgTolerance: rasterBgTolerance,
        })
      : {
          ...vectorizeGlyphFromBinary(
            processed.binary,
            processed.width,
            processed.height,
            orderedHalves[1],
            target.rowBaselineY,
            target.rowCapHeight,
            idx + 1,
            secondChar,
            smooth,
            originalUpscaledImgRef.current,
            0,
            100
          ),
          glyphMode: 'vector' as const,
        };

    const updatedList = [...glyphs];
    updatedList.splice(
      idx,
      1,
      { ...firstGlyph, manuallyLabeled: false },
      { ...secondGlyph, manuallyLabeled: false }
    );
    const reindexed = updatedList.map((item, i) => ({
      ...item,
      id: `glyph-${i}`,
    }));

    assignedCharsRef.current = reindexed.map((g) => g.char);
    setBoxes(reindexed.map((g) => g.bbox));
    setGlyphs(reindexed);
    setKerningPairs(
      generateAutomaticKerningPairs(reindexed, {
        direction,
        targetOpticalGap,
      })
    );
    if (editingGlyphId === glyphId) {
      setEditingGlyphId(`glyph-${idx}`);
    }
    setCompiled(null);

    void runSmartAutoRecognition(reindexed, processed, direction, {
      targetIds: new Set([`glyph-${idx}`, `glyph-${idx + 1}`]),
      silent: true,
    });
  };

  const handleMergeGlyphs = (glyphIds: string[]) => {
    if (!processed) return;
    const idSet = new Set(glyphIds);
    const matchedEntries = glyphs
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => idSet.has(item.id));
    if (matchedEntries.length < 2) return;
    pushUndoSnapshot('merge-glyphs');

    const firstEntry = matchedEntries[0];
    const insertIdx = firstEntry.idx;
    const targets = matchedEntries.map((e) => e.item);
    const primary = targets.find((t) => t.enabled) ?? targets[0];
    const tallest = targets.reduce(
      (best, cur) => (cur.bbox.height > best.bbox.height ? cur : best),
      targets[0]
    );

    const mergedBox = targets
      .slice(1)
      .reduce((acc, cur) => mergeTwoBoxes(acc, cur.bbox), targets[0].bbox);
    const avgBaseline = tallest.rowBaselineY;
    const avgCapH = tallest.rowCapHeight;

    // Mask binary pixels to the union of selected fragment boxes so neighboring non-selected letters cannot bleed into corners
    const maskedBinary = new Uint8Array(processed.binary.length);
    for (const t of targets) {
      const xStart = Math.max(0, t.bbox.x);
      const yStart = Math.max(0, t.bbox.y);
      const xEnd = Math.min(processed.width, t.bbox.x + t.bbox.width);
      const yEnd = Math.min(processed.height, t.bbox.y + t.bbox.height);
      for (let y = yStart; y < yEnd; y++) {
        const row = y * processed.width;
        for (let x = xStart; x < xEnd; x++) {
          maskedBinary[row + x] = processed.binary[row + x];
        }
      }
    }

    const rawRasterCanvas =
      fontMode === 'raster' || targets.some((t) => isRasterGlyph(t))
        ? canvasFromImageElement(originalUpscaledImgRef.current)
        : null;

    let maskedRasterCanvas: HTMLCanvasElement | null = null;
    if (rawRasterCanvas) {
      const mCanvas = document.createElement('canvas');
      mCanvas.width = rawRasterCanvas.width;
      mCanvas.height = rawRasterCanvas.height;
      const mCtx = mCanvas.getContext('2d', { willReadFrequently: true });
      if (mCtx) {
        mCtx.clearRect(0, 0, mCanvas.width, mCanvas.height);
        for (const t of targets) {
          const sx = Math.max(0, t.bbox.x);
          const sy = Math.max(0, t.bbox.y);
          const sw = Math.min(rawRasterCanvas.width - sx, t.bbox.width);
          const sh = Math.min(rawRasterCanvas.height - sy, t.bbox.height);
          if (sw > 0 && sh > 0) {
            mCtx.drawImage(rawRasterCanvas, sx, sy, sw, sh, sx, sy, sw, sh);
          }
        }
        maskedRasterCanvas = mCanvas;
      } else {
        maskedRasterCanvas = rawRasterCanvas;
      }
    }

    const mergedGlyph = maskedRasterCanvas
      ? buildRasterGlyphFromBox({
          sourceCanvas: maskedRasterCanvas,
          bbox: mergedBox,
          rowBaselineY: avgBaseline,
          rowCapHeight: avgCapH,
          index: insertIdx,
          char: primary.char,
          settings: primary.customSmooth ?? smooth,
          removeBg: rasterRemoveBg,
          bgTolerance: rasterBgTolerance,
          verticalOffset: primary.verticalOffset,
          scalePercent: primary.scalePercent,
          leftSideBearing: primary.leftSideBearing,
          rightSideBearing: primary.rightSideBearing,
        })
      : {
          ...vectorizeGlyphFromBinary(
            maskedBinary,
            processed.width,
            processed.height,
            mergedBox,
            avgBaseline,
            avgCapH,
            insertIdx,
            primary.char,
            primary.customSmooth ?? smooth,
            originalUpscaledImgRef.current,
            primary.verticalOffset,
            primary.scalePercent
          ),
          glyphMode: 'vector' as const,
        };

    const nextEntries: Array<{ item: ExtractedGlyph; origIdx: number }> = [];
    glyphs.forEach((item, idx) => {
      if (idx === insertIdx) {
        nextEntries.push({
          item: { ...mergedGlyph, enabled: true, manuallyLabeled: false },
          origIdx: insertIdx,
        });
      } else if (!idSet.has(item.id)) {
        nextEntries.push({ item, origIdx: idx });
      }
    });

    const rebuildMap = (
      rec: Record<number, number>,
      mergedVal?: number
    ): Record<number, number> => {
      const nextMap: Record<number, number> = {};
      nextEntries.forEach(({ origIdx }, newIdx) => {
        if (origIdx === insertIdx) {
          if (mergedVal !== undefined) nextMap[newIdx] = mergedVal;
        } else if (rec[origIdx] !== undefined) {
          nextMap[newIdx] = rec[origIdx];
        }
      });
      return nextMap;
    };

    verticalOffsetsRef.current = rebuildMap(verticalOffsetsRef.current, primary.verticalOffset);
    scalePercentsRef.current = rebuildMap(scalePercentsRef.current, primary.scalePercent);
    leftBearingsRef.current = rebuildMap(leftBearingsRef.current, primary.leftSideBearing);
    rightBearingsRef.current = rebuildMap(rightBearingsRef.current, primary.rightSideBearing);

    const newMergedIndex = nextEntries.findIndex((e) => e.origIdx === insertIdx);
    const reindexed = nextEntries.map(({ item }, i) => ({
      ...item,
      id: `glyph-${i}`,
    }));

    assignedCharsRef.current = reindexed.map((g) => g.char);
    setBoxes(reindexed.map((g) => g.bbox));
    setGlyphs(reindexed);
    setKerningPairs(
      generateAutomaticKerningPairs(reindexed, {
        direction,
        targetOpticalGap,
      })
    );
    if (editingGlyphId && idSet.has(editingGlyphId)) {
      setEditingGlyphId(`glyph-${newMergedIndex}`);
    } else if (editingGlyphId) {
      const shiftedEdit = nextEntries.findIndex((e) => e.item.id === editingGlyphId);
      setEditingGlyphId(shiftedEdit >= 0 ? `glyph-${shiftedEdit}` : null);
    }
    setCompiled(null);

    void runSmartAutoRecognition(reindexed, processed, direction, {
      targetIds: new Set([`glyph-${newMergedIndex}`]),
      silent: true,
    });
  };

  const handleMergeWithNext = (glyphId: string) => {
    const idx = glyphs.findIndex((g) => g.id === glyphId);
    if (idx < 0 || idx >= glyphs.length - 1) return;
    handleMergeGlyphs([glyphId, glyphs[idx + 1].id]);
  };

  const handleBulkAssignSequence = (sequence: string) => {
    pushUndoSnapshot('bulk-assign');
    const chars = Array.from(sequence);
    setGlyphs((prev) => {
      const next = prev.map((g, idx) => {
        const ch = chars[idx];
        if (!ch) return g;
        assignedCharsRef.current[idx] = ch;
        const cp = ch.codePointAt(0) ?? g.unicode;
        return {
          ...g,
          char: ch,
          unicode: cp,
          name: `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`,
          manuallyLabeled: true,
        };
      });
      setKerningPairs(
        generateAutomaticKerningPairs(next, {
          direction,
          targetOpticalGap,
        })
      );
      return next;
    });
    setCompiled(null);
  };

  const handleRunAutoKern = useCallback(
    (customGap?: number) => {
      const gap = customGap ?? targetOpticalGap;
      const pairs = generateAutomaticKerningPairs(glyphs, {
        direction,
        targetOpticalGap: gap,
      });
      setKerningPairs(pairs);
      setCompiled(null);
    },
    [glyphs, direction, targetOpticalGap]
  );

  const handleAutoSidebearings = () => {
    pushUndoSnapshot('auto-sidebearings');
    setGlyphs((prev) => {
      const next = prev.map((g, idx) => {
        if (!g.enabled) return g;
        const opt = optimizeOpticalSidebearings(g, smooth.sideBearing);
        leftBearingsRef.current[idx] = opt.leftSideBearing;
        rightBearingsRef.current[idx] = opt.rightSideBearing;
        const updated: ExtractedGlyph = {
          ...g,
          leftSideBearing: opt.leftSideBearing,
          rightSideBearing: opt.rightSideBearing,
        };
        if (isHebrewCombiningMark(g.char)) {
          return { ...updated, advanceWidth: 0, leftSideBearing: 0, rightSideBearing: 0 };
        }
        if (isRasterGlyph(updated)) {
          return updateRasterGlyphMetrics(updated, g.customSmooth ?? smooth);
        }
        const rebuilt = rebuildFontPathD(updated, g.customSmooth ?? smooth);
        return {
          ...updated,
          fontPathD: rebuilt.fontPathD,
          advanceWidth: opt.advanceWidth,
          rightSideBearing: opt.rightSideBearing,
        };
      });
      const smartGap = computeSmartTargetOpticalGap(next, targetOpticalGap);
      setTargetOpticalGap(smartGap);
      setKerningPairs(
        generateAutomaticKerningPairs(next, {
          direction,
          targetOpticalGap: smartGap,
        })
      );
      return next;
    });
    setCompiled(null);
    setProjectNotice(
      tr(
        'בוצע ריווח וקרנינג אופטי אוטומטי אופליין בין כל האותיות.',
        'Applied offline automatic optical spacing and kerning to all glyphs.'
      )
    );
  };

  const handleAutoOptimizeSingleGlyphSpacing = (glyphId: string) => {
    pushUndoSnapshot(`auto-spacing:${glyphId}`);
    setGlyphs((prev) => {
      const next = prev.map((g, idx) => {
        if (g.id !== glyphId) return g;
        const opt = optimizeOpticalSidebearings(g, (g.customSmooth ?? smooth).sideBearing);
        leftBearingsRef.current[idx] = opt.leftSideBearing;
        rightBearingsRef.current[idx] = opt.rightSideBearing;
        const updated: ExtractedGlyph = {
          ...g,
          leftSideBearing: opt.leftSideBearing,
          rightSideBearing: opt.rightSideBearing,
        };
        if (isRasterGlyph(updated)) {
          return updateRasterGlyphMetrics(updated, g.customSmooth ?? smooth);
        }
        const rebuilt = rebuildFontPathD(updated, g.customSmooth ?? smooth);
        return {
          ...updated,
          fontPathD: rebuilt.fontPathD,
          advanceWidth: opt.advanceWidth,
          rightSideBearing: opt.rightSideBearing,
        };
      });
      setKerningPairs(
        generateAutomaticKerningPairs(next, {
          direction,
          targetOpticalGap,
        })
      );
      return next;
    });
    setCompiled(null);
  };

  const handleDuplicateAsAlternate = useCallback(
    (sourceGlyphId: string, customName: string): string | null => {
      const source = glyphsRef.current.find((g) => g.id === sourceGlyphId);
      if (!source) return null;
      pushUndoSnapshot('duplicate-alternate');
      const newId = `alt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const clone: ExtractedGlyph = {
        ...source,
        id: newId,
        name: customName.trim() || `${source.name}.swash`,
        isAlternate: true,
        alternateLabel: source.char ? `${source.char} alt` : 'Alternate',
        manuallyLabeled: true,
        enabled: true,
        contours: source.contours.map((c, idx) => ({ ...c, id: `${newId}-c-${idx}` })),
      };
      setGlyphs((prev) => [...prev, clone]);
      setCompiled(null);
      return newId;
    },
    [pushUndoSnapshot]
  );

  const compileCurrentFont = useCallback(async () => {
    if (glyphs.length === 0) return;
    setIsCompiling(true);
    setCompileError(null);
    try {
      const result = await requestCompileFont(metadata, glyphs, kerningPairs, gsubRules);
      previewCounterRef.current += 1;
      const slotName = `GlyphCraftPreview_${previewCounterRef.current}`;
      await loadCompiledFontIntoDocument(result, slotName);
      setCompiled(result);
      setLiveFontFamily(slotName);
    } catch (err) {
      setCompileError(
        err instanceof Error ? err.message : tr('שגיאה בקומפילציית הפונט', 'Font compilation failed')
      );
    } finally {
      setIsCompiling(false);
    }
  }, [glyphs, metadata, kerningPairs, gsubRules]);

  useEffect(() => {
    if (
      (activeTab === 'kerning' ||
        activeTab === 'alternates' ||
        activeTab === 'preview' ||
        activeTab === 'export') &&
      glyphs.length > 0 &&
      !compiled &&
      !isCompiling
    ) {
      compileCurrentFont();
    }
  }, [activeTab, glyphs.length, compiled, isCompiling, compileCurrentFont]);

  const refreshMcpStatus = useCallback(async () => {
    const bridge = window.glyphCraftDesktop;
    if (bridge?.isDesktop && typeof bridge.getMcpStatus === 'function') {
      try {
        const st = await bridge.getMcpStatus();
        setMcpStatus(st);
        return;
      } catch {
        // Fallback to HTTP endpoint
      }
    }
    try {
      const res = await fetch('/api/mcp/status');
      if (res.ok) {
        const st = (await res.json()) as McpServerStatusSnapshot;
        setMcpStatus(st);
      }
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    mcpActionHandlerRef.current = (action: McpUiAction) => {
      switch (action.type) {
        case 'update_glyph':
          handleUpdateGlyph(action.glyphId, action.patch);
          break;
        case 'batch_update_glyphs':
          for (const u of action.updates) {
            handleUpdateGlyph(u.glyphId, u.patch);
          }
          break;
        case 'update_contours':
          if (action.retraceSmooth) {
            const target = glyphsRef.current.find((g) => g.id === action.glyphId);
            const base = target?.customSmooth ?? smooth;
            handleRetraceSingleGlyph(action.glyphId, { ...base, ...action.retraceSmooth });
          } else {
            handleUpdateGlyphContours(action.glyphId, action.contours);
          }
          break;
        case 'merge_glyphs':
          handleMergeGlyphs(action.glyphIds);
          break;
        case 'split_glyph':
          handleSplitGlyph(action.glyphId, action.splitRatio, action.splitAxis, action.splitSide);
          break;
        case 'delete_glyphs':
          handleDeleteGlyphs(action.glyphIds);
          break;
        case 'update_kerning_pairs': {
          const map = new Map(
            action.pairs.map((p) => [`${p.leftChar}::${p.rightChar}`, p.value])
          );
          setKerningPairs((prev) =>
            prev.map((p) => {
              const k = `${p.leftChar}::${p.rightChar}`;
              if (!map.has(k)) return p;
              const val = map.get(k)!;
              return { ...p, value: val, kernedGap: p.rawGap + val };
            })
          );
          setCompiled(null);
          break;
        }
        case 'run_auto_kern':
          if (typeof action.targetOpticalGap === 'number') {
            setTargetOpticalGap(action.targetOpticalGap);
            handleRunAutoKern(action.targetOpticalGap);
          } else {
            handleRunAutoKern();
          }
          break;
        case 'optimize_sidebearings':
          if (action.glyphId) {
            handleAutoOptimizeSingleGlyphSpacing(action.glyphId);
          } else {
            handleAutoSidebearings();
          }
          break;
        case 'update_project_settings': {
          const p = action.patch;
          if (p.projectName !== undefined) setCurrentProjectName(p.projectName);
          if (p.direction !== undefined) setDirection(p.direction);
          if (p.singleGlyphMode !== undefined) setSingleGlyphMode(p.singleGlyphMode);
          if (p.fontMode !== undefined) setFontMode(p.fontMode);
          if (p.rasterRemoveBg !== undefined) setRasterRemoveBg(p.rasterRemoveBg);
          if (p.rasterBgTolerance !== undefined) setRasterBgTolerance(p.rasterBgTolerance);
          if (p.targetOpticalGap !== undefined) setTargetOpticalGap(p.targetOpticalGap);
          if (p.metadata) setMetadata((prev) => ({ ...prev, ...p.metadata }));
          if (p.cleanup) setCleanup((prev) => ({ ...prev, ...p.cleanup }));
          if (p.smooth) setSmooth((prev) => ({ ...prev, ...p.smooth }));
          setCompiled(null);
          break;
        }
        case 'navigate_ui':
          if (action.activeTab) setActiveTab(action.activeTab);
          if (action.editingGlyphId !== undefined) setEditingGlyphId(action.editingGlyphId);
          break;
        case 'compile_font':
          void compileCurrentFont();
          break;
        case 'load_project_json':
          try {
            const parsed = parseGlyphCraftProjectJson(action.projectJson);
            void applyLoadedGlyphCraftFile(parsed, action.filePath);
          } catch (err) {
            setProjectError(
              err instanceof Error
                ? err.message
                : tr('שגיאה בטעינת פרויקט מ-MCP', 'Failed to load project from MCP')
            );
          }
          break;
      }
    };
  });

  useEffect(() => {
    void refreshMcpStatus();
    const bridge = window.glyphCraftDesktop;
    const unsubDesktopMcp =
      bridge?.isDesktop && typeof bridge.onMcpStatus === 'function'
        ? bridge.onMcpStatus((st) => setMcpStatus(st))
        : () => undefined;

    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/mcp/events');
      es.addEventListener('status', (evt) => {
        try {
          setMcpStatus(JSON.parse((evt as MessageEvent).data) as McpServerStatusSnapshot);
        } catch {
          // ignore malformed status payload
        }
      });
      es.addEventListener('action', (evt) => {
        try {
          const action = JSON.parse((evt as MessageEvent).data) as McpUiAction;
          mcpActionHandlerRef.current(action);
        } catch {
          // ignore malformed action payload
        }
      });
    } catch {
      // ignore SSE setup errors
    }

    return () => {
      unsubDesktopMcp();
      if (es) es.close();
    };
  }, [refreshMcpStatus]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const payload: Record<string, unknown> = {
        projectName: currentProjectName,
        localFilePath: currentLocalFilePath,
        activeTab,
        editingGlyphId,
        direction,
        singleGlyphMode,
        fontMode,
        rasterRemoveBg,
        rasterBgTolerance,
        targetOpticalGap,
        metadata,
        cleanup,
        smooth,
        glyphs,
        kerningPairs,
        qaScore: compiled?.qaReport?.score ?? null,
        compiledAt: compiled ? new Date().toISOString() : null,
      };
      if (lastSentSourceRef.current !== sourceDataUrl) {
        lastSentSourceRef.current = sourceDataUrl;
        payload.sourceDataUrl = sourceDataUrl;
        payload.untouchedSourceDataUrl = untouchedSourceDataUrl;
      }
      void fetch('/api/mcp/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
    }, 180);
    return () => clearTimeout(timer);
  }, [
    currentProjectName,
    currentLocalFilePath,
    activeTab,
    editingGlyphId,
    direction,
    singleGlyphMode,
    fontMode,
    rasterRemoveBg,
    rasterBgTolerance,
    targetOpticalGap,
    metadata,
    cleanup,
    smooth,
    glyphs,
    kerningPairs,
    compiled,
    sourceDataUrl,
    untouchedSourceDataUrl,
  ]);

  const editingGlyphIndex = useMemo(
    () => (editingGlyphId ? glyphs.findIndex((g) => g.id === editingGlyphId) : -1),
    [glyphs, editingGlyphId]
  );
  const editingGlyph = editingGlyphIndex >= 0 ? glyphs[editingGlyphIndex] : null;

  const navTabs: Array<{ id: StudioTab; step: number; label: string }> = [
    { id: 'upload', step: 1, label: tr('תמונה וניקוי', 'Image & Clean') },
    { id: 'glyphs', step: 2, label: tr('אותיות וצורה', 'Glyphs & Shape') },
    { id: 'kerning', step: 3, label: tr('ריווח וקרנינג', 'Spacing & Kern') },
    { id: 'alternates', step: 4, label: tr('ליגטורות וחלופות', 'Ligatures & Alts') },
    { id: 'preview', step: 5, label: tr('בדיקה חיה', 'Live Test') },
    { id: 'export', step: 6, label: tr('הורדה וייצוא', 'Export') },
  ];

  const hasGlyphs = glyphs.length > 0;
  const fontCoverage = useMemo(
    () => computeFontCoverage(glyphs, direction),
    [glyphs, direction]
  );

  return (
    <div
      className="adobe-studio-shell min-h-screen flex flex-col bg-[#1e1e1e] text-[#e8e8e8]"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        const file = e.dataTransfer.files?.[0];
        if (file && file.name.toLowerCase().endsWith('.glyphcraft')) {
          e.preventDefault();
          void handleLocalProjectBrowserFileSelected(file);
        }
      }}
    >
      <input
        ref={localFileInputRef}
        type="file"
        accept=".glyphcraft,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void handleLocalProjectBrowserFileSelected(f);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={appendImageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            handleAppendImageFile(f);
          }
          e.target.value = '';
        }}
      />
      {/* Adobe Illustrator Top Application Bar */}
      <header className="bg-[#262626] border-b border-[#3f3f3f] px-3 h-11 flex items-center justify-between gap-4 sticky top-0 z-30 select-none">
        <div className="flex items-center gap-3 min-w-0">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('upload');
            }}
            className="flex items-center gap-2 whitespace-nowrap shrink-0"
            title="GlyphCraft Studio"
          >
            <span className="w-6 h-6 rounded-[4px] bg-[#0b2545] border border-[#2680eb] text-[#6cb0ff] font-display font-bold text-[11px] flex items-center justify-center tracking-tight">
              Gc
            </span>
            <span className="font-display text-sm font-semibold tracking-tight text-[#f2f2f2]">
              GlyphCraft
            </span>
          </a>

          <div className="hidden lg:block h-4 w-px bg-[#444]" />

          {/* Workspace Stage Switcher */}
          <nav className="hidden md:flex items-center gap-0.5 text-xs font-medium h-11">
            {navTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              const isDone =
                (tab.id === 'upload' && hasGlyphs && activeTab !== 'upload') ||
                (tab.id === 'export' && Boolean(compiled) && activeTab !== 'export');
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`h-full px-3 border-b-2 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                    isActive
                      ? 'border-[#2680eb] bg-[#1e1e1e] text-[#ffffff] font-semibold'
                      : 'border-transparent text-[#b8b8b8] hover:text-white hover:bg-[#323232]'
                  }`}
                >
                  <span className="tabular-nums text-[10px] text-[#888]">{tab.step}</span>
                  <span>{tab.label}</span>
                  {isDone && <Check className="w-3 h-3 text-emerald-400 shrink-0" />}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* UI Language Switcher */}
          <button
            type="button"
            onClick={toggleLang}
            title={tr('Switch interface to English', 'החלף ממשק לעברית')}
            aria-label={tr('Switch interface to English', 'החלף ממשק לעברית')}
            className="adobe-btn px-2 py-1 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Globe className="w-3.5 h-3.5 text-[#6cb0ff]" />
            <span>{isEn ? 'עברית' : 'EN'}</span>
          </button>

          {/* Global Undo / Redo */}
          <div className="flex items-center bg-[#1e1e1e] border border-[#3f3f3f] rounded-[3px] p-0.5">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleGlobalUndo}
              title={tr('בטל פעולה אחרונה (Ctrl+Z)', 'Undo (Ctrl+Z)')}
              aria-label={tr('בטל פעולה (Ctrl+Z)', 'Undo (Ctrl+Z)')}
              className="px-2 py-1 text-[#d4d4d4] hover:text-white hover:bg-[#383838] rounded-[2px] disabled:opacity-30 transition-colors flex items-center gap-1"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline text-[11px]">{tr('ביטול', 'Undo')}</span>
            </button>
            <div className="h-3.5 w-px bg-[#3f3f3f]" />
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleGlobalRedo}
              title={tr('בצע מחדש (Ctrl+Shift+Z / Ctrl+Y)', 'Redo (Ctrl+Shift+Z / Ctrl+Y)')}
              aria-label={tr('בצע מחדש (Ctrl+Shift+Z)', 'Redo (Ctrl+Shift+Z)')}
              className="px-2 py-1 text-[#d4d4d4] hover:text-white hover:bg-[#383838] rounded-[2px] disabled:opacity-30 transition-colors flex items-center gap-1"
            >
              <Redo2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline text-[11px]">{tr('חזרה', 'Redo')}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={!hasGlyphs || isCompiling}
            onClick={() => {
              setActiveTab('export');
              if (!compiled) {
                compileCurrentFont();
              }
            }}
            className="adobe-btn-primary px-3 py-1 text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {isCompiling ? tr('מקמפל...', 'Compiling...') : tr('ייצוא פונט', 'Export Font')}
            </span>
          </button>
        </div>
      </header>

      {/* Adobe Options / Control Bar */}
      <section className="bg-[#2c2c2c] border-b border-[#3f3f3f] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
          <label className="flex items-center gap-1.5 min-w-0">
            <span className="text-[11px] text-[#a3a3a3] whitespace-nowrap">{tr('פרויקט:', 'Project:')}</span>
            <input
              type="text"
              value={currentProjectName}
              onChange={(e) => setCurrentProjectName(e.target.value)}
              maxLength={120}
              aria-label={tr('שם הפרויקט', 'Project name')}
              className="adobe-input text-xs font-medium px-2 py-0.5 w-40 sm:w-52"
            />
          </label>
          <div className="hidden sm:flex items-center gap-2 text-[11px] text-[#a3a3a3] tabular-nums">
            <span>
              {currentProjectId
                ? tr('שמור בענן', 'Saved in Cloud')
                : currentLocalFileName
                  ? currentLocalFileName
                  : tr('טיוטה מקומית', 'Local Draft')}
            </span>
            {fontMode === 'raster' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#6cb0ff] font-medium">
                  {tr('מצב תמונה מקורית', 'Original Image Mode')}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {projectNotice && !isProjectsModalOpen && (
            <div className="flex items-center gap-1 text-[11px] text-emerald-300 font-medium px-1.5">
              <span>{projectNotice}</span>
              <button
                type="button"
                onClick={() => setProjectNotice(null)}
                className="text-emerald-300/70 hover:text-emerald-200"
                aria-label={tr('סגור הודעה', 'Close notice')}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
          {projectError && !isProjectsModalOpen && (
            <div className="flex items-center gap-1 text-[11px] text-red-300 font-medium px-1.5">
              <span>{projectError}</span>
              <button
                type="button"
                onClick={() => setProjectError(null)}
                className="text-red-300/70 hover:text-red-200"
                aria-label={tr('סגור שגיאה', 'Close error')}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleOpenLocalProjectFile()}
            className="adobe-btn px-2.5 py-1 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap"
            title={tr('פתח פרויקט שמור במחשב (.glyphcraft)', 'Open saved project file (.glyphcraft)')}
          >
            <Upload className="w-3 h-3 text-[#b8b8b8]" />
            <span>{tr('פתיחה', 'Open')}</span>
          </button>

          {hasGlyphs && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => appendImageInputRef.current?.click()}
              className="adobe-btn px-2.5 py-1 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap border-[#2680eb]/60 text-[#89c4ff]"
              title={tr(
                'הוסף תמונה נוספת (למשל ספרות, פיסוק או אותיות חסרות) בלי למחוק את התווים הקיימים',
                'Append an additional image (digits, punctuation, missing letters) without deleting existing glyphs'
              )}
            >
              <ImageIcon className="w-3 h-3 text-[#6cb0ff]" />
              <span>{tr('הוסף תמונה', 'Add Image')}</span>
            </button>
          )}

          <button
            type="button"
            disabled={!hasGlyphs && !sourceDataUrl}
            onClick={() => void handleSaveLocalProjectFile()}
            className="adobe-btn px-2.5 py-1 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap"
            title={tr('שמור את הפרויקט במחשב כקובץ .glyphcraft', 'Save project to computer as .glyphcraft')}
          >
            <Save className="w-3 h-3 text-[#6cb0ff]" />
            <span>{tr('שמירה (.glyphcraft)', 'Save (.glyphcraft)')}</span>
          </button>

          {user ? (
            <button
              type="button"
              disabled={isSavingProject || !hasGlyphs}
              onClick={() => void handleSaveCloudProject()}
              className="adobe-btn-primary px-2.5 py-1 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap"
            >
              <Save className="w-3 h-3" />
              <span>
                {isSavingProject
                  ? tr('שומר...', 'Saving...')
                  : currentProjectId
                    ? tr('שמור שינויים', 'Save Changes')
                    : tr('שמור בענן', 'Save to Cloud')}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!authReady}
              onClick={() => void handleSignInGoogle()}
              className="adobe-btn px-2.5 py-1 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap"
            >
              <LogIn className="w-3 h-3 text-[#b8b8b8]" />
              <span>{tr('התחברות', 'Sign In')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setProjectError(null);
              setProjectNotice(null);
              setIsProjectsModalOpen(true);
            }}
            className="adobe-btn px-2.5 py-1 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap"
          >
            <FolderOpen className="w-3 h-3 text-[#b8b8b8]" />
            <span className="tabular-nums">
              {tr('פרויקטים', 'Projects')}
              {user ? ` (${savedProjects.length})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              void refreshMcpStatus();
              setIsMcpModalOpen(true);
            }}
            className={`px-2.5 py-1 text-[11px] font-medium rounded-[3px] border transition-colors flex items-center gap-1 whitespace-nowrap ${
              mcpStatus?.running !== false
                ? 'border-[#2680eb]/60 bg-[#1473e6]/20 hover:bg-[#1473e6]/30 text-[#89c4ff]'
                : 'border-[#4a4a4a] bg-[#323232] hover:bg-[#404040] text-[#d4d4d4]'
            }`}
            title={tr('חיבור שרת MCP מובנה לעבודה רציפה עם Claude', 'Connect built-in MCP server for Claude')}
          >
            <Plug className="w-3 h-3" />
            <span>MCP</span>
          </button>

          <button
            type="button"
            onClick={() => setIsUpdaterModalOpen(true)}
            className={`px-2.5 py-1 text-[11px] font-medium rounded-[3px] border transition-colors flex items-center gap-1 whitespace-nowrap ${
              desktopUpdater?.status === 'available' || desktopUpdater?.status === 'downloaded'
                ? 'border-emerald-500/60 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300'
                : 'border-[#4a4a4a] bg-[#323232] hover:bg-[#404040] text-[#d4d4d4]'
            }`}
            title={tr('עדכוני תוכנה אוטומטיים מ-GitHub', 'Automatic GitHub software updates')}
          >
            {desktopUpdater?.status === 'available' || desktopUpdater?.status === 'downloaded' ? (
              <Download className="w-3 h-3 text-emerald-400" />
            ) : (
              <RefreshCw
                className={`w-3 h-3 text-[#b8b8b8] ${
                  desktopUpdater?.status === 'checking' || desktopUpdater?.status === 'downloading'
                    ? 'animate-spin'
                    : ''
                }`}
              />
            )}
            <span className="tabular-nums">
              {desktopUpdater?.status === 'downloaded'
                ? tr(`התקן v${desktopUpdater.availableVersion}`, `Install v${desktopUpdater.availableVersion}`)
                : desktopUpdater?.status === 'available'
                  ? tr(`עדכון v${desktopUpdater.availableVersion}`, `Update v${desktopUpdater.availableVersion}`)
                  : `v${desktopUpdater?.currentVersion || '1.10.0'}`}
            </span>
          </button>
        </div>
      </section>

      {/* Mobile Tab Switcher */}
      <div className="md:hidden bg-[#252525] border-b border-[#3f3f3f] px-3 py-1.5 flex items-center gap-1 overflow-x-auto">
        {navTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-2.5 py-1 text-xs font-medium rounded-[3px] whitespace-nowrap shrink-0 ${
              activeTab === tab.id
                ? 'bg-[#1473e6] text-white'
                : 'text-[#b8b8b8] bg-[#323232]'
            }`}
          >
            {tab.step}. {tab.label}
          </button>
        ))}
      </div>

      {/* Adobe Workspace Body: Thin Vertical Tool Rail + Pasteboard */}
      <div className="flex-1 flex min-h-0">
        {/* Classic Vertical Adobe Illustrator Tool Rail */}
        <aside
          aria-label={tr('סרגל כלים', 'Toolbar')}
          className="hidden sm:flex flex-col items-center gap-1 w-11 shrink-0 bg-[#262626] border-e border-[#3f3f3f] py-2 select-none"
        >
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            title={tr('תמונה, ניקוי, חיתוך ומחק', 'Image, Cleanup, Crop & Eraser')}
            className={`w-8 h-8 rounded-[3px] flex items-center justify-center transition-colors ${
              activeTab === 'upload'
                ? 'bg-[#1473e6] text-white'
                : 'text-[#c4c4c4] hover:bg-[#383838] hover:text-white'
            }`}
          >
            <ImageIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('glyphs')}
            title={tr('בחירת אותיות וצורות (V)', 'Select Glyphs & Shapes (V)')}
            className={`w-8 h-8 rounded-[3px] flex items-center justify-center transition-colors ${
              activeTab === 'glyphs'
                ? 'bg-[#1473e6] text-white'
                : 'text-[#c4c4c4] hover:bg-[#383838] hover:text-white'
            }`}
          >
            <MousePointer2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!hasGlyphs}
            onClick={() => {
              if (glyphs[0]) setEditingGlyphId(editingGlyphId ?? glyphs[0].id);
            }}
            title={tr('עורך וקטור ונקודות עיגון (עט/צורה)', 'Vector & Anchor Point Editor')}
            className="w-8 h-8 rounded-[3px] flex items-center justify-center text-[#c4c4c4] hover:bg-[#383838] hover:text-white disabled:opacity-30 transition-colors"
          >
            <PenTool className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('kerning')}
            title={tr('ריווח צדדים וקרנינג אופטי', 'Sidebearings & Optical Kerning')}
            className={`w-8 h-8 rounded-[3px] flex items-center justify-center transition-colors ${
              activeTab === 'kerning'
                ? 'bg-[#1473e6] text-white'
                : 'text-[#c4c4c4] hover:bg-[#383838] hover:text-white'
            }`}
          >
            <AlignHorizontalSpaceAround className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('alternates')}
            title={tr('ליגטורות, חלופות וסיומות מעוטרות (OpenType)', 'OpenType Ligatures & Swashes')}
            className={`w-8 h-8 rounded-[3px] flex items-center justify-center transition-colors ${
              activeTab === 'alternates'
                ? 'bg-[#1473e6] text-white'
                : 'text-[#c4c4c4] hover:bg-[#383838] hover:text-white'
            }`}
          >
            <Wand2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('preview')}
            title={tr('בדיקה חיה של הפונט', 'Live Font Preview')}
            className={`w-8 h-8 rounded-[3px] flex items-center justify-center transition-colors ${
              activeTab === 'preview'
                ? 'bg-[#1473e6] text-white'
                : 'text-[#c4c4c4] hover:bg-[#383838] hover:text-white'
            }`}
          >
            <Type className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('export')}
            title={tr('שכבות, מטא-דאטה וייצוא', 'Metadata & Export')}
            className={`w-8 h-8 rounded-[3px] flex items-center justify-center transition-colors ${
              activeTab === 'export'
                ? 'bg-[#1473e6] text-white'
                : 'text-[#c4c4c4] hover:bg-[#383838] hover:text-white'
            }`}
          >
            <Layers className="w-4 h-4" />
          </button>

          <div className="w-6 h-px bg-[#444] my-1.5" />

          <button
            type="button"
            disabled={!hasGlyphs || isRecognizingAi}
            onClick={() => void handleRunAiRecognize()}
            title={tr('זיהוי אוטומטי חכם של כל התווים', 'Auto-recognize all characters')}
            className="w-8 h-8 rounded-[3px] flex items-center justify-center text-[#89c4ff] hover:bg-[#383838] disabled:opacity-30 transition-colors"
          >
            <Sparkles className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!hasGlyphs}
            onClick={() => setActiveTab('preview')}
            title={tr('תצוגה מקדימה', 'Preview')}
            className="w-8 h-8 rounded-[3px] flex items-center justify-center text-[#c4c4c4] hover:bg-[#383838] hover:text-white disabled:opacity-30 transition-colors"
          >
            <Eye className="w-4 h-4" />
          </button>

          <div className="w-6 h-px bg-[#444] my-1.5" />

          <button
            type="button"
            disabled={undoStack.length === 0}
            onClick={handleGlobalUndo}
            title={tr('בטל פעולה (Ctrl+Z)', 'Undo (Ctrl+Z)')}
            className="w-8 h-8 rounded-[3px] flex items-center justify-center text-[#c4c4c4] hover:bg-[#383838] hover:text-white disabled:opacity-30 transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={redoStack.length === 0}
            onClick={handleGlobalRedo}
            title={tr('בצע מחדש (Ctrl+Shift+Z)', 'Redo (Ctrl+Shift+Z)')}
            className="w-8 h-8 rounded-[3px] flex items-center justify-center text-[#c4c4c4] hover:bg-[#383838] hover:text-white disabled:opacity-30 transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </aside>

        {/* Main Adobe Pasteboard */}
        <main className="adobe-pasteboard flex-1 min-w-0 w-full px-3 sm:px-5 py-4 space-y-3 overflow-y-auto">
          {processError && (
            <div className="bg-red-50 border border-red-200 rounded-[4px] px-4 py-2.5 text-sm text-red-800 flex items-center justify-between gap-3">
              <span>{processError}</span>
              <button
                type="button"
                onClick={() => setProcessError(null)}
                className="text-red-700 hover:text-red-900"
                aria-label={tr('סגור שגיאה', 'Close error')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

        {activeTab === 'upload' && (
          <StageUploadAndClean
            sourceDataUrl={sourceDataUrl}
            processed={processed}
            boxes={boxes}
            glyphs={glyphs}
            cleanup={cleanup}
            smooth={smooth}
            fontMode={fontMode}
            rasterRemoveBg={rasterRemoveBg}
            rasterBgTolerance={rasterBgTolerance}
            singleGlyphMode={singleGlyphMode}
            direction={direction}
            isProcessing={isProcessing}
            isRecognizingAi={isRecognizingAi}
            aiMessage={aiMessage}
            canUndoErase={sourceEraseHistory.length > 0}
            canResetErase={Boolean(
              untouchedSourceDataUrl && sourceDataUrl && untouchedSourceDataUrl !== sourceDataUrl
            )}
            onUploadFile={handleUploadFile}
            onLoadSample={handleLoadSample}
            onChangeCleanup={setCleanup}
            onChangeSmooth={setSmooth}
            onChangeFontMode={setFontMode}
            onChangeRasterRemoveBg={setRasterRemoveBg}
            onChangeRasterBgTolerance={setRasterBgTolerance}
            onChangeSingleGlyphMode={setSingleGlyphMode}
            onChangeDirection={(d) => {
              setDirection(d);
              setMetadata((m) => ({ ...m, direction: d }));
            }}
            onRunAiRecognize={handleRunAiRecognize}
            onGoToGlyphEditor={() => setActiveTab('glyphs')}
            onSelectGlyph={(id) => setEditingGlyphId(id)}
            onSplitGlyph={handleSplitGlyph}
            onMergeGlyphs={handleMergeGlyphs}
            onDeleteGlyphs={handleDeleteGlyphs}
            onApplyErasedSourceImage={handleApplyErasedSourceImage}
            onUndoErasedSourceImage={handleUndoErasedSourceImage}
            onResetErasedSourceImage={handleResetErasedSourceImage}
          />
        )}

        {activeTab === 'glyphs' && (
          <StageGlyphGrid
            glyphs={glyphs}
            smoothSettings={smooth}
            direction={direction}
            coverage={fontCoverage}
            isRecognizingAi={isRecognizingAi}
            onUpdateGlyph={handleUpdateGlyph}
            onChangeSmooth={setSmooth}
            onBulkAssignSequence={handleBulkAssignSequence}
            onRunAiRecognize={handleRunAiRecognize}
            onAutoSpaceAll={handleAutoSidebearings}
            onAppendImage={() => appendImageInputRef.current?.click()}
            onGoToUpload={() => setActiveTab('upload')}
            onGoToKerning={() => setActiveTab('kerning')}
            onGoToPreview={() => setActiveTab('preview')}
            onOpenContourEditor={(id) => setEditingGlyphId(id)}
            onSplitGlyph={handleSplitGlyph}
            onMergeWithNext={handleMergeWithNext}
            onDeleteGlyph={handleDeleteGlyph}
            guides={guides}
            onChangeGuides={setGuides}
            onShiftAllGlyphsBaseline={handleShiftAllGlyphsBaseline}
          />
        )}

        {activeTab === 'kerning' && (
          <StageKerningAndCompare
            glyphs={glyphs}
            kerningPairs={kerningPairs}
            targetOpticalGap={targetOpticalGap}
            direction={direction}
            sourceDataUrl={sourceDataUrl}
            compiled={compiled}
            liveFontFamily={liveFontFamily}
            isCompiling={isCompiling}
            onChangeTargetGap={(gap) => {
              setTargetOpticalGap(gap);
              handleRunAutoKern(gap);
            }}
            onAutoKern={() => handleRunAutoKern()}
            onAutoSidebearings={handleAutoSidebearings}
            onUpdateKernPair={(id, value) => {
              setKerningPairs((prev) =>
                prev.map((p) =>
                  p.id === id ? { ...p, value, kernedGap: p.rawGap + value } : p
                )
              );
              setCompiled(null);
            }}
            onResetKernPairs={() => {
              setKerningPairs((prev) =>
                prev.map((p) => ({
                  ...p,
                  value: p.autoValue,
                  kernedGap: p.rawGap + p.autoValue,
                }))
              );
              setCompiled(null);
            }}
            onRecompile={compileCurrentFont}
            onSelectGlyph={(id) => setEditingGlyphId(id)}
            onGoToUpload={() => setActiveTab('upload')}
            onGoToPreview={() => setActiveTab('preview')}
          />
        )}

        {activeTab === 'alternates' && (
          <StageAlternatesAndLigatures
            glyphs={glyphs}
            gsubRules={gsubRules}
            compiled={compiled}
            liveFontFamily={liveFontFamily}
            isCompiling={isCompiling}
            direction={direction}
            onChangeGsubRules={(next) => {
              pushUndoSnapshot('gsub-rules');
              setGsubRules(next);
              setCompiled(null);
            }}
            onUpdateGlyph={handleUpdateGlyph}
            onDuplicateAsAlternate={handleDuplicateAsAlternate}
            onDeleteGlyph={handleDeleteGlyph}
            onOpenContourEditor={(id) => setEditingGlyphId(id)}
            onUploadAlternateImage={() => {
              appendAsAlternatesRef.current = true;
              appendImageInputRef.current?.click();
            }}
            onRecompile={compileCurrentFont}
            onGoToUpload={() => setActiveTab('upload')}
            onGoToPreview={() => setActiveTab('preview')}
          />
        )}

        {activeTab === 'preview' && (
          <StageLiveTester
            compiled={compiled}
            liveFontFamily={liveFontFamily}
            glyphs={glyphs}
            gsubRules={gsubRules}
            isCompiling={isCompiling}
            compileError={compileError}
            direction={direction}
            onRecompile={compileCurrentFont}
            onGoToUpload={() => setActiveTab('upload')}
            onGoToExport={() => setActiveTab('export')}
          />
        )}

        {activeTab === 'export' && (
          <StageExportFormats
            metadata={metadata}
            compiled={compiled}
            glyphs={glyphs}
            coverage={fontCoverage}
            isCompiling={isCompiling}
            compileError={compileError}
            onChangeMetadata={(next) => {
              setMetadata(next);
              setCompiled(null);
            }}
            onCompile={compileCurrentFont}
            onGoToUpload={() => setActiveTab('upload')}
            onAppendImage={() => appendImageInputRef.current?.click()}
            onGoToGlyphs={() => setActiveTab('glyphs')}
          />
        )}
        </main>
      </div>

      {/* Adobe Illustrator Compact Status Bar */}
      <footer className="bg-[#262626] border-t border-[#3f3f3f] px-3 h-7 flex items-center justify-between gap-4 text-[11px] text-[#a3a3a3] tabular-nums select-none shrink-0">
        <div className="flex items-center gap-3 min-w-0 truncate">
          <span>
            {hasGlyphs
              ? tr(
                  `${glyphs.filter((g) => g.enabled).length} / ${glyphs.length} תווים פעילים`,
                  `${glyphs.filter((g) => g.enabled).length} / ${glyphs.length} active glyphs`
                )
              : tr('לא נטענה תמונה', 'No image loaded')}
          </span>
          {hasGlyphs && fontCoverage.missingCore.length > 0 && (
            <>
              <span className="text-[#525252]">|</span>
              <button
                type="button"
                onClick={() => setActiveTab('glyphs')}
                className="text-amber-400 hover:underline font-medium"
                title={tr(
                  `חסרות: ${fontCoverage.missingCore.join(', ')}`,
                  `Missing: ${fontCoverage.missingCore.join(', ')}`
                )}
              >
                {tr(
                  `חסרות ${fontCoverage.missingCore.length} אותיות`,
                  `${fontCoverage.missingCore.length} missing letters`
                )}
              </button>
            </>
          )}
          <span className="text-[#525252]">|</span>
          <span>
            {fontMode === 'raster'
              ? tr('תמונה מקורית', 'Original Image')
              : tr('וקטור (OTF/TTF)', 'Vector (OTF/TTF)')}
          </span>
          <span className="text-[#525252]">|</span>
          <span>
            {direction === 'rtl' ? tr('RTL עברית', 'RTL Hebrew') : tr('LTR אנגלית', 'LTR English')}
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline">
            {tr(
              `Ctrl+Z ביטול (${undoStack.length}) · Ctrl+Shift+Z חזרה (${redoStack.length})`,
              `Ctrl+Z Undo (${undoStack.length}) · Ctrl+Shift+Z Redo (${redoStack.length})`
            )}
          </span>
          <span className="text-[#525252] hidden sm:inline">|</span>
          <span>GlyphCraft v{desktopUpdater?.currentVersion || '1.10.0'}</span>
        </div>
      </footer>

      {/* Interactive Per-Glyph Contour, Split/Merge & Baseline Modal */}
      {editingGlyph && (
        <GlyphContourEditor
          glyph={editingGlyph}
          allGlyphs={glyphs}
          direction={direction}
          globalSmooth={smooth}
          hasPrev={editingGlyphIndex > 0}
          hasNext={editingGlyphIndex < glyphs.length - 1}
          canSplitGlyph={editingGlyph.bbox.width >= 8 || editingGlyph.bbox.height >= 8}
          canMergeNext={editingGlyphIndex >= 0 && editingGlyphIndex < glyphs.length - 1}
          recommendedSplitRatio={
            processed
              ? findBestSplitRatio(editingGlyph.bbox, processed.binary, processed.width, 'vertical')
              : 0.5
          }
          recommendedHorizontalSplitRatio={
            processed
              ? findBestSplitRatio(editingGlyph.bbox, processed.binary, processed.width, 'horizontal')
              : 0.5
          }
          onPrev={() => {
            if (editingGlyphIndex > 0) {
              setEditingGlyphId(glyphs[editingGlyphIndex - 1].id);
            }
          }}
          onNext={() => {
            if (editingGlyphIndex < glyphs.length - 1) {
              setEditingGlyphId(glyphs[editingGlyphIndex + 1].id);
            }
          }}
          onClose={() => setEditingGlyphId(null)}
          onUpdateGlyph={handleUpdateGlyph}
          onToggleContour={handleToggleContour}
          onUpdateContours={handleUpdateGlyphContours}
          onDeleteGlyph={handleDeleteGlyph}
          onRetraceSingleGlyph={handleRetraceSingleGlyph}
          onApplySmoothToAll={(nextSmooth) => {
            setSmooth(nextSmooth);
            setEditingGlyphId(null);
          }}
          onRemoveSmallContours={handleRemoveSmallContours}
          onSplitGlyph={handleSplitGlyph}
          onMergeWithNext={handleMergeWithNext}
          onAutoOptimizeGlyphSpacing={handleAutoOptimizeSingleGlyphSpacing}
          guides={guides}
          onChangeGuides={setGuides}
          onShiftAllGlyphsBaseline={handleShiftAllGlyphsBaseline}
        />
      )}

      <ProjectsModal
        isOpen={isProjectsModalOpen}
        user={user}
        authReady={authReady}
        projects={savedProjects}
        currentProjectId={currentProjectId}
        currentProjectName={currentProjectName}
        currentLocalFileName={currentLocalFileName}
        hasActiveGlyphs={glyphs.length > 0}
        isLoadingList={isLoadingProjects}
        isSaving={isSavingProject}
        loadingProjectId={loadingProjectId}
        errorMessage={projectError}
        noticeMessage={projectNotice}
        onClose={() => setIsProjectsModalOpen(false)}
        onSignIn={handleSignInGoogle}
        onSignOut={handleSignOutGoogle}
        onRefresh={refreshSavedProjects}
        onSaveProject={handleSaveCloudProject}
        onSaveLocalFile={handleSaveLocalProjectFile}
        onOpenLocalFile={handleOpenLocalProjectFile}
        onLoadProject={handleLoadCloudProject}
        onRenameProject={handleRenameCloudProject}
        onDeleteProject={handleDeleteCloudProject}
      />

      <GitHubUpdaterModal
        isOpen={isUpdaterModalOpen}
        desktopState={desktopUpdater}
        onDesktopStateChange={setDesktopUpdater}
        onClose={() => setIsUpdaterModalOpen(false)}
      />

      <McpConnectModal
        isOpen={isMcpModalOpen}
        status={mcpStatus}
        onRefreshStatus={() => void refreshMcpStatus()}
        onUpdateDesktopConfig={
          window.glyphCraftDesktop?.isDesktop &&
          typeof window.glyphCraftDesktop.setMcpConfig === 'function'
            ? async (patch) => {
                const next = await window.glyphCraftDesktop!.setMcpConfig(patch);
                setMcpStatus(next);
              }
            : undefined
        }
        onClose={() => setIsMcpModalOpen(false)}
      />
    </div>
  );
}
