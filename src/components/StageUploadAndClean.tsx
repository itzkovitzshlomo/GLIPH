import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  Upload,
  SlidersHorizontal,
  Image as ImageIcon,
  RotateCcw,
  Eraser,
  Undo2,
  Check,
  ChevronDown,
  ChevronLeft,
  Merge,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Hand,
  Scissors,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { SplitAxis, SplitDirection } from '../lib/glyphExtractor';
import type {
  BoundingBox,
  ExtractedGlyph,
  FontBuildMode,
  ImageCleanupSettings,
  VectorSmoothSettings,
} from '../types/font';
import type { ProcessedRaster } from '../lib/imageProcessor';

interface StageUploadAndCleanProps {
  sourceDataUrl: string | null;
  processed: ProcessedRaster | null;
  boxes: BoundingBox[];
  glyphs: ExtractedGlyph[];
  cleanup: ImageCleanupSettings;
  smooth: VectorSmoothSettings;
  fontMode: FontBuildMode;
  rasterRemoveBg: boolean;
  rasterBgTolerance: number;
  singleGlyphMode: boolean;
  direction: 'rtl' | 'ltr';
  isProcessing: boolean;
  isRecognizingAi: boolean;
  aiMessage: string | null;
  canUndoErase: boolean;
  canResetErase: boolean;
  onUploadFile: (file: File) => void;
  onLoadSample: (mode: 'hebrew' | 'latin') => void;
  onChangeCleanup: (next: ImageCleanupSettings) => void;
  onChangeSmooth: (next: VectorSmoothSettings) => void;
  onChangeFontMode: (mode: FontBuildMode) => void;
  onChangeRasterRemoveBg: (removeBg: boolean) => void;
  onChangeRasterBgTolerance: (tolerance: number) => void;
  onChangeSingleGlyphMode: (single: boolean) => void;
  onChangeDirection: (dir: 'rtl' | 'ltr') => void;
  onRunAiRecognize: () => void;
  onGoToGlyphEditor: () => void;
  onSelectGlyph: (glyphId: string) => void;
  onSplitGlyph: (
    glyphId: string,
    splitRatio?: number,
    splitAxis?: SplitAxis,
    splitSide?: SplitDirection
  ) => void;
  onMergeGlyphs: (glyphIds: string[]) => void;
  onDeleteGlyphs: (glyphIds: string[]) => void;
  onApplyErasedSourceImage: (nextDataUrl: string) => void;
  onUndoErasedSourceImage: () => void;
  onResetErasedSourceImage: () => void;
}

