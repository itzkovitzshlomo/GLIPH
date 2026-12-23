import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Copy,
  Download,
  ImagePlus,
  PenTool,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { measureSvgPathBounds } from '../lib/vectorSmoother';
import { useI18n } from '../lib/i18n';
import type {
  CompileFontResponse,
  ExtractedGlyph,
  GlyphSubstitutionRule,
  OpenTypeFeatureTag,
} from '../types/font';

interface StageAlternatesAndLigaturesProps {
  glyphs: ExtractedGlyph[];
  gsubRules: GlyphSubstitutionRule[];
  compiled: CompileFontResponse | null;
  liveFontFamily: string | null;
  isCompiling: boolean;
  direction: 'rtl' | 'ltr';
  onChangeGsubRules: (next: GlyphSubstitutionRule[]) => void;
  onUpdateGlyph: (id: string, patch: Partial<ExtractedGlyph>) => void;
  onDuplicateAsAlternate: (sourceGlyphId: string, customName: string) => string | null;
  onDeleteGlyph: (glyphId: string) => void;
  onOpenContourEditor: (glyphId: string) => void;
  onUploadAlternateImage: () => void;
  onRecompile: () => void;
  onGoToUpload: () => void;
  onGoToPreview: () => void;
}

const FEATURE_META: Array<{
  tag: OpenTypeFeatureTag;
  labelHe: string;
  labelEn: string;
  descHe: string;
  descEn: string;
  defaultOn: boolean;
}> = [
  {
    tag: 'liga',
    labelHe: 'ליגטורות רגילות (liga)',
    labelEn: 'Standard Ligatures (liga)',
    descHe: 'פעיל כברירת מחדל — מחליף צירופים או רצפי + אוטומטית.',
    descEn: 'Active by default — replaces sequences or + triggers automatically.',
    defaultOn: true,
  },
  {
    tag: 'dlig',
    labelHe: 'ליגטורות עיטור (dlig)',
    labelEn: 'Discretionary Ligatures (dlig)',
    descHe: 'צירופים מעוטרים ומסולסלים שניתן להדליק בתוכנות עיצוב.',
    descEn: 'Decorative ligatures toggled on in design apps.',
    defaultOn: true,
  },
  {
    tag: 'calt',
    labelHe: 'חלופות הקשריות (calt)',
    labelEn: 'Contextual Alternates (calt)',
    descHe: 'פעיל כברירת מחדל — החלפה לפי מיקום או תווים סמוכים.',
    descEn: 'Active by default — contextual glyph substitution.',
    defaultOn: true,
  },
  {
    tag: 'salt',
    labelHe: 'חלופות סגנון (salt)',
    labelEn: 'Stylistic Alternates (salt)',
    descHe: 'גרסאות מעוצבות חלופיות לאות קיימת.',
    descEn: 'Alternative styled versions of a glyph.',
    defaultOn: true,
  },
  {
    tag: 'swsh',
    labelHe: 'סיומות וכנפיים (swsh)',
    labelEn: 'Swashes (swsh)',
    descHe: 'סלסולים וקשתות לפתיחת או סגירת מילה.',
    descEn: 'Calligraphic flourishes and swashes.',
    defaultOn: true,
  },
  {
    tag: 'fina',
    labelHe: 'צורות סוף מילה (fina)',
    labelEn: 'Final Forms (fina)',
    descHe: 'צורות סופיות מיוחדות לסיומת המילה.',
    descEn: 'Terminal forms for word endings.',
    defaultOn: true,
  },
];

const QUICK_TRIGGER_PRESETS = ['על+', 'שנה+', 'ותנ+ומה', 'המפ+יל', 'המפיל++', 'ל+'];

function suggestOpenTypeName(sequence: string, feature: OpenTypeFeatureTag): string {
  const baseMap: Record<string, string> = {
    'א': 'alef', 'ב': 'bet', 'ג': 'gimel', 'ד': 'dalet', 'ה': 'he', 'ו': 'vav',
    'ז': 'zayin', 'ח': 'het', 'ט': 'tet', 'י': 'yod', 'כ': 'kaf', 'ך': 'kaffinal',
    'ל': 'lam', 'מ': 'mem', 'ם': 'memfinal', 'נ': 'nun', 'ן': 'nunfinal', 'ס': 'samekh',
    'ע': 'ayin', 'פ': 'pe', 'ף': 'pefinal', 'צ': 'tsadi', 'ץ': 'tsadifinal', 'ק': 'qof',
    'ר': 'resh', 'ש': 'shin', 'ת': 'tav', '+': 'plus',
  };
  const suffix = feature === 'swsh' ? 'swash' : feature === 'fina' ? 'fina' : feature === 'salt' ? 'alt' : 'liga';
  const parts = Array.from(sequence.trim()).map((ch) => {
    if (baseMap[ch]) return baseMap[ch];
    if (/^[a-zA-Z0-9]$/.test(ch)) return ch.toLowerCase();
    return `u${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase()}`;
  });
  return `${parts.slice(0, 6).join('_') || 'glyph'}.${suffix}`;
}

