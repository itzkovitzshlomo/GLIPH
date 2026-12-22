import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  RotateCcw,
  ArrowLeftRight,
  RefreshCw,
  SlidersHorizontal,
  ChevronLeft,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { CompileFontResponse, ExtractedGlyph, KerningPair } from '../types/font';

interface StageKerningAndCompareProps {
  glyphs: ExtractedGlyph[];
  kerningPairs: KerningPair[];
  targetOpticalGap: number;
  direction: 'rtl' | 'ltr';
  sourceDataUrl: string | null;
  compiled: CompileFontResponse | null;
  liveFontFamily: string | null;
  isCompiling: boolean;
  onChangeTargetGap: (gap: number) => void;
  onAutoKern: () => void;
  onAutoSidebearings: () => void;
  onUpdateKernPair: (id: string, value: number) => void;
  onResetKernPairs: () => void;
  onRecompile: () => void;
  onSelectGlyph: (glyphId: string) => void;
  onGoToUpload: () => void;
  onGoToPreview: () => void;
}

export const StageKerningAndCompare: React.FC<StageKerningAndCompareProps> = ({
  glyphs,
  kerningPairs,
  targetOpticalGap,
  direction,
  sourceDataUrl,
  compiled,
  liveFontFamily,
  isCompiling,
  onChangeTargetGap,
  onAutoKern,
  onAutoSidebearings,
  onUpdateKernPair,
  onResetKernPairs,
  onRecompile,
  onSelectGlyph,
  onGoToUpload,
  onGoToPreview,
}) => {
  const { tr } = useI18n();
  const activeGlyphs = useMemo(() => glyphs.filter((g) => g.enabled), [glyphs]);
  const defaultSample = useMemo(() => {
    const chars = activeGlyphs.map((g) => g.char).slice(0, 14).join('');
    if (chars.length >= 2) return chars;
    return direction === 'rtl' ? 'אבגדהו זחטיכל' : 'AVATAR WAVE';
  }, [activeGlyphs, direction]);

  const [compareText, setCompareText] = useState(defaultSample);
  const [compareSize, setCompareSize] = useState(64);
  const [pairSearch, setPairSearch] = useState('');
  const userEditedCompareRef = useRef(false);

  useEffect(() => {
    if (!userEditedCompareRef.current) {
      setCompareText(defaultSample);
    }
  }, [defaultSample]);

  const activeTextPairs = useMemo(() => {
    const chars = Array.from(compareText);
    const pairMap = new Map(kerningPairs.map((p) => [`${p.leftChar}${p.rightChar}`, p]));
    const found: KerningPair[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < chars.length - 1; i++) {
      const key = `${chars[i]}${chars[i + 1]}`;
      const match = pairMap.get(key);
      if (match && !seen.has(key)) {
        seen.add(key);
        found.push(match);
      }
    }
    return found;
  }, [compareText, kerningPairs]);

  const filteredPairs = useMemo(() => {
    const q = pairSearch.trim();
    if (!q) return kerningPairs;
    return kerningPairs.filter(
      (p) => p.leftChar.includes(q) || p.rightChar.includes(q)
    );
  }, [kerningPairs, pairSearch]);

  if (glyphs.length === 0) {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-4">
        <div className="space-y-1.5">
          <p className="text-base font-semibold text-zinc-900">
            {tr('אין אותיות לחישוב ריווח וקרנינג', 'No glyphs available for spacing & kerning')}
          </p>
          <p className="text-sm text-zinc-500">
            {tr(
              'העלה תמונה או טען דוגמה בשלב הראשון כדי להתאים מרווחים בין אותיות.',
              'Upload an image or load a sample in Step 1 to adjust spacing between glyphs.'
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
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onAutoKern}
            className="px-4 py-2 text-xs font-semibold bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{tr('אזן ריווח אוטומטית', 'Auto optical spacing')}</span>
          </button>

          <button
            type="button"
            onClick={onAutoSidebearings}
            className="px-3.5 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-500" />
            <span>{tr('יישר שולי צד לאותיות', 'Normalize side bearings')}</span>
          </button>

          <label className="flex items-center gap-2.5 text-xs text-zinc-700 ps-1">
            <span>{tr('מרווח בין אותיות:', 'Letter gap:')}</span>
            <input
              type="range"
              min={60}
              max={220}
              step={5}
              value={targetOpticalGap}
              onChange={(e) => onChangeTargetGap(Number(e.target.value))}
              className="w-28 accent-[#2563EB]"
            />
            <span className="font-mono tabular-nums text-zinc-500 w-10">
              {targetOpticalGap}
            </span>
          </label>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="text-xs font-mono tabular-nums text-zinc-500">
            {kerningPairs.length} {tr('זוגות', 'pairs')}
          </span>
          <button
            type="button"
            disabled={isCompiling}
            onClick={onRecompile}
            className="px-3.5 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCompiling ? 'animate-spin' : ''}`} />
            <span>{isCompiling ? tr('מעדכן...', 'Updating...') : tr('עדכן בתצוגה', 'Refresh Preview')}</span>
          </button>
          <button
            type="button"
            onClick={onGoToPreview}
            className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <span>{tr('המשך לבדיקה חיה', 'Continue to Live Test')}</span>
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Side-by-Side Kerning Comparison */}
      <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 flex items-center gap-1.5">
              <ArrowLeftRight className="w-4 h-4 text-[#2563EB]" />
              <span>{tr('השוואה חיה: לפני ואחרי איזון מרווחים', 'Live comparison: before & after kerning')}</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              {tr('הקלד טקסט קצר כדי לראות את ההבדל בריווח האותיות בפונט האמיתי.', 'Type a short phrase to preview the real font spacing difference.')}
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <input
              type="text"
              dir={direction}
              value={compareText}
              onChange={(e) => {
                userEditedCompareRef.current = true;
                setCompareText(e.target.value);
              }}
              placeholder={tr('טקסט להשוואה...', 'Comparison text...')}
              className="px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB] w-56"
            />
            <label className="flex items-center gap-2 text-xs text-zinc-600">
              <span>{tr('גודל', 'Size')}</span>
              <input
                type="range"
                min={28}
                max={120}
                value={compareSize}
                onChange={(e) => setCompareSize(Number(e.target.value))}
                className="w-24 accent-[#2563EB]"
              />
              <span className="font-mono tabular-nums w-10">{compareSize}px</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-zinc-200 border border-zinc-200 rounded-lg overflow-hidden">
          <div className="p-5 bg-zinc-50/60 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span className="font-medium text-zinc-700">{tr('ללא איזון מרווחים', 'Without kerning')}</span>
            </div>
            <div
              dir={direction}
              style={{
                fontFamily: liveFontFamily ? `'${liveFontFamily}', sans-serif` : 'inherit',
                fontSize: `${compareSize}px`,
                lineHeight: 1.3,
                fontKerning: 'none',
                fontFeatureSettings: '"kern" 0',
              }}
              className="adobe-artboard min-h-[110px] rounded-[4px] px-4 py-2 flex items-center break-all"
            >
              {compareText || '—'}
            </div>
          </div>

          <div className="p-5 bg-blue-50/20 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span className="font-medium text-[#1D4ED8]">{tr('עם ריווח אוטומטי מאוזן', 'With balanced auto-kerning')}</span>
              <span className="font-mono tabular-nums text-[#2563EB]">
                {compiled?.kernPairCount ?? kerningPairs.length} {tr('זוגות פעילים', 'active pairs')}
              </span>
            </div>
            <div
              dir={direction}
              style={{
                fontFamily: liveFontFamily ? `'${liveFontFamily}', sans-serif` : 'inherit',
                fontSize: `${compareSize}px`,
                lineHeight: 1.3,
                fontKerning: 'normal',
                fontFeatureSettings: '"kern" 1',
              }}
              className="adobe-artboard min-h-[110px] rounded-[4px] px-4 py-2 flex items-center break-all"
            >
              {compareText || '—'}
            </div>
          </div>
        </div>

        {activeTextPairs.length > 0 && (
          <div className="pt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-600">
            <span className="font-medium text-zinc-800">{tr('התאמות בטקסט זה:', 'Adjustments in this text:')}</span>
            {activeTextPairs.map((p) => (
              <span key={p.id} className="font-mono tabular-nums text-zinc-700">
                {p.leftChar}
                {p.rightChar}: {p.value > 0 ? `+${p.value}` : p.value}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Source Image vs Final Smooth Font Comparison */}
      {sourceDataUrl && (
        <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-3">
            <h2 className="text-sm font-semibold text-zinc-900">
              {tr('השוואה לתמונת המקור', 'Comparison to source image')}
            </h2>
            <span className="text-xs text-zinc-500">{tr('לחץ על אות לתיקון נקודות או צורה', 'Click a glyph to refine nodes or shape')}</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-zinc-200 border border-zinc-200 rounded-lg overflow-hidden items-stretch">
            <div className="p-4 raster-checker-bg flex flex-col justify-between space-y-2">
              <span className="text-xs font-medium text-zinc-600">{tr('תמונת מקור', 'Source image')}</span>
              <img
                src={sourceDataUrl}
                alt={tr('תמונת מקור', 'Source image')}
                className="max-h-52 mx-auto object-contain rounded"
              />
            </div>

            <div className="p-4 vector-grid-bg flex flex-col justify-between space-y-2">
              <span className="text-xs font-medium text-[#1D4ED8]">
                {activeGlyphs.some((g) => g.glyphMode === 'raster' && Boolean(g.rasterDataUrl))
                  ? tr('תמונות אותיות חתוכות (ללא וקטור)', 'Cropped glyph images (non-vector)')
                  : tr('תוצר וקטורי נקי', 'Clean vector output')}
              </span>
              <div className="flex flex-wrap gap-2 justify-center items-center py-2">
                {activeGlyphs.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onSelectGlyph(g.id)}
                    className="w-11 h-11 rounded border border-zinc-200 bg-white hover:border-[#2563EB] p-1.5 transition-colors flex items-center justify-center"
                    title={tr(`ערוך את "${g.char}"`, `Edit "${g.char}"`)}
                  >
                    {g.glyphMode === 'raster' && g.rasterDataUrl ? (
                      <img
                        src={g.rasterDataUrl}
                        alt={g.char}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <svg
                        viewBox={`0 0 ${g.bbox.width + 8} ${g.bbox.height + 8}`}
                        className="w-full h-full"
                      >
                        <path d={g.smoothSvgPath} fill="#09090B" fillRule="evenodd" />
                      </svg>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Kerning Pairs Table */}
      <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-zinc-900 tabular-nums">
              {tr(`התאמה ידנית לזוגות אותיות (${filteredPairs.length})`, `Manual kerning pairs (${filteredPairs.length})`)}
            </h2>
            <input
              type="text"
              value={pairSearch}
              onChange={(e) => setPairSearch(e.target.value)}
              placeholder={tr('סנן לפי אות...', 'Filter by glyph...')}
              className="px-2.5 py-1 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB] w-32"
            />
          </div>

          <button
            type="button"
            onClick={onResetKernPairs}
            className="text-xs text-zinc-600 hover:text-zinc-900 flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{tr('אפס לברירת מחדל', 'Reset to defaults')}</span>
          </button>
        </div>

        {filteredPairs.length === 0 ? (
          <div className="p-8 text-center text-sm text-zinc-500">
            {tr('לא נמצאו זוגות תואמים לסינון.', 'No matching pairs found.')}
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 max-h-[360px] overflow-y-auto">
            {filteredPairs.slice(0, 80).map((pair) => (
              <div
                key={pair.id}
                className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-4 hover:bg-zinc-50/70 text-xs"
              >
                <div className="flex items-center gap-4 min-w-[180px]">
                  <span
                    dir={direction}
                    style={{
                      fontFamily: liveFontFamily ? `'${liveFontFamily}', sans-serif` : 'inherit',
                    }}
                    className="adobe-artboard text-2xl w-16 py-1 rounded-[3px] border border-[#525252] text-center"
                  >
                    {pair.leftChar}
                    {pair.rightChar}
                  </span>
                  <div className="font-mono tabular-nums text-zinc-600">
                    <span className="font-semibold text-zinc-900">
                      {pair.leftChar} + {pair.rightChar}
                    </span>
                    <span className="mx-2 text-zinc-300">·</span>
                    <span>{tr('רווח:', 'Gap:')} {pair.rawGap}</span>
                  </div>
                </div>

                <div className="flex items-center gap-3 flex-1 max-w-xs">
                  <input
                    type="range"
                    min={-200}
                    max={120}
                    step={5}
                    value={pair.value}
                    onChange={(e) => onUpdateKernPair(pair.id, Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                  <span className="font-mono tabular-nums font-semibold w-14 text-end text-zinc-900">
                    {pair.value > 0 ? `+${pair.value}` : pair.value}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