export const StageUploadAndClean: React.FC<StageUploadAndCleanProps> = ({
  sourceDataUrl,
  processed,
  boxes,
  glyphs,
  cleanup,
  smooth,
  fontMode,
  rasterRemoveBg,
  rasterBgTolerance,
  singleGlyphMode,
  direction,
  isProcessing,
  isRecognizingAi,
  aiMessage,
  canUndoErase,
  canResetErase,
  onUploadFile,
  onLoadSample,
  onChangeCleanup,
  onChangeSmooth,
  onChangeFontMode,
  onChangeRasterRemoveBg,
  onChangeRasterBgTolerance,
  onChangeSingleGlyphMode,
  onChangeDirection,
  onRunAiRecognize,
  onGoToGlyphEditor,
  onSelectGlyph,
  onSplitGlyph,
  onMergeGlyphs,
  onDeleteGlyphs,
  onApplyErasedSourceImage,
  onUndoErasedSourceImage,
  onResetErasedSourceImage,
}) => {
  const { tr, dir } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const eraserCanvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const zoomBoxRef = useRef<HTMLDivElement>(null);
  const isDrawingRef = useRef(false);
  const lastDrawPtRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextSvgClickRef = useRef(false);
  const panDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);
  const [viewMode, setViewMode] = useState<'vector' | 'cleaned' | 'original'>('vector');
  const [isDragging, setIsDragging] = useState(false);
  const [isEraserMode, setIsEraserMode] = useState(false);
  const [isMergeMode, setIsMergeMode] = useState(false);
  const [isSplitMode, setIsSplitMode] = useState(false);
  const [splitCutMode, setSplitCutMode] = useState<'vertical' | 'horizontal' | SplitDirection>('vertical');
  const [splitHover, setSplitHover] = useState<{
    glyphId: string;
    ratioX: number;
    ratioY: number;
  } | null>(null);
  const [selectedGlyphIds, setSelectedGlyphIds] = useState<string[]>([]);
  const [marqueeDrag, setMarqueeDrag] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    clientStartX: number;
    clientStartY: number;
    shiftKey: boolean;
  } | null>(null);
  const [brushSize, setBrushSize] = useState(24);
  const [showVectorGuide, setShowVectorGuide] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [cursorNorm, setCursorNorm] = useState<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [isPanTool, setIsPanTool] = useState(false);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [isPanningDrag, setIsPanningDrag] = useState(false);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 760, h: 580 });

  const ZOOM_STEPS = useMemo(() => [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6], []);

  const applyZoom = (nextRaw: number, anchor?: { clientX: number; clientY: number }) => {
    const nextZoom = Math.min(6, Math.max(0.5, Math.round(nextRaw * 100) / 100));
    const vp = viewportRef.current;
    const box = zoomBoxRef.current;

    let anchorInfo: { u: number; v: number; clientX: number; clientY: number } | null = null;
    if (vp && box) {
      const rect = box.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const vpRect = vp.getBoundingClientRect();
        const cx = anchor ? anchor.clientX : vpRect.left + vpRect.width / 2;
        const cy = anchor ? anchor.clientY : vpRect.top + vpRect.height / 2;
        anchorInfo = {
          u: (cx - rect.left) / rect.width,
          v: (cy - rect.top) / rect.height,
          clientX: cx,
          clientY: cy,
        };
      }
    }

    setZoom(nextZoom);
    if (nextZoom <= 1) {
      setIsPanTool(false);
    }

    if (anchorInfo && vp && box) {
      const saved = anchorInfo;
      requestAnimationFrame(() => {
        const vpNow = viewportRef.current;
        const boxNow = zoomBoxRef.current;
        if (!vpNow || !boxNow) return;
        const newRect = boxNow.getBoundingClientRect();
        const targetX = newRect.left + saved.u * newRect.width;
        const targetY = newRect.top + saved.v * newRect.height;
        vpNow.scrollLeft += targetX - saved.clientX;
        vpNow.scrollTop += targetY - saved.clientY;
      });
    }
  };

  const stepZoom = (dir: 1 | -1) => {
    if (dir > 0) {
      const next = ZOOM_STEPS.find((s) => s > zoom + 0.01) ?? Math.min(6, zoom * 1.25);
      applyZoom(next);
    } else {
      const rev = [...ZOOM_STEPS].reverse();
      const next = rev.find((s) => s < zoom - 0.01) ?? Math.max(0.5, zoom / 1.25);
      applyZoom(next);
    }
  };

  const resetZoom = () => {
    setZoom(1);
    setIsPanTool(false);
    requestAnimationFrame(() => {
      if (viewportRef.current) {
        viewportRef.current.scrollLeft = 0;
        viewportRef.current.scrollTop = 0;
      }
    });
  };

  useEffect(() => {
    if (!sourceDataUrl) {
      setZoom(1);
      setIsPanTool(false);
      setIsSpacePressed(false);
      return;
    }
  }, [sourceDataUrl]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const updateSize = () => {
      setViewportSize({
        w: Math.max(320, el.clientWidth),
        h: Math.max(320, el.clientHeight),
      });
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sourceDataUrl]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !sourceDataUrl) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.003);
      applyZoom(zoom * factor, { clientX: e.clientX, clientY: e.clientY });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  useEffect(() => {
    if (!sourceDataUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space' && tag !== 'BUTTON') {
        e.preventDefault();
        setIsSpacePressed(true);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        stepZoom(1);
      } else if (e.key === '-') {
        e.preventDefault();
        stepZoom(-1);
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePressed(false);
      }
    };
    const onBlur = () => {
      setIsSpacePressed(false);
      setIsPanningDrag(false);
      panDragRef.current = null;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  });

  useEffect(() => {
    const validIds = new Set(glyphs.map((g) => g.id));
    setSelectedGlyphIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
    if (glyphs.length < 2) {
      setIsMergeMode(false);
    }
    if (glyphs.length === 0) {
      setIsSplitMode(false);
      setSplitHover(null);
    }
  }, [glyphs]);

  useEffect(() => {
    if (!isSplitMode) {
      setSplitHover(null);
      return;
    }
    const handleSplitKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        setIsSplitMode(false);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSplitCutMode('top');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSplitCutMode('bottom');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setSplitCutMode('right');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setSplitCutMode('left');
      }
    };
    window.addEventListener('keydown', handleSplitKey);
    return () => window.removeEventListener('keydown', handleSplitKey);
  }, [isSplitMode]);

  useEffect(() => {
    if (!isMergeMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        if (selectedGlyphIds.length > 0) {
          setSelectedGlyphIds([]);
        } else {
          setIsMergeMode(false);
        }
      } else if (e.key === 'Enter' && selectedGlyphIds.length >= 2) {
        e.preventDefault();
        onMergeGlyphs(selectedGlyphIds);
        setSelectedGlyphIds([]);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMergeMode, selectedGlyphIds, onMergeGlyphs]);

  const marqueeRect = useMemo(() => {
    if (!marqueeDrag) return null;
    const x = Math.min(marqueeDrag.startX, marqueeDrag.curX);
    const y = Math.min(marqueeDrag.startY, marqueeDrag.curY);
    const width = Math.abs(marqueeDrag.curX - marqueeDrag.startX);
    const height = Math.abs(marqueeDrag.curY - marqueeDrag.startY);
    if (width < 3 && height < 3) return null;
    return { x, y, width, height };
  }, [marqueeDrag]);

  const marqueeIntersectingIds = useMemo(() => {
    if (!marqueeRect) return new Set<string>();
    const set = new Set<string>();
    for (const g of glyphs) {
      const b = g.bbox;
      const overlaps =
        b.x < marqueeRect.x + marqueeRect.width &&
        b.x + b.width > marqueeRect.x &&
        b.y < marqueeRect.y + marqueeRect.height &&
        b.y + b.height > marqueeRect.y;
      if (overlaps) set.add(g.id);
    }
    return set;
  }, [marqueeRect, glyphs]);

  const mergedPreviewBox = useMemo(() => {
    if (!isMergeMode || selectedGlyphIds.length < 2) return null;
    const idSet = new Set(selectedGlyphIds);
    const selected = glyphs.filter((g) => idSet.has(g.id));
    if (selected.length < 2) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const g of selected) {
      minX = Math.min(minX, g.bbox.x);
      minY = Math.min(minY, g.bbox.y);
      maxX = Math.max(maxX, g.bbox.x + g.bbox.width);
      maxY = Math.max(maxY, g.bbox.y + g.bbox.height);
    }
    return {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }, [isMergeMode, selectedGlyphIds, glyphs]);

  const getSvgPoint = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg || !processed) return null;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
      return {
        x: Math.max(0, Math.min(processed.width, pt.x)),
        y: Math.max(0, Math.min(processed.height, pt.y)),
      };
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(processed.width, ((clientX - rect.left) / rect.width) * processed.width)),
      y: Math.max(0, Math.min(processed.height, ((clientY - rect.top) / rect.height) * processed.height)),
    };
  };

  const activePreset = useMemo(() => {
    if (
      cleanup.upscaleFactor === 3 &&
      cleanup.denoiseRadius === 1.5 &&
      cleanup.sharpenAmount === 1.55 &&
      cleanup.thresholdMode === 'adaptive'
    ) {
      return 'blurry' as const;
    }
    if (
      cleanup.upscaleFactor === 2 &&
      cleanup.denoiseRadius === 1.0 &&
      cleanup.sharpenAmount === 0.9 &&
      cleanup.thresholdMode === 'otsu'
    ) {
      return 'scan' as const;
    }
    if (
      cleanup.upscaleFactor === 2 &&
      cleanup.denoiseRadius === 0.4 &&
      cleanup.sharpenAmount === 0.3 &&
      cleanup.thresholdMode === 'otsu'
    ) {
      return 'crisp' as const;
    }
    return 'custom' as const;
  }, [cleanup.upscaleFactor, cleanup.denoiseRadius, cleanup.sharpenAmount, cleanup.thresholdMode]);

  useEffect(() => {
    if (!sourceDataUrl) {
      setIsEraserMode(false);
      return;
    }
    if (!isEraserMode) return;

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled || !eraserCanvasRef.current) return;
      const canvas = eraserCanvasRef.current;
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      setCanvasSize({ w: canvas.width, h: canvas.height });
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
      }
    };
    img.src = sourceDataUrl;

    return () => {
      cancelled = true;
    };
  }, [sourceDataUrl, isEraserMode]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = eraserCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const normX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return {
      x: normX * canvas.width,
      y: normY * canvas.height,
      normX,
      normY,
    };
  };

  const paintEraserStroke = (
    from: { x: number; y: number },
    to: { x: number; y: number }
  ) => {
    const canvas = eraserCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const eraseColor = cleanup.invert ? '#000000' : '#FFFFFF';
    ctx.save();
    ctx.strokeStyle = eraseColor;
    ctx.fillStyle = eraseColor;
    ctx.lineWidth = brushSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(to.x, to.y, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const finishEraserStroke = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastDrawPtRef.current = null;
    const canvas = eraserCanvasRef.current;
    if (canvas) {
      onApplyErasedSourceImage(canvas.toDataURL('image/png'));
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (
      file &&
      (file.type.startsWith('image/') || file.name.toLowerCase().endsWith('.glyphcraft'))
    ) {
      onUploadFile(file);
    }
  };

  const applyPreset = (preset: 'blurry' | 'scan' | 'crisp') => {
    if (preset === 'blurry') {
      onChangeCleanup({
        ...cleanup,
        upscaleFactor: 3,
        denoiseRadius: 1.5,
        sharpenAmount: 1.55,
        thresholdMode: 'adaptive',
        adaptiveBlockSize: 31,
        adaptiveBias: 6,
        despeckleStrength: 2,
      });
      onChangeSmooth({
        ...smooth,
        turdSize: 22,
        alphaMax: 1.15,
        optTolerance: 0.45,
        curveSimplifyTolerance: 1.6,
        straightenThresholdDeg: 2.5,
      });
    } else if (preset === 'scan') {
      onChangeCleanup({
        ...cleanup,
        upscaleFactor: 2,
        denoiseRadius: 1.0,
        sharpenAmount: 0.9,
        thresholdMode: 'otsu',
        despeckleStrength: 1,
      });
      onChangeSmooth({
        ...smooth,
        turdSize: 14,
        alphaMax: 1.05,
        optTolerance: 0.3,
        curveSimplifyTolerance: 1.0,
        straightenThresholdDeg: 2.0,
      });
    } else {
      onChangeCleanup({
        ...cleanup,
        upscaleFactor: 2,
        denoiseRadius: 0.4,
        sharpenAmount: 0.3,
        thresholdMode: 'otsu',
        despeckleStrength: 1,
      });
      onChangeSmooth({
        ...smooth,
        turdSize: 8,
        alphaMax: 1.0,
        optTolerance: 0.2,
        curveSimplifyTolerance: 0.5,
        straightenThresholdDeg: 1.5,
      });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6 items-start">
      {/* Control Rail */}
      <aside className="bg-white border border-zinc-200 rounded-xl p-5 space-y-5">
        {/* Step 1: Upload & Quick Samples */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-900">{tr('1. בחירת תמונה', '1. Choose Image')}</h2>
            {sourceDataUrl && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] transition-colors whitespace-nowrap"
              >
                {tr('החלף תמונה', 'Replace Image')}
              </button>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.glyphcraft"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                resetZoom();
                onUploadFile(f);
              }
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              resetZoom();
              handleDrop(e);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer border border-dashed rounded-lg p-4 text-center transition-colors ${
              isDragging
                ? 'border-[#2563EB] bg-blue-50/50'
                : 'border-zinc-300 hover:border-zinc-400 bg-zinc-50/60'
            }`}
          >
            <Upload className="w-5 h-5 mx-auto text-zinc-500 mb-1.5" />
            <p className="text-sm font-medium text-zinc-800">
              {tr('גרור תמונה לכאן או לחץ לבחירה', 'Drag an image here or click to browse')}
            </p>
            <p className="text-xs text-zinc-500 mt-1">
              {tr('צילום, סריקה, PNG/JPG או קובץ פרויקט .glyphcraft', 'Photo, scan, PNG/JPG, or .glyphcraft project')}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                resetZoom();
                onLoadSample('hebrew');
              }}
              className="px-3 py-2 text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors whitespace-nowrap"
            >
              {tr('דוגמה בעברית', 'Hebrew Sample')}
            </button>
            <button
              type="button"
              onClick={() => {
                resetZoom();
                onLoadSample('latin');
              }}
              className="px-3 py-2 text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors whitespace-nowrap"
            >
              {tr('דוגמה באנגלית', 'English Sample')}
            </button>
          </div>
        </div>

        <hr className="border-zinc-200" />

        {/* Step 2: Essential Everyday Settings */}
        <div className="space-y-4">
          <h2 className="text-sm font-semibold text-zinc-900">{tr('2. הגדרות בסיסיות', '2. Basic Settings')}</h2>

          <div className="space-y-1.5">
            <span className="block text-xs text-zinc-600">{tr('שיטת בניית הפונט', 'Font Build Mode')}</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeFontMode('vector')}
                className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  fontMode === 'vector'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('וקטורי מוחלק', 'Smooth Vector')}
              </button>
              <button
                type="button"
                onClick={() => onChangeFontMode('raster')}
                className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  fontMode === 'raster'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('תמונה מקורית (ללא וקטור)', 'Original Image (No Vector)')}
              </button>
            </div>
            {fontMode === 'raster' && (
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                {tr(
                  'שומר על הפיקסלים, הצבעים והמרקם המקוריים מהתמונה בתוך קובץ הפונט ללא המרה לקווים.',
                  'Preserves the original pixels, colors, and texture directly inside the font without vector tracing.'
                )}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs text-zinc-600">{tr('מה יש בתמונה?', 'Image Contents')}</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeSingleGlyphMode(false)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  !singleGlyphMode ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('גיליון אותיות', 'Glyph Sheet')}
              </button>
              <button
                type="button"
                onClick={() => onChangeSingleGlyphMode(true)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  singleGlyphMode ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('אות בודדת', 'Single Glyph')}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs text-zinc-600">{tr('שפת הפונט וכיוון קריאה', 'Font Script & Direction')}</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 rounded-lg">
              <button
                type="button"
                onClick={() => onChangeDirection('rtl')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  direction === 'rtl' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('עברית (RTL)', 'Hebrew (RTL)')}
              </button>
              <button
                type="button"
                onClick={() => onChangeDirection('ltr')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  direction === 'ltr' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('אנגלית (LTR)', 'English (LTR)')}
              </button>
            </div>
          </div>

          {fontMode === 'raster' && (
            <div className="space-y-2.5 border border-zinc-200 rounded-lg p-3 bg-zinc-50/70">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-xs font-medium text-zinc-800">
                  {tr('הפוך רקע לשקוף סביב האותיות', 'Make background transparent')}
                </span>
                <input
                  type="checkbox"
                  checked={rasterRemoveBg}
                  onChange={(e) => onChangeRasterRemoveBg(e.target.checked)}
                  className="w-4 h-4 accent-[#2563EB] rounded"
                />
              </label>

              {rasterRemoveBg && (
                <label className="block space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-zinc-700">{tr('רגישות להסרת רקע', 'Background removal tolerance')}</span>
                    <span className="font-mono tabular-nums text-zinc-500">{rasterBgTolerance}</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={130}
                    step={2}
                    value={rasterBgTolerance}
                    onChange={(e) => onChangeRasterBgTolerance(Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                </label>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <span className="block text-xs text-zinc-600">{tr('איכות התמונה המקורית', 'Source Image Quality')}</span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-zinc-100 rounded-lg">
              <button
                type="button"
                onClick={() => applyPreset('blurry')}
                className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activePreset === 'blurry'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('צילום מטושטש', 'Blurry Photo')}
              </button>
              <button
                type="button"
                onClick={() => applyPreset('scan')}
                className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activePreset === 'scan'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('סריקה רגילה', 'Regular Scan')}
              </button>
              <button
                type="button"
                onClick={() => applyPreset('crisp')}
                className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activePreset === 'crisp'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('תמונה חדה', 'Crisp Image')}
              </button>
            </div>
          </div>

          <label className="block space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-zinc-700">{tr('גודל אותיות כללי', 'Global Glyph Size')}</span>
              <span className="font-mono tabular-nums text-zinc-500">{smooth.targetCapHeight}</span>
            </div>
            <input
              type="range"
              min={450}
              max={900}
              step={10}
              value={smooth.targetCapHeight}
              onChange={(e) =>
                onChangeSmooth({ ...smooth, targetCapHeight: Number(e.target.value) })
              }
              className="w-full accent-[#2563EB]"
            />
          </label>

          {fontMode === 'vector' && (
            <label className="block space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-zinc-700">{tr('עובי קו כללי', 'Global Stroke Weight')}</span>
                <span className="font-mono tabular-nums text-zinc-500" dir="ltr">
                  {(smooth.fontWeightDelta ?? 0) === 0
                    ? tr('רגיל', 'Regular')
                    : (smooth.fontWeightDelta ?? 0) > 0
                    ? `+${smooth.fontWeightDelta}`
                    : smooth.fontWeightDelta}
                </span>
              </div>
              <input
                type="range"
                min={-5}
                max={6}
                step={1}
                value={smooth.fontWeightDelta ?? 0}
                onChange={(e) =>
                  onChangeSmooth({ ...smooth, fontWeightDelta: Number(e.target.value) })
                }
                className="w-full accent-[#2563EB]"
              />
            </label>
          )}

          <label className="flex items-center justify-between pt-0.5 cursor-pointer">
            <span className="text-xs text-zinc-700">{tr('אותיות בהירות על רקע כהה', 'Light ink on dark background')}</span>
            <input
              type="checkbox"
              checked={cleanup.invert}
              onChange={(e) => onChangeCleanup({ ...cleanup, invert: e.target.checked })}
              className="w-4 h-4 accent-[#2563EB] rounded"
            />
          </label>
        </div>

        <hr className="border-zinc-200" />

        {/* Collapsible Advanced Controls */}
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-zinc-700 hover:text-zinc-950 py-1 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-500" />
              <span>{tr('הגדרות מתקדמות לניקוי והחלקה', 'Advanced Cleanup & Smoothing')}</span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-zinc-500 transition-transform ${showAdvanced ? 'rotate-180' : ''}`}
            />
          </button>

          {showAdvanced && (
            <div className="space-y-3 pt-1">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => applyPreset('blurry')}
                  className="text-xs text-zinc-500 hover:text-zinc-900 flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{tr('איפוס לברירת מחדל', 'Reset to default')}</span>
                </button>
              </div>

              <label className="block space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-700">{tr('הגדלת רזולוציה', 'Upscale Factor')}</span>
                  <span className="font-mono tabular-nums text-zinc-500">{cleanup.upscaleFactor}x</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={4}
                  step={1}
                  value={cleanup.upscaleFactor}
                  onChange={(e) => onChangeCleanup({ ...cleanup, upscaleFactor: Number(e.target.value) })}
                  className="w-full accent-[#2563EB]"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-700">{tr('סינון רעש ונקודות', 'Denoise Radius')}</span>
                  <span className="font-mono tabular-nums text-zinc-500">{cleanup.denoiseRadius.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={3.5}
                  step={0.1}
                  value={cleanup.denoiseRadius}
                  onChange={(e) => onChangeCleanup({ ...cleanup, denoiseRadius: Number(e.target.value) })}
                  className="w-full accent-[#2563EB]"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-700">{tr('חידוד שוליים', 'Edge Sharpening')}</span>
                  <span className="font-mono tabular-nums text-zinc-500">{cleanup.sharpenAmount.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2.5}
                  step={0.05}
                  value={cleanup.sharpenAmount}
                  onChange={(e) => onChangeCleanup({ ...cleanup, sharpenAmount: Number(e.target.value) })}
                  className="w-full accent-[#2563EB]"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-700">{tr('ניקוי שיניים ושבבים', 'Despeckle Strength')}</span>
                  <span className="font-mono tabular-nums text-zinc-500">{cleanup.despeckleStrength}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={3}
                  step={1}
                  value={cleanup.despeckleStrength}
                  onChange={(e) => onChangeCleanup({ ...cleanup, despeckleStrength: Number(e.target.value) })}
                  className="w-full accent-[#2563EB]"
                />
              </label>

              <div className="space-y-1.5">
                <span className="block text-xs text-zinc-700">{tr('שיטת הפרדת רקע', 'Threshold Mode')}</span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-zinc-100 rounded-lg">
                  {(['adaptive', 'otsu', 'manual'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onChangeCleanup({ ...cleanup, thresholdMode: mode })}
                      className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
                        cleanup.thresholdMode === mode
                          ? 'bg-white text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {mode === 'adaptive'
                        ? tr('חכם', 'Adaptive')
                        : mode === 'otsu'
                        ? tr('אוטומטי', 'Auto')
                        : tr('ידני', 'Manual')}
                    </button>
                  ))}
                </div>
                {cleanup.thresholdMode === 'manual' && (
                  <input
                    type="range"
                    min={20}
                    max={235}
                    value={cleanup.manualThreshold}
                    onChange={(e) => onChangeCleanup({ ...cleanup, manualThreshold: Number(e.target.value) })}
                    className="w-full accent-[#2563EB]"
                  />
                )}
                {cleanup.thresholdMode === 'adaptive' && (
                  <label className="block space-y-1 pt-1">
                    <div className="flex justify-between text-xs text-zinc-500">
                      <span>{tr('רגישות תאורה', 'Lighting Bias')}</span>
                      <span className="font-mono tabular-nums">{cleanup.adaptiveBias}</span>
                    </div>
                    <input
                      type="range"
                      min={-15}
                      max={25}
                      value={cleanup.adaptiveBias}
                      onChange={(e) => onChangeCleanup({ ...cleanup, adaptiveBias: Number(e.target.value) })}
                      className="w-full accent-[#2563EB]"
                    />
                  </label>
                )}
              </div>

              {fontMode === 'vector' && (
                <>
                  <hr className="border-zinc-200" />

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('החלקת גבשושים', 'Curve Simplify')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {smooth.curveSimplifyTolerance.toFixed(1)}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.2}
                      value={smooth.curveSimplifyTolerance}
                      onChange={(e) =>
                        onChangeSmooth({ ...smooth, curveSimplifyTolerance: Number(e.target.value) })
                      }
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('עיגול פינות', 'Corner Rounding')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">{smooth.alphaMax.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1.33}
                      step={0.05}
                      value={smooth.alphaMax}
                      onChange={(e) => onChangeSmooth({ ...smooth, alphaMax: Number(e.target.value) })}
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('יישור קווים ישרים', 'Straighten Lines')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {smooth.straightenThresholdDeg.toFixed(1)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.5}
                      value={smooth.straightenThresholdDeg}
                      onChange={(e) =>
                        onChangeSmooth({ ...smooth, straightenThresholdDeg: Number(e.target.value) })
                      }
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('דיוק עקומות בזייה (Opt Tolerance)', 'Bezier Opt Tolerance')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {smooth.optTolerance.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1.2}
                      step={0.05}
                      value={smooth.optTolerance}
                      onChange={(e) =>
                        onChangeSmooth({ ...smooth, optTolerance: Number(e.target.value) })
                      }
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('סינון לכלוך זעיר', 'Noise Specks Filter (Turd Size)')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">{smooth.turdSize}</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={60}
                      step={2}
                      value={smooth.turdSize}
                      onChange={(e) => onChangeSmooth({ ...smooth, turdSize: Number(e.target.value) })}
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('מרווח צד ברירת מחדל (Sidebearing)', 'Default Sidebearing')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">{smooth.sideBearing} UPM</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={160}
                      step={2}
                      value={smooth.sideBearing}
                      onChange={(e) =>
                        onChangeSmooth({ ...smooth, sideBearing: Number(e.target.value) })
                      }
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="flex items-center justify-between pt-1 cursor-pointer">
                    <span className="text-xs text-zinc-700">{tr('יישור אוטומטי לגובה שורה (Auto Baseline)', 'Auto Baseline Alignment')}</span>
                    <input
                      type="checkbox"
                      checked={smooth.autoBaseline}
                      onChange={(e) =>
                        onChangeSmooth({ ...smooth, autoBaseline: e.target.checked })
                      }
                      className="w-4 h-4 accent-[#2563EB] rounded"
                    />
                  </label>

                  <label className="flex items-center justify-between pt-1 cursor-pointer">
                    <span className="text-xs text-zinc-700">{tr('איזון אופטי לאותיות עגולות', 'Optical Overshoot for Round Glyphs')}</span>
                    <input
                      type="checkbox"
                      checked={smooth.opticalOvershoot !== false}
                      onChange={(e) =>
                        onChangeSmooth({ ...smooth, opticalOvershoot: e.target.checked })
                      }
                      className="w-4 h-4 accent-[#2563EB] rounded"
                    />
                  </label>
                </>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Main Inspection Viewport */}
      <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden flex flex-col">
        {/* Toolbar */}
        <div className="px-5 py-3.5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setIsEraserMode(false);
                  setViewMode('vector');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  !isEraserMode && viewMode === 'vector'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {fontMode === 'raster'
                  ? tr('אותיות מהתמונה', 'Image Glyphs')
                  : tr('אותיות מנוקות', 'Cleaned Glyphs')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEraserMode(false);
                  setIsMergeMode(false);
                  setIsSplitMode(false);
                  setSelectedGlyphIds([]);
                  setViewMode('cleaned');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  !isEraserMode && viewMode === 'cleaned'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('שחור-לבן', 'B&W')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEraserMode(false);
                  setIsMergeMode(false);
                  setIsSplitMode(false);
                  setSelectedGlyphIds([]);
                  setViewMode('original');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  !isEraserMode && viewMode === 'original'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {tr('מקור', 'Original')}
              </button>
            </div>

            {glyphs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setIsEraserMode(false);
                  setIsMergeMode(false);
                  setSelectedGlyphIds([]);
                  setViewMode('vector');
                  setIsSplitMode((v) => !v);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  isSplitMode
                    ? 'border-amber-600 bg-amber-600 text-white'
                    : 'border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800'
                }`}
                title={tr('פצל אותיות מחוברות (למעלה, למטה, ימין ושמאל)', 'Split touching glyphs (top, bottom, right, left)')}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>{isSplitMode ? tr('פיצול פעיל', 'Split Active') : tr('פצל אות', 'Split Glyph')}</span>
              </button>
            )}

            {glyphs.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setIsEraserMode(false);
                  setIsSplitMode(false);
                  setViewMode('vector');
                  setIsMergeMode((v) => {
                    if (v) setSelectedGlyphIds([]);
                    return !v;
                  });
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  isMergeMode
                    ? 'border-[#2563EB] bg-[#2563EB] text-white'
                    : 'border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800'
                }`}
                title={tr('בחר כמה חלקים של אות וחבר אותם לאות אחת', 'Select multiple parts and merge into one glyph')}
              >
                <Merge className="w-3.5 h-3.5" />
                <span>{isMergeMode ? tr('חיבור חלקים פעיל', 'Merge Active') : tr('חבר חלקים', 'Merge Parts')}</span>
              </button>
            )}

            {sourceDataUrl && (
              <button
                type="button"
                onClick={() => {
                  setIsMergeMode(false);
                  setIsSplitMode(false);
                  setSelectedGlyphIds([]);
                  setIsEraserMode((v) => !v);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  isEraserMode
                    ? 'border-red-600 bg-red-600 text-white'
                    : 'border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800'
                }`}
                title={tr('מחק כתמים או קווים מיותרים ישירות מהתמונה', 'Erase spots or stray lines directly from image')}
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>{isEraserMode ? tr('מחק פעיל', 'Eraser Active') : tr('מחק כתמים', 'Eraser')}</span>
              </button>
            )}

            {sourceDataUrl && (processed || isEraserMode) && (
              <div
                className="flex items-center gap-0.5 p-1 bg-zinc-100 rounded-lg border border-zinc-200"
                title={tr('זום בתצוגה (או Ctrl + גלגלת עכבר · + / - / 0)', 'Zoom view (Ctrl + scroll · + / - / 0)')}
              >
                <button
                  type="button"
                  disabled={zoom <= 0.5}
                  onClick={() => stepZoom(-1)}
                  className="p-1.5 rounded-md text-zinc-700 hover:bg-white hover:text-zinc-950 disabled:opacity-35 transition-colors"
                  title={tr('הקטן תצוגה (-)', 'Zoom Out (-)')}
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={resetZoom}
                  dir="ltr"
                  className="px-2 py-1 text-xs font-mono font-semibold tabular-nums text-zinc-800 hover:bg-white rounded-md min-w-[50px] text-center transition-colors"
                  title={tr('אפס זום ל-100% (0)', 'Reset Zoom to 100% (0)')}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  disabled={zoom >= 6}
                  onClick={() => stepZoom(1)}
                  className="p-1.5 rounded-md text-zinc-700 hover:bg-white hover:text-zinc-950 disabled:opacity-35 transition-colors"
                  title={tr('הגדל תצוגה (+)', 'Zoom In (+)')}
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                {zoom !== 1 && (
                  <button
                    type="button"
                    onClick={resetZoom}
                    className="p-1.5 rounded-md text-zinc-600 hover:bg-white hover:text-zinc-950 transition-colors"
                    title={tr('התאם תמונה למסך (100%)', 'Fit image to screen (100%)')}
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {zoom > 1 && (
                  <button
                    type="button"
                    onClick={() => setIsPanTool((v) => !v)}
                    className={`p-1.5 rounded-md transition-colors ${
                      isPanTool
                        ? 'bg-[#2563EB] text-white'
                        : 'text-zinc-700 hover:bg-white hover:text-zinc-950'
                    }`}
                    title={tr('הזזת התמונה בגרירה (או החזק מקש רווח וגרור)', 'Pan image (or hold Space and drag)')}
                  >
                    <Hand className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {processed && (
              <span className="text-xs text-zinc-500 tabular-nums">
                {tr(`${glyphs.length} אותיות זוהו`, `${glyphs.length} glyphs detected`)}
              </span>
            )}

            {glyphs.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={isRecognizingAi}
                  onClick={onRunAiRecognize}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 transition-colors flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>{isRecognizingAi ? tr('מזהה תווים...', 'Recognizing...') : tr('זיהוי אותיות אוטומטי', 'Auto-Recognize Glyphs')}</span>
                </button>
                <button
                  type="button"
                  onClick={onGoToGlyphEditor}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <span>{tr('המשך למיפוי ועריכה', 'Continue to Glyphs')}</span>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {isEraserMode && sourceDataUrl && (
          <div className="px-5 py-2.5 bg-red-50/75 border-b border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-4 flex-wrap">
              <span className="font-semibold text-red-950">
                {tr('גרור על התמונה כדי למחוק כתמים או לכלוך:', 'Drag over the image to erase spots or noise:')}
              </span>
              <label className="flex items-center gap-2 text-red-950">
                <span>{tr('גודל מחק:', 'Brush size:')}</span>
                <input
                  type="range"
                  min={6}
                  max={90}
                  step={2}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="w-28 accent-red-600"
                />
                <span className="font-mono tabular-nums w-9">{brushSize}px</span>
              </label>
              <label className="flex items-center gap-1.5 text-red-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showVectorGuide}
                  onChange={(e) => setShowVectorGuide(e.target.checked)}
                  className="w-3.5 h-3.5 accent-red-600 rounded"
                />
                <span>{tr('הצג קווי אותיות', 'Show glyph outlines')}</span>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!canUndoErase}
                onClick={onUndoErasedSourceImage}
                className="px-2.5 py-1 text-xs font-medium border border-red-300 bg-white hover:bg-red-50 text-red-900 rounded-md flex items-center gap-1 disabled:opacity-40"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>{tr('בטל', 'Undo')}</span>
              </button>
              <button
                type="button"
                disabled={!canResetErase}
                onClick={onResetErasedSourceImage}
                className="px-2.5 py-1 text-xs font-medium border border-red-300 bg-white hover:bg-red-50 text-red-900 rounded-md flex items-center gap-1 disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{tr('אפס תמונה', 'Reset Image')}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsEraserMode(false)}
                className="px-2.5 py-1 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-md flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{tr('סיום', 'Done')}</span>
              </button>
            </div>
          </div>
        )}

        {!isEraserMode && glyphs.length > 0 && !isMergeMode && !isSplitMode && (
          <div className="px-5 py-2.5 bg-zinc-50 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-700">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setIsEraserMode(false);
                  setIsMergeMode(false);
                  setViewMode('vector');
                  setIsSplitMode(true);
                }}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-900 transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>{tr('פיצול אותיות (למעלה / למטה / ימין / שמאל)', 'Split Glyphs (Top / Bottom / Right / Left)')}</span>
              </button>
              {glyphs.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsEraserMode(false);
                    setIsSplitMode(false);
                    setViewMode('vector');
                    setIsMergeMode(true);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Merge className="w-3.5 h-3.5" />
                  <span>{tr('בחירה וחיבור חלקים לאות אחת', 'Select & Merge Parts')}</span>
                </button>
              )}
              <span className="text-zinc-600">
                {glyphs.length > 1
                  ? tr(
                      'לחץ על אות לעריכה, חבר חלקיקים או פצל אותיות מחוברות לכל כיוון.',
                      'Click a glyph to edit, merge fragments, or split touching letters in any direction.'
                    )
                  : tr(
                      'לחץ על האות בתמונה כדי ללטש או לתקן אותה, או לחץ על "המשך למיפוי ועריכה".',
                      'Click the glyph to polish or edit it, or click "Continue to Glyphs".'
                    )}
              </span>
            </div>
            {aiMessage && <span className="font-medium text-[#1D4ED8]">{aiMessage}</span>}
          </div>
        )}

        {!isEraserMode && glyphs.length > 0 && isSplitMode && (
          <div className="px-5 py-2.5 bg-amber-50/90 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-semibold text-amber-950">
                {tr('בחר אופן פיצול ולחץ על האות בתמונה:', 'Choose split mode and click the glyph:')}
              </span>

              <div className="flex items-center gap-1 p-0.5 bg-white border border-amber-200 rounded-lg">
                <button
                  type="button"
                  onClick={() => setSplitCutMode('vertical')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    splitCutMode === 'vertical'
                      ? 'bg-amber-600 text-white'
                      : 'text-amber-900 hover:bg-amber-50'
                  }`}
                  title={tr('קו חיתוך אנכי חופשי בעכבר (מפריד ימין ושמאל)', 'Free vertical cut line (splits right & left)')}
                >
                  {tr('קו ימין ↔ שמאל (|)', 'Left ↔ Right (|)')}
                </button>
                <button
                  type="button"
                  onClick={() => setSplitCutMode('horizontal')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    splitCutMode === 'horizontal'
                      ? 'bg-amber-600 text-white'
                      : 'text-amber-900 hover:bg-amber-50'
                  }`}
                  title={tr('קו חיתוך אופקי חופשי בעכבר (מפריד למעלה ולמטה)', 'Free horizontal cut line (splits top & bottom)')}
                >
                  {tr('קו למעלה ↕ למטה (—)', 'Top ↕ Bottom (—)')}
                </button>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-white border border-amber-200 rounded-lg">
                <button
                  type="button"
                  onClick={() => setSplitCutMode('top')}
                  className={`px-2 py-1 text-xs font-medium rounded-md flex items-center gap-1 transition-colors whitespace-nowrap ${
                    splitCutMode === 'top'
                      ? 'bg-amber-600 text-white'
                      : 'text-amber-900 hover:bg-amber-50'
                  }`}
                  title={tr('פצל אוטומטית מהחלק העליון של האות', 'Auto-split top portion')}
                >
                  <ArrowUp className="w-3 h-3" />
                  <span>{tr('למעלה', 'Top')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSplitCutMode('bottom')}
                  className={`px-2 py-1 text-xs font-medium rounded-md flex items-center gap-1 transition-colors whitespace-nowrap ${
                    splitCutMode === 'bottom'
                      ? 'bg-amber-600 text-white'
                      : 'text-amber-900 hover:bg-amber-50'
                  }`}
                  title={tr('פצל אוטומטית מהחלק התחתון של האות', 'Auto-split bottom portion')}
                >
                  <ArrowDown className="w-3 h-3" />
                  <span>{tr('למטה', 'Bottom')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSplitCutMode('right')}
                  className={`px-2 py-1 text-xs font-medium rounded-md flex items-center gap-1 transition-colors whitespace-nowrap ${
                    splitCutMode === 'right'
                      ? 'bg-amber-600 text-white'
                      : 'text-amber-900 hover:bg-amber-50'
                  }`}
                  title={tr('פצל אוטומטית מהצד הימני של האות', 'Auto-split right side')}
                >
                  <ArrowRight className="w-3 h-3" />
                  <span>{tr('ימין', 'Right')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSplitCutMode('left')}
                  className={`px-2 py-1 text-xs font-medium rounded-md flex items-center gap-1 transition-colors whitespace-nowrap ${
                    splitCutMode === 'left'
                      ? 'bg-amber-600 text-white'
                      : 'text-amber-900 hover:bg-amber-50'
                  }`}
                  title={tr('פצל אוטומטית מהצד השמאלי של האות', 'Auto-split left side')}
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>{tr('שמאל', 'Left')}</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-amber-800 hidden xl:inline">
                {tr('קליק ימני בתמונה מחליף | ↔ —', 'Right-click toggles | ↔ —')}
              </span>
              <button
                type="button"
                onClick={() => setIsSplitMode(false)}
                className="px-3 py-1.5 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center gap-1 whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{tr('סיום', 'Done')}</span>
              </button>
            </div>
          </div>
        )}

        {!isEraserMode && glyphs.length > 0 && isMergeMode && (
          <div className="px-5 py-2.5 bg-blue-50/85 border-b border-blue-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-semibold text-blue-950">
                {tr(
                  'בחר 2 חלקים או יותר מהתמונה (בלחיצה או בגרירת מסגרת סביבם):',
                  'Select 2 or more parts (click or drag a marquee around them):'
                )}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-white border border-blue-200 text-blue-900 font-semibold tabular-nums">
                {selectedGlyphIds.length === 0
                  ? tr('לא נבחרו חלקים', 'None selected')
                  : tr(`נבחרו ${selectedGlyphIds.length} חלקים`, `${selectedGlyphIds.length} selected`)}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={selectedGlyphIds.length < 2}
                onClick={() => {
                  onMergeGlyphs(selectedGlyphIds);
                  setSelectedGlyphIds([]);
                }}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>
                  {selectedGlyphIds.length >= 2
                    ? tr(`חבר ${selectedGlyphIds.length} חלקים לאות אחת`, `Merge ${selectedGlyphIds.length} parts`)
                    : tr('חבר לאות אחת', 'Merge into 1 Glyph')}
                </span>
              </button>
              <button
                type="button"
                disabled={selectedGlyphIds.length === 0}
                onClick={() => {
                  onDeleteGlyphs(selectedGlyphIds);
                  setSelectedGlyphIds([]);
                }}
                className="px-2.5 py-1.5 text-xs font-medium border border-red-200 bg-white hover:bg-red-50 text-red-700 rounded-lg transition-colors flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                title={tr('מחק חלקיקים או לכלוך שנבחרו', 'Delete selected fragments or noise')}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tr('מחק נבחרים', 'Delete Selected')}</span>
              </button>
              <button
                type="button"
                disabled={selectedGlyphIds.length === 0}
                onClick={() => setSelectedGlyphIds([])}
                className="px-2.5 py-1.5 text-xs font-medium border border-blue-200 bg-white hover:bg-blue-50 text-blue-900 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                {tr('נקה בחירה', 'Clear Selection')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsMergeMode(false);
                  setSelectedGlyphIds([]);
                }}
                className="px-3 py-1.5 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center gap-1 whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{tr('סיום', 'Done')}</span>
              </button>
            </div>
          </div>
        )}

        {!glyphs.length && aiMessage && (
          <div className="px-5 py-2.5 bg-blue-50/70 border-b border-blue-100 text-xs text-blue-900">
            {aiMessage}
          </div>
        )}

        {/* Canvas Body */}
        {(() => {
          const naturalW =
            isEraserMode && canvasSize.w > 0 ? canvasSize.w : processed?.width ?? 0;
          const naturalH =
            isEraserMode && canvasSize.h > 0 ? canvasSize.h : processed?.height ?? 0;
          const availW = Math.max(240, viewportSize.w - 48);
          const availH = 540;
          const fitScale =
            naturalW > 0 && naturalH > 0 ? Math.min(availW / naturalW, availH / naturalH) : 1;
          const displayW =
            naturalW > 0 ? Math.max(60, Math.round(naturalW * fitScale * zoom)) : undefined;
          const displayH =
            naturalH > 0 ? Math.max(60, Math.round(naturalH * fitScale * zoom)) : undefined;
          const panActive = isPanTool || isSpacePressed;
          const pixelZoomStyle: React.CSSProperties | undefined =
            displayW && displayH
              ? {
                  width: `${displayW}px`,
                  height: `${displayH}px`,
                  imageRendering:
                    zoom >= 2 && (isEraserMode || fontMode === 'raster' || viewMode !== 'vector')
                      ? 'pixelated'
                      : undefined,
                }
              : undefined;

          return (
            <div
              ref={viewportRef}
              dir="ltr"
              onPointerDownCapture={(e) => {
                if (!sourceDataUrl) return;
                const isMiddle = e.button === 1;
                if (!panActive && !isMiddle) return;
                const vp = viewportRef.current;
                if (!vp) return;
                e.preventDefault();
                e.stopPropagation();
                try {
                  vp.setPointerCapture(e.pointerId);
                } catch {
                  // Ignore pointer capture errors
                }
                panDragRef.current = {
                  pointerId: e.pointerId,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startScrollLeft: vp.scrollLeft,
                  startScrollTop: vp.scrollTop,
                };
                setIsPanningDrag(true);
              }}
              onPointerMove={(e) => {
                const drag = panDragRef.current;
                const vp = viewportRef.current;
                if (!drag || !vp) return;
                vp.scrollLeft = drag.startScrollLeft - (e.clientX - drag.startClientX);
                vp.scrollTop = drag.startScrollTop - (e.clientY - drag.startClientY);
              }}
              onPointerUp={(e) => {
                const drag = panDragRef.current;
                if (!drag) return;
                const vp = viewportRef.current;
                if (vp?.hasPointerCapture(drag.pointerId)) {
                  try {
                    vp.releasePointerCapture(drag.pointerId);
                  } catch {
                    // Ignore release errors
                  }
                }
                panDragRef.current = null;
                setIsPanningDrag(false);
                if (e.button === 1) {
                  e.preventDefault();
                }
              }}
              onPointerCancel={() => {
                panDragRef.current = null;
                setIsPanningDrag(false);
              }}
              className={`vector-grid-bg h-[600px] overflow-auto relative ${
                isPanningDrag ? 'cursor-grabbing' : panActive ? 'cursor-grab' : ''
              }`}
            >
              <div className="min-w-full min-h-full w-max h-max p-6 flex items-center justify-center">
                {!sourceDataUrl ? (
                  <div dir={dir} className="max-w-md text-center space-y-5">
                    <div className="w-12 h-12 rounded-xl bg-zinc-100 border border-zinc-200 flex items-center justify-center mx-auto">
                      <ImageIcon className="w-6 h-6 text-zinc-500" />
                    </div>
                    <div className="space-y-2">
                      <h3 className="text-lg font-semibold text-zinc-900">
                        {tr(
                          'הפוך כל תמונה של אותיות לפונט מוכן לשימוש',
                          'Turn any image of letters into a ready-to-use font'
                        )}
                      </h3>
                      <p className="text-sm text-zinc-600 leading-relaxed">
                        {tr(
                          'העלה צילום, סריקה או כתב יד. התוכנה תנקה את הרקע, תהפוך את האותיות לקווים חלקים ותייצר עבורך קובץ פונט ל-Word, לעיצוב ולאינטרנט.',
                          'Upload a photo, scan, or handwriting. GlyphCraft cleans the background, traces smooth curves, and exports fonts for Word, design apps, and the web.'
                        )}
                      </p>
                    </div>
                    <div className="flex items-center justify-center gap-3 text-xs text-zinc-500">
                      <span>{tr('1. העלה תמונה', '1. Upload Image')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{tr('2. בדוק ושייך תווים', '2. Assign Glyphs')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{tr('3. הורד קובץ פונט', '3. Export Font')}</span>
                    </div>
                    <div className="flex items-center justify-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 text-sm font-medium bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors"
                      >
                        {tr('בחר תמונה מהמחשב', 'Choose Image')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          resetZoom();
                          onLoadSample('hebrew');
                        }}
                        className="px-4 py-2 text-sm font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors"
                      >
                        {tr('נסה על דוגמה מוכנה', 'Try a Sample')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center">
                    {isProcessing && (
                      <div dir={dir} className="mb-3 text-xs font-medium text-[#2563EB]">
                        {tr('מעבד ומחליק אותיות...', 'Processing and smoothing glyphs...')}
                      </div>
                    )}

                    <div ref={zoomBoxRef} className="inline-block">
                      {isEraserMode && (
                        <div className="relative inline-block rounded-lg border-2 border-red-400 overflow-hidden bg-white select-none">
                          <canvas
                            ref={eraserCanvasRef}
                            onPointerDown={(e) => {
                              if (panActive || e.button === 1) return;
                              const pt = getCanvasPoint(e);
                              if (!pt) return;
                              e.currentTarget.setPointerCapture(e.pointerId);
                              isDrawingRef.current = true;
                              lastDrawPtRef.current = { x: pt.x, y: pt.y };
                              setCursorNorm({ x: pt.normX, y: pt.normY });
                              paintEraserStroke(pt, pt);
                            }}
                            onPointerMove={(e) => {
                              const pt = getCanvasPoint(e);
                              if (!pt) return;
                              setCursorNorm({ x: pt.normX, y: pt.normY });
                              if (!isDrawingRef.current || !lastDrawPtRef.current) return;
                              paintEraserStroke(lastDrawPtRef.current, pt);
                              lastDrawPtRef.current = { x: pt.x, y: pt.y };
                            }}
                            onPointerUp={finishEraserStroke}
                            onPointerCancel={finishEraserStroke}
                            onPointerLeave={() => setCursorNorm(null)}
                            style={pixelZoomStyle}
                            className={`block touch-none ${
                              panActive ? 'cursor-grab' : 'cursor-crosshair'
                            } ${!pixelZoomStyle ? 'max-w-full max-h-[540px]' : ''}`}
                          />

                          {showVectorGuide && processed && (
                            <svg
                              viewBox={`0 0 ${processed.width} ${processed.height}`}
                              className="absolute inset-0 w-full h-full pointer-events-none"
                              preserveAspectRatio="none"
                            >
                              {glyphs.map((g) => {
                                const gRaster = g.glyphMode === 'raster' && Boolean(g.rasterDataUrl);
                                return (
                                  <g
                                    key={g.id}
                                    transform={`translate(${Math.max(0, g.bbox.x - 4)}, ${Math.max(0, g.bbox.y - 4)})`}
                                  >
                                    {!gRaster && g.smoothSvgPath && (
                                      <path
                                        d={g.smoothSvgPath}
                                        fill="rgba(37, 99, 235, 0.16)"
                                        stroke="#2563EB"
                                        strokeWidth={Math.max(1.2, processed.width / 700)}
                                        fillRule="evenodd"
                                      />
                                    )}
                                    <rect
                                      x={2}
                                      y={2}
                                      width={g.bbox.width + 4}
                                      height={g.bbox.height + 4}
                                      fill="none"
                                      stroke="#2563EB"
                                      strokeWidth={Math.max(1.2, processed.width / 700)}
                                      strokeDasharray="4 3"
                                      opacity={0.55}
                                    />
                                  </g>
                                );
                              })}
                            </svg>
                          )}

                          {cursorNorm && canvasSize.w > 0 && canvasSize.h > 0 && !panActive && (
                            <div
                              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-red-600 bg-red-500/15"
                              style={{
                                left: `${cursorNorm.x * 100}%`,
                                top: `${cursorNorm.y * 100}%`,
                                width: `${(brushSize / canvasSize.w) * 100}%`,
                                height: `${(brushSize / canvasSize.h) * 100}%`,
                              }}
                            />
                          )}
                        </div>
                      )}

                      {!isEraserMode && processed && viewMode === 'original' && (
                        <img
                          src={processed.originalUpscaledDataUrl}
                          alt={tr('תמונת מקור', 'Original image')}
                          draggable={false}
                          style={pixelZoomStyle}
                          className="rounded-lg border border-zinc-200 object-contain bg-white select-none block"
                        />
                      )}

                      {!isEraserMode && processed && viewMode === 'cleaned' && (
                        <img
                          src={processed.cleanedDataUrl}
                          alt={tr('תמונה מנוקה', 'Cleaned image')}
                          draggable={false}
                          style={pixelZoomStyle}
                          className="rounded-lg border border-zinc-200 object-contain bg-white select-none block"
                        />
                      )}

                      {!isEraserMode && processed && viewMode === 'vector' && (
                        <svg
                          ref={svgRef}
                          viewBox={`0 0 ${processed.width} ${processed.height}`}
                          style={displayW && displayH ? { width: `${displayW}px`, height: `${displayH}px` } : undefined}
                          onContextMenu={(e) => {
                            if (!isSplitMode) return;
                            e.preventDefault();
                            setSplitCutMode((prev) =>
                              prev === 'vertical' || prev === 'left' || prev === 'right'
                                ? 'horizontal'
                                : 'vertical'
                            );
                          }}
                          onPointerDown={(e) => {
                            if (panActive || e.button === 1) return;
                            if (!isMergeMode) return;
                            if (e.button !== 0) return;
                            const pt = getSvgPoint(e.clientX, e.clientY);
                            if (!pt) return;
                            setMarqueeDrag({
                              startX: pt.x,
                              startY: pt.y,
                              curX: pt.x,
                              curY: pt.y,
                              clientStartX: e.clientX,
                              clientStartY: e.clientY,
                              shiftKey: e.shiftKey,
                            });
                          }}
                          onPointerMove={(e) => {
                            if (isSplitMode) {
                              const pt = getSvgPoint(e.clientX, e.clientY);
                              if (!pt) {
                                setSplitHover(null);
                                return;
                              }
                              const hit = glyphs.find(
                                (g) =>
                                  pt.x >= g.bbox.x - 4 &&
                                  pt.x <= g.bbox.x + g.bbox.width + 4 &&
                                  pt.y >= g.bbox.y - 4 &&
                                  pt.y <= g.bbox.y + g.bbox.height + 4
                              );
                              if (!hit) {
                                setSplitHover(null);
                              } else {
                                setSplitHover({
                                  glyphId: hit.id,
                                  ratioX: Math.max(
                                    0.08,
                                    Math.min(0.92, (pt.x - hit.bbox.x) / Math.max(1, hit.bbox.width))
                                  ),
                                  ratioY: Math.max(
                                    0.08,
                                    Math.min(0.92, (pt.y - hit.bbox.y) / Math.max(1, hit.bbox.height))
                                  ),
                                });
                              }
                              return;
                            }
                            if (!isMergeMode || !marqueeDrag) return;
                            const pt = getSvgPoint(e.clientX, e.clientY);
                            if (!pt) return;
                            const dist = Math.hypot(
                              e.clientX - marqueeDrag.clientStartX,
                              e.clientY - marqueeDrag.clientStartY
                            );
                            if (dist > 5 && svgRef.current && !svgRef.current.hasPointerCapture(e.pointerId)) {
                              try {
                                svgRef.current.setPointerCapture(e.pointerId);
                              } catch {
                                // Ignore pointer capture errors
                              }
                            }
                            setMarqueeDrag((prev) =>
                              prev
                                ? { ...prev, curX: pt.x, curY: pt.y, shiftKey: e.shiftKey || prev.shiftKey }
                                : null
                            );
                          }}
                          onPointerLeave={() => {
                            if (isSplitMode) setSplitHover(null);
                          }}
                          onPointerUp={(e) => {
                            if (!isMergeMode || !marqueeDrag) return;
                            const dist = Math.hypot(
                              e.clientX - marqueeDrag.clientStartX,
                              e.clientY - marqueeDrag.clientStartY
                            );
                            if (svgRef.current?.hasPointerCapture(e.pointerId)) {
                              try {
                                svgRef.current.releasePointerCapture(e.pointerId);
                              } catch {
                                // Ignore release errors
                              }
                            }
                            if (dist > 5 && marqueeIntersectingIds.size > 0) {
                              suppressNextSvgClickRef.current = true;
                              setTimeout(() => {
                                suppressNextSvgClickRef.current = false;
                              }, 0);
                              const hitIds = Array.from(marqueeIntersectingIds);
                              if (marqueeDrag.shiftKey || e.shiftKey) {
                                setSelectedGlyphIds((prev) => Array.from(new Set([...prev, ...hitIds])));
                              } else {
                                setSelectedGlyphIds(hitIds);
                              }
                            } else if (dist > 5) {
                              suppressNextSvgClickRef.current = true;
                              setTimeout(() => {
                                suppressNextSvgClickRef.current = false;
                              }, 0);
                              if (!marqueeDrag.shiftKey && !e.shiftKey) {
                                setSelectedGlyphIds([]);
                              }
                            }
                            setMarqueeDrag(null);
                          }}
                          onPointerCancel={() => setMarqueeDrag(null)}
                          className={`rounded-lg border select-none block ${
                            panActive
                              ? 'border-zinc-300 cursor-grab'
                              : isSplitMode
                                ? 'border-amber-500 cursor-crosshair'
                                : isMergeMode
                                  ? 'border-[#2563EB] cursor-crosshair touch-none'
                                  : 'border-zinc-200'
                          } ${fontMode === 'raster' ? 'raster-checker-bg' : 'bg-white'}`}
                        >
                          {glyphs.map((g, idx) => {
                            const gRaster = g.glyphMode === 'raster' && Boolean(g.rasterDataUrl);
                            const isPartSelected =
                              isMergeMode &&
                              (selectedGlyphIds.includes(g.id) || marqueeIntersectingIds.has(g.id));
                            const isSplitTarget = isSplitMode && splitHover?.glyphId === g.id;
                            const strokeW = Math.max(1.5, processed.width / 650);

                            return (
                              <g
                                key={g.id}
                                transform={`translate(${Math.max(0, g.bbox.x - 4)}, ${Math.max(0, g.bbox.y - 4)})`}
                                onClick={(e) => {
                                  if (panActive) return;
                                  if (suppressNextSvgClickRef.current) return;
                                  if (isSplitMode) {
                                    e.stopPropagation();
                                    const pt = getSvgPoint(e.clientX, e.clientY);
                                    if (splitCutMode === 'vertical') {
                                      const rx = pt
                                        ? Math.max(0.08, Math.min(0.92, (pt.x - g.bbox.x) / Math.max(1, g.bbox.width)))
                                        : 0.5;
                                      onSplitGlyph(g.id, rx, 'vertical');
                                    } else if (splitCutMode === 'horizontal') {
                                      const ry = pt
                                        ? Math.max(0.08, Math.min(0.92, (pt.y - g.bbox.y) / Math.max(1, g.bbox.height)))
                                        : 0.5;
                                      onSplitGlyph(g.id, ry, 'horizontal');
                                    } else {
                                      const axis: SplitAxis =
                                        splitCutMode === 'top' || splitCutMode === 'bottom'
                                          ? 'horizontal'
                                          : 'vertical';
                                      onSplitGlyph(g.id, undefined, axis, splitCutMode);
                                    }
                                    setSplitHover(null);
                                    return;
                                  }
                                  if (isMergeMode) {
                                    e.stopPropagation();
                                    setSelectedGlyphIds((prev) =>
                                      prev.includes(g.id)
                                        ? prev.filter((id) => id !== g.id)
                                        : [...prev, g.id]
                                    );
                                    return;
                                  }
                                  if (e.shiftKey && glyphs.length > 1) {
                                    e.stopPropagation();
                                    setIsMergeMode(true);
                                    setSelectedGlyphIds([g.id]);
                                    return;
                                  }
                                  onSelectGlyph(g.id);
                                }}
                                className={
                                  panActive ? 'cursor-grab' : isSplitMode ? 'cursor-crosshair group' : 'cursor-pointer group'
                                }
                              >
                                <rect
                                  x={0}
                                  y={0}
                                  width={g.bbox.width + 8}
                                  height={g.bbox.height + 8}
                                  fill={
                                    isPartSelected
                                      ? 'rgba(16, 185, 129, 0.14)'
                                      : isSplitTarget
                                        ? 'rgba(245, 158, 11, 0.10)'
                                        : 'transparent'
                                  }
                                />
                                {gRaster && g.rasterDataUrl ? (
                                  <image
                                    href={g.rasterDataUrl}
                                    x={4}
                                    y={4}
                                    width={g.bbox.width}
                                    height={g.bbox.height}
                                    preserveAspectRatio="none"
                                    opacity={g.enabled ? 1 : 0.35}
                                  />
                                ) : (
                                  <path
                                    d={g.smoothSvgPath}
                                    fill={
                                      isPartSelected
                                        ? '#065F46'
                                        : g.enabled
                                          ? '#09090B'
                                          : '#A1A1AA'
                                    }
                                    fillRule="evenodd"
                                  />
                                )}
                                <rect
                                  x={2}
                                  y={2}
                                  width={g.bbox.width + 4}
                                  height={g.bbox.height + 4}
                                  fill="none"
                                  stroke={
                                    isPartSelected
                                      ? '#059669'
                                      : isSplitTarget
                                        ? '#D97706'
                                        : '#2563EB'
                                  }
                                  strokeWidth={isPartSelected || isSplitTarget ? strokeW * 1.8 : strokeW}
                                  strokeDasharray={isPartSelected || isSplitTarget ? undefined : '4 3'}
                                  opacity={isPartSelected || isSplitTarget ? 1 : 0.7}
                                  className="group-hover:opacity-100"
                                />
                                {isSplitTarget && splitHover && (
                                  <>
                                    {(splitCutMode === 'vertical' ||
                                      splitCutMode === 'left' ||
                                      splitCutMode === 'right') && (
                                      <line
                                        x1={
                                          4 +
                                          g.bbox.width *
                                            (splitCutMode === 'vertical'
                                              ? splitHover.ratioX
                                              : splitCutMode === 'left'
                                                ? 0.32
                                                : 0.68)
                                        }
                                        y1={-2}
                                        x2={
                                          4 +
                                          g.bbox.width *
                                            (splitCutMode === 'vertical'
                                              ? splitHover.ratioX
                                              : splitCutMode === 'left'
                                                ? 0.32
                                                : 0.68)
                                        }
                                        y2={g.bbox.height + 10}
                                        stroke="#DC2626"
                                        strokeWidth={strokeW * 2.2}
                                        strokeDasharray={splitCutMode === 'vertical' ? '5 3' : '3 3'}
                                        pointerEvents="none"
                                      />
                                    )}
                                    {(splitCutMode === 'horizontal' ||
                                      splitCutMode === 'top' ||
                                      splitCutMode === 'bottom') && (
                                      <line
                                        x1={-2}
                                        y1={
                                          4 +
                                          g.bbox.height *
                                            (splitCutMode === 'horizontal'
                                              ? splitHover.ratioY
                                              : splitCutMode === 'top'
                                                ? 0.32
                                                : 0.68)
                                        }
                                        x2={g.bbox.width + 10}
                                        y2={
                                          4 +
                                          g.bbox.height *
                                            (splitCutMode === 'horizontal'
                                              ? splitHover.ratioY
                                              : splitCutMode === 'top'
                                                ? 0.32
                                                : 0.68)
                                        }
                                        stroke="#DC2626"
                                        strokeWidth={strokeW * 2.2}
                                        strokeDasharray={splitCutMode === 'horizontal' ? '5 3' : '3 3'}
                                        pointerEvents="none"
                                      />
                                    )}
                                  </>
                                )}
                                <text
                                  x={4}
                                  y={-4}
                                  fill={isPartSelected ? '#059669' : isSplitTarget ? '#D97706' : '#2563EB'}
                                  fontSize={Math.max(14, Math.round(processed.height / 32))}
                                  fontFamily="JetBrains Mono, monospace"
                                  fontWeight="700"
                                >
                                  {isPartSelected ? `✓ ${idx}` : `${idx}: ${g.char}`}
                                </text>
                              </g>
                            );
                          })}

                          {mergedPreviewBox && (
                            <rect
                              x={Math.max(1, mergedPreviewBox.x - 6)}
                              y={Math.max(1, mergedPreviewBox.y - 6)}
                              width={mergedPreviewBox.width + 12}
                              height={mergedPreviewBox.height + 12}
                              fill="rgba(37, 99, 235, 0.06)"
                              stroke="#EA580C"
                              strokeWidth={Math.max(2, processed.width / 420)}
                              strokeDasharray="8 5"
                              pointerEvents="none"
                            />
                          )}

                          {marqueeRect && (
                            <rect
                              x={marqueeRect.x}
                              y={marqueeRect.y}
                              width={marqueeRect.width}
                              height={marqueeRect.height}
                              fill="rgba(37, 99, 235, 0.14)"
                              stroke="#2563EB"
                              strokeWidth={Math.max(1.5, processed.width / 550)}
                              strokeDasharray="6 4"
                              pointerEvents="none"
                            />
                          )}

                          {glyphs.length === 0 && boxes.length === 0 && (
                            <text
                              x={processed.width / 2}
                              y={processed.height / 2}
                              textAnchor="middle"
                              fill="#71717A"
                              fontSize="24"
                            >
                              {tr(
                                'לא זוהו אותיות. נסה לשנות את "איכות התמונה המקורית" או את כפתור ההיפוך.',
                                'No glyphs detected. Try changing "Source Image Quality" or toggling Invert.'
                              )}
                            </text>
                          )}
                        </svg>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </section>
    </div>
  );
};
