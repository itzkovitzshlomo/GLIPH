import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Download } from 'lucide-react';
import type { CompileFontResponse, ExtractedGlyph } from '../types/font';

interface StageLiveTesterProps {
  compiled: CompileFontResponse | null;
  liveFontFamily: string | null;
  glyphs: ExtractedGlyph[];
  isCompiling: boolean;
  compileError: string | null;
  direction: 'rtl' | 'ltr';
  onRecompile: () => void;
  onGoToExport: () => void;
}

export const StageLiveTester: React.FC<StageLiveTesterProps> = ({
  compiled,
  liveFontFamily,
  glyphs,
  isCompiling,
  compileError,
  direction,
  onRecompile,
  onGoToExport,
}) => {
  const activeChars = useMemo(
    () =>
      glyphs
        .filter((g) => g.enabled)
        .map((g) => g.char)
        .join(''),
    [glyphs]
  );

  const defaultText = useMemo(
    () =>
      direction === 'rtl'
        ? activeChars
          ? `${activeChars}\nאבגדהוז חטיכלמנס עפצקרשת`
          : 'אבגדהוז חטיכלמנס עפצקרשת'
        : activeChars
        ? `${activeChars}\nThe quick brown fox jumps`
        : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ\nThe quick brown fox jumps',
    [activeChars, direction]
  );

  const [testText, setTestText] = useState(defaultText);
  const [fontSize, setFontSize] = useState(72);
  const [letterSpacing, setLetterSpacing] = useState(0);
  const [lineHeight, setLineHeight] = useState(1.3);
  const [textDir, setTextDir] = useState<'rtl' | 'ltr'>(direction);
  const userEditedRef = useRef(false);

  useEffect(() => {
    setTextDir(direction);
  }, [direction]);

  useEffect(() => {
    if (!userEditedRef.current) {
      setTestText(defaultText);
    }
  }, [defaultText]);

  return (
    <div className="space-y-6">
      {/* Controls Bar */}
      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5">
          <label className="flex items-center gap-2.5 text-xs text-zinc-700">
            <span>גודל:</span>
            <input
              type="range"
              min={24}
              max={150}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="w-28 accent-[#2563EB]"
            />
            <span className="font-mono tabular-nums text-zinc-500 w-10">{fontSize}px</span>
          </label>

          <label className="flex items-center gap-2.5 text-xs text-zinc-700">
            <span>מרווח אותיות:</span>
            <input
              type="range"
              min={-10}
              max={40}
              value={letterSpacing}
              onChange={(e) => setLetterSpacing(Number(e.target.value))}
              className="w-24 accent-[#2563EB]"
            />
            <span className="font-mono tabular-nums text-zinc-500 w-9">{letterSpacing}px</span>
          </label>

          <label className="flex items-center gap-2.5 text-xs text-zinc-700">
            <span>גובה שורה:</span>
            <input
              type="range"
              min={0.9}
              max={2.0}
              step={0.05}
              value={lineHeight}
              onChange={(e) => setLineHeight(Number(e.target.value))}
              className="w-24 accent-[#2563EB]"
            />
            <span className="font-mono tabular-nums text-zinc-500 w-8">{lineHeight.toFixed(2)}</span>
          </label>

          <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTextDir('rtl')}
              className={`px-2.5 py-1 text-xs font-medium rounded ${
                textDir === 'rtl' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
              }`}
            >
              RTL
            </button>
            <button
              type="button"
              onClick={() => setTextDir('ltr')}
              className={`px-2.5 py-1 text-xs font-medium rounded ${
                textDir === 'ltr' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
              }`}
            >
              LTR
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={isCompiling}
            onClick={onRecompile}
            className="px-3.5 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg text-zinc-800 flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCompiling ? 'animate-spin' : ''}`} />
            <span>{isCompiling ? 'מקמפל פונט...' : 'רענן קומפילציה'}</span>
          </button>
          <button
            type="button"
            onClick={onGoToExport}
            className="px-3.5 py-2 text-xs font-medium bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>הורד בכל הפורמטים</span>
          </button>
        </div>
      </div>

      {compileError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">
          {compileError}
        </div>
      )}

      {/* Live Font Specimen Canvas */}
      <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between text-xs text-zinc-500 border-b border-zinc-100 pb-3">
          <span>הקלד כאן כדי לבדוק את הפונט החדש בזמן אמת (נטען ישירות מקובץ ה-WOFF2/TTF המקומפל)</span>
          {compiled && (
            <span className="font-mono tabular-nums">
              {compiled.familyName} · {compiled.glyphCount} glyphs
            </span>
          )}
        </div>

        <textarea
          dir={textDir}
          value={testText}
          onChange={(e) => {
            userEditedRef.current = true;
            setTestText(e.target.value);
          }}
          rows={4}
          style={{
            fontFamily: liveFontFamily ? `'${liveFontFamily}', sans-serif` : 'inherit',
            fontSize: `${fontSize}px`,
            letterSpacing: `${letterSpacing}px`,
            lineHeight,
          }}
          className="w-full bg-transparent text-zinc-950 focus:outline-none resize-y min-h-[220px]"
        />
      </div>

      {/* Active Character Map */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-900">מפת תווים זמינים בפונט</h3>
          <span className="text-xs text-zinc-500 font-mono tabular-nums">
            לחץ על תו להוספה לשדה הבדיקה
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {glyphs
            .filter((g) => g.enabled)
            .map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  userEditedRef.current = true;
                  setTestText((prev) => prev + g.char);
                }}
                style={{
                  fontFamily: liveFontFamily ? `'${liveFontFamily}', sans-serif` : 'inherit',
                }}
                className="w-12 h-12 rounded-lg border border-zinc-200 hover:border-[#2563EB] hover:bg-blue-50/40 text-2xl text-zinc-900 flex items-center justify-center transition-colors"
                title={`${g.char} (${g.name})`}
              >
                {g.char}
              </button>
            ))}
        </div>
      </div>
    </div>
  );
};
