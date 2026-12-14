import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Upload,
  SlidersHorizontal,
  Image as ImageIcon,
  Wand2,
  RotateCcw,
  Eraser,
  Undo2,
  Check,
} from 'lucide-react';
import type {
  BoundingBox,
  ExtractedGlyph,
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
  onChangeSingleGlyphMode: (single: boolean) => void;
  onChangeDirection: (dir: 'rtl' | 'ltr') => void;
  onRunAiRecognize: () => void;
  onGoToGlyphEditor: () => void;
  onSelectGlyph: (glyphId: string) => void;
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
  onChangeSingleGlyphMode,
  onChangeDirection,
  onRunAiRecognize,
  onGoToGlyphEditor,
  onSelectGlyph,
  onApplyErasedSourceImage,
  onUndoErasedSourceImage,
  onResetErasedSourceImage,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const eraserCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const lastDrawPtRef = useRef<{ x: number; y: number } | null>(null);
  const [viewMode, setViewMode] = useState<'vector' | 'cleaned' | 'original'>('vector');
  const [isDragging, setIsDragging] = useState(false);
  const [isEraserMode, setIsEraserMode] = useState(false);
  const [brushSize, setBrushSize] = useState(24);
  const [showVectorGuide, setShowVectorGuide] = useState(true);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [cursorNorm, setCursorNorm] = useState<{ x: number; y: number } | null>(null);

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
    if (file && file.type.startsWith('image/')) {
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
      <aside className="bg-white border border-zinc-200 rounded-xl p-5 space-y-6">
        {/* Upload & Quick Samples */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-900">מקור תמונה</h2>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] transition-colors whitespace-nowrap"
            >
              החלף תמונה
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadFile(f);
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer border border-dashed rounded-lg p-4 text-center transition-colors ${
              isDragging
                ? 'border-[#2563EB] bg-blue-50/50'
                : 'border-zinc-300 hover:border-zinc-400 bg-zinc-50/60'
            }`}
          >
            <Upload className="w-5 h-5 mx-auto text-zinc-500 mb-2" />
            <p className="text-sm font-medium text-zinc-800">גרור תמונה לכאן או לחץ לבחירה</p>
            <p className="text-xs text-zinc-500 mt-1">PNG, JPG, WebP — כולל צילומים מטושטשים או סריקות</p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onLoadSample('hebrew')}
              className="px-3 py-2 text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors whitespace-nowrap"
            >
              דוגמה מטושטשת (עברית)
            </button>
            <button
              type="button"
              onClick={() => onLoadSample('latin')}
              className="px-3 py-2 text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200/80 rounded-lg transition-colors whitespace-nowrap"
            >
              דוגמה מטושטשת (אנגלית)
            </button>
          </div>
        </div>

        <hr className="border-zinc-200" />

        {/* Mode & Reading Direction */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-600">מצב חילוץ</span>
          </div>
          <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 rounded-lg">
            <button
              type="button"
              onClick={() => onChangeSingleGlyphMode(false)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                !singleGlyphMode ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              גיליון אותיות שלם
            </button>
            <button
              type="button"
              onClick={() => onChangeSingleGlyphMode(true)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                singleGlyphMode ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              אות / סמל בודד
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 rounded-lg">
            <button
              type="button"
              onClick={() => onChangeDirection('rtl')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                direction === 'rtl' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              כיוון עברית (RTL)
            </button>
            <button
              type="button"
              onClick={() => onChangeDirection('ltr')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                direction === 'ltr' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              כיוון לטינית (LTR)
            </button>
          </div>
        </div>

        <hr className="border-zinc-200" />

        {/* Restoration Presets */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900 flex items-center gap-1.5">
              <SlidersHorizontal className="w-4 h-4 text-zinc-500" />
              <span>שחזור והחלקת עקומות</span>
            </h3>
            <button
              type="button"
              onClick={() => applyPreset('blurry')}
              title="איפוס לברירת מחדל לתמונות מטושטשות"
              className="text-xs text-zinc-500 hover:text-zinc-900 flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>איפוס</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset('blurry')}
              className="px-2 py-1.5 text-xs font-medium rounded-md border border-zinc-200 hover:border-zinc-300 bg-zinc-50 text-zinc-700 whitespace-nowrap"
            >
              טשטוש כבד
            </button>
            <button
              type="button"
              onClick={() => applyPreset('scan')}
              className="px-2 py-1.5 text-xs font-medium rounded-md border border-zinc-200 hover:border-zinc-300 bg-zinc-50 text-zinc-700 whitespace-nowrap"
            >
              סריקה רגילה
            </button>
            <button
              type="button"
              onClick={() => applyPreset('crisp')}
              className="px-2 py-1.5 text-xs font-medium rounded-md border border-zinc-200 hover:border-zinc-300 bg-zinc-50 text-zinc-700 whitespace-nowrap"
            >
              מקור חד
            </button>
          </div>

          {/* Sliders */}
          <div className="space-y-3 pt-1">
            <label className="block space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-zinc-700">הגדלת רזולוציה (Upscale)</span>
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
                <span className="text-zinc-700">סינון רעש וגבשושים ראשוני</span>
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
                <span className="text-zinc-700">חידוד שוליים (Unsharp Mask)</span>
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
                <span className="text-zinc-700">ניקוי שיניים ושבבים (Despeckle)</span>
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
              <span className="block text-xs text-zinc-700">שיטת הפרדת רקע (Threshold)</span>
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
                    {mode === 'adaptive' ? 'אדפטיבי' : mode === 'otsu' ? 'אוטומטי' : 'ידני'}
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
                    <span>רגישות תאורה</span>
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

            <label className="flex items-center justify-between pt-1 cursor-pointer">
              <span className="text-xs text-zinc-700">טקסט בהיר על רקע כהה (היפוך)</span>
              <input
                type="checkbox"
                checked={cleanup.invert}
                onChange={(e) => onChangeCleanup({ ...cleanup, invert: e.target.checked })}
                className="w-4 h-4 accent-[#2563EB] rounded"
              />
            </label>
          </div>
        </div>

        <hr className="border-zinc-200" />

        {/* Vector Curve Smoothing */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-zinc-900">החלקת וקטור (Potrace + Bezier)</h3>

          <label className="block space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-zinc-700">הסרת גבשושים ועקומות רועדות</span>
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
              <span className="text-zinc-700">עיגול פינות (AlphaMax)</span>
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
              <span className="text-zinc-700">יישור קווים אנכיים/אופקיים</span>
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
              <span className="text-zinc-700">סינון לכלוך זעיר (TurdSize)</span>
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
              <span className="text-zinc-700">גודל אותיות כללי (Cap Height)</span>
              <span className="font-mono tabular-nums text-zinc-500">{smooth.targetCapHeight} UPM</span>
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

          <label className="block space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-zinc-700">עובי גליפים כללי (Font Weight)</span>
              <span className="font-mono tabular-nums text-zinc-500" dir="ltr">
                {(smooth.fontWeightDelta ?? 0) === 0
                  ? 'רגיל (0)'
                  : (smooth.fontWeightDelta ?? 0) > 0
                  ? `עבה +${smooth.fontWeightDelta}`
                  : `דק ${smooth.fontWeightDelta}`}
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

          <label className="flex items-center justify-between pt-1 cursor-pointer">
            <span className="text-xs text-zinc-700">חריגה אופטית לעגולות (ס, ע, ם)</span>
            <input
              type="checkbox"
              checked={smooth.opticalOvershoot !== false}
              onChange={(e) =>
                onChangeSmooth({ ...smooth, opticalOvershoot: e.target.checked })
              }
              className="w-4 h-4 accent-[#2563EB] rounded"
            />
          </label>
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
                וקטור מוחלק + תיבות
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEraserMode(false);
                  setViewMode('cleaned');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  !isEraserMode && viewMode === 'cleaned'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                תמונה מנוקה
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEraserMode(false);
                  setViewMode('original');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  !isEraserMode && viewMode === 'original'
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                תמונת מקור
              </button>
            </div>

            {sourceDataUrl && (
              <button
                type="button"
                onClick={() => setIsEraserMode((v) => !v)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                  isEraserMode
                    ? 'border-red-600 bg-red-600 text-white'
                    : 'border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800'
                }`}
                title="מחק חלקים לא רצויים ישירות מהתמונה כדי להימנע מרווחים גדולים"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>{isEraserMode ? 'מחק פעיל' : 'מחק מהתמונה'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {processed && (
              <div className="text-xs text-zinc-500 flex items-center gap-2 font-mono tabular-nums">
                <span>
                  {processed.width}×{processed.height}px
                </span>
                <span aria-hidden="true">·</span>
                <span>{glyphs.length} גליפים זוהו</span>
              </div>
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
                  <span>{isRecognizingAi ? 'מזהה תווים...' : 'זיהוי אותיות אוטומטי (AI)'}</span>
                </button>
                <button
                  type="button"
                  onClick={onGoToGlyphEditor}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>המשך לעורך הגליפים</span>
                </button>
              </>
            )}
          </div>
        </div>

        {isEraserMode && sourceDataUrl && (
          <div className="px-5 py-2.5 bg-red-50/75 border-b border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-4 flex-wrap">
              <span className="font-semibold text-red-950">
                גרור על התמונה כדי למחוק כתמים, מסגרות או חלקי אות מיותרים (מתעדכן אוטומטית בווקטור):
              </span>
              <label className="flex items-center gap-2 text-red-950">
                <span>גודל מברשת:</span>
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
                <span>הצג קווי וקטור לזיהוי אזורים</span>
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
                <span>בטל משיכה</span>
              </button>
              <button
                type="button"
                disabled={!canResetErase}
                onClick={onResetErasedSourceImage}
                className="px-2.5 py-1 text-xs font-medium border border-red-300 bg-white hover:bg-red-50 text-red-900 rounded-md flex items-center gap-1 disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>אפס תמונה מקורית</span>
              </button>
              <button
                type="button"
                onClick={() => setIsEraserMode(false)}
                className="px-2.5 py-1 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-md flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                <span>סיום</span>
              </button>
            </div>
          </div>
        )}

        {aiMessage && (
          <div className="px-5 py-2.5 bg-blue-50/70 border-b border-blue-100 text-xs text-blue-900">
            {aiMessage}
          </div>
        )}

        {/* Canvas Body */}
        <div className="p-6 vector-grid-bg min-h-[540px] flex items-center justify-center relative">
          {!sourceDataUrl ? (
            <div className="max-w-md text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-zinc-100 border border-zinc-200 flex items-center justify-center mx-auto">
                <ImageIcon className="w-6 h-6 text-zinc-500" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-zinc-900">העלה תמונה מטושטשת או סריקת אותיות</h3>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  המערכת תגדיל את התמונה, תנקה רעשים ושוליים מזוגזגים, תמיר את האותיות לעקומות בזייה חלקות ללא גבשושים באמצעות Potrace, ותבנה עבורך פונט בכל הפורמטים.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-sm font-medium bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors"
                >
                  בחר תמונה מהמחשב
                </button>
                <button
                  type="button"
                  onClick={() => onLoadSample('hebrew')}
                  className="px-4 py-2 text-sm font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors"
                >
                  נסה על דוגמה מטושטשת
                </button>
              </div>
            </div>
          ) : (
            <div className="w-full flex flex-col items-center">
              {isProcessing && (
                <div className="mb-3 text-xs font-medium text-[#2563EB]">מעבד ומחליק עקומות...</div>
              )}

              {isEraserMode && (
                <div className="relative inline-block rounded-lg border-2 border-red-400 shadow-xs overflow-hidden bg-white select-none">
                  <canvas
                    ref={eraserCanvasRef}
                    onPointerDown={(e) => {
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
                    className="max-w-full max-h-[580px] block cursor-crosshair touch-none"
                  />

                  {showVectorGuide && processed && (
                    <svg
                      viewBox={`0 0 ${processed.width} ${processed.height}`}
                      className="absolute inset-0 w-full h-full pointer-events-none"
                      preserveAspectRatio="none"
                    >
                      {glyphs.map((g) => (
                        <g
                          key={g.id}
                          transform={`translate(${Math.max(0, g.bbox.x - 4)}, ${Math.max(0, g.bbox.y - 4)})`}
                        >
                          <path
                            d={g.smoothSvgPath}
                            fill="rgba(37, 99, 235, 0.16)"
                            stroke="#2563EB"
                            strokeWidth={Math.max(1.2, processed.width / 700)}
                            fillRule="evenodd"
                          />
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
                      ))}
                    </svg>
                  )}

                  {cursorNorm && canvasSize.w > 0 && canvasSize.h > 0 && (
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
                  alt="תמונת מקור"
                  className="max-w-full max-h-[580px] rounded-lg border border-zinc-200 shadow-xs object-contain bg-white"
                />
              )}

              {!isEraserMode && processed && viewMode === 'cleaned' && (
                <img
                  src={processed.cleanedDataUrl}
                  alt="תמונה מנוקה"
                  className="max-w-full max-h-[580px] rounded-lg border border-zinc-200 shadow-xs object-contain bg-white"
                />
              )}

              {!isEraserMode && processed && viewMode === 'vector' && (
                <div className="w-full flex justify-center">
                  <svg
                    viewBox={`0 0 ${processed.width} ${processed.height}`}
                    className="max-w-full max-h-[580px] bg-white rounded-lg border border-zinc-200 shadow-xs"
                  >
                    {glyphs.map((g, idx) => (
                      <g
                        key={g.id}
                        transform={`translate(${Math.max(0, g.bbox.x - 4)}, ${Math.max(0, g.bbox.y - 4)})`}
                        onClick={() => onSelectGlyph(g.id)}
                        className="cursor-pointer group"
                      >
                        <rect
                          x={0}
                          y={0}
                          width={g.bbox.width + 8}
                          height={g.bbox.height + 8}
                          fill="transparent"
                        />
                        <path
                          d={g.smoothSvgPath}
                          fill={g.enabled ? '#09090B' : '#A1A1AA'}
                          fillRule="evenodd"
                        />
                        <rect
                          x={2}
                          y={2}
                          width={g.bbox.width + 4}
                          height={g.bbox.height + 4}
                          fill="none"
                          stroke="#2563EB"
                          strokeWidth={Math.max(1.5, processed.width / 650)}
                          strokeDasharray="4 3"
                          opacity={0.7}
                          className="group-hover:opacity-100"
                        />
                        <text
                          x={4}
                          y={-4}
                          fill="#2563EB"
                          fontSize={Math.max(14, Math.round(processed.height / 32))}
                          fontFamily="JetBrains Mono, monospace"
                          fontWeight="600"
                        >
                          {idx}: {g.char}
                        </text>
                      </g>
                    ))}
                    {glyphs.length === 0 && boxes.length === 0 && (
                      <text
                        x={processed.width / 2}
                        y={processed.height / 2}
                        textAnchor="middle"
                        fill="#71717A"
                        fontSize="24"
                      >
                        לא זוהו גליפים. נסה להתאים את סף ההפרדה או לכבות היפוך צבע.
                      </text>
                    )}
                  </svg>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
