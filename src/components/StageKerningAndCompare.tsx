import React, { useMemo, useState } from 'react';
import { Sparkles, RotateCcw, ArrowLeftRight, RefreshCw, SlidersHorizontal } from 'lucide-react';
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
}) => {
  const activeGlyphs = useMemo(() => glyphs.filter((g) => g.enabled), [glyphs]);
  const defaultSample = useMemo(() => {
    const chars = activeGlyphs.map((g) => g.char).slice(0, 14).join('');
    if (chars.length >= 2) return chars;
    return direction === 'rtl' ? 'אבגדהו זחטיכל' : 'AVATAR WAVE';
  }, [activeGlyphs, direction]);

  const [compareText, setCompareText] = useState(defaultSample);
  const [compareSize, setCompareSize] = useState(64);
  const [pairSearch, setPairSearch] = useState('');

  // Extract pairs that actively occur inside compareText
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
      <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-2">
        <p className="text-base font-semibold text-zinc-900">אין גליפים לחישוב קרנינג והשוואה</p>
        <p className="text-sm text-zinc-500">העלה תמונה או טען דוגמה בלשונית הראשונה.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={onAutoKern}
            className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>חשב קרנינג אוטומטי</span>
          </button>

          <button
            type="button"
            onClick={onAutoSidebearings}
            className="px-3.5 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-500" />
            <span>איזון מרווחי צד אופטיים</span>
          </button>

          <label className="flex items-center gap-2.5 text-xs text-zinc-700">
            <span>מרווח אופטי מטרה:</span>
            <input
              type="range"
              min={60}
              max={220}
              step={5}
              value={targetOpticalGap}
              onChange={(e) => onChangeTargetGap(Number(e.target.value))}
              className="w-28 accent-[#2563EB]"
            />
            <span className="font-mono tabular-nums text-zinc-500 w-14">
              {targetOpticalGap} UPM
            </span>
          </label>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-mono tabular-nums text-zinc-500">
            {kerningPairs.length} זוגות קרנינג פעילים
          </span>
          <button
            type="button"
            disabled={isCompiling}
            onClick={onRecompile}
            className="px-3.5 py-2 text-xs font-medium bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCompiling ? 'animate-spin' : ''}`} />
            <span>{isCompiling ? 'מעדכן פונט...' : 'החל קרנינג על הפונט'}</span>
          </button>
        </div>
      </div>

      {/* Side-by-Side Kerning Comparison */}
      <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900 flex items-center gap-1.5">
              <ArrowLeftRight className="w-4 h-4 text-[#2563EB]" />
              <span>השוואה חיה: ללא קרנינג מול עם קרנינג אוטומטי</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              טוען את הפונט האמיתי ומשווה את ההפרש האופטי בין זוגות האותיות.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="text"
              dir={direction}
              value={compareText}
              onChange={(e) => setCompareText(e.target.value)}
              placeholder="טקסט להשוואה..."
              className="px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB] w-56"
            />
            <label className="flex items-center gap-2 text-xs text-zinc-600">
              <span>גודל</span>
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

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Before: No Kerning */}
          <div className="border border-zinc-200 rounded-lg p-5 bg-zinc-50/50 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span className="font-medium text-zinc-700">ללא קרנינג (רווחי תיבה גולמיים)</span>
              <span className="font-mono">font-kerning: none</span>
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
              className="min-h-[120px] flex items-center break-all text-zinc-800"
            >
              {compareText || '—'}
            </div>
          </div>

          {/* After: With Optical Auto-Kerning */}
          <div className="border border-[#2563EB]/35 rounded-lg p-5 bg-blue-50/20 space-y-2">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span className="font-medium text-[#1D4ED8]">עם קרנינג אוטומטי (מרווח אופטי מאוזן)</span>
              <span className="font-mono text-[#2563EB]">
                GPOS + kern ({compiled?.kernPairCount ?? kerningPairs.length})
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
              className="min-h-[120px] flex items-center break-all text-zinc-950"
            >
              {compareText || '—'}
            </div>
          </div>
        </div>

        {activeTextPairs.length > 0 && (
          <div className="pt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-600">
            <span className="font-medium text-zinc-800">זוגות שטופלו בטקסט זה:</span>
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
          <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
            <h2 className="text-sm font-semibold text-zinc-900">
              השוואה כללית: תמונת המקור המטושטשת מול הפונט הווקטורי הסופי
            </h2>
            <span className="text-xs text-zinc-500">לחץ על כל אות בגלריה למטה לעריכת קווי המתאר שלה</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <div className="border border-zinc-200 rounded-lg p-4 raster-checker-bg flex flex-col justify-between space-y-2">
              <span className="text-xs font-medium text-zinc-600">תמונת מקור (ראסטר)</span>
              <img
                src={sourceDataUrl}
                alt="תמונת מקור"
                className="max-h-56 mx-auto object-contain rounded"
              />
            </div>

            <div className="border border-zinc-200 rounded-lg p-4 vector-grid-bg flex flex-col justify-between space-y-2">
              <span className="text-xs font-medium text-[#1D4ED8]">
                תוצר סופי נקי ומוחלק (לחץ על אות לשיפור אישי)
              </span>
              <div className="flex flex-wrap gap-2 justify-center items-center py-2">
                {activeGlyphs.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => onSelectGlyph(g.id)}
                    className="w-11 h-11 rounded border border-zinc-200 bg-white hover:border-[#2563EB] p-1.5 transition-colors"
                    title={`לחץ לעריכת קווי מתאר של "${g.char}"`}
                  >
                    <svg
                      viewBox={`0 0 ${g.bbox.width + 8} ${g.bbox.height + 8}`}
                      className="w-full h-full"
                    >
                      <path d={g.smoothSvgPath} fill="#09090B" fillRule="evenodd" />
                    </svg>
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
            <h2 className="text-sm font-semibold text-zinc-900">טבלת זוגות קרנינג ({filteredPairs.length})</h2>
            <input
              type="text"
              value={pairSearch}
              onChange={(e) => setPairSearch(e.target.value)}
              placeholder="סנן לפי אות..."
              className="px-2.5 py-1 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB] w-32"
            />
          </div>

          <button
            type="button"
            onClick={onResetKernPairs}
            className="text-xs text-zinc-600 hover:text-zinc-900 flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>אפס לערכים האוטומטיים</span>
          </button>
        </div>

        {filteredPairs.length === 0 ? (
          <div className="p-8 text-center text-sm text-zinc-500">
            לא נמצאו זוגות קרנינג התואמים לסינון. לחץ על &quot;חשב קרנינג אוטומטי&quot; או הגדל/הקטן את המרווח הרצוי.
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 max-h-[380px] overflow-y-auto">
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
                    className="text-2xl text-zinc-950 w-16 text-center"
                  >
                    {pair.leftChar}
                    {pair.rightChar}
                  </span>
                  <div className="font-mono tabular-nums text-zinc-600">
                    <span className="font-semibold text-zinc-900">
                      {pair.leftChar} + {pair.rightChar}
                    </span>
                    <span className="mx-2 text-zinc-300">·</span>
                    <span>רווח גולמי: {pair.rawGap}</span>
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
                  <span className="font-mono tabular-nums font-semibold w-16 text-left text-zinc-900">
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
