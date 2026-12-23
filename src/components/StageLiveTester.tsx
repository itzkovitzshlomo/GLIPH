import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, ChevronLeft } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { CompileFontResponse, ExtractedGlyph, GlyphSubstitutionRule, OpenTypeFeatureTag } from '../types/font';

const OT_TAGS: OpenTypeFeatureTag[] = ['liga', 'dlig', 'calt', 'salt', 'swsh', 'fina'];

interface StageLiveTesterProps {
  compiled: CompileFontResponse | null;
  liveFontFamily: string | null;
  glyphs: ExtractedGlyph[];
  gsubRules?: GlyphSubstitutionRule[];
  isCompiling: boolean;
  compileError: string | null;
  direction: 'rtl' | 'ltr';
  onRecompile: () => void;
  onGoToUpload: () => void;
  onGoToExport: () => void;
}

export const StageLiveTester: React.FC<StageLiveTesterProps> = ({
  compiled,
  liveFontFamily,
  glyphs,
  gsubRules = [],
  isCompiling,
  compileError,
  direction,
  onRecompile,
  onGoToUpload,
  onGoToExport,
}) => {
  const { tr } = useI18n();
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
          ? `${activeChars}\nדג סקרן שט בים מאוכזב ולפתע מצא חברה`
          : 'אבגדהוז חטיכלמנס עפצקרשת'
        : activeChars
        ? `${activeChars}\nThe quick brown fox jumps`
        : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ\nThe quick brown fox jumps',
    [activeChars, direction]
  );

  const [testText, setTestText] = useState(defaultText);
  const [fontSize, setFontSize] = useState(64);
  const [letterSpacing, setLetterSpacing] = useState(0);
  const [lineHeight, setLineHeight] = useState(1.3);
  const [textDir, setTextDir] = useState<'rtl' | 'ltr'>(direction);
  const [otFeatures, setOtFeatures] = useState<Record<OpenTypeFeatureTag, boolean>>({
    liga: true,
    dlig: true,
    calt: true,
    salt: true,
    swsh: true,
    fina: true,
  });
  const fontFeatureSettingsCss = useMemo(
    () => OT_TAGS.map((tag) => `"${tag}" ${otFeatures[tag] ? 1 : 0}`).join(', '),
    [otFeatures]
  );
  const activeTriggers = useMemo(
    () => gsubRules.filter((r) => r.enabled && r.sequence.trim()).map((r) => r.sequence),
    [gsubRules]
  );
  const userEditedRef = useRef(false);

  useEffect(() => {
    setTextDir(direction);
  }, [direction]);

  useEffect(() => {
    if (!userEditedRef.current) {
      setTestText(defaultText);
    }
  }, [defaultText]);

  if (glyphs.length === 0) {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-4">
        <div className="space-y-1.5">
          <p className="text-base font-semibold text-zinc-900">{tr('אין פונט לבדיקה עדיין', 'No font to test yet')}</p>
          <p className="text-sm text-zinc-500">
            {tr(
              'העלה תמונה או טען דוגמה בשלב הראשון כדי לכתוב ולבדוק את הפונט החדש שלך.',
              'Upload an image or load a sample in Step 1 to type and test your new font.'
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

  const applySamplePreset = (text: string, dir: 'rtl' | 'ltr') => {
    userEditedRef.current = true;
    setTextDir(dir);
    setTestText(text);
  };

  return (
    <div className="space-y-5">
      {/* Controls Bar */}
      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5">
          <label className="flex items-center gap-2.5 text-xs text-zinc-700">
            <span>{tr('גודל:', 'Size:')}</span>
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
            <span>{tr('ריווח:', 'Tracking:')}</span>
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
            <span>{tr('גובה שורה:', 'Line height:')}</span>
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
            <span>{isCompiling ? tr('מעדכן...', 'Updating...') : tr('רענן פונט', 'Refresh Font')}</span>
          </button>
          <button
            type="button"
            onClick={onGoToExport}
            className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <span>{tr('המשך להורדה וייצוא', 'Continue to Export')}</span>
            <ChevronLeft className="w-3.5 h-3.5" />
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-zinc-500">{tr('טקסטים מהירים לבדיקה:', 'Quick sample texts:')}</span>
            <button
              type="button"
              onClick={() => applySamplePreset(activeChars || 'אבגדהוזחטיכלמנסעפצקרשת', direction)}
              className="px-2.5 py-1 text-xs bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 rounded-md transition-colors"
            >
              {tr('כל האותיות', 'All glyphs')}
            </button>
            <button
              type="button"
              onClick={() =>
                applySamplePreset(
                  'דג סקרן שט בים מאוכזב ולפתע מצא חברה\nשלום עולם, מה נשמע היום?',
                  'rtl'
                )
              }
              className="px-2.5 py-1 text-xs bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 rounded-md transition-colors"
            >
              {tr('משפט בעברית', 'Hebrew pangram')}
            </button>
            <button
              type="button"
              onClick={() =>
                applySamplePreset('אבגדהו 0123456789 "בדיקה" ו-100% הצלחה!', 'rtl')
              }
              className="px-2.5 py-1 text-xs bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 rounded-md transition-colors"
            >
              {tr('פיסוק ומספרים', 'Digits & punct.')}
            </button>
            <button
              type="button"
              onClick={() =>
                applySamplePreset('The quick brown fox jumps over the lazy dog 12345', 'ltr')
              }
              className="px-2.5 py-1 text-xs bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 rounded-md transition-colors"
            >
              English
            </button>
            {activeTriggers.length > 0 && (
              <button
                type="button"
                onClick={() => applySamplePreset(activeTriggers.join(' '), direction)}
                className="px-2.5 py-1 text-xs bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 rounded-md transition-colors font-medium"
              >
                {tr(`ליגטורות (${activeTriggers.length})`, `Ligatures (${activeTriggers.length})`)}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {OT_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setOtFeatures((prev) => ({ ...prev, [tag]: !prev[tag] }))}
                className={`px-1.5 py-0.5 text-[11px] font-mono rounded border transition-colors ${
                  otFeatures[tag]
                    ? 'bg-[#2563EB] border-[#2563EB] text-white'
                    : 'bg-zinc-100 border-zinc-200 text-zinc-500'
                }`}
                title={`OpenType ${tag}`}
              >
                {tag}
              </button>
            ))}
            {compiled && (
              <span className="text-xs text-zinc-500 font-mono tabular-nums">
                {compiled.familyName} · {compiled.glyphCount} {tr('תווים', 'glyphs')}
              </span>
            )}
          </div>
        </div>

        <textarea
          dir={textDir}
          value={testText}
          onChange={(e) => {
            userEditedRef.current = true;
            setTestText(e.target.value);
          }}
          rows={4}
          placeholder={tr('הקלד כאן כדי לבדוק את הפונט שלך...', 'Type here to test your font...')}
          style={{
            fontFamily: liveFontFamily ? `'${liveFontFamily}', sans-serif` : 'inherit',
            fontFeatureSettings: fontFeatureSettingsCss,
            fontSize: `${fontSize}px`,
            letterSpacing: `${letterSpacing}px`,
            lineHeight,
          }}
          className="adobe-artboard w-full rounded-[4px] border border-[#525252] p-4 focus:outline-none focus:border-[#2680eb] resize-y min-h-[220px]"
        />
      </div>

      {/* Active Character Map */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-900">{tr('מפת תווים בפונט', 'Character Map')}</h3>
          <span className="text-xs text-zinc-500">{tr('לחץ על תו כדי להוסיף אותו לשדה למעלה', 'Click a character to append it above')}</span>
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
                className="adobe-artboard w-12 h-12 rounded-[4px] border border-[#525252] hover:border-[#2680eb] text-2xl flex items-center justify-center transition-colors"
                title={g.char}
              >
                {g.char}
              </button>
            ))}
        </div>
      </div>
    </div>
  );
};
