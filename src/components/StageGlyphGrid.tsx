import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  ChevronDown,
  ChevronLeft,
  ListChecks,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  Eye,
  Grid,
  ImagePlus,
  AlignHorizontalSpaceAround,
} from 'lucide-react';
import { measureSvgPathBounds } from '../lib/vectorSmoother';
import { computeFontCoverage, type FontCoverageReport } from '../lib/glyphCoverage';
import { useI18n } from '../lib/i18n';
import { UnicodeCharPickerModal } from './UnicodeCharPickerModal';
import type { SplitAxis, SplitDirection } from '../lib/glyphExtractor';
import type { ExtractedGlyph, TypographicGuides, VectorSmoothSettings } from '../types/font';

const HEBREW_22 = Array.from('אבגדהוזחטיכלמנסעפצקרשת');
const HEBREW_5_SOFIOT = Array.from('ךםןףץ');

interface StageGlyphGridProps {
  glyphs: ExtractedGlyph[];
  smoothSettings: VectorSmoothSettings;
  direction?: 'rtl' | 'ltr';
  coverage?: FontCoverageReport;
  isRecognizingAi: boolean;
  onUpdateGlyph: (id: string, patch: Partial<ExtractedGlyph>) => void;
  onChangeSmooth: (next: VectorSmoothSettings) => void;
  onBulkAssignSequence: (sequence: string) => void;
  onRunAiRecognize: () => void;
  onAutoSpaceAll?: () => void;
  onAppendImage?: () => void;
  onGoToUpload: () => void;
  onGoToKerning: () => void;
  onGoToPreview: () => void;
  onOpenContourEditor: (glyphId: string) => void;
  onSplitGlyph: (
    glyphId: string,
    splitRatio?: number,
    splitAxis?: SplitAxis,
    splitSide?: SplitDirection
  ) => void;
  onMergeWithNext: (glyphId: string) => void;
  onDeleteGlyph: (glyphId: string) => void;
  guides?: TypographicGuides;
  onChangeGuides?: (next: TypographicGuides) => void;
  onShiftAllGlyphsBaseline?: (deltaY: number) => void;
}

