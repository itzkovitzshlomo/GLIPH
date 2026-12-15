import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Check, Download, FolderOpen, LogIn, RefreshCw, Save, Upload, X } from 'lucide-react';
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
  forceSplitBox,
  mergeTwoBoxes,
  renderAnnotatedSpecimen,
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
  generateAutomaticKerningPairs,
  measureOpticalPairGap,
  optimizeOpticalSidebearings,
} from './lib/autoKerning';
import { recognizeGlyphsLocally } from './lib/localGlyphClassifier';
import { generateBlurrySampleSpecimen } from './lib/sampleGenerator';
import { loadCompiledFontIntoDocument, requestCompileFont } from './lib/fontExporter';
import { StageUploadAndClean } from './components/StageUploadAndClean';
import { StageGlyphGrid } from './components/StageGlyphGrid';
import { StageKerningAndCompare } from './components/StageKerningAndCompare';
import { StageLiveTester } from './components/StageLiveTester';
import { StageExportFormats } from './components/StageExportFormats';
import { GlyphContourEditor } from './components/GlyphContourEditor';
import { ProjectsModal } from './components/ProjectsModal';
import { GitHubUpdaterModal } from './components/GitHubUpdaterModal';
import type { DesktopUpdaterState } from './types/desktop';
import type {
  BoundingBox,
  CompileFontResponse,
  ExtractedGlyph,
  FontBuildMode,
  FontMetadata,
  GlyphContour,
  ImageCleanupSettings,
  KerningPair,
  VectorSmoothSettings,
} from './types/font';

