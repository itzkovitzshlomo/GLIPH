import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Check, FolderOpen, LogIn, Save, X } from 'lucide-react';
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
  computeGlyphProfile,
  generateAutomaticKerningPairs,
  measureOpticalPairGap,
  optimizeOpticalSidebearings,
} from './lib/autoKerning';
import { generateBlurrySampleSpecimen } from './lib/sampleGenerator';
import { loadCompiledFontIntoDocument, requestCompileFont } from './lib/fontExporter';
import { StageUploadAndClean } from './components/StageUploadAndClean';
import { StageGlyphGrid } from './components/StageGlyphGrid';
import { StageKerningAndCompare } from './components/StageKerningAndCompare';
import { StageLiveTester } from './components/StageLiveTester';
import { StageExportFormats } from './components/StageExportFormats';
import { GlyphContourEditor } from './components/GlyphContourEditor';
import { ProjectsModal } from './components/ProjectsModal';
import type {
  BoundingBox,
  CompileFontResponse,
  ExtractedGlyph,
  FontMetadata,
  GlyphContour,
  ImageCleanupSettings,
  KerningPair,
  VectorSmoothSettings,
} from './types/font';

type StudioTab = 'upload' | 'glyphs' | 'kerning' | 'preview' | 'export';

const DEFAULT_HEBREW_FALLBACK = 'אבגדהוזחטיכלמנסעפצקרשת';
const DEFAULT_LATIN_FALLBACK = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export default function App() {
  const [activeTab, setActiveTab] = useState<StudioTab>('upload');
  const [sourceDataUrl, setSourceDataUrl] = useState<string | null>(null);
  const [untouchedSourceDataUrl, setUntouchedSourceDataUrl] = useState<string | null>(null);
  const [sourceEraseHistory, setSourceEraseHistory] = useState<string[]>([]);
  const [cleanup, setCleanup] = useState<ImageCleanupSettings>(DEFAULT_CLEANUP);
  const [smooth, setSmooth] = useState<VectorSmoothSettings>(DEFAULT_SMOOTH);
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
  const [isProjectsModalOpen, setIsProjectsModalOpen] = useState(false);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [isSavingProject, setIsSavingProject] = useState(false);
  const [loadingProjectId, setLoadingProjectId] = useState<string | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [projectNotice, setProjectNotice] = useState<string | null>(null);

  const assignedCharsRef = useRef<string[]>([]);
  const verticalOffsetsRef = useRef<Record<number, number>>({});
  const scalePercentsRef = useRef<Record<number, number>>({});
  const leftBearingsRef = useRef<Record<number, number>>({});
  const rightBearingsRef = useRef<Record<number, number>>({});
  const skipNextPipelineRef = useRef(false);
  const previewCounterRef = useRef(0);
  const originalUpscaledImgRef = useRef<HTMLImageElement | null>(null);

  const runPipeline = useCallback(
    async (
      imgUrl: string,
      cleanupCfg: ImageCleanupSettings,
      smoothCfg: VectorSmoothSettings,
      isSingle: boolean,
      dir: 'rtl' | 'ltr',
      kernGap: number
    ) => {
      setIsProcessing(true);
      setProcessError(null);
      try {
        const proc = await preprocessImageForFont(imgUrl, cleanupCfg);
        const origImg = await loadImageElement(proc.originalUpscaledDataUrl).catch(() => null);
        originalUpscaledImgRef.current = origImg;

        const segments = extractGlyphBoundingBoxes(proc.binary, proc.width, proc.height, {
          singleGlyphMode: isSingle,
          direction: dir,
        });

        const fallbackPool = dir === 'rtl' ? DEFAULT_HEBREW_FALLBACK : DEFAULT_LATIN_FALLBACK;

        const vectorized = segments.map((seg, idx) => {
          const assigned =
            assignedCharsRef.current[idx] ||
            fallbackPool[idx % fallbackPool.length] ||
            String.fromCharCode(65 + (idx % 26));
          const savedOffset = verticalOffsetsRef.current[idx] ?? 0;
          const savedScale = scalePercentsRef.current[idx] ?? 100;
          const baseGlyph = vectorizeGlyphFromBinary(
            proc.binary,
            proc.width,
            proc.height,
            seg.bbox,
            seg.rowBaselineY,
            seg.rowCapHeight,
            idx,
            assigned,
            smoothCfg,
            origImg,
            savedOffset,
            savedScale
          );
          const savedLsb = leftBearingsRef.current[idx];
          const savedRsb = rightBearingsRef.current[idx];
          if (savedLsb !== undefined || savedRsb !== undefined) {
            const nextLsb = savedLsb ?? baseGlyph.leftSideBearing;
            const nextRsb = savedRsb ?? baseGlyph.rightSideBearing;
            const updated: ExtractedGlyph = {
              ...baseGlyph,
              leftSideBearing: nextLsb,
              rightSideBearing: nextRsb,
            };
            const rebuilt = rebuildFontPathD(updated, smoothCfg);
            return {
              ...updated,
              fontPathD: rebuilt.fontPathD,
              advanceWidth: rebuilt.advanceWidth,
              rightSideBearing: rebuilt.resolvedRightSideBearing,
            };
          }
          return baseGlyph;
        });

        setProcessed(proc);
        setBoxes(segments.map((s) => s.bbox));
        setGlyphs(vectorized);
        setKerningPairs(
          generateAutomaticKerningPairs(vectorized, {
            direction: dir,
            targetOpticalGap: kernGap,
          })
        );
        setCompiled(null);
      } catch (err) {
        setProcessError(err instanceof Error ? err.message : 'שגיאה בעיבוד התמונה');
      } finally {
        setIsProcessing(false);
      }
    },
    []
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
      skipNextPipelineRef.current = true;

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
      setTargetOpticalGap(loaded.targetOpticalGap);
      setMetadata(loaded.metadata);
      setCleanup(loaded.cleanup);
      setSmooth(loaded.smooth);
      setGlyphs(loaded.glyphs);
      setBoxes(loaded.glyphs.map((g) => g.bbox));
      setKerningPairs(loaded.kerningPairs);
      setCurrentProjectId(loaded.id);
      setCurrentProjectName(loaded.name);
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
      runPipeline(sourceDataUrl, cleanup, smooth, singleGlyphMode, direction, targetOpticalGap);
    }, 110);
    return () => clearTimeout(timer);
    // Intentionally exclude targetOpticalGap so adjusting kern gap doesn't re-binarize the whole image
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceDataUrl, cleanup, smooth, singleGlyphMode, direction, runPipeline]);

  const handleUploadFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : null;
      if (result) {
        assignedCharsRef.current = [];
        verticalOffsetsRef.current = {};
        scalePercentsRef.current = {};
        leftBearingsRef.current = {};
        rightBearingsRef.current = {};
        setCurrentProjectId(null);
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
    if (!processed || boxes.length === 0) return;
    setIsRecognizingAi(true);
    setAiMessage(null);
    try {
      const annotatedUrl = await renderAnnotatedSpecimen(
        processed.cleanedDataUrl,
        processed.width,
        processed.height,
        boxes
      );
      const expectedIds = boxes.map((_, i) => String(i));
      const res = await fetch('/api/recognize-glyphs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: annotatedUrl,
          mimeType: 'image/png',
          expectedIds,
          hintLanguage: direction === 'rtl' ? 'Hebrew (and Latin/digits if present)' : 'English/Latin',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'שגיאה בזיהוי אוטומטי');
      }

      const labelMap = new Map<string, { char: string; confidence: string }>();
      for (const item of data.labels || []) {
        if (item && item.id != null && item.char) {
          labelMap.set(String(item.id), {
            char: String(item.char).trim().slice(0, 2),
            confidence: item.confidence || 'medium',
          });
        }
      }

      setGlyphs((prev) => {
        const nextGlyphs = prev.map((g, idx) => {
          const hit = labelMap.get(String(idx));
          if (!hit || !hit.char || hit.char === '?') return g;
          assignedCharsRef.current[idx] = hit.char;
          const cp = hit.char.codePointAt(0) ?? g.unicode;
          return {
            ...g,
            char: hit.char,
            unicode: cp,
            name: `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`,
            aiConfidence: hit.confidence,
          };
        });
        setKerningPairs(
          generateAutomaticKerningPairs(nextGlyphs, {
            direction,
            targetOpticalGap,
          })
        );
        return nextGlyphs;
      });
      setCompiled(null);
      setAiMessage(`זוהו והוקצו ${labelMap.size} תווים באופן אוטומטי.`);
    } catch (err) {
      setAiMessage(err instanceof Error ? err.message : 'שגיאה בזיהוי התווים');
    } finally {
      setIsRecognizingAi(false);
    }
  };

  const handleUpdateGlyph = (id: string, patch: Partial<ExtractedGlyph>) => {
    let editedGlyph: ExtractedGlyph | null = null;
    setGlyphs((prev) =>
      prev.map((g, idx) => {
        if (g.id !== id) return g;
        const nextGlyph: ExtractedGlyph = { ...g, ...patch };
        if (patch.char !== undefined) {
          assignedCharsRef.current[idx] = patch.char;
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

        if (
          patch.advanceWidth !== undefined &&
          patch.rightSideBearing === undefined &&
          g.fontPathD
        ) {
          const b = measureSvgPathBounds(g.fontPathD);
          if (b.valid) {
            const nextRsb = Math.max(
              -320,
              Math.min(500, Math.round(patch.advanceWidth - b.maxX))
            );
            nextGlyph.rightSideBearing = nextRsb;
            rightBearingsRef.current[idx] = nextRsb;
          }
        }

        if (
          patch.leftSideBearing !== undefined ||
          patch.rightSideBearing !== undefined ||
          patch.verticalOffset !== undefined ||
          patch.scalePercent !== undefined
        ) {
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

  const handleDeleteGlyph = (glyphId: string) => {
    const idx = glyphs.findIndex((g) => g.id === glyphId);
    if (idx < 0) return;

    const nextChars = [...assignedCharsRef.current];
    if (idx < nextChars.length) {
      nextChars.splice(idx, 1);
    }
    assignedCharsRef.current = nextChars;

    const shiftIndexMap = (rec: Record<number, number>): Record<number, number> => {
      const next: Record<number, number> = {};
      for (const [keyStr, val] of Object.entries(rec)) {
        const k = Number(keyStr);
        if (k < idx) next[k] = val;
        else if (k > idx) next[k - 1] = val;
      }
      return next;
    };
    verticalOffsetsRef.current = shiftIndexMap(verticalOffsetsRef.current);
    scalePercentsRef.current = shiftIndexMap(scalePercentsRef.current);
    leftBearingsRef.current = shiftIndexMap(leftBearingsRef.current);
    rightBearingsRef.current = shiftIndexMap(rightBearingsRef.current);

    const remaining = glyphs
      .filter((_, i) => i !== idx)
      .map((item, i) => ({
        ...item,
        id: `glyph-${i}`,
      }));

    setBoxes(remaining.map((g) => g.bbox));
    setGlyphs(remaining);
    setKerningPairs(
      generateAutomaticKerningPairs(remaining, {
        direction,
        targetOpticalGap,
      })
    );

    if (editingGlyphId) {
      const prevEditIdx = glyphs.findIndex((g) => g.id === editingGlyphId);
      if (remaining.length === 0) {
        setEditingGlyphId(null);
      } else if (prevEditIdx === idx) {
        setEditingGlyphId(remaining[Math.min(idx, remaining.length - 1)].id);
      } else if (prevEditIdx > idx) {
        setEditingGlyphId(`glyph-${prevEditIdx - 1}`);
      }
    }
    setCompiled(null);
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
    setGlyphs((prev) =>
      prev.map((g, idx) => {
        if (g.id !== glyphId) return g;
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

    const firstGlyph = vectorizeGlyphFromBinary(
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
    );
    const secondGlyph = vectorizeGlyphFromBinary(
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
    );

    const updatedList = [...glyphs];
    updatedList.splice(idx, 1, firstGlyph, secondGlyph);
    const reindexed = updatedList.map((item, i) => ({
      ...item,
      id: `glyph-${i}`,
    }));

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
  };

  const handleMergeWithNext = (glyphId: string) => {
    if (!processed) return;
    const idx = glyphs.findIndex((g) => g.id === glyphId);
    if (idx < 0 || idx >= glyphs.length - 1) return;

    const current = glyphs[idx];
    const next = glyphs[idx + 1];
    const mergedBox = mergeTwoBoxes(current.bbox, next.bbox);
    const avgBaseline = Math.round((current.rowBaselineY + next.rowBaselineY) / 2);
    const avgCapH = Math.round((current.rowCapHeight + next.rowCapHeight) / 2);

    const mergedGlyph = vectorizeGlyphFromBinary(
      processed.binary,
      processed.width,
      processed.height,
      mergedBox,
      avgBaseline,
      avgCapH,
      idx,
      current.char,
      current.customSmooth ?? smooth,
      originalUpscaledImgRef.current,
      current.verticalOffset,
      current.scalePercent
    );

    const nextChars = [...assignedCharsRef.current];
    nextChars.splice(idx, 2, current.char);
    assignedCharsRef.current = nextChars;

    const shiftForMerge = (rec: Record<number, number>, keepMerged?: number): Record<number, number> => {
      const next: Record<number, number> = {};
      for (const [keyStr, val] of Object.entries(rec)) {
        const k = Number(keyStr);
        if (k < idx) next[k] = val;
        else if (k > idx + 1) next[k - 1] = val;
      }
      if (keepMerged !== undefined) next[idx] = keepMerged;
      return next;
    };
    verticalOffsetsRef.current = shiftForMerge(verticalOffsetsRef.current, current.verticalOffset);
    scalePercentsRef.current = shiftForMerge(scalePercentsRef.current, current.scalePercent);
    leftBearingsRef.current = shiftForMerge(leftBearingsRef.current, current.leftSideBearing);
    rightBearingsRef.current = shiftForMerge(rightBearingsRef.current, current.rightSideBearing);

    const updatedList = [...glyphs];
    updatedList.splice(idx, 2, mergedGlyph);
    const reindexed = updatedList.map((item, i) => ({
      ...item,
      id: `glyph-${i}`,
    }));

    setBoxes(reindexed.map((g) => g.bbox));
    setGlyphs(reindexed);
    setKerningPairs(
      generateAutomaticKerningPairs(reindexed, {
        direction,
        targetOpticalGap,
      })
    );
    if (editingGlyphId === glyphId || editingGlyphId === next.id) {
      setEditingGlyphId(`glyph-${idx}`);
    }
    setCompiled(null);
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
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#09090B]">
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
              <span>{currentProjectId ? 'שמור בענן' : 'טיוטה מקומית'}</span>
              {hasGlyphs && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{glyphs.filter((g) => g.enabled).length} תווים פעילים</span>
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
            onChangeSingleGlyphMode={setSingleGlyphMode}
            onChangeDirection={(d) => {
              setDirection(d);
              setMetadata((m) => ({ ...m, direction: d }));
            }}
            onRunAiRecognize={handleRunAiRecognize}
            onGoToGlyphEditor={() => setActiveTab('glyphs')}
            onSelectGlyph={(id) => setEditingGlyphId(id)}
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
        onLoadProject={handleLoadCloudProject}
        onRenameProject={handleRenameCloudProject}
        onDeleteProject={handleDeleteCloudProject}
      />
    </div>
  );
}
