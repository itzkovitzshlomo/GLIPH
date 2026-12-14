import React, { useMemo, useState } from 'react';
import {
  Eye,
  Layers,
  Sparkles,
  Check,
  Ban,
  Search,
  PenTool,
  Scissors,
  Merge,
  Minus,
  Plus,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import { measureSvgPathBounds } from '../lib/vectorSmoother';
import type { ExtractedGlyph, VectorSmoothSettings } from '../types/font';

const HEBREW_22 = Array.from('אבגדהוזחטיכלמנסעפצקרשת');
const HEBREW_5_SOFIOT = Array.from('ךםןףץ');

interface StageGlyphGridProps {
  glyphs: ExtractedGlyph[];
  smoothSettings: VectorSmoothSettings;
  isRecognizingAi: boolean;
  onUpdateGlyph: (id: string, patch: Partial<ExtractedGlyph>) => void;
  onChangeSmooth: (next: VectorSmoothSettings) => void;
  onBulkAssignSequence: (sequence: string) => void;
  onRunAiRecognize: () => void;
  onGoToPreview: () => void;
  onOpenContourEditor: (glyphId: string) => void;
  onSplitGlyph: (glyphId: string) => void;
  onMergeWithNext: (glyphId: string) => void;
  onDeleteGlyph: (glyphId: string) => void;
}

export const StageGlyphGrid: React.FC<StageGlyphGridProps> = ({
  glyphs,
  smoothSettings,
  isRecognizingAi,
  onUpdateGlyph,
  onChangeSmooth,
  onBulkAssignSequence,
  onRunAiRecognize,
  onGoToPreview,
  onOpenContourEditor,
  onSplitGlyph,
  onMergeWithNext,
  onDeleteGlyph,
}) => {
  const [selectedId, setSelectedId] = useState<string>(glyphs[0]?.id ?? '');
  const [searchQuery, setSearchQuery] = useState('');
  const [showRawOverlay, setShowRawOverlay] = useState(true);
  const [customSequence, setCustomSequence] = useState('');

  const selectedGlyph = useMemo(
    () => glyphs.find((g) => g.id === selectedId) ?? glyphs[0] ?? null,
    [glyphs, selectedId]
  );

  const filteredGlyphs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return glyphs;
    return glyphs.filter(
      (g) => g.char.toLowerCase().includes(q) || g.name.toLowerCase().includes(q)
    );
  }, [glyphs, searchQuery]);

  const diagnostics = useMemo(() => {
    const enabledChars = new Set(glyphs.filter((g) => g.enabled).map((g) => g.char));
    const missingBase = HEBREW_22.filter((ch) => !enabledChars.has(ch));
    const missingSofiot = HEBREW_5_SOFIOT.filter((ch) => !enabledChars.has(ch));
    const weights = glyphs
      .filter((g) => g.enabled && (g.strokeWeightPx ?? 0) > 0)
      .map((g) => g.strokeWeightPx as number)
      .sort((a, b) => a - b);
    const medianStroke = weights.length > 0 ? weights[Math.floor(weights.length / 2)] : 0;
    const selfIntersectionGlyphs = glyphs.filter((g) => g.enabled && g.hasSelfIntersection).length;
    return {
      basePresent: 22 - missingBase.length,
      sofiotPresent: 5 - missingSofiot.length,
      missingAll: [...missingBase, ...missingSofiot],
      medianStroke,
      selfIntersectionGlyphs,
    };
  }, [glyphs]);

  if (glyphs.length === 0) {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-2">
        <p className="text-base font-semibold text-zinc-900">אין גליפים להצגה עדיין</p>
        <p className="text-sm text-zinc-500">חזור ללשונית העלאה וניקוי והעלה תמונה או טען דוגמה.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="חפש תו..."
              className="pr-8 pl-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB] w-36"
            />
          </div>

          <button
            type="button"
            onClick={() => onBulkAssignSequence('אבגדהוזחטיכךלמםנןסעפףצץקרשת')}
            className="px-3 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 rounded-lg transition-colors whitespace-nowrap"
          >
            מלא א-ת + סופיות (27)
          </button>
          <button
            type="button"
            onClick={() => onBulkAssignSequence('אבגדהוזחטיכלמנסעפצקרשת')}
            className="px-3 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 rounded-lg transition-colors whitespace-nowrap"
          >
            מלא א-ת (22)
          </button>
          <button
            type="button"
            onClick={() => onBulkAssignSequence('ABCDEFGHIJKLMNOPQRSTUVWXYZ')}
            className="px-3 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 rounded-lg transition-colors whitespace-nowrap"
          >
            מלא A-Z לפי סדר
          </button>
          <button
            type="button"
            onClick={() => onBulkAssignSequence('0123456789')}
            className="px-3 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 rounded-lg transition-colors whitespace-nowrap"
          >
            מלא 0-9
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (customSequence.trim()) {
                onBulkAssignSequence(customSequence.replace(/\s+/g, ''));
              }
            }}
            className="flex items-center gap-1"
          >
            <input
              type="text"
              value={customSequence}
              onChange={(e) => setCustomSequence(e.target.value)}
              placeholder="רצף תווים מותאם..."
              className="px-2.5 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB] w-36"
            />
            <button
              type="submit"
              className="px-2.5 py-1.5 text-xs font-medium border border-zinc-200 hover:bg-zinc-50 rounded-lg text-zinc-700"
            >
              החל
            </button>
          </form>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5 border border-zinc-200 rounded-lg px-2 py-1 bg-zinc-50">
            <span className="text-[11px] text-zinc-600 whitespace-nowrap">גודל כל האותיות:</span>
            <button
              type="button"
              onClick={() =>
                onChangeSmooth({
                  ...smoothSettings,
                  targetCapHeight: Math.max(450, smoothSettings.targetCapHeight - 25),
                })
              }
              className="p-1 rounded hover:bg-zinc-200/80 text-zinc-700"
              title="הקטן את כל האותיות בפונט"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="text-xs font-mono tabular-nums text-zinc-900 min-w-[44px] text-center">
              {smoothSettings.targetCapHeight}
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeSmooth({
                  ...smoothSettings,
                  targetCapHeight: Math.min(900, smoothSettings.targetCapHeight + 25),
                })
              }
              className="p-1 rounded hover:bg-zinc-200/80 text-zinc-700"
              title="הגדל את כל האותיות בפונט"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 border border-zinc-200 rounded-lg px-2 py-1 bg-zinc-50">
            <span className="text-[11px] text-zinc-600 whitespace-nowrap">עובי כללי:</span>
            <button
              type="button"
              onClick={() =>
                onChangeSmooth({
                  ...smoothSettings,
                  fontWeightDelta: Math.max(-5, (smoothSettings.fontWeightDelta ?? 0) - 1),
                })
              }
              className="p-1 rounded hover:bg-zinc-200/80 text-zinc-700"
              title="דקק את כל האותיות בפונט"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="text-xs font-mono tabular-nums text-zinc-900 min-w-[38px] text-center" dir="ltr">
              {(smoothSettings.fontWeightDelta ?? 0) > 0
                ? `+${smoothSettings.fontWeightDelta}`
                : smoothSettings.fontWeightDelta ?? 0}
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeSmooth({
                  ...smoothSettings,
                  fontWeightDelta: Math.min(6, (smoothSettings.fontWeightDelta ?? 0) + 1),
                })
              }
              className="p-1 rounded hover:bg-zinc-200/80 text-zinc-700"
              title="עבה את כל האותיות בפונט"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          <button
            type="button"
            disabled={isRecognizingAi}
            onClick={onRunAiRecognize}
            className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg text-zinc-800 flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{isRecognizingAi ? 'מזהה...' : 'זיהוי אוטומטי (AI)'}</span>
          </button>
          <button
            type="button"
            onClick={onGoToPreview}
            className="px-3.5 py-1.5 text-xs font-medium bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>בדיקת פונט חי</span>
          </button>
        </div>
      </div>

      {/* Hebrew Unicode Coverage & Geometry Strip */}
      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3 flex-wrap text-zinc-700">
          <span className="font-medium text-zinc-900">כיסוי א״ב עברי:</span>
          <span className="font-mono tabular-nums">
            {diagnostics.basePresent}/22 אותיות · {diagnostics.sofiotPresent}/5 סופיות (ך ם ן ף ץ)
          </span>
          {diagnostics.missingAll.length > 0 && (
            <span className="text-zinc-500">
              חסרות: <span className="font-semibold text-zinc-800">{diagnostics.missingAll.join(' ')}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-4 text-zinc-600 font-mono tabular-nums">
          {diagnostics.medianStroke > 0 && (
            <span>חציון עובי קו: {diagnostics.medianStroke.toFixed(1)}px</span>
          )}
          {diagnostics.selfIntersectionGlyphs > 0 && (
            <span className="text-amber-700 font-sans font-medium flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{diagnostics.selfIntersectionGlyphs} גליפים עם הצטלבות עצמית</span>
            </span>
          )}
        </div>
      </div>

      {/* Main Split: Grid + Precision Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-6 items-start">
        {/* Glyph Grid */}
        <div className="bg-white border border-zinc-200 rounded-xl p-4">
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-3">
            {filteredGlyphs.map((g) => {
              const isSelected = selectedGlyph?.id === g.id;
              const vbWidth = Math.max(820, g.advanceWidth + 60);

              return (
                <div
                  key={g.id}
                  onClick={() => setSelectedId(g.id)}
                  className={`group cursor-pointer rounded-lg border p-2.5 transition-colors flex flex-col justify-between ${
                    isSelected
                      ? 'border-[#2563EB] bg-blue-50/30'
                      : 'border-zinc-200 hover:border-zinc-300 bg-white'
                  } ${!g.enabled ? 'opacity-45' : ''}`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <input
                      type="text"
                      maxLength={2}
                      value={g.char}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const val = e.target.value;
                        const cp = val.codePointAt(0) ?? g.unicode;
                        onUpdateGlyph(g.id, {
                          char: val,
                          unicode: cp,
                          name: `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`,
                        });
                      }}
                      className="w-9 h-7 text-center text-sm font-bold text-zinc-900 bg-zinc-100 border border-zinc-200 rounded focus:outline-none focus:border-[#2563EB]"
                      aria-label="תו מוקצה לגליף"
                    />
                    <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                      U+{g.unicode.toString(16).toUpperCase().padStart(4, '0')}
                    </span>
                  </div>

                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(g.id);
                      onOpenContourEditor(g.id);
                    }}
                    title="לחץ לעריכת קווי מתאר, פיצול ומיקום בשורה"
                    className="h-24 vector-grid-bg rounded border border-zinc-100 hover:border-[#2563EB] flex items-center justify-center p-1.5 transition-colors"
                  >
                    <svg viewBox={`-30 -920 ${vbWidth} 1200`} className="w-full h-full">
                      <line
                        x1={-30}
                        y1={-700}
                        x2={vbWidth - 30}
                        y2={-700}
                        stroke="#93C5FD"
                        strokeWidth={6}
                        strokeDasharray="18 14"
                        opacity={0.75}
                      />
                      <line
                        x1={-30}
                        y1={0}
                        x2={vbWidth - 30}
                        y2={0}
                        stroke="#22C55E"
                        strokeWidth={7}
                        opacity={0.55}
                      />
                      <g transform="scale(1, -1)">
                        <path d={g.fontPathD} fill="#09090B" fillRule="evenodd" />
                      </g>
                    </svg>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500 font-mono tabular-nums">
                    <span className="flex items-center gap-1">
                      <span>{g.nodeCountSmooth} צמתים</span>
                      {g.hasSelfIntersection && (
                        <AlertTriangle
                          className="w-3 h-3 text-amber-600"
                          aria-label="זוהתה הצטלבות עצמית בקונטור"
                        />
                      )}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateGlyph(g.id, { enabled: !g.enabled });
                        }}
                        className="text-zinc-400 hover:text-zinc-900"
                        title={g.enabled ? 'כלול בפונט (הסתר מייצוא)' : 'מוחרג מייצוא (הפעל)'}
                      >
                        {g.enabled ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Ban className="w-3.5 h-3.5 text-zinc-400" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteGlyph(g.id);
                        }}
                        className="text-zinc-400 hover:text-red-600 transition-colors"
                        title="מחק גליף לצמיתות"
                        aria-label="מחק גליף לצמיתות"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Precision Before/After Vector Inspector */}
        {selectedGlyph && (
          <aside className="bg-white border border-zinc-200 rounded-xl p-5 space-y-5 lg:sticky lg:top-6">
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-zinc-900">בדיקת חלקות והשגחה</h3>
                <p className="text-xs text-zinc-500 font-mono tabular-nums">
                  {selectedGlyph.name} · צמתים: {selectedGlyph.nodeCountRaw} → {selectedGlyph.nodeCountSmooth}
                  {selectedGlyph.strokeWeightPx
                    ? ` · עובי ${selectedGlyph.strokeWeightPx.toFixed(1)}px`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRawOverlay((v) => !v)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors flex items-center gap-1 ${
                  showRawOverlay
                    ? 'border-[#2563EB] bg-blue-50 text-[#1D4ED8]'
                    : 'border-zinc-200 text-zinc-600'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>השוואת גבשושים</span>
              </button>
            </div>

            {selectedGlyph.hasSelfIntersection && (
              <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  זוהתה הצטלבות עצמית בקונטור ({selectedGlyph.selfIntersectionCount || 1}). מומלץ להחליק או לנקות כתמים זעירים.
                </span>
              </div>
            )}

            {/* Side-by-Side Raster vs Vector */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <span className="text-[11px] font-medium text-zinc-500">מקור (ראסטר)</span>
                <div className="h-32 raster-checker-bg rounded-lg border border-zinc-200 flex items-center justify-center p-2">
                  {(selectedGlyph.rawPreviewDataUrl || selectedGlyph.previewDataUrl) && (
                    <img
                      src={selectedGlyph.rawPreviewDataUrl || selectedGlyph.previewDataUrl}
                      alt={selectedGlyph.char}
                      className="max-w-full max-h-full object-contain"
                    />
                  )}
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-[11px] font-medium text-zinc-500">וקטור מוחלק (נקי)</span>
                <div className="h-32 vector-grid-bg rounded-lg border border-zinc-200 flex items-center justify-center p-2">
                  <svg
                    viewBox={`0 0 ${selectedGlyph.bbox.width + 8} ${selectedGlyph.bbox.height + 8}`}
                    className="w-full h-full"
                  >
                    <path d={selectedGlyph.smoothSvgPath} fill="#09090B" fillRule="evenodd" />
                  </svg>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenContourEditor(selectedGlyph.id)}
              className="w-full py-2 px-3 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center justify-center gap-1.5"
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>פתח עורך קווי מתאר ומיקום בשורה</span>
            </button>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={selectedGlyph.bbox.width < 10}
                onClick={() => onSplitGlyph(selectedGlyph.id)}
                className="py-1.5 px-2 text-xs font-medium border border-amber-300 bg-amber-50/70 hover:bg-amber-100/70 text-amber-900 rounded-lg transition-colors flex items-center justify-center gap-1 disabled:opacity-40 whitespace-nowrap"
                title="פיצול גליף לשני תווים אם שתי אותיות חוברו בטעות"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>פצל אותיות</span>
              </button>
              <button
                type="button"
                disabled={glyphs.findIndex((x) => x.id === selectedGlyph.id) >= glyphs.length - 1}
                onClick={() => onMergeWithNext(selectedGlyph.id)}
                className="py-1.5 px-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center justify-center gap-1 disabled:opacity-40 whitespace-nowrap"
                title="חיבור עם התא הבא אם אות התפצלה לשני חלקים"
              >
                <Merge className="w-3.5 h-3.5 text-zinc-500" />
                <span>אחד עם הבא</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteGlyph(selectedGlyph.id)}
                className="py-1.5 px-2 text-xs font-medium border border-red-200 bg-red-50/60 hover:bg-red-100/70 text-red-700 rounded-lg transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
                title="מחיקה מלאה של הגליף מהפונט (ללא השארת רווח)"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>מחק גליף</span>
              </button>
            </div>

            {/* Large Curve Overlay View */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-500">
                <span>קו מתאר: כחול = חלק · אפור = גולמי</span>
              </div>
              <div className="h-52 vector-grid-bg rounded-lg border border-zinc-200 flex items-center justify-center p-4">
                <svg
                  viewBox={`0 0 ${selectedGlyph.bbox.width + 8} ${selectedGlyph.bbox.height + 8}`}
                  className="w-full h-full"
                >
                  {showRawOverlay && (
                    <path
                      d={selectedGlyph.rawSvgPath}
                      fill="none"
                      stroke="#A1A1AA"
                      strokeWidth={Math.max(1, selectedGlyph.bbox.width / 80)}
                      strokeDasharray="2 2"
                    />
                  )}
                  <path
                    d={selectedGlyph.smoothSvgPath}
                    fill="rgba(37, 99, 235, 0.12)"
                    stroke="#2563EB"
                    strokeWidth={Math.max(1.2, selectedGlyph.bbox.width / 65)}
                    fillRule="evenodd"
                  />
                </svg>
              </div>
            </div>

            {/* Glyph Parameters */}
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-600">תו משויך</span>
                  <input
                    type="text"
                    maxLength={2}
                    value={selectedGlyph.char}
                    onChange={(e) => {
                      const val = e.target.value;
                      const cp = val.codePointAt(0) ?? selectedGlyph.unicode;
                      onUpdateGlyph(selectedGlyph.id, {
                        char: val,
                        unicode: cp,
                        name: `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`,
                      });
                    }}
                    className="w-full px-3 py-1.5 text-sm font-bold border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-zinc-600">סטטוס בפונט</span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateGlyph(selectedGlyph.id, { enabled: !selectedGlyph.enabled })
                    }
                    className={`w-full px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      selectedGlyph.enabled
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                    }`}
                  >
                    {selectedGlyph.enabled ? 'כלול בייצוא' : 'מוחרג מייצוא'}
                  </button>
                </label>
              </div>

              <div className="space-y-1.5 border border-zinc-200 rounded-lg p-3 bg-zinc-50/70">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-800">גודל אות זו</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateGlyph(selectedGlyph.id, {
                          scalePercent: Math.max(40, (selectedGlyph.scalePercent || 100) - 5),
                        })
                      }
                      className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700"
                      title="הקטן אות ב-5%"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="font-mono tabular-nums text-zinc-900 min-w-[40px] text-center">
                      {selectedGlyph.scalePercent || 100}%
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateGlyph(selectedGlyph.id, {
                          scalePercent: Math.min(180, (selectedGlyph.scalePercent || 100) + 5),
                        })
                      }
                      className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700"
                      title="הגדל אות ב-5%"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    {(selectedGlyph.scalePercent || 100) !== 100 && (
                      <button
                        type="button"
                        onClick={() => onUpdateGlyph(selectedGlyph.id, { scalePercent: 100 })}
                        className="text-[11px] text-[#2563EB] hover:underline mr-1"
                      >
                        אפס
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  min={40}
                  max={180}
                  step={2}
                  value={selectedGlyph.scalePercent || 100}
                  onChange={(e) =>
                    onUpdateGlyph(selectedGlyph.id, { scalePercent: Number(e.target.value) })
                  }
                  className="w-full accent-[#2563EB]"
                />
              </div>

              <label className="block space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-600">מיקום אנכי בשורה (גובה)</span>
                  <span className="font-mono tabular-nums text-zinc-500" dir="ltr">
                    {selectedGlyph.verticalOffset >= 0
                      ? `+${selectedGlyph.verticalOffset}`
                      : selectedGlyph.verticalOffset}{' '}
                    UPM
                  </span>
                </div>
                <input
                  type="range"
                  min={-350}
                  max={450}
                  step={5}
                  value={selectedGlyph.verticalOffset}
                  onChange={(e) =>
                    onUpdateGlyph(selectedGlyph.id, { verticalOffset: Number(e.target.value) })
                  }
                  className="w-full accent-[#2563EB]"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-zinc-600">רוחב התקדמות (Advance Width)</span>
                  <span className="font-mono tabular-nums text-zinc-500">
                    {selectedGlyph.advanceWidth} UPM
                  </span>
                </div>
                <input
                  type="range"
                  min={140}
                  max={1500}
                  step={10}
                  value={selectedGlyph.advanceWidth}
                  onChange={(e) =>
                    onUpdateGlyph(selectedGlyph.id, { advanceWidth: Number(e.target.value) })
                  }
                  className="w-full accent-[#2563EB]"
                />
              </label>

              {(() => {
                const measured = selectedGlyph.fontPathD
                  ? measureSvgPathBounds(selectedGlyph.fontPathD)
                  : null;
                const rsbVal =
                  typeof selectedGlyph.rightSideBearing === 'number' &&
                  Number.isFinite(selectedGlyph.rightSideBearing)
                    ? Math.round(selectedGlyph.rightSideBearing)
                    : measured && measured.valid
                    ? Math.round(selectedGlyph.advanceWidth - measured.maxX)
                    : Math.round(selectedGlyph.leftSideBearing);
                return (
                  <>
                    <label className="block space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-600">רווח מימין לאות (RSB)</span>
                        <span className="font-mono tabular-nums text-zinc-500">
                          {rsbVal} UPM
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-80}
                        max={300}
                        step={4}
                        value={rsbVal}
                        onChange={(e) =>
                          onUpdateGlyph(selectedGlyph.id, {
                            rightSideBearing: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#2563EB]"
                      />
                    </label>

                    <label className="block space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-zinc-600">רווח משמאל לאות (LSB)</span>
                        <span className="font-mono tabular-nums text-zinc-500">
                          {Math.round(selectedGlyph.leftSideBearing)} UPM
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-80}
                        max={300}
                        step={4}
                        value={Math.round(selectedGlyph.leftSideBearing)}
                        onChange={(e) =>
                          onUpdateGlyph(selectedGlyph.id, {
                            leftSideBearing: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#2563EB]"
                      />
                    </label>
                  </>
                );
              })()}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