type StudioTab = 'upload' | 'glyphs' | 'kerning' | 'preview' | 'export';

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

  const [kerningPairs, setKerningPairs] = useState<KerningPair[]>([]);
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
  const [currentProjectName, setCurrentProjectName] = useState<string>('פרויקט פונט חדש');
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
          setAiMessage(`זוהו והותאמו ${localMap.size} תווים לפי צורת האות.`);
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
            setAiMessage(`זוהו והוקצו ${aiMap.size} תווים באופן אוטומטי.`);
          }
        }
      } catch {
        if (!options?.silent && recognizeSeqRef.current === seq) {
          setAiMessage(`זוהו והוקצו ${localMap.size} תווים אוטומטית לפי צורה.`);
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
        setProcessError(err instanceof Error ? err.message : 'שגיאה בעיבוד התמונה');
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
      setProjectError(err instanceof Error ? err.message : 'שגיאה בטעינת רשימת הפרויקטים');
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
      setProjectError(err instanceof Error ? err.message : 'ההתחברות עם Google נכשלה');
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
      setProjectError(err instanceof Error ? err.message : 'שגיאה בהתנתקות');
    }
  };

  const handleSaveCloudProject = async (nameInput?: string, saveAsNew = false) => {
    if (!auth.currentUser) {
      await handleSignInGoogle();
      if (!auth.currentUser) return;
    }
    if (glyphs.length === 0) {
      setProjectError('יש ליצור או לטעון גליפים לפני שמירת הפרויקט.');
      setIsProjectsModalOpen(true);
      return;
    }
    setIsSavingProject(true);
    setProjectError(null);
    setProjectNotice(null);
    try {
      const resolvedName =
        (nameInput ?? currentProjectName).trim() || metadata.familyName || 'פרויקט פונט';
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
        sourceDataUrl,
      });
      setCurrentProjectId(savedId);
      setCurrentProjectName(resolvedName);
      setProjectNotice('הפרויקט נשמר בהצלחה בענן.');
      await refreshSavedProjects();
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : 'שגיאה בשמירת הפרויקט');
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
      setProjectNotice(`הפרויקט "${loaded.name}" נטען בהצלחה.`);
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
      setProjectError(err instanceof Error ? err.message : 'שגיאה בטעינת הפרויקט');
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
      setProjectNotice(`הפרויקט "${loaded.name}" נפתח בהצלחה.`);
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
      setProjectError('יש להעלות תמונה או ליצור אותיות לפני שמירת קובץ פרויקט.');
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
          sourceDataUrl,
          untouchedSourceDataUrl,
        },
        currentLocalFilePath
      );
      if (res.canceled) return;
      if (res.filePath) setCurrentLocalFilePath(res.filePath);
      setCurrentLocalFileName(res.fileName);
      setProjectNotice(`קובץ הפרויקט "${res.fileName}" נשמר במחשב.`);
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : 'שגיאה בשמירת קובץ הפרויקט למחשב');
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
        setProjectError(err instanceof Error ? err.message : 'שגיאה בפתיחת קובץ הפרויקט');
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
      setProjectError(err instanceof Error ? err.message : 'קובץ הפרויקט שנבחר אינו תקין');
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
            setProjectError(err instanceof Error ? err.message : 'שגיאה בפתיחת קובץ הפרויקט');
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
          setProjectError(err instanceof Error ? err.message : 'שגיאה בפתיחת קובץ הפרויקט');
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
  }, [applyLoadedGlyphCraftFile]);

  const handleRenameCloudProject = async (projectId: string, nextName: string) => {
    setProjectError(null);
    try {
      await renameProjectInCloud(projectId, nextName);
      if (projectId === currentProjectId) {
        setCurrentProjectName(nextName);
      }
      await refreshSavedProjects();
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : 'שגיאה בשינוי שם הפרויקט');
    }
  };

  const handleDeleteCloudProject = async (projectId: string) => {
    setProjectError(null);
    try {
      await deleteProjectFromCloud(projectId);
      if (projectId === currentProjectId) {
        setCurrentProjectId(null);
      }
      setProjectNotice('הפרויקט נמחק.');
      await refreshSavedProjects();
    } catch (err) {
      setProjectError(err instanceof Error ? err.message : 'שגיאה במחיקת הפרויקט');
    }
  };

  useEffect(() => {
    if (!sourceDataUrl) return;
    if (skipNextPipelineRef.current) {
      skipNextPipelineRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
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
        setCurrentProjectName(file.name.replace(/\.[^.]+$/, '') || 'פרויקט פונט חדש');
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
    setAiMessage('נטענה תמונת דוגמה מטושטשת ועם רעש לבחינת ניקוי, עריכת קווי מתאר וקרנינג אוטומטי.');
    setSourceEraseHistory([]);
    setUntouchedSourceDataUrl(sample.dataUrl);
    setSourceDataUrl(sample.dataUrl);
  };

  const handleApplyErasedSourceImage = (nextDataUrl: string) => {
    if (!nextDataUrl || nextDataUrl === sourceDataUrl) return;
    if (sourceDataUrl) {
      setSourceEraseHistory((prev) => [...prev.slice(-19), sourceDataUrl]);
    }
    setSourceDataUrl(nextDataUrl);
    setCompiled(null);
  };

  const handleUndoErasedSourceImage = () => {
    setSourceEraseHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setSourceDataUrl(last);
      setCompiled(null);
      return prev.slice(0, -1);
    });
  };

  const handleResetErasedSourceImage = () => {
    if (!untouchedSourceDataUrl || untouchedSourceDataUrl === sourceDataUrl) return;
    if (sourceDataUrl) {
      setSourceEraseHistory((prev) => [...prev.slice(-19), sourceDataUrl]);
    }
    setSourceDataUrl(untouchedSourceDataUrl);
    setCompiled(null);
  };

  const handleRunAiRecognize = async () => {
    await runSmartAutoRecognition(glyphs, processed, direction, {
      forceAll: true,
      silent: false,
    });
  };

  const handleUpdateGlyph = (id: string, patch: Partial<ExtractedGlyph>) => {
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

  const handleToggleContour = (glyphId: string, contourId: string) => {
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

  const handleSplitGlyph = (glyphId: string, splitRatio?: number) => {
    if (!processed) return;
    const idx = glyphs.findIndex((g) => g.id === glyphId);
    if (idx < 0) return;
    const target = glyphs[idx];

    const splitPair = forceSplitBox(target.bbox, processed.binary, processed.width, splitRatio);
    if (!splitPair) return;

    // Order halves in reading order (RTL: rightmost box is first, leftmost is second)
    const orderedHalves = direction === 'rtl' ? [splitPair[1], splitPair[0]] : [splitPair[0], splitPair[1]];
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

    const rasterCanvas =
      fontMode === 'raster' || targets.some((t) => isRasterGlyph(t))
        ? canvasFromImageElement(originalUpscaledImgRef.current)
        : null;

    const mergedGlyph = rasterCanvas
      ? buildRasterGlyphFromBox({
          sourceCanvas: rasterCanvas,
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

  const handleAutoOptimizeSingleGlyphSpacing = (glyphId: string) => {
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

  const compileCurrentFont = useCallback(async () => {
    if (glyphs.length === 0) return;
    setIsCompiling(true);
    setCompileError(null);
    try {
      const result = await requestCompileFont(metadata, glyphs, kerningPairs);
      previewCounterRef.current += 1;
      const slotName = `GlyphCraftPreview_${previewCounterRef.current}`;
      await loadCompiledFontIntoDocument(result, slotName);
      setCompiled(result);
      setLiveFontFamily(slotName);
    } catch (err) {
      setCompileError(err instanceof Error ? err.message : 'שגיאה בקומפילציית הפונט');
    } finally {
      setIsCompiling(false);
    }
  }, [glyphs, metadata, kerningPairs]);

  useEffect(() => {
    if (
      (activeTab === 'kerning' || activeTab === 'preview' || activeTab === 'export') &&
      glyphs.length > 0 &&
      !compiled &&
      !isCompiling
    ) {
      compileCurrentFont();
    }
  }, [activeTab, glyphs.length, compiled, isCompiling, compileCurrentFont]);

  const editingGlyphIndex = useMemo(
    () => (editingGlyphId ? glyphs.findIndex((g) => g.id === editingGlyphId) : -1),
    [glyphs, editingGlyphId]
  );
  const editingGlyph = editingGlyphIndex >= 0 ? glyphs[editingGlyphIndex] : null;

  const navTabs: Array<{ id: StudioTab; step: number; label: string }> = [
    { id: 'upload', step: 1, label: 'תמונה וניקוי' },
    { id: 'glyphs', step: 2, label: 'אותיות וצורה' },
    { id: 'kerning', step: 3, label: 'ריווח וקרנינג' },
    { id: 'preview', step: 4, label: 'בדיקה חיה' },
    { id: 'export', step: 5, label: 'הורדה וייצוא' },
  ];

  const hasGlyphs = glyphs.length > 0;

  return (
    <div
      className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#09090B]"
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
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-zinc-200 px-6 h-16 flex items-center justify-between gap-8 sticky top-0 z-30">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('upload');
          }}
          className="font-display text-lg font-bold tracking-tight text-zinc-950 whitespace-nowrap shrink-0"
        >
          GlyphCraft
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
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
                className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  isActive
                    ? 'border-[#2563EB] text-zinc-950 font-semibold'
                    : 'border-transparent text-zinc-500 hover:text-zinc-900'
                }`}
              >
                <span className="tabular-nums text-xs text-zinc-400">{tab.step}.</span>
                <span>{tab.label}</span>
                {isDone && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={!hasGlyphs || isCompiling}
            onClick={() => {
              setActiveTab('export');
              if (!compiled) {
                compileCurrentFont();
              }
            }}
            className="px-4 py-2 text-xs font-semibold bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {isCompiling ? 'מקמפל פונט...' : 'ייצוא והורדת פונט'}
          </button>
        </div>
      </header>

      {/* Mobile Tab Switcher */}
      <div className="md:hidden bg-white border-b border-zinc-200 px-4 py-2 flex items-center gap-1.5 overflow-x-auto">
        {navTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
              activeTab === tab.id ? 'bg-zinc-900 text-white' : 'text-zinc-600 bg-zinc-100'
            }`}
          >
            {tab.step}. {tab.label}
          </button>
        ))}
      </div>

      {/* Main Workspace */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* Compact Active Project Bar */}
        <section className="bg-white border border-zinc-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-wrap">
            <label className="flex items-center gap-2 min-w-0">
              <span className="text-xs text-zinc-500 whitespace-nowrap">פרויקט:</span>
              <input
                type="text"
                value={currentProjectName}
                onChange={(e) => setCurrentProjectName(e.target.value)}
                maxLength={120}
                aria-label="שם הפרויקט"
                className="text-sm font-semibold text-zinc-900 bg-zinc-50 border border-zinc-200 rounded-lg px-2.5 py-1 w-44 sm:w-56 focus:outline-none focus:border-[#2563EB]"
              />
            </label>
            <div className="hidden sm:flex items-center gap-2 text-xs text-zinc-500 tabular-nums">
              <span>
                {currentProjectId
                  ? 'שמור בענן'
                  : currentLocalFileName
                    ? `קובץ: ${currentLocalFileName}`
                    : 'טיוטה מקומית'}
              </span>
              {hasGlyphs && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{glyphs.filter((g) => g.enabled).length} תווים פעילים</span>
                </>
              )}
              {fontMode === 'raster' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#1D4ED8] font-medium">מצב תמונה מקורית</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {projectNotice && !isProjectsModalOpen && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium px-2">
                <span>{projectNotice}</span>
                <button
                  type="button"
                  onClick={() => setProjectNotice(null)}
                  className="text-emerald-700/70 hover:text-emerald-900"
                  aria-label="סגור הודעה"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {projectError && !isProjectsModalOpen && (
              <div className="flex items-center gap-1.5 text-xs text-red-700 font-medium px-2">
                <span>{projectError}</span>
                <button
                  type="button"
                  onClick={() => setProjectError(null)}
                  className="text-red-700/70 hover:text-red-900"
                  aria-label="סגור שגיאה"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleOpenLocalProjectFile()}
              className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              title="פתח פרויקט שמור במחשב (.glyphcraft)"
            >
              <Upload className="w-3.5 h-3.5 text-zinc-600" />
              <span>פתח פרויקט</span>
            </button>

            <button
              type="button"
              disabled={!hasGlyphs && !sourceDataUrl}
              onClick={() => void handleSaveLocalProjectFile()}
              className="px-3 py-1.5 text-xs font-semibold border border-zinc-900 bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              title="שמור את הפרויקט במחשב כקובץ .glyphcraft"
            >
              <Download className="w-3.5 h-3.5" />
              <span>שמור (.glyphcraft)</span>
            </button>

            {user ? (
              <button
                type="button"
                disabled={isSavingProject || !hasGlyphs}
                onClick={() => void handleSaveCloudProject()}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {isSavingProject
                    ? 'שומר...'
                    : currentProjectId
                      ? 'שמור שינויים'
                      : 'שמור בענן'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!authReady}
                onClick={() => void handleSignInGoogle()}
                className="px-3.5 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5 text-zinc-600" />
                <span>התחבר לשמירה</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setProjectError(null);
                setProjectNotice(null);
                setIsProjectsModalOpen(true);
              }}
              className="px-3.5 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5 text-zinc-600" />
              <span className="tabular-nums">
                פרויקטים שמורים{user ? ` (${savedProjects.length})` : ''}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIsUpdaterModalOpen(true)}
              className={`px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                desktopUpdater?.status === 'available' || desktopUpdater?.status === 'downloaded'
                  ? 'border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
                  : 'border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800'
              }`}
              title="עדכוני תוכנה אוטומטיים מ-GitHub"
            >
              {desktopUpdater?.status === 'available' || desktopUpdater?.status === 'downloaded' ? (
                <Download className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <RefreshCw
                  className={`w-3.5 h-3.5 text-zinc-600 ${
                    desktopUpdater?.status === 'checking' || desktopUpdater?.status === 'downloading'
                      ? 'animate-spin'
                      : ''
                  }`}
                />
              )}
              <span className="tabular-nums">
                {desktopUpdater?.status === 'downloaded'
                  ? `מוכן להתקנה (v${desktopUpdater.availableVersion})`
                  : desktopUpdater?.status === 'available'
                    ? `עדכון זמין (v${desktopUpdater.availableVersion})`
                    : desktopUpdater?.currentVersion
                      ? `עדכונים v${desktopUpdater.currentVersion}`
                      : 'עדכונים (GitHub)'}
              </span>
            </button>
          </div>
        </section>

        {processError && (
          <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-800 flex items-center justify-between gap-3">
            <span>{processError}</span>
            <button
              type="button"
              onClick={() => setProcessError(null)}
              className="text-red-700 hover:text-red-900"
              aria-label="סגור שגיאה"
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
            isRecognizingAi={isRecognizingAi}
            onUpdateGlyph={handleUpdateGlyph}
            onChangeSmooth={setSmooth}
            onBulkAssignSequence={handleBulkAssignSequence}
            onRunAiRecognize={handleRunAiRecognize}
            onGoToUpload={() => setActiveTab('upload')}
            onGoToKerning={() => setActiveTab('kerning')}
            onGoToPreview={() => setActiveTab('preview')}
            onOpenContourEditor={(id) => setEditingGlyphId(id)}
            onSplitGlyph={handleSplitGlyph}
            onMergeWithNext={handleMergeWithNext}
            onDeleteGlyph={handleDeleteGlyph}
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

        {activeTab === 'preview' && (
          <StageLiveTester
            compiled={compiled}
            liveFontFamily={liveFontFamily}
            glyphs={glyphs}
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
            isCompiling={isCompiling}
            compileError={compileError}
            onChangeMetadata={(next) => {
              setMetadata(next);
              setCompiled(null);
            }}
            onCompile={compileCurrentFont}
            onGoToUpload={() => setActiveTab('upload')}
          />
        )}
      </main>

      {/* Interactive Per-Glyph Contour, Split/Merge & Baseline Modal */}
      {editingGlyph && (
        <GlyphContourEditor
          glyph={editingGlyph}
          allGlyphs={glyphs}
          direction={direction}
          globalSmooth={smooth}
          hasPrev={editingGlyphIndex > 0}
          hasNext={editingGlyphIndex < glyphs.length - 1}
          canSplitGlyph={editingGlyph.bbox.width >= 8}
          canMergeNext={editingGlyphIndex >= 0 && editingGlyphIndex < glyphs.length - 1}
          recommendedSplitRatio={
            processed
              ? findBestSplitRatio(editingGlyph.bbox, processed.binary, processed.width)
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
    </div>
  );
}