export const StageGlyphGrid: React.FC<StageGlyphGridProps> = ({
  glyphs,
  smoothSettings,
  direction = 'rtl',
  coverage,
  isRecognizingAi,
  onUpdateGlyph,
  onChangeSmooth,
  onBulkAssignSequence,
  onRunAiRecognize,
  onAutoSpaceAll,
  onAppendImage,
  onGoToUpload,
  onGoToKerning,
  onGoToPreview,
  onOpenContourEditor,
  onSplitGlyph,
  onMergeWithNext,
  onDeleteGlyph,
  guides: externalGuides,
  onChangeGuides,
  onShiftAllGlyphsBaseline,
}) => {
  const { tr } = useI18n();
  const [selectedId, setSelectedId] = useState<string>(glyphs[0]?.id ?? '');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'issues'>('all');
  const [showSplitPad, setShowSplitPad] = useState(false);
  const [inspectorView, setInspectorView] = useState<'vector' | 'overlay' | 'source'>('overlay');
  const [showBulkMenu, setShowBulkMenu] = useState(false);
  const [showAdvancedMetrics, setShowAdvancedMetrics] = useState(false);
  const [customSequence, setCustomSequence] = useState('');
  const [nudgeStep, setNudgeStep] = useState<number>(15);
  const [pickerTargetGlyphId, setPickerTargetGlyphId] = useState<string | null>(null);
  const [localGuides, setLocalGuides] = useState<TypographicGuides>({
    ascender: 880,
    capHeight: smoothSettings.targetCapHeight,
    baseline: 0,
    descender: -220,
    customGuides: [],
  });
  const bulkMenuRef = useRef<HTMLDivElement>(null);
  const inspectorSvgRef = useRef<SVGSVGElement>(null);
  const guideDragRef = useRef<{
    target: 'ascender' | 'capHeight' | 'baseline' | 'descender' | { customId: string; axis: 'horizontal' | 'vertical' };
    startX: number;
    startY: number;
    initVal: number;
    moved: boolean;
  } | null>(null);

  const guides = externalGuides ?? localGuides;
  const updateGuides = (updater: (prev: TypographicGuides) => TypographicGuides) => {
    if (onChangeGuides) {
      onChangeGuides(updater(guides));
    } else {
      setLocalGuides(updater);
    }
  };
  const setGuideValue = (
    target: 'ascender' | 'capHeight' | 'baseline' | 'descender' | { customId: string; axis: 'horizontal' | 'vertical' },
    nextVal: number
  ) => {
    const clamped =
      typeof target === 'string'
        ? Math.max(-500, Math.min(1150, Math.round(nextVal)))
        : target.axis === 'horizontal'
        ? Math.max(-550, Math.min(1150, Math.round(nextVal)))
        : Math.max(-500, Math.min(1400, Math.round(nextVal)));
    updateGuides((prev) => {
      if (typeof target === 'string') return { ...prev, [target]: clamped };
      return {
        ...prev,
        customGuides: prev.customGuides.map((g) => (g.id === target.customId ? { ...g, value: clamped } : g)),
      };
    });
  };
  const guidesModified =
    guides.ascender !== 880 ||
    guides.capHeight !== smoothSettings.targetCapHeight ||
    guides.baseline !== 0 ||
    guides.descender !== -220 ||
    guides.customGuides.length > 0;

  useEffect(() => {
    if (!showBulkMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (bulkMenuRef.current && !bulkMenuRef.current.contains(e.target as Node)) {
        setShowBulkMenu(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [showBulkMenu]);

  const selectedGlyph = useMemo(
    () => glyphs.find((g) => g.id === selectedId) ?? glyphs[0] ?? null,
    [glyphs, selectedId]
  );

  const effectiveCoverage = useMemo(
    () => coverage ?? computeFontCoverage(glyphs, direction),
    [coverage, glyphs, direction]
  );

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

  const filteredGlyphs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return glyphs.filter((g) => {
      if (filterMode === 'issues' && !g.hasSelfIntersection) return false;
      if (!q) return true;
      return g.char.toLowerCase().includes(q) || g.name.toLowerCase().includes(q);
    });
  }, [glyphs, searchQuery, filterMode]);

  if (glyphs.length === 0) {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-4">
        <div className="space-y-1.5">
          <p className="text-base font-semibold text-zinc-900">
            {tr('אין אותיות לעריכה עדיין', 'No glyphs to edit yet')}
          </p>
          <p className="text-sm text-zinc-500">
            {tr(
              'העלה תמונה או טען דוגמה בשלב הראשון כדי להתחיל לערוך ולשייך אותיות.',
              'Upload an image or load a sample in Step 1 to start editing and assigning glyphs.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToUpload}
          className="px-4 py-2 text-sm font-medium bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors"
        >
          {tr('חזור לשלב 1: תמונה וניקוי', 'Back to Step 1: Image & Clean')}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Streamlined Toolbar */}
      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr('חפש אות...', 'Search glyph...')}
              className="ps-8 pe-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB] w-36"
            />
          </div>

          {diagnostics.selfIntersectionGlyphs > 0 && (
            <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filterMode === 'all' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                }`}
              >
                {tr(`הכל (${glyphs.length})`, `All (${glyphs.length})`)}
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('issues')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap flex items-center gap-1 ${
                  filterMode === 'issues' ? 'bg-white text-amber-800 shadow-xs' : 'text-amber-700'
                }`}
              >
                <AlertTriangle className="w-3 h-3" />
                <span>{tr(`לבדיקה (${diagnostics.selfIntersectionGlyphs})`, `Issues (${diagnostics.selfIntersectionGlyphs})`)}</span>
              </button>
            </div>
          )}

          {/* Quick Bulk Sequence Popover */}
          <div className="relative" ref={bulkMenuRef}>
            <button
              type="button"
              onClick={() => setShowBulkMenu((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <ListChecks className="w-3.5 h-3.5 text-zinc-500" />
              <span>{tr('שיוך תווים מהיר', 'Bulk Assign')}</span>
              <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
            </button>

            {showBulkMenu && (
              <div className="absolute start-0 top-full mt-1.5 w-72 bg-white border border-zinc-200 rounded-xl p-3 shadow-lg z-20 space-y-2">
                <p className="text-[11px] text-zinc-500">
                  {tr(
                    'שייך תווים אוטומטית לפי סדר האותיות בתמונה:',
                    'Assign characters sequentially in reading order:'
                  )}
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onBulkAssignSequence('אבגדהוזחטיכךלמםנןסעפףצץקרשת');
                      setShowBulkMenu(false);
                    }}
                    className="w-full text-start px-3 py-1.5 text-xs font-medium bg-zinc-50 hover:bg-zinc-100 text-zinc-800 rounded-lg transition-colors"
                  >
                    {tr('א-ת + אותיות סופיות (27 תווים)', 'Hebrew + Finals (27 chars)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onBulkAssignSequence('אבגדהוזחטיכלמנסעפצקרשת');
                      setShowBulkMenu(false);
                    }}
                    className="w-full text-start px-3 py-1.5 text-xs font-medium bg-zinc-50 hover:bg-zinc-100 text-zinc-800 rounded-lg transition-colors"
                  >
                    {tr('א-ת רגילות בלבד (22 תווים)', 'Hebrew Regular Only (22 chars)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onBulkAssignSequence('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
                      setShowBulkMenu(false);
                    }}
                    className="w-full text-start px-3 py-1.5 text-xs font-medium bg-zinc-50 hover:bg-zinc-100 text-zinc-800 rounded-lg transition-colors"
                  >
                    {tr('אנגלית A-Z', 'English A-Z')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onBulkAssignSequence('0123456789');
                      setShowBulkMenu(false);
                    }}
                    className="w-full text-start px-3 py-1.5 text-xs font-medium bg-zinc-50 hover:bg-zinc-100 text-zinc-800 rounded-lg transition-colors"
                  >
                    {tr('ספרות 0-9', 'Digits 0-9')}
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (customSequence.trim()) {
                      onBulkAssignSequence(customSequence.replace(/\s+/g, ''));
                      setShowBulkMenu(false);
                    }
                  }}
                  className="pt-2 border-t border-zinc-200 flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={customSequence}
                    onChange={(e) => setCustomSequence(e.target.value)}
                    placeholder={tr('רצף תווים משלך...', 'Custom sequence...')}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium bg-[#09090B] text-white rounded-lg hover:bg-zinc-800"
                  >
                    {tr('החל', 'Apply')}
                  </button>
                </form>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={isRecognizingAi}
            onClick={onRunAiRecognize}
            className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg text-zinc-800 flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>
              {isRecognizingAi
                ? tr('מזהה תווים...', 'Recognizing...')
                : tr('זיהוי אוטומטי (אופליין)', 'Auto-Recognize (Offline)')}
            </span>
          </button>

          {selectedGlyph && (
            <button
              type="button"
              onClick={() => setPickerTargetGlyphId(selectedGlyph.id)}
              className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg text-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
              title={tr(
                'פתח טבלת אותיות, ניקוד, טעמי המקרא ופיסוק לבחירה נוחה בלי לדעת יוניקוד',
                'Open character table for letters, Niqqud, Taamim & punctuation'
              )}
            >
              <Grid className="w-3.5 h-3.5 text-amber-600" />
              <span>{tr('טבלת ניקוד/טעמים', 'Niqqud / Unicode Table')}</span>
            </button>
          )}

          {onAppendImage && (
            <button
              type="button"
              onClick={onAppendImage}
              className="px-3 py-1.5 text-xs font-medium border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded-lg text-blue-800 flex items-center gap-1.5 whitespace-nowrap"
              title={tr(
                'הוסף תמונה נוספת (למשל מספרים, סימנים או ניקוד) בלי למחוק את האותיות הקיימות',
                'Append another image (digits, punctuation, Niqqud) without deleting existing glyphs'
              )}
            >
              <ImagePlus className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>{tr('הוסף תמונה', 'Add Image')}</span>
            </button>
          )}

          {onAutoSpaceAll && (
            <button
              type="button"
              onClick={onAutoSpaceAll}
              className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg text-zinc-800 flex items-center gap-1.5 whitespace-nowrap"
              title={tr(
                'חשב רווחים אוטומטיים אופטיים וקרנינג לכל האותיות — עובד גם בלי אינטרנט',
                'Compute offline optical spacing and kerning for all glyphs'
              )}
            >
              <AlignHorizontalSpaceAround className="w-3.5 h-3.5 text-emerald-600" />
              <span>{tr('ריווח אוטומטי (אופליין)', 'Auto-Space (Offline)')}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5 border border-zinc-200 rounded-lg px-2 py-1 bg-zinc-50">
            <span className="text-[11px] text-zinc-600 whitespace-nowrap">
              {tr('גודל כללי:', 'Global Size:')}
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeSmooth({
                  ...smoothSettings,
                  targetCapHeight: Math.max(450, smoothSettings.targetCapHeight - 25),
                })
              }
              className="p-1 rounded hover:bg-zinc-200/80 text-zinc-700"
              title={tr('הקטן את כל האותיות', 'Scale down all glyphs')}
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="text-xs font-mono tabular-nums text-zinc-900 min-w-[40px] text-center">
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
              title={tr('הגדל את כל האותיות', 'Scale up all glyphs')}
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          {glyphs.some((g) => g.glyphMode !== 'raster') && (
            <div className="flex items-center gap-1.5 border border-zinc-200 rounded-lg px-2 py-1 bg-zinc-50">
              <span className="text-[11px] text-zinc-600 whitespace-nowrap">
                {tr('עובי:', 'Weight:')}
              </span>
              <button
                type="button"
                onClick={() =>
                  onChangeSmooth({
                    ...smoothSettings,
                    fontWeightDelta: Math.max(-5, (smoothSettings.fontWeightDelta ?? 0) - 1),
                  })
                }
                className="p-1 rounded hover:bg-zinc-200/80 text-zinc-700"
                title={tr('דקק את כל האותיות', 'Thin all glyphs')}
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="text-xs font-mono tabular-nums text-zinc-900 min-w-[32px] text-center" dir="ltr">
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
                title={tr('עבה את כל האותיות', 'Thicken all glyphs')}
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onGoToPreview}
            className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5 text-zinc-600" />
            <span>{tr('בדיקה חיה', 'Live Test')}</span>
          </button>

          <button
            type="button"
            onClick={onGoToKerning}
            className="px-4 py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <span>{tr('המשך לריווח וקרנינג', 'Continue to Kerning')}</span>
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Coverage & Missing Characters Alert Banner */}
      <div
        className={`border rounded-xl px-5 py-3 flex flex-col gap-2 text-xs ${
          effectiveCoverage.missingCore.length > 0 || effectiveCoverage.duplicateChars.length > 0
            ? 'bg-amber-50/80 border-amber-300 text-amber-950'
            : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            {effectiveCoverage.missingCore.length > 0 || effectiveCoverage.duplicateChars.length > 0 ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            ) : (
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span className="font-semibold">
              {direction === 'rtl'
                ? tr('כיסוי עברית:', 'Hebrew Coverage:')
                : tr('כיסוי אנגלית:', 'Latin Coverage:')}{' '}
              <span className="tabular-nums">
                {effectiveCoverage.presentCoreCount}/{effectiveCoverage.expectedCoreCount} (
                {effectiveCoverage.completionPercent}%)
              </span>
            </span>
            {direction === 'rtl' && (
              <span className="tabular-nums opacity-80">
                {tr(
                  `${diagnostics.basePresent}/22 אותיות · ${diagnostics.sofiotPresent}/5 סופיות`,
                  `${diagnostics.basePresent}/22 letters · ${diagnostics.sofiotPresent}/5 finals`
                )}
              </span>
            )}
            {effectiveCoverage.hasNiqqud && (
              <span className="px-2 py-0.5 rounded bg-white/70 border border-current/15 font-medium">
                {tr('כולל ניקוד', 'Includes Niqqud')}
              </span>
            )}
            {effectiveCoverage.hasTaamim && (
              <span className="px-2 py-0.5 rounded bg-white/70 border border-current/15 font-medium">
                {tr('כולל טעמים', 'Includes Taamim')}
              </span>
            )}
            {effectiveCoverage.hasDigits && (
              <span className="px-2 py-0.5 rounded bg-white/70 border border-current/15 font-medium">
                {tr('כולל ספרות', 'Includes Digits')}
              </span>
            )}
            {diagnostics.medianStroke > 0 && (
              <span className="tabular-nums opacity-75">
                · {tr('עובי קו ממוצע:', 'Median stroke:')}{' '}
                <span className="font-mono font-medium">{diagnostics.medianStroke.toFixed(1)}px</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {effectiveCoverage.missingCore.length > 0 && onAppendImage && (
              <button
                type="button"
                onClick={onAppendImage}
                className="px-2.5 py-1 rounded-md bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-medium flex items-center gap-1 whitespace-nowrap"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{tr('הוסף תמונה להשלמה', 'Add Image to Fill Gaps')}</span>
              </button>
            )}
            <span className="opacity-70 text-[11px]">
              {tr('לחץ על ציור אות לעריכת קווים או פיצול', 'Click any glyph drawing to edit paths or split')}
            </span>
          </div>
        </div>

        {(effectiveCoverage.missingCore.length > 0 || effectiveCoverage.duplicateChars.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 border-t border-amber-200/80">
            {effectiveCoverage.missingCore.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-semibold">
                  {tr(
                    `חסרות ${effectiveCoverage.missingCore.length} אותיות:`,
                    `Missing ${effectiveCoverage.missingCore.length} letters:`
                  )}
                </span>
                <div className="flex items-center gap-1 flex-wrap" dir={direction}>
                  {effectiveCoverage.missingCore.map((ch) => (
                    <span
                      key={ch}
                      className="inline-flex items-center justify-center min-w-[22px] h-5 px-1 rounded bg-white border border-amber-300 font-bold text-amber-950"
                    >
                      {ch}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {effectiveCoverage.duplicateChars.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap text-red-800">
                <span className="font-semibold">
                  {tr(
                    `כפילויות (${effectiveCoverage.duplicateChars.length}):`,
                    `Duplicates (${effectiveCoverage.duplicateChars.length}):`
                  )}
                </span>
                <span className="font-bold">{effectiveCoverage.duplicateChars.join(' ')}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Split: Grid + Streamlined Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-6 items-start">
        {/* Glyph Grid */}
        <div className="bg-white border border-zinc-200 rounded-xl p-4">
          {filteredGlyphs.length === 0 ? (
            <div className="py-12 text-center space-y-2 text-sm text-zinc-500">
              <p>{tr('לא נמצאו אותיות התואמות לסינון הנוכחי.', 'No glyphs match the current filter.')}</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilterMode('all');
                }}
                className="text-xs font-medium text-[#2563EB] hover:underline"
              >
                {tr('הצג את כל האותיות', 'Show all glyphs')}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-6 gap-3">
              {filteredGlyphs.map((g) => {
                const isSelected = selectedGlyph?.id === g.id;
                const gIsRaster =
                  (g.glyphMode === 'raster' || (!g.fontPathD && Boolean(g.rasterDataUrl))) &&
                  Boolean(g.rasterDataUrl && g.rasterFrame);
                const cardBounds =
                  gIsRaster && g.rasterFrame
                    ? { ...g.rasterFrame, valid: true }
                    : g.fontPathD
                    ? measureSvgPathBounds(g.fontPathD)
                    : null;
                const vbMinX = Math.min(
                  -60,
                  Math.floor(g.leftSideBearing) - 40,
                  cardBounds && cardBounds.valid ? Math.floor(cardBounds.minX) - 30 : -60
                );
                const vbMaxX = Math.max(
                  g.advanceWidth + 60,
                  cardBounds && cardBounds.valid ? Math.ceil(cardBounds.maxX) + 30 : g.advanceWidth + 60
                );
                const vbWidth = Math.max(820, vbMaxX - vbMinX);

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
                        className="w-9 h-8 text-center text-sm font-bold text-zinc-900 bg-zinc-100 border border-zinc-200 rounded focus:outline-none focus:border-[#2563EB]"
                        aria-label={tr('תו מוקצה לגליף', 'Assigned character')}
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
                      title={tr('לחץ לעריכת מיקום ורווחים בשורה', 'Click to edit position, contours & spacing')}
                      className="h-24 vector-grid-bg rounded border border-zinc-100 hover:border-[#2563EB] flex items-center justify-center p-1.5 transition-colors"
                    >
                      <svg viewBox={`${vbMinX} -920 ${vbWidth} 1200`} className="w-full h-full">
                        <line
                          x1={vbMinX}
                          y1={-guides.capHeight}
                          x2={vbMinX + vbWidth}
                          y2={-guides.capHeight}
                          stroke="#2563EB"
                          strokeWidth={6}
                          strokeDasharray="18 14"
                          opacity={0.75}
                        />
                        {guides.baseline !== 0 && (
                          <line
                            x1={vbMinX}
                            y1={0}
                            x2={vbMinX + vbWidth}
                            y2={0}
                            stroke="#22C55E"
                            strokeWidth={4}
                            strokeDasharray="16 12"
                            opacity={0.35}
                          />
                        )}
                        <line
                          x1={vbMinX}
                          y1={-guides.baseline}
                          x2={vbMinX + vbWidth}
                          y2={-guides.baseline}
                          stroke={guides.baseline !== 0 ? '#059669' : '#22C55E'}
                          strokeWidth={guides.baseline !== 0 ? 10 : 7}
                          strokeDasharray={guides.baseline !== 0 ? '20 12' : undefined}
                          opacity={guides.baseline !== 0 ? 0.9 : 0.55}
                        />
                        {guides.ascender !== 880 && (
                          <line
                            x1={vbMinX}
                            y1={-guides.ascender}
                            x2={vbMinX + vbWidth}
                            y2={-guides.ascender}
                            stroke="#60A5FA"
                            strokeWidth={5}
                            strokeDasharray="14 10"
                            opacity={0.7}
                          />
                        )}
                        {guides.descender !== -220 && (
                          <line
                            x1={vbMinX}
                            y1={-guides.descender}
                            x2={vbMinX + vbWidth}
                            y2={-guides.descender}
                            stroke="#EF4444"
                            strokeWidth={5}
                            strokeDasharray="14 10"
                            opacity={0.7}
                          />
                        )}
                        <line
                          x1={0}
                          y1={-900}
                          x2={0}
                          y2={240}
                          stroke="#CBD5E1"
                          strokeWidth={5}
                          strokeDasharray="16 14"
                        />
                        <line
                          x1={g.advanceWidth}
                          y1={-900}
                          x2={g.advanceWidth}
                          y2={240}
                          stroke="#CBD5E1"
                          strokeWidth={5}
                          strokeDasharray="16 14"
                        />
                        {gIsRaster && g.rasterDataUrl && g.rasterFrame ? (
                          <image
                            href={g.rasterDataUrl}
                            x={g.rasterFrame.minX}
                            y={-g.rasterFrame.maxY}
                            width={Math.max(10, g.rasterFrame.maxX - g.rasterFrame.minX)}
                            height={Math.max(10, g.rasterFrame.maxY - g.rasterFrame.minY)}
                            preserveAspectRatio="none"
                          />
                        ) : (
                          <g transform="scale(1, -1)">
                            <path d={g.fontPathD} fill="#09090B" fillRule="evenodd" />
                          </g>
                        )}
                      </svg>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-500 tabular-nums">
                      <span className="flex items-center gap-1">
                        {g.hasSelfIntersection && (
                          <AlertTriangle
                            className="w-3.5 h-3.5 text-amber-600"
                            aria-label={tr('זוהתה הצטלבות בקו המתאר', 'Self-intersection detected')}
                          />
                        )}
                        <span>{g.enabled ? `${Math.round(g.advanceWidth)} UPM` : tr('מוחרג', 'Excluded')}</span>
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateGlyph(g.id, { enabled: !g.enabled });
                          }}
                          className="p-1 text-zinc-500 hover:text-zinc-900 rounded"
                          title={g.enabled ? tr('הסתר מהפונט', 'Exclude from font') : tr('כלול בפונט', 'Include in font')}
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
                          className="p-1 text-zinc-400 hover:text-red-600 rounded transition-colors"
                          title={tr('מחק אות מהפונט', 'Delete glyph')}
                          aria-label={tr('מחק אות מהפונט', 'Delete glyph')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Streamlined Right Inspector */}
        {selectedGlyph && (() => {
          const selectedIsRaster =
            selectedGlyph.glyphMode === 'raster' ||
            (!selectedGlyph.fontPathD && Boolean(selectedGlyph.rasterDataUrl));
          const effectiveInspectorView =
            selectedIsRaster && inspectorView === 'overlay' ? 'vector' : inspectorView;

          return (
          <aside className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4 lg:sticky lg:top-20">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900">
                  {tr(`עריכת האות "${selectedGlyph.char}"`, `Edit Glyph "${selectedGlyph.char}"`)}
                </h3>
                <p className="text-xs text-zinc-500 font-mono tabular-nums">
                  {selectedIsRaster
                    ? `${selectedGlyph.name} · ${selectedGlyph.rasterWidthPx ?? Math.round(selectedGlyph.bbox.width)}×${selectedGlyph.rasterHeightPx ?? Math.round(selectedGlyph.bbox.height)}px · ${tr('תמונה מקורית', 'Original Image')}`
                    : `${selectedGlyph.name} · ${selectedGlyph.nodeCountSmooth} ${tr('נקודות', 'nodes')}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onUpdateGlyph(selectedGlyph.id, { enabled: !selectedGlyph.enabled })}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                  selectedGlyph.enabled
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                }`}
              >
                {selectedGlyph.enabled ? tr('כלול בפונט', 'Included') : tr('מוחרג', 'Excluded')}
              </button>
            </div>

            {selectedGlyph.hasSelfIntersection && !selectedIsRaster && (
              <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  {tr(
                    'יש קו חופף באות זו. פתח את העורך הידני ולחץ "החלק ומרק".',
                    'Overlapping path detected. Open the vector editor and click "Smooth & Polish".'
                  )}
                </span>
              </div>
            )}

            {/* Unified Single Viewer */}
            <div className="space-y-2">
              <div
                className={`grid ${selectedIsRaster ? 'grid-cols-2' : 'grid-cols-3'} gap-1 p-1 bg-zinc-100 rounded-lg`}
              >
                {!selectedIsRaster && (
                  <button
                    type="button"
                    onClick={() => setInspectorView('overlay')}
                    className={`px-2 py-1 text-xs font-medium rounded-md transition-colors ${
                      effectiveInspectorView === 'overlay'
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-600'
                    }`}
                  >
                    {tr('השוואת קווים', 'Overlay')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInspectorView('vector')}
                  className={`px-2 py-1 text-xs font-medium rounded-md transition-colors ${
                    effectiveInspectorView === 'vector'
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600'
                  }`}
                >
                  {tr('מיקום ומרווח', 'Metrics')}
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorView('source')}
                  className={`px-2 py-1 text-xs font-medium rounded-md transition-colors ${
                    effectiveInspectorView === 'source'
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-600'
                  }`}
                >
                  {tr('תמונת מקור', 'Source')}
                </button>
              </div>

              <div
                onClick={() => {
                  if (guideDragRef.current?.moved) {
                    guideDragRef.current = null;
                    return;
                  }
                  onOpenContourEditor(selectedGlyph.id);
                }}
                title={
                  effectiveInspectorView === 'vector'
                    ? tr('גרור כל קו עזר להזזתו, או לחץ לפתיחת העורך המלא', 'Drag any guide line to move it, or click to open the full editor')
                    : selectedIsRaster
                      ? tr('לחץ לפתיחת עורך המיקום והמרווחים', 'Click to open position & spacing editor')
                      : tr('לחץ לפתיחת עורך הנקודות המלא', 'Click to open full anchor & contour editor')
                }
                className={`h-48 rounded-lg border border-zinc-200 flex items-center justify-center p-4 cursor-pointer hover:border-[#2563EB] transition-colors ${
                  effectiveInspectorView === 'source' ? 'raster-checker-bg' : 'vector-grid-bg'
                }`}
              >
                {effectiveInspectorView === 'source' ? (
                  (selectedGlyph.rawPreviewDataUrl || selectedGlyph.previewDataUrl) && (
                    <img
                      src={selectedGlyph.rawPreviewDataUrl || selectedGlyph.previewDataUrl}
                      alt={selectedGlyph.char}
                      className="max-w-full max-h-full object-contain"
                    />
                  )
                ) : effectiveInspectorView === 'vector' ? (
                  (() => {
                    const b =
                      selectedIsRaster && selectedGlyph.rasterFrame
                        ? { ...selectedGlyph.rasterFrame, valid: true }
                        : selectedGlyph.fontPathD
                        ? measureSvgPathBounds(selectedGlyph.fontPathD)
                        : null;
                    const minX = Math.min(
                      -120,
                      Math.floor(selectedGlyph.leftSideBearing) - 60,
                      b && b.valid ? Math.floor(b.minX) - 60 : -120,
                      ...guides.customGuides.filter((g) => g.axis === 'vertical').map((g) => g.value - 60)
                    );
                    const maxX = Math.max(
                      selectedGlyph.advanceWidth + 120,
                      b && b.valid ? Math.ceil(b.maxX) + 60 : selectedGlyph.advanceWidth + 120,
                      ...guides.customGuides.filter((g) => g.axis === 'vertical').map((g) => g.value + 60)
                    );
                    const width = Math.max(920, maxX - minX);
                    const allHY = [
                      guides.ascender,
                      guides.capHeight,
                      guides.baseline,
                      guides.descender,
                      ...guides.customGuides.filter((g) => g.axis === 'horizontal').map((g) => g.value),
                    ];
                    const minY = Math.min(
                      -940,
                      ...allHY.map((y) => Math.floor(-y) - 90),
                      b && b.valid ? Math.floor(-b.maxY) - 80 : -940
                    );
                    const maxY = Math.max(
                      300,
                      ...allHY.map((y) => Math.ceil(-y) + 90),
                      b && b.valid ? Math.ceil(-b.minY) + 80 : 300
                    );
                    const height = Math.max(1240, maxY - minY);

                    const mapClientPt = (clientX: number, clientY: number) => {
                      const svg = inspectorSvgRef.current;
                      if (!svg) return null;
                      const ctm = svg.getScreenCTM();
                      if (ctm) {
                        const pt = svg.createSVGPoint();
                        pt.x = clientX;
                        pt.y = clientY;
                        const m = pt.matrixTransform(ctm.inverse());
                        return { x: m.x, y: m.y };
                      }
                      const rect = svg.getBoundingClientRect();
                      if (rect.width <= 0 || rect.height <= 0) return null;
                      return {
                        x: minX + ((clientX - rect.left) / rect.width) * width,
                        y: minY + ((clientY - rect.top) / rect.height) * height,
                      };
                    };

                    const beginGuideDrag = (
                      target: 'ascender' | 'capHeight' | 'baseline' | 'descender' | { customId: string; axis: 'horizontal' | 'vertical' },
                      initVal: number,
                      e: React.PointerEvent<SVGElement>
                    ) => {
                      const pt = mapClientPt(e.clientX, e.clientY);
                      if (!pt) return;
                      e.preventDefault();
                      e.stopPropagation();
                      inspectorSvgRef.current?.setPointerCapture(e.pointerId);
                      guideDragRef.current = {
                        target,
                        startX: pt.x,
                        startY: pt.y,
                        initVal,
                        moved: false,
                      };
                    };

                    return (
                      <svg
                        ref={inspectorSvgRef}
                        viewBox={`${minX} ${minY} ${width} ${height}`}
                        className="w-full h-full touch-none"
                        onPointerMove={(e) => {
                          const drag = guideDragRef.current;
                          if (!drag) return;
                          const pt = mapClientPt(e.clientX, e.clientY);
                          if (!pt) return;
                          if (typeof drag.target !== 'string' && drag.target.axis === 'vertical') {
                            const dx = pt.x - drag.startX;
                            if (Math.abs(dx) > 4) drag.moved = true;
                            setGuideValue(drag.target, drag.initVal + dx);
                          } else {
                            const dy = pt.y - drag.startY;
                            if (Math.abs(dy) > 4) drag.moved = true;
                            setGuideValue(drag.target, drag.initVal - dy);
                          }
                        }}
                        onPointerUp={() => {
                          if (guideDragRef.current && !guideDragRef.current.moved) {
                            guideDragRef.current = null;
                          }
                        }}
                        onPointerCancel={() => {
                          guideDragRef.current = null;
                        }}
                      >
                        <rect
                          x={0}
                          y={minY + 30}
                          width={selectedGlyph.advanceWidth}
                          height={height - 60}
                          fill="rgba(37, 99, 235, 0.045)"
                        />
                        {guides.baseline !== 0 && (
                          <line
                            x1={minX}
                            y1={0}
                            x2={minX + width}
                            y2={0}
                            stroke="#22C55E"
                            strokeWidth={4}
                            strokeDasharray="14 10"
                            opacity={0.4}
                            pointerEvents="none"
                          />
                        )}
                        <line
                          x1={0}
                          y1={minY + 30}
                          x2={0}
                          y2={minY + height - 30}
                          stroke="#2563EB"
                          strokeWidth={6}
                          strokeDasharray="14 10"
                        />
                        <line
                          x1={selectedGlyph.advanceWidth}
                          y1={minY + 30}
                          x2={selectedGlyph.advanceWidth}
                          y2={minY + height - 30}
                          stroke="#2563EB"
                          strokeWidth={6}
                          strokeDasharray="14 10"
                        />
                        {selectedIsRaster && selectedGlyph.rasterDataUrl && selectedGlyph.rasterFrame ? (
                          <image
                            href={selectedGlyph.rasterDataUrl}
                            x={selectedGlyph.rasterFrame.minX}
                            y={-selectedGlyph.rasterFrame.maxY}
                            width={Math.max(
                              10,
                              selectedGlyph.rasterFrame.maxX - selectedGlyph.rasterFrame.minX
                            )}
                            height={Math.max(
                              10,
                              selectedGlyph.rasterFrame.maxY - selectedGlyph.rasterFrame.minY
                            )}
                            preserveAspectRatio="none"
                          />
                        ) : (
                          <g transform="scale(1, -1)">
                            <path d={selectedGlyph.fontPathD} fill="#09090B" fillRule="evenodd" />
                          </g>
                        )}
                        {/* All Draggable Core Horizontal Guides */}
                        {(
                          [
                            { key: 'ascender' as const, y: guides.ascender, color: '#60A5FA', dash: '14 10', w: 6 },
                            { key: 'capHeight' as const, y: guides.capHeight, color: '#2563EB', dash: '16 10', w: 7 },
                            { key: 'baseline' as const, y: guides.baseline, color: guides.baseline !== 0 ? '#059669' : '#22C55E', dash: guides.baseline !== 0 ? '20 12' : undefined, w: guides.baseline !== 0 ? 11 : 7 },
                            { key: 'descender' as const, y: guides.descender, color: '#EF4444', dash: '14 10', w: 6 },
                          ]
                        ).map((gl) => (
                          <g
                            key={`insp-gl-${gl.key}`}
                            className="cursor-ns-resize"
                            onClick={(e) => e.stopPropagation()}
                            onPointerDown={(e) => beginGuideDrag(gl.key, gl.y, e)}
                          >
                            <line
                              x1={minX}
                              y1={-gl.y}
                              x2={minX + width}
                              y2={-gl.y}
                              stroke="transparent"
                              strokeWidth={80}
                            />
                            <line
                              x1={minX}
                              y1={-gl.y}
                              x2={minX + width}
                              y2={-gl.y}
                              stroke={gl.color}
                              strokeWidth={gl.w}
                              strokeDasharray={gl.dash}
                              opacity={0.9}
                            />
                          </g>
                        ))}
                        {/* Draggable Custom Guides */}
                        {guides.customGuides.map((cg) =>
                          cg.axis === 'horizontal' ? (
                            <g
                              key={`insp-cg-${cg.id}`}
                              className="cursor-ns-resize"
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) =>
                                beginGuideDrag({ customId: cg.id, axis: 'horizontal' }, cg.value, e)
                              }
                            >
                              <line x1={minX} y1={-cg.value} x2={minX + width} y2={-cg.value} stroke="transparent" strokeWidth={75} />
                              <line x1={minX} y1={-cg.value} x2={minX + width} y2={-cg.value} stroke="#0891B2" strokeWidth={6} strokeDasharray="12 8" opacity={0.9} />
                            </g>
                          ) : (
                            <g
                              key={`insp-cg-${cg.id}`}
                              className="cursor-ew-resize"
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) =>
                                beginGuideDrag({ customId: cg.id, axis: 'vertical' }, cg.value, e)
                              }
                            >
                              <line x1={cg.value} y1={minY} x2={cg.value} y2={minY + height} stroke="transparent" strokeWidth={75} />
                              <line x1={cg.value} y1={minY} x2={cg.value} y2={minY + height} stroke="#0891B2" strokeWidth={6} strokeDasharray="12 8" opacity={0.9} />
                            </g>
                          )
                        )}
                      </svg>
                    );
                  })()
                ) : (
                  <svg
                    viewBox={`0 0 ${selectedGlyph.bbox.width + 8} ${selectedGlyph.bbox.height + 8}`}
                    className="w-full h-full"
                  >
                    <path
                      d={selectedGlyph.rawSvgPath}
                      fill="none"
                      stroke="#A1A1AA"
                      strokeWidth={Math.max(1, selectedGlyph.bbox.width / 80)}
                      strokeDasharray="2 2"
                    />
                    <path
                      d={selectedGlyph.smoothSvgPath}
                      fill="rgba(37, 99, 235, 0.12)"
                      stroke="#2563EB"
                      strokeWidth={Math.max(1.2, selectedGlyph.bbox.width / 65)}
                      fillRule="evenodd"
                    />
                  </svg>
                )}
              </div>

              {/* Compact All-Guides Quick Controls */}
              <div className="bg-zinc-50 border border-zinc-200 rounded-lg px-2 py-2 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-zinc-800">
                    {tr('קווי עזר (גרור או לחץ ליישור):', 'Guides (drag or click to align):')}
                  </span>
                  {guidesModified && (
                    <button
                      type="button"
                      onClick={() =>
                        updateGuides(() => ({
                          ascender: 880,
                          capHeight: smoothSettings.targetCapHeight,
                          baseline: 0,
                          descender: -220,
                          customGuides: [],
                        }))
                      }
                      className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 flex items-center gap-0.5"
                      title={tr('אפס קווי עזר', 'Reset guides')}
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{tr('אפס', 'Reset')}</span>
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { key: 'ascender' as const, label: tr('עליון', 'Asc'), cls: 'border-sky-300 bg-sky-50/70 text-sky-900', edge: 'top' as const },
                      { key: 'capHeight' as const, label: tr('גג', 'Cap'), cls: 'border-blue-300 bg-blue-50/70 text-blue-900', edge: 'top' as const },
                      { key: 'baseline' as const, label: tr('בסיס', 'Base'), cls: 'border-emerald-300 bg-emerald-50/70 text-emerald-900', edge: 'bottom' as const },
                      { key: 'descender' as const, label: tr('תחתית', 'Desc'), cls: 'border-red-300 bg-red-50/70 text-red-900', edge: 'bottom' as const },
                    ]
                  ).map((gi) => (
                    <div key={gi.key} className={`flex items-center justify-between gap-1 px-1.5 py-0.5 rounded border ${gi.cls}`}>
                      <button
                        type="button"
                        onClick={() => {
                          const b =
                            selectedIsRaster && selectedGlyph.rasterFrame
                              ? { ...selectedGlyph.rasterFrame, valid: true }
                              : selectedGlyph.fontPathD
                              ? measureSvgPathBounds(selectedGlyph.fontPathD)
                              : null;
                          if (b && b.valid) {
                            const cur = gi.edge === 'top' ? b.maxY : b.minY;
                            const delta = Math.round(guides[gi.key] - cur);
                            const nextV = Math.max(-600, Math.min(700, Math.round(selectedGlyph.verticalOffset) + delta));
                            onUpdateGlyph(selectedGlyph.id, { verticalOffset: nextV });
                            setInspectorView('vector');
                          }
                        }}
                        className="font-semibold hover:underline"
                        title={tr(`יישר את האות לקו ${gi.label}`, `Align glyph to ${gi.label}`)}
                      >
                        {gi.label}
                      </button>
                      <input
                        type="number"
                        min={-500}
                        max={1150}
                        step={5}
                        value={guides[gi.key]}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (!Number.isFinite(n)) return;
                          setGuideValue(gi.key, n);
                          setInspectorView('vector');
                        }}
                        dir="ltr"
                        className="w-12 px-1 py-0.5 rounded border border-white/80 bg-white text-center font-mono tabular-nums text-[10px] text-zinc-900 focus:outline-none focus:border-zinc-500"
                        aria-label={gi.label}
                      />
                    </div>
                  ))}
                </div>
                {guides.baseline !== 0 && onShiftAllGlyphsBaseline && (
                  <button
                    type="button"
                    onClick={() => onShiftAllGlyphsBaseline(-guides.baseline)}
                    className="w-full py-1 px-2 text-[11px] font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded whitespace-nowrap"
                  >
                    {tr('קבע קו בסיס זה כ-0 לכל הפונט', 'Set this baseline as 0 for all')}
                  </button>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenContourEditor(selectedGlyph.id)}
              className="w-full py-2.5 px-3 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center justify-center gap-1.5"
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>
                {selectedIsRaster
                  ? tr('ערוך מיקום, גובה ומרווחים', 'Edit Position, Baseline & Spacing')
                  : tr('ערוך נקודות, קווים ומיקום בשורה', 'Edit Contours, Anchors & Spacing')}
              </span>
            </button>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={selectedGlyph.bbox.width < 8 && selectedGlyph.bbox.height < 8}
                onClick={() => setShowSplitPad((v) => !v)}
                className={`py-1.5 px-2 text-xs font-medium border rounded-lg transition-colors flex items-center justify-center gap-1 disabled:opacity-40 whitespace-nowrap ${
                  showSplitPad
                    ? 'border-amber-500 bg-amber-500 text-white'
                    : 'border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800'
                }`}
                title={tr(
                  'פצל אותיות מחוברות לכל כיוון (למעלה, למטה, ימין, שמאל)',
                  'Split connected glyphs in any direction'
                )}
              >
                <Scissors className={`w-3.5 h-3.5 ${showSplitPad ? 'text-white' : 'text-amber-600'}`} />
                <span>{tr('פצל אות', 'Split')}</span>
              </button>
              <button
                type="button"
                disabled={glyphs.findIndex((x) => x.id === selectedGlyph.id) >= glyphs.length - 1}
                onClick={() => onMergeWithNext(selectedGlyph.id)}
                className="py-1.5 px-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center justify-center gap-1 disabled:opacity-40 whitespace-nowrap"
                title={tr('אחד עם האות הבאה אם אות התפצלה לשני חלקים', 'Merge with the next glyph')}
              >
                <Merge className="w-3.5 h-3.5 text-zinc-500" />
                <span>{tr('אחד עם הבא', 'Merge Next')}</span>
              </button>
              <button
                type="button"
                onClick={() => onDeleteGlyph(selectedGlyph.id)}
                className="py-1.5 px-2 text-xs font-medium border border-red-200 bg-red-50/60 hover:bg-red-100/70 text-red-700 rounded-lg transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
                title={tr('מחק אות זו מהפונט', 'Delete this glyph from font')}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tr('מחק', 'Delete')}</span>
              </button>
            </div>

            {showSplitPad && (
              <div className="bg-amber-50/90 border border-amber-200 rounded-lg p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold text-amber-950">
                  <span>{tr('פיצול מהיר לפי צד:', 'Quick split by side:')}</span>
                  <button
                    type="button"
                    onClick={() => onSplitGlyph(selectedGlyph.id, undefined, 'vertical')}
                    className="text-[#1D4ED8] hover:underline font-medium"
                  >
                    {tr('אוטומטי (אמצע)', 'Auto (Center)')}
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    disabled={selectedGlyph.bbox.height < 8}
                    onClick={() => {
                      onSplitGlyph(selectedGlyph.id, undefined, 'horizontal', 'top');
                      setShowSplitPad(false);
                    }}
                    className="py-1.5 px-1 text-[11px] font-medium bg-white hover:bg-amber-100 border border-amber-200 text-amber-950 rounded-md flex flex-col items-center gap-0.5 disabled:opacity-40"
                    title={tr('פצל חלק עליון מהאות', 'Split top part')}
                  >
                    <ArrowUp className="w-3.5 h-3.5 text-amber-700" />
                    <span>{tr('למעלה', 'Top')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedGlyph.bbox.height < 8}
                    onClick={() => {
                      onSplitGlyph(selectedGlyph.id, undefined, 'horizontal', 'bottom');
                      setShowSplitPad(false);
                    }}
                    className="py-1.5 px-1 text-[11px] font-medium bg-white hover:bg-amber-100 border border-amber-200 text-amber-950 rounded-md flex flex-col items-center gap-0.5 disabled:opacity-40"
                    title={tr('פצל חלק תחתון מהאות', 'Split bottom part')}
                  >
                    <ArrowDown className="w-3.5 h-3.5 text-amber-700" />
                    <span>{tr('למטה', 'Bottom')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedGlyph.bbox.width < 8}
                    onClick={() => {
                      onSplitGlyph(selectedGlyph.id, undefined, 'vertical', 'right');
                      setShowSplitPad(false);
                    }}
                    className="py-1.5 px-1 text-[11px] font-medium bg-white hover:bg-amber-100 border border-amber-200 text-amber-950 rounded-md flex flex-col items-center gap-0.5 disabled:opacity-40"
                    title={tr('פצל צד ימין מהאות', 'Split right side')}
                  >
                    <ArrowRight className="w-3.5 h-3.5 text-amber-700" />
                    <span>{tr('ימין', 'Right')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedGlyph.bbox.width < 8}
                    onClick={() => {
                      onSplitGlyph(selectedGlyph.id, undefined, 'vertical', 'left');
                      setShowSplitPad(false);
                    }}
                    className="py-1.5 px-1 text-[11px] font-medium bg-white hover:bg-amber-100 border border-amber-200 text-amber-950 rounded-md flex flex-col items-center gap-0.5 disabled:opacity-40"
                    title={tr('פצל צד שמאל מהאות', 'Split left side')}
                  >
                    <ArrowLeft className="w-3.5 h-3.5 text-amber-700" />
                    <span>{tr('שמאל', 'Left')}</span>
                  </button>
                </div>
              </div>
            )}

            <hr className="border-zinc-200" />

            {/* Everyday Glyph Sizing & Position */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-700">{tr('האות / סימן במקלדת', 'Character / Symbol')}</span>
                <div className="flex items-center gap-1.5">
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
                    className="w-16 px-2.5 py-1 text-center text-sm font-bold border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    onClick={() => setPickerTargetGlyphId(selectedGlyph.id)}
                    className="px-2 py-1 text-xs font-medium border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 rounded-lg text-zinc-800 flex items-center gap-1 whitespace-nowrap"
                    title={tr('בחר מתוך טבלת אותיות, ניקוד וטעמי המקרא', 'Pick from Unicode table')}
                  >
                    <Grid className="w-3.5 h-3.5 text-amber-600" />
                    <span>{tr('טבלה', 'Table')}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-700">{tr('גודל אות זו', 'Glyph Scale')}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateGlyph(selectedGlyph.id, {
                          scalePercent: Math.max(40, (selectedGlyph.scalePercent || 100) - 5),
                        })
                      }
                      className="p-1 rounded border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700"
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
                      className="p-1 rounded border border-zinc-200 bg-white hover:bg-zinc-100 text-zinc-700"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    {(selectedGlyph.scalePercent || 100) !== 100 && (
                      <button
                        type="button"
                        onClick={() => onUpdateGlyph(selectedGlyph.id, { scalePercent: 100 })}
                        className="text-[11px] text-[#2563EB] hover:underline ms-1"
                      >
                        {tr('אפס', 'Reset')}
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

              {(() => {
                const measured =
                  selectedIsRaster && selectedGlyph.rasterFrame
                    ? { ...selectedGlyph.rasterFrame, valid: true }
                    : selectedGlyph.fontPathD
                    ? measureSvgPathBounds(selectedGlyph.fontPathD)
                    : null;
                const rsbVal =
                  typeof selectedGlyph.rightSideBearing === 'number' &&
                  Number.isFinite(selectedGlyph.rightSideBearing)
                    ? Math.round(selectedGlyph.rightSideBearing)
                    : measured && measured.valid
                    ? Math.round(selectedGlyph.advanceWidth - measured.maxX)
                    : Math.round(selectedGlyph.leftSideBearing);
                const lsbVal = Math.round(selectedGlyph.leftSideBearing);
                const vOffsetVal = Math.round(selectedGlyph.verticalOffset);
                const clampedRsb = Math.max(-500, Math.min(800, rsbVal));
                const clampedLsb = Math.max(-500, Math.min(800, lsbVal));
                const clampedV = Math.max(-600, Math.min(700, vOffsetVal));

                const moveGlyph = (dx: number, dy: number) => {
                  const patch: Partial<ExtractedGlyph> = {};
                  if (dy !== 0) {
                    patch.verticalOffset = Math.max(-600, Math.min(700, vOffsetVal + dy));
                  }
                  if (dx !== 0) {
                    const nextLsb = Math.max(-500, Math.min(800, lsbVal + dx));
                    const actualDx = nextLsb - lsbVal;
                    patch.leftSideBearing = nextLsb;
                    patch.rightSideBearing = Math.max(-500, Math.min(800, rsbVal - actualDx));
                  }
                  onUpdateGlyph(selectedGlyph.id, patch);
                  setInspectorView('vector');
                };

                return (
                  <>
                    {/* Full 4-Way Directional Position Control */}
                    <div className="border border-zinc-200 rounded-lg p-2.5 bg-zinc-50/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-zinc-800">
                          {tr('הזזה חופשית של האות', 'Free Position Nudge')}
                        </span>
                        <div className="flex items-center gap-0.5 bg-zinc-200/70 p-0.5 rounded-md">
                          {[5, 15, 40].map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setNudgeStep(s)}
                              className={`px-1.5 py-0.5 text-[10px] font-mono rounded transition-colors ${
                                nudgeStep === s
                                  ? 'bg-white text-zinc-900 shadow-2xs font-semibold'
                                  : 'text-zinc-600 hover:text-zinc-900'
                              }`}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 max-w-[176px] mx-auto" dir="ltr">
                        <div />
                        <button
                          type="button"
                          onClick={() => moveGlyph(0, nudgeStep)}
                          title={tr('הזז למעלה', 'Move up')}
                          className="py-1.5 rounded border border-zinc-300 bg-white hover:bg-blue-50 hover:border-[#2563EB] text-zinc-800 flex items-center justify-center transition-colors"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <div />

                        <button
                          type="button"
                          onClick={() => moveGlyph(-nudgeStep, 0)}
                          title={tr('הזז שמאלה', 'Move left')}
                          className="py-1.5 rounded border border-zinc-300 bg-white hover:bg-blue-50 hover:border-[#2563EB] text-zinc-800 flex items-center justify-center transition-colors"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateGlyph(selectedGlyph.id, { verticalOffset: 0 });
                            setInspectorView('vector');
                          }}
                          title={tr('אפס גובה בשורה', 'Reset baseline offset')}
                          className="py-1.5 rounded border border-zinc-200 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 flex items-center justify-center transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveGlyph(nudgeStep, 0)}
                          title={tr('הזז ימינה', 'Move right')}
                          className="py-1.5 rounded border border-zinc-300 bg-white hover:bg-blue-50 hover:border-[#2563EB] text-zinc-800 flex items-center justify-center transition-colors"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>

                        <div />
                        <button
                          type="button"
                          onClick={() => moveGlyph(0, -nudgeStep)}
                          title={tr('הזז למטה', 'Move down')}
                          className="py-1.5 rounded border border-zinc-300 bg-white hover:bg-blue-50 hover:border-[#2563EB] text-zinc-800 flex items-center justify-center transition-colors"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <div />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-1">
                        <span className="text-zinc-700">{tr('גובה בשורה (למעלה / למטה)', 'Baseline Offset (Up / Down)')}</span>
                        <input
                          type="number"
                          min={-600}
                          max={700}
                          step={5}
                          value={vOffsetVal}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (!Number.isFinite(n)) return;
                            onUpdateGlyph(selectedGlyph.id, {
                              verticalOffset: Math.max(-600, Math.min(700, Math.round(n))),
                            });
                            setInspectorView('vector');
                          }}
                          dir="ltr"
                          className="w-16 px-1 py-0.5 text-center font-mono tabular-nums text-xs border border-zinc-200 rounded focus:outline-none focus:border-[#2563EB]"
                          aria-label={tr('גובה בשורה', 'Baseline offset')}
                        />
                      </div>
                      <input
                        type="range"
                        min={-600}
                        max={700}
                        step={5}
                        value={clampedV}
                        onChange={(e) => {
                          onUpdateGlyph(selectedGlyph.id, { verticalOffset: Number(e.target.value) });
                          setInspectorView('vector');
                        }}
                        className="w-full accent-[#2563EB]"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs gap-1">
                          <span className="text-zinc-700">{tr('רווח מימין', 'Right Bearing')}</span>
                          <input
                            type="number"
                            min={-500}
                            max={800}
                            step={5}
                            value={rsbVal}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (!Number.isFinite(n)) return;
                              onUpdateGlyph(selectedGlyph.id, {
                                rightSideBearing: Math.max(-500, Math.min(800, Math.round(n))),
                              });
                              setInspectorView('vector');
                            }}
                            dir="ltr"
                            className="w-14 px-1 py-0.5 text-center font-mono tabular-nums text-xs border border-zinc-200 rounded focus:outline-none focus:border-[#2563EB]"
                            aria-label={tr('רווח מימין', 'Right sidebearing')}
                          />
                        </div>
                        <input
                          type="range"
                          min={-500}
                          max={800}
                          step={2}
                          value={clampedRsb}
                          onChange={(e) => {
                            onUpdateGlyph(selectedGlyph.id, {
                              rightSideBearing: Number(e.target.value),
                            });
                            setInspectorView('vector');
                          }}
                          className="w-full accent-[#2563EB]"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs gap-1">
                          <span className="text-zinc-700">{tr('רווח משמאל', 'Left Bearing')}</span>
                          <input
                            type="number"
                            min={-500}
                            max={800}
                            step={5}
                            value={lsbVal}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (!Number.isFinite(n)) return;
                              onUpdateGlyph(selectedGlyph.id, {
                                leftSideBearing: Math.max(-500, Math.min(800, Math.round(n))),
                              });
                              setInspectorView('vector');
                            }}
                            dir="ltr"
                            className="w-14 px-1 py-0.5 text-center font-mono tabular-nums text-xs border border-zinc-200 rounded focus:outline-none focus:border-[#2563EB]"
                            aria-label={tr('רווח משמאל', 'Left sidebearing')}
                          />
                        </div>
                        <input
                          type="range"
                          min={-500}
                          max={800}
                          step={2}
                          value={clampedLsb}
                          onChange={(e) => {
                            onUpdateGlyph(selectedGlyph.id, {
                              leftSideBearing: Number(e.target.value),
                            });
                            setInspectorView('vector');
                          }}
                          className="w-full accent-[#2563EB]"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowAdvancedMetrics((v) => !v)}
                      className="w-full flex items-center justify-between text-xs text-zinc-500 hover:text-zinc-900 pt-1"
                    >
                      <span>{tr('מידות רוחב מתקדמות', 'Advanced Width Metrics')}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          showAdvancedMetrics ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {showAdvancedMetrics && (
                      <label className="block space-y-1 pt-1">
                        <div className="flex justify-between text-xs">
                          <span className="text-zinc-600">{tr('רוחב תיבה כולל (Advance)', 'Advance Width')}</span>
                          <span className="font-mono tabular-nums text-zinc-500">
                            {selectedGlyph.advanceWidth} UPM
                          </span>
                        </div>
                        <input
                          type="range"
                          min={40}
                          max={1500}
                          step={10}
                          value={selectedGlyph.advanceWidth}
                          onChange={(e) => {
                            onUpdateGlyph(selectedGlyph.id, {
                              advanceWidth: Number(e.target.value),
                            });
                            setInspectorView('vector');
                          }}
                          className="w-full accent-[#2563EB]"
                        />
                      </label>
                    )}
                  </>
                );
              })()}
            </div>
          </aside>
          );
        })()}
      </div>

      <UnicodeCharPickerModal
        isOpen={Boolean(pickerTargetGlyphId)}
        currentChar={glyphs.find((g) => g.id === pickerTargetGlyphId)?.char}
        onSelect={(entry) => {
          if (!pickerTargetGlyphId) return;
          onUpdateGlyph(pickerTargetGlyphId, {
            char: entry.char,
            unicode: entry.codePoint,
            name: `uni${entry.codePoint.toString(16).toUpperCase().padStart(4, '0')}`,
          });
        }}
        onClose={() => setPickerTargetGlyphId(null)}
      />
    </div>
  );
};