function GlyphMiniPreview({ glyph }: { glyph: ExtractedGlyph }) {
  const isRaster =
    (glyph.glyphMode === 'raster' || (!glyph.fontPathD && Boolean(glyph.rasterDataUrl))) &&
    Boolean(glyph.rasterDataUrl && glyph.rasterFrame);
  const bounds =
    isRaster && glyph.rasterFrame
      ? { ...glyph.rasterFrame, valid: true }
      : glyph.fontPathD
        ? measureSvgPathBounds(glyph.fontPathD)
        : null;
  const vbMinX = Math.min(-40, bounds && bounds.valid ? Math.floor(bounds.minX) - 30 : -40);
  const vbMaxX = Math.max(glyph.advanceWidth + 40, bounds && bounds.valid ? Math.ceil(bounds.maxX) + 30 : 600);
  const vbWidth = Math.max(700, vbMaxX - vbMinX);

  return (
    <svg viewBox={`${vbMinX} -920 ${vbWidth} 1200`} className="w-full h-full">
      <line x1={vbMinX} y1={0} x2={vbMinX + vbWidth} y2={0} stroke="#22C55E" strokeWidth={8} opacity={0.4} />
      {isRaster && glyph.rasterDataUrl && glyph.rasterFrame ? (
        <image
          href={glyph.rasterDataUrl}
          x={glyph.rasterFrame.minX}
          y={-glyph.rasterFrame.maxY}
          width={Math.max(10, glyph.rasterFrame.maxX - glyph.rasterFrame.minX)}
          height={Math.max(10, glyph.rasterFrame.maxY - glyph.rasterFrame.minY)}
          preserveAspectRatio="none"
        />
      ) : (
        <g transform="scale(1, -1)">
          <path d={glyph.fontPathD} fill="#09090B" fillRule="evenodd" />
        </g>
      )}
    </svg>
  );
}

export const StageAlternatesAndLigatures: React.FC<StageAlternatesAndLigaturesProps> = ({
  glyphs,
  gsubRules,
  compiled,
  liveFontFamily,
  isCompiling,
  direction,
  onChangeGsubRules,
  onUpdateGlyph,
  onDuplicateAsAlternate,
  onDeleteGlyph,
  onOpenContourEditor,
  onUploadAlternateImage,
  onRecompile,
  onGoToUpload,
  onGoToPreview,
}) => {
  const { tr, isEn } = useI18n();

  const alternateGlyphs = useMemo(() => glyphs.filter((g) => g.isAlternate), [glyphs]);
  const regularGlyphs = useMemo(() => glyphs.filter((g) => !g.isAlternate), [glyphs]);
  const glyphById = useMemo(() => new Map(glyphs.map((g) => [g.id, g])), [glyphs]);

  const [newFeature, setNewFeature] = useState<OpenTypeFeatureTag>('liga');
  const [newSequence, setNewSequence] = useState<string>('שנה+');
  const [newTargetId, setNewTargetId] = useState<string>('');
  const [newNote, setNewNote] = useState<string>('');

  const [cloneSourceId, setCloneSourceId] = useState<string>('');
  const [cloneName, setCloneName] = useState<string>('');
  const [markExistingId, setMarkExistingId] = useState<string>('');

  const [previewText, setPreviewText] = useState<string>('שנה+ על+ המפ+יל המפיל++');
  const [enabledFeatures, setEnabledFeatures] = useState<Record<OpenTypeFeatureTag, boolean>>({
    liga: true,
    dlig: true,
    calt: true,
    salt: true,
    swsh: true,
    fina: true,
  });

  const [showFeaCode, setShowFeaCode] = useState<boolean>(false);
  const [copiedFea, setCopiedFea] = useState<boolean>(false);

  const effectiveTargetId = useMemo(() => {
    if (newTargetId && glyphById.has(newTargetId)) return newTargetId;
    return alternateGlyphs[0]?.id ?? glyphs[0]?.id ?? '';
  }, [newTargetId, glyphById, alternateGlyphs, glyphs]);

  const effectiveCloneSourceId = useMemo(() => {
    if (cloneSourceId && glyphById.has(cloneSourceId)) return cloneSourceId;
    return regularGlyphs[0]?.id ?? glyphs[0]?.id ?? '';
  }, [cloneSourceId, glyphById, regularGlyphs, glyphs]);

  const matchedRulesInPreview = useMemo(() => {
    return gsubRules.filter(
      (r) => r.enabled && enabledFeatures[r.feature] && r.sequence && previewText.includes(r.sequence)
    );
  }, [gsubRules, enabledFeatures, previewText]);

  const fontFeatureSettingsCss = useMemo(() => {
    return FEATURE_META.map((f) => `"${f.tag}" ${enabledFeatures[f.tag] ? 1 : 0}`).join(', ');
  }, [enabledFeatures]);

  // Client-side preview of .fea code before compiling too
  const previewFeaCode = useMemo(() => {
    if (compiled?.featureCode && (compiled.gsubRuleCount ?? 0) > 0) {
      return compiled.featureCode;
    }
    const active = gsubRules.filter((r) => r.enabled && r.sequence.trim() && glyphById.has(r.targetGlyphId));
    const lines = [
      '# OpenType Feature File (.fea) — GlyphCraft Font Studio',
      'languagesystem DFLT dflt;',
      'languagesystem hebr dflt;',
      'languagesystem hebr IWR ;',
      'languagesystem latn dflt;',
      '',
    ];
    if (active.length === 0) {
      lines.push('# No rules defined yet.');
      return lines.join('\n');
    }
    for (const meta of FEATURE_META) {
      const list = active.filter((r) => r.feature === meta.tag);
      if (list.length === 0) continue;
      lines.push(`feature ${meta.tag} {`);
      const sorted = [...list].sort(
        (a, b) => Array.from(b.sequence).length - Array.from(a.sequence).length
      );
      for (const r of sorted) {
        const target = glyphById.get(r.targetGlyphId);
        const inputs = Array.from(r.sequence).map((ch) => {
          const cp = ch.codePointAt(0) ?? 0;
          return cp === 0x002b ? 'plus' : `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`;
        });
        lines.push(`  sub ${inputs.join(' ')} by ${target?.name || 'alt.glyph'}; # ${r.sequence}`);
      }
      lines.push(`} ${meta.tag};`, '');
    }
    return lines.join('\n').trim() + '\n';
  }, [compiled, gsubRules, glyphById]);

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const seq = newSequence.trim();
    if (!seq || !effectiveTargetId) return;
    const rule: GlyphSubstitutionRule = {
      id: `gsub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      feature: newFeature,
      sequence: seq,
      targetGlyphId: effectiveTargetId,
      enabled: true,
      note: newNote.trim() || undefined,
    };
    onChangeGsubRules([rule, ...gsubRules]);
    setNewNote('');
    if (!previewText.includes(seq)) {
      setPreviewText((prev) => `${seq} ${prev}`.trim());
    }
  };

  const handleCloneAsAlternate = () => {
    if (!effectiveCloneSourceId) return;
    const src = glyphById.get(effectiveCloneSourceId);
    const suggested =
      cloneName.trim() || suggestOpenTypeName(src?.char || 'glyph', newFeature);
    const newId = onDuplicateAsAlternate(effectiveCloneSourceId, suggested);
    if (newId) {
      setNewTargetId(newId);
      setCloneName('');
    }
  };

  const handleCopyFea = async () => {
    await navigator.clipboard.writeText(previewFeaCode);
    setCopiedFea(true);
    setTimeout(() => setCopiedFea(false), 1800);
  };

  const handleDownloadFea = () => {
    const blob = new Blob([previewFeaCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'features.fea';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (glyphs.length === 0) {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-4">
        <div className="space-y-1.5">
          <p className="text-base font-semibold text-zinc-900">
            {tr('אין אותיות בפרויקט עדיין', 'No glyphs in project yet')}
          </p>
          <p className="text-sm text-zinc-500">
            {tr(
              'העלה תמונת אותיות בשלב 1 כדי לבנות חוקי OpenType, ליגטורות וסיומות מעוטרות.',
              'Upload glyphs in Step 1 before defining OpenType ligatures and swash alternates.'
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
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="bg-white border border-zinc-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Wand2 className="w-4 h-4 text-[#2563EB]" />
            <h2 className="text-sm font-semibold text-zinc-900">
              {tr('ליגטורות, חלופות וסיומות מעוטרות (OpenType GSUB)', 'Ligatures, Alternates & Swashes (OpenType GSUB)')}
            </h2>
          </div>
          <p className="text-xs text-zinc-500">
            {tr(
              'החלף צירופי אותיות (למשל שנה+, על+, המפ+יל) או אותיות בודדות בגליף מסולסל אמיתי בתוך קובץ הפונט.',
              'Substitute letter sequences (e.g. שנה+, על+, המפ+יל) or single letters with swash/ligature glyphs inside the compiled font.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onUploadAlternateImage}
            className="px-3 py-2 text-xs font-medium border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded-lg text-blue-800 flex items-center gap-1.5 whitespace-nowrap"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{tr('העלה תמונת חלופות / סלסולים', 'Upload Swash / Ligature Sheet')}</span>
          </button>

          <button
            type="button"
            disabled={isCompiling}
            onClick={onRecompile}
            className="px-3.5 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-lg text-zinc-800 flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCompiling ? 'animate-spin' : ''}`} />
            <span>{isCompiling ? tr('מקמפל GSUB...', 'Compiling GSUB...') : tr('עדכן טבלת OpenType', 'Rebuild OpenType')}</span>
          </button>

          <button
            type="button"
            onClick={onGoToPreview}
            className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <span>{tr('המשך לבדיקה חיה', 'Continue to Live Test')}</span>
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 items-start">
        {/* Left: Rule Builder, Active Rules, Live Tester, .fea Preview */}
        <div className="space-y-5">
          {/* New Rule Builder */}
          <form
            onSubmit={handleAddRule}
            className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-zinc-900">
                {tr('הוספת חוק החלפה חדש', 'Add Substitution Rule')}
              </h3>
              <span className="text-[11px] text-zinc-500">
                {tr(
                  'טריק "+" מוסיף אוטומטית את תו הפלוס לפונט ומחליף את הרצף בליגטורה.',
                  'The "+" trigger auto-adds the plus glyph and compiles as a real ligature.'
                )}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-xs text-zinc-600">{tr('סוג פיצ׳ר OpenType', 'OpenType Feature')}</span>
                <select
                  value={newFeature}
                  onChange={(e) => setNewFeature(e.target.value as OpenTypeFeatureTag)}
                  className="w-full px-3 py-2 text-xs border border-zinc-200 rounded-lg bg-white focus:outline-none focus:border-[#2563EB]"
                >
                  {FEATURE_META.map((f) => (
                    <option key={f.tag} value={f.tag}>
                      {isEn ? f.labelEn : f.labelHe}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-zinc-600">{tr('רצף הקלדה / טריגר', 'Typed Sequence / Trigger')}</span>
                <input
                  type="text"
                  dir={direction}
                  value={newSequence}
                  onChange={(e) => setNewSequence(e.target.value)}
                  placeholder={tr('למשל: שנה+ או על+', 'e.g. שנה+ or fi')}
                  className="w-full px-3 py-2 text-sm font-semibold border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-zinc-600">{tr('גליף יעד (סיומת / ליגטורה)', 'Target Glyph (Swash / Ligature)')}</span>
                <select
                  value={effectiveTargetId}
                  onChange={(e) => setNewTargetId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-zinc-200 rounded-lg bg-white focus:outline-none focus:border-[#2563EB]"
                >
                  {alternateGlyphs.length > 0 && (
                    <optgroup label={tr('גליפים חלופיים וסלסולים', 'Alternates & Swashes')}>
                      {alternateGlyphs.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name} ({g.alternateLabel || g.char})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label={tr('כל הגליפים בפרויקט', 'All Project Glyphs')}>
                    {regularGlyphs.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.char} — {g.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-zinc-500">{tr('דוגמאות טריגר:', 'Trigger presets:')}</span>
                {QUICK_TRIGGER_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNewSequence(preset)}
                    className="px-2 py-0.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200 text-zinc-800 rounded transition-colors"
                    dir="rtl"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <button
                type="submit"
                disabled={!newSequence.trim() || !effectiveTargetId}
                className="px-4 py-2 text-xs font-semibold bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tr('הוסף חוק', 'Add Rule')}</span>
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-500">{tr('הערה פנימית (אופציונלי)', 'Note (optional)')}</span>
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder={tr('למשל: סיומת כנף ארוכה לסוף מילה', 'e.g. Extended wing flourish for word endings')}
                className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
              />
            </label>
          </form>

          {/* Active Rules List */}
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-zinc-900">
                {tr(`חוקים פעילים (${gsubRules.filter((r) => r.enabled).length}/${gsubRules.length})`, `Active Rules (${gsubRules.filter((r) => r.enabled).length}/${gsubRules.length})`)}
              </h3>
              {compiled && (
                <span className="text-xs font-mono tabular-nums text-zinc-500">
                  {compiled.gsubRuleCount ?? 0} {tr('מוטמעים ב-GSUB', 'compiled in GSUB')}
                </span>
              )}
            </div>

            {gsubRules.length === 0 ? (
              <div className="p-8 text-center space-y-2 text-xs text-zinc-500">
                <p className="font-medium text-zinc-700">
                  {tr('עדיין לא הוגדרו חוקי ליגטורות או חלופות.', 'No ligature or alternate rules defined yet.')}
                </p>
                <p>
                  {tr(
                    'שכפל אות או העלה תמונת סלסולים מהלוח בצד, ואז צור כאן חוק כמו "שנה+" → "shin_nun_he.swash".',
                    'Duplicate a letter or upload a swash sheet from the side panel, then create a rule like "שנה+" → "shin_nun_he.swash".'
                  )}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-200">
                {gsubRules.map((rule) => {
                  const target = glyphById.get(rule.targetGlyphId);
                  return (
                    <div
                      key={rule.id}
                      className={`px-5 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                        rule.enabled ? 'bg-white' : 'bg-zinc-50/70 opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) =>
                            onChangeGsubRules(
                              gsubRules.map((r) =>
                                r.id === rule.id ? { ...r, enabled: e.target.checked } : r
                              )
                            )
                          }
                          className="w-4 h-4 accent-[#2563EB] shrink-0"
                          aria-label={tr('הפעל חוק', 'Toggle rule')}
                        />

                        <select
                          value={rule.feature}
                          onChange={(e) =>
                            onChangeGsubRules(
                              gsubRules.map((r) =>
                                r.id === rule.id
                                  ? { ...r, feature: e.target.value as OpenTypeFeatureTag }
                                  : r
                              )
                            )
                          }
                          className="px-2 py-1 text-[11px] font-mono font-bold border border-zinc-200 rounded bg-zinc-50 text-blue-700"
                        >
                          {FEATURE_META.map((f) => (
                            <option key={f.tag} value={f.tag}>
                              {f.tag}
                            </option>
                          ))}
                        </select>

                        <span
                          dir={direction}
                          className="px-2.5 py-1 text-sm font-bold bg-zinc-100 border border-zinc-200 rounded text-zinc-900"
                        >
                          {rule.sequence}
                        </span>

                        <span className="text-zinc-400 text-xs">←</span>

                        <button
                          type="button"
                          onClick={() => target && onOpenContourEditor(target.id)}
                          disabled={!target}
                          className="flex items-center gap-2 px-2 py-1 rounded border border-zinc-200 hover:border-[#2563EB] bg-white transition-colors"
                          title={tr('לחץ לעריכת צורת הגליף', 'Click to edit target glyph')}
                        >
                          {target && (
                            <span className="w-7 h-7 block vector-grid-bg rounded-sm p-0.5">
                              <GlyphMiniPreview glyph={target} />
                            </span>
                          )}
                          <span className="text-xs font-mono text-zinc-800">
                            {target ? target.name : tr('גליף נמחק', 'Missing glyph')}
                          </span>
                        </button>

                        {rule.note && (
                          <span className="hidden xl:inline text-xs text-zinc-500 truncate max-w-[160px]">
                            {rule.note}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewText(rule.sequence)}
                          className="px-2 py-1 text-[11px] font-medium border border-zinc-200 hover:bg-zinc-100 rounded text-zinc-700"
                        >
                          {tr('נסה', 'Test')}
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeGsubRules(gsubRules.filter((r) => r.id !== rule.id))}
                          className="p-1.5 text-zinc-400 hover:text-red-600 rounded transition-colors"
                          aria-label={tr('מחק חוק', 'Delete rule')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live OpenType Shaping Tester */}
          <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#2563EB]" />
                <h3 className="text-sm font-semibold text-zinc-900">
                  {tr('תצוגה חיה של חוקי OpenType', 'Live OpenType Feature Preview')}
                </h3>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {FEATURE_META.map((f) => (
                  <button
                    key={f.tag}
                    type="button"
                    onClick={() =>
                      setEnabledFeatures((prev) => ({ ...prev, [f.tag]: !prev[f.tag] }))
                    }
                    title={isEn ? f.descEn : f.descHe}
                    className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded border transition-colors ${
                      enabledFeatures[f.tag]
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : 'bg-zinc-100 border-zinc-200 text-zinc-500'
                    }`}
                  >
                    {f.tag}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              dir={direction}
              value={previewText}
              onChange={(e) => setPreviewText(e.target.value)}
              style={{
                fontFamily: liveFontFamily ? `'${liveFontFamily}', sans-serif` : 'inherit',
                fontFeatureSettings: fontFeatureSettingsCss,
              }}
              className="adobe-artboard w-full rounded-[4px] border border-[#525252] px-4 py-5 text-5xl focus:outline-none focus:border-[#2680eb]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600">
              <div>
                {matchedRulesInPreview.length > 0 ? (
                  <span className="text-emerald-700 font-medium">
                    {tr(
                      `חוקים תואמים בטקסט (${matchedRulesInPreview.length}): `,
                      `Matching rules in text (${matchedRulesInPreview.length}): `
                    )}
                    {matchedRulesInPreview.map((r) => `${r.sequence} [${r.feature}]`).join(' · ')}
                  </span>
                ) : (
                  <span>
                    {tr(
                      'הקלד אחד מהטריגרים שלך כדי לבדוק החלפה חיה של OpenType.',
                      'Type one of your trigger sequences above to preview live OpenType shaping.'
                    )}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-zinc-500">
                {tr(
                  'תמיכה מתקדמת בעברית מיטבית ב-Illustrator, InDesign ודפדפנים מודרניים.',
                  'Advanced Hebrew OpenType works best in Illustrator, InDesign & modern browsers.'
                )}
              </span>
            </div>
          </div>

          {/* Collapsible Adobe .fea Code Preview */}
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowFeaCode((v) => !v)}
                className="flex items-center gap-2 text-xs font-semibold text-zinc-800 hover:text-zinc-950"
              >
                <ChevronDown
                  className={`w-4 h-4 text-zinc-500 transition-transform ${showFeaCode ? 'rotate-180' : ''}`}
                />
                <span>{tr('קוד OpenType Feature (.fea) ל-Glyphs / FontLab / RoboFont', 'OpenType Feature Code (.fea) for Glyphs / FontLab / RoboFont')}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyFea()}
                  className="px-2.5 py-1 text-xs font-medium border border-zinc-200 hover:bg-zinc-100 rounded-md flex items-center gap-1 text-zinc-700"
                >
                  {copiedFea ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedFea ? tr('הועתק', 'Copied') : tr('העתק', 'Copy')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadFea}
                  className="px-2.5 py-1 text-xs font-medium border border-zinc-200 hover:bg-zinc-100 rounded-md flex items-center gap-1 text-zinc-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>features.fea</span>
                </button>
              </div>
            </div>

            {showFeaCode && (
              <pre
                dir="ltr"
                className="border-t border-zinc-200 p-4 text-xs font-mono text-zinc-800 bg-zinc-50 overflow-x-auto leading-relaxed max-h-72"
              >
                {previewFeaCode}
              </pre>
            )}
          </div>
        </div>

        {/* Right: Alternate / Swash / Ligature Glyph Library */}
        <aside className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4 lg:sticky lg:top-20">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900">
                {tr(`ספריית חלופות (${alternateGlyphs.length})`, `Alternate Library (${alternateGlyphs.length})`)}
              </h3>
              <p className="text-[11px] text-zinc-500">
                {tr(
                  'לא פוגע באותיות הבסיס ולא נספר ככפילות.',
                  'Kept separate from core Unicode letters.'
                )}
              </p>
            </div>
          </div>

          {/* Clone Existing Glyph as Alternate */}
          <div className="p-3 bg-zinc-50 border border-zinc-200 rounded-lg space-y-2.5">
            <span className="text-xs font-semibold text-zinc-800 block">
              {tr('שכפל אות קיימת כחלופה מעוטרת', 'Duplicate glyph as swash / alternate')}
            </span>
            <select
              value={effectiveCloneSourceId}
              onChange={(e) => setCloneSourceId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-zinc-200 rounded bg-white"
            >
              {regularGlyphs.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.char} — {g.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              dir="ltr"
              value={cloneName}
              onChange={(e) => setCloneName(e.target.value)}
              placeholder={suggestOpenTypeName(glyphById.get(effectiveCloneSourceId)?.char || 'l', newFeature)}
              className="w-full px-2.5 py-1.5 text-xs font-mono border border-zinc-200 rounded bg-white"
            />
            <button
              type="button"
              onClick={handleCloneAsAlternate}
              disabled={!effectiveCloneSourceId}
              className="w-full py-1.5 px-3 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-md transition-colors disabled:opacity-40"
            >
              {tr('שכפל וערוך בספריית החלופות', 'Clone to Alternate Library')}
            </button>
          </div>

          {/* Mark Existing Extracted Glyph as Alternate */}
          {regularGlyphs.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={markExistingId}
                onChange={(e) => setMarkExistingId(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-zinc-200 rounded bg-white"
              >
                <option value="">{tr('סמן גליף קיים כחלופה...', 'Mark existing glyph...')}</option>
                {regularGlyphs.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.char} ({g.name})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!markExistingId}
                onClick={() => {
                  const target = glyphById.get(markExistingId);
                  if (!target) return;
                  onUpdateGlyph(target.id, {
                    isAlternate: true,
                    name: target.name.startsWith('uni')
                      ? suggestOpenTypeName(target.char, newFeature)
                      : target.name,
                  });
                  setNewTargetId(target.id);
                  setMarkExistingId('');
                }}
                className="px-2.5 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-100 rounded disabled:opacity-40 whitespace-nowrap"
              >
                {tr('סמן', 'Mark')}
              </button>
            </div>
          )}

          {/* Alternate Glyphs Cards */}
          <div className="space-y-2 max-h-[380px] overflow-y-auto pe-1">
            {alternateGlyphs.length === 0 ? (
              <p className="text-xs text-zinc-500 text-center py-6 border border-dashed border-zinc-200 rounded-lg">
                {tr(
                  'אין חלופות עדיין. שכפל אות למעלה או העלה תמונת ליגטורות.',
                  'No alternates yet. Clone a letter above or upload a swash sheet.'
                )}
              </p>
            ) : (
              alternateGlyphs.map((g) => (
                <div
                  key={g.id}
                  className="p-2.5 rounded-lg border border-zinc-200 bg-white space-y-2"
                >
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenContourEditor(g.id)}
                      className="w-12 h-12 shrink-0 vector-grid-bg rounded border border-zinc-200 hover:border-[#2563EB] p-1"
                      title={tr('ערוך נקודות וצורה', 'Edit contours & anchors')}
                    >
                      <GlyphMiniPreview glyph={g} />
                    </button>
                    <div className="flex-1 min-w-0 space-y-1">
                      <input
                        type="text"
                        dir="ltr"
                        value={g.name}
                        onChange={(e) => onUpdateGlyph(g.id, { name: e.target.value })}
                        className="w-full px-2 py-0.5 text-xs font-mono font-semibold border border-zinc-200 rounded focus:outline-none focus:border-[#2563EB]"
                        aria-label={tr('שם OpenType', 'OpenType glyph name')}
                      />
                      <input
                        type="text"
                        value={g.alternateLabel ?? ''}
                        onChange={(e) => onUpdateGlyph(g.id, { alternateLabel: e.target.value })}
                        placeholder={tr('תיאור (למשל שנה+ מסולסלת)', 'Label (e.g. swash ending)')}
                        className="w-full px-2 py-0.5 text-[11px] border border-zinc-200 rounded focus:outline-none focus:border-[#2563EB]"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onOpenContourEditor(g.id)}
                      className="px-2 py-1 rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-800 flex items-center gap-1 font-medium"
                    >
                      <PenTool className="w-3 h-3" />
                      <span>{tr('ערוך צורה', 'Edit Shape')}</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onUpdateGlyph(g.id, { isAlternate: false })}
                        className="text-zinc-500 hover:text-zinc-800"
                      >
                        {tr('החזר לרגיל', 'Unmark')}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteGlyph(g.id)}
                        className="text-zinc-400 hover:text-red-600"
                        aria-label={tr('מחק חלופה', 'Delete alternate')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
