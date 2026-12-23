import React, { useState } from 'react';
import {
  Download,
  Archive,
  Copy,
  Check,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  XCircle,
  ChevronDown,
  SlidersHorizontal,
  ImagePlus,
  ArrowRight,
} from 'lucide-react';
import type { FontCoverageReport } from '../lib/glyphCoverage';
import { useI18n } from '../lib/i18n';
import type { CompileFontResponse, ExtractedGlyph, FontFormat, FontMetadata } from '../types/font';
import { downloadCompleteFontBundleZip, triggerDownloadAsset } from '../lib/fontExporter';

interface StageExportFormatsProps {
  metadata: FontMetadata;
  compiled: CompileFontResponse | null;
  glyphs: ExtractedGlyph[];
  coverage?: FontCoverageReport;
  isCompiling: boolean;
  compileError: string | null;
  onChangeMetadata: (next: FontMetadata) => void;
  onCompile: () => void;
  onGoToUpload: () => void;
  onAppendImage?: () => void;
  onGoToGlyphs?: () => void;
}

const DESKTOP_FORMATS: Array<{
  format: FontFormat;
  label: string;
  titleHe: string;
  titleEn: string;
  descHe: string;
  descEn: string;
}> = [
  {
    format: 'ttf',
    label: 'TTF',
    titleHe: 'TrueType (.ttf) — ל-Windows, Mac ו-Word',
    titleEn: 'TrueType (.ttf) — Windows, Mac & Word',
    descHe: 'הפורמט המומלץ להתקנה במחשב ולשימוש במסמכים, מצגות ותוכנות אופיס.',
    descEn: 'Recommended for desktop installation, documents, slides, and Office apps.',
  },
  {
    format: 'otf',
    label: 'OTF',
    titleHe: 'OpenType (.otf) — לתוכנות עיצוב ודפוס',
    titleEn: 'OpenType (.otf) — Design & Print',
    descHe: 'אידיאלי ל-Illustrator, Photoshop, Figma ו-InDesign.',
    descEn: 'Ideal for Illustrator, Photoshop, Figma, and InDesign.',
  },
];

const WEB_FORMATS: Array<{
  format: FontFormat;
  label: string;
  titleHe: string;
  titleEn: string;
  descHe: string;
  descEn: string;
}> = [
  {
    format: 'woff2',
    label: 'WOFF2',
    titleHe: 'Web Font 2 (.woff2)',
    titleEn: 'Web Font 2 (.woff2)',
    descHe: 'הפורמט המהיר והדחוס ביותר לאתרי אינטרנט ואפליקציות ווב.',
    descEn: 'Fastest and most compact format for modern websites and web apps.',
  },
  {
    format: 'woff',
    label: 'WOFF',
    titleHe: 'Web Font (.woff)',
    titleEn: 'Web Font (.woff)',
    descHe: 'גיבוי לדפדפנים ותיקים יותר.',
    descEn: 'Fallback format for older browsers.',
  },
  {
    format: 'svg',
    label: 'SVG',
    titleHe: 'SVG Font (.svg)',
    titleEn: 'SVG Font (.svg)',
    descHe: 'פורמט וקטורי לכלי חיתוך בלייזר, SVG וגרפיקה.',
    descEn: 'Vector format for laser cutters, SVG tools, and graphics.',
  },
  {
    format: 'eot',
    label: 'EOT',
    titleHe: 'Embedded OpenType (.eot)',
    titleEn: 'Embedded OpenType (.eot)',
    descHe: 'תמיכה במערכות Legacy ישנות.',
    descEn: 'Support for legacy systems.',
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const StageExportFormats: React.FC<StageExportFormatsProps> = ({
  metadata,
  compiled,
  glyphs,
  coverage,
  isCompiling,
  compileError,
  onChangeMetadata,
  onCompile,
  onGoToUpload,
  onAppendImage,
  onGoToGlyphs,
}) => {
  const { tr, isEn } = useI18n();
  const [copiedCss, setCopiedCss] = useState(false);
  const [copiedFea, setCopiedFea] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [showAdvancedMeta, setShowAdvancedMeta] = useState(false);
  const [showQaDetails, setShowQaDetails] = useState(true);
  const [showWebFormats, setShowWebFormats] = useState(true);

  const handleCopyCss = async () => {
    if (!compiled?.cssSnippet) return;
    await navigator.clipboard.writeText(compiled.cssSnippet);
    setCopiedCss(true);
    setTimeout(() => setCopiedCss(false), 1800);
  };

  const handleCopyFea = async () => {
    if (!compiled?.featureCode) return;
    await navigator.clipboard.writeText(compiled.featureCode);
    setCopiedFea(true);
    setTimeout(() => setCopiedFea(false), 1800);
  };

  const handleDownloadFea = () => {
    if (!compiled?.featureCode) return;
    const blob = new Blob([compiled.featureCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'features.fea';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadZip = async () => {
    if (!compiled) return;
    setIsZipping(true);
    try {
      await downloadCompleteFontBundleZip(compiled, glyphs);
    } finally {
      setIsZipping(false);
    }
  };

  if (glyphs.length === 0) {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center space-y-4">
        <div className="space-y-1.5">
          <p className="text-base font-semibold text-zinc-900">{tr('אין פונט מוכן לייצוא עדיין', 'No font ready to export yet')}</p>
          <p className="text-sm text-zinc-500">
            {tr('העלה תמונה או טען דוגמה בשלב הראשון כדי לייצר קבצי פונט להורדה.', 'Upload an image or load a sample in Step 1 to generate downloadable font files.')}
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
    <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-6 items-start">
      {/* Simplified Font Metadata Panel */}
      <aside className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-900">{tr('פרטי הפונט', 'Font Metadata')}</h2>

        <label className="block space-y-1">
          <span className="text-xs text-zinc-600">{tr('שם הפונט (באנגלית עבור Word ו-Windows)', 'Font family name (English for Word & Windows)')}</span>
          <input
            type="text"
            dir="ltr"
            value={metadata.familyName}
            onChange={(e) => onChangeMetadata({ ...metadata, familyName: e.target.value })}
            className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-xs text-zinc-600">{tr('סגנון / משקל', 'Style / Weight')}</span>
          <input
            type="text"
            dir="ltr"
            value={metadata.styleName}
            onChange={(e) => onChangeMetadata({ ...metadata, styleName: e.target.value })}
            className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
        </label>

        <div className="space-y-2.5 pt-1">
          <label className="flex items-center justify-between cursor-pointer text-xs text-zinc-800">
            <span>{tr('השלם פיסוק עברי (נקודה, פסיק, גרשיים)', 'Auto-fill basic punctuation')}</span>
            <input
              type="checkbox"
              checked={metadata.includeAutoPunctuation !== false}
              onChange={(e) =>
                onChangeMetadata({ ...metadata, includeAutoPunctuation: e.target.checked })
              }
              className="w-4 h-4 accent-[#2563EB] rounded"
            />
          </label>
          <label className="flex items-center justify-between cursor-pointer text-xs text-zinc-800">
            <span>{tr('כלול ניקוד בסיסי בעברית', 'Include basic Hebrew Niqqud')}</span>
            <input
              type="checkbox"
              checked={Boolean(metadata.includeNiqqudGpos)}
              onChange={(e) =>
                onChangeMetadata({ ...metadata, includeNiqqudGpos: e.target.checked })
              }
              className="w-4 h-4 accent-[#2563EB] rounded"
            />
          </label>
        </div>

        <button
          type="button"
          disabled={isCompiling}
          onClick={onCompile}
          className="w-full py-2.5 px-4 text-xs font-semibold bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isCompiling ? 'animate-spin' : ''}`} />
          <span>{isCompiling ? tr('מכין את הקבצים...', 'Building font files...') : tr('עדכן פונט עם ההגדרות', 'Rebuild Font')}</span>
        </button>

        <hr className="border-zinc-200" />

        {/* Collapsible OpenType Technical Internals */}
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setShowAdvancedMeta((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-zinc-700 hover:text-zinc-950 py-1 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-500" />
              <span>{tr('הגדרות OpenType מתקדמות', 'Advanced OpenType Settings')}</span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-zinc-500 transition-transform ${
                showAdvancedMeta ? 'rotate-180' : ''
              }`}
            />
          </button>

          {showAdvancedMeta && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-600">{tr('יוצר / סטודיו', 'Designer / Foundry')}</span>
                  <input
                    type="text"
                    value={metadata.designer}
                    onChange={(e) => onChangeMetadata({ ...metadata, designer: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-600">{tr('גרסה', 'Version')}</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={metadata.version}
                    onChange={(e) => onChangeMetadata({ ...metadata, version: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs font-mono border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-600">{tr('מזהה ספק (achVendID)', 'Vendor ID (achVendID)')}</span>
                  <input
                    type="text"
                    dir="ltr"
                    maxLength={4}
                    value={metadata.vendorId ?? 'GLYF'}
                    onChange={(e) =>
                      onChangeMetadata({
                        ...metadata,
                        vendorId: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4),
                      })
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono uppercase border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-600">{tr('רישיון', 'License')}</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={metadata.license ?? 'SIL Open Font License 1.1 (OFL-1.1)'}
                    onChange={(e) => onChangeMetadata({ ...metadata, license: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-zinc-600">{tr('זכויות יוצרים (Copyright)', 'Copyright')}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={metadata.copyright ?? ''}
                  onChange={(e) => onChangeMetadata({ ...metadata, copyright: e.target.value })}
                  className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-zinc-600">{tr('כתובת רישיון', 'License URL')}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={metadata.licenseUrl ?? 'https://scripts.sil.org/OFL'}
                  onChange={(e) => onChangeMetadata({ ...metadata, licenseUrl: e.target.value })}
                  className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                />
              </label>

              <div className="grid grid-cols-3 gap-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-600">UPM</span>
                  <input
                    type="number"
                    value={metadata.unitsPerEm}
                    onChange={(e) =>
                      onChangeMetadata({ ...metadata, unitsPerEm: Number(e.target.value) || 1000 })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-zinc-200 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-600">Ascender</span>
                  <input
                    type="number"
                    value={metadata.ascender}
                    onChange={(e) =>
                      onChangeMetadata({ ...metadata, ascender: Number(e.target.value) || 800 })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-zinc-200 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-600">Descender</span>
                  <input
                    type="number"
                    value={metadata.descender}
                    onChange={(e) =>
                      onChangeMetadata({ ...metadata, descender: Number(e.target.value) || -200 })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-zinc-200 rounded-lg"
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Download-First Column */}
      <section className="space-y-5">
        {compileError && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">
            {compileError}
          </div>
        )}

        {coverage && (coverage.missingCore.length > 0 || coverage.duplicateChars.length > 0) && (
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2.5 text-xs text-amber-950">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  {tr(
                    `שים לב לפני ייצוא: הפונט מכיל ${coverage.presentCoreCount}/${coverage.expectedCoreCount} אותיות (${coverage.completionPercent}%)`,
                    `Before exporting: font contains ${coverage.presentCoreCount}/${coverage.expectedCoreCount} letters (${coverage.completionPercent}%)`
                  )}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {onGoToGlyphs && (
                  <button
                    type="button"
                    onClick={onGoToGlyphs}
                    className="px-2.5 py-1 rounded-md bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-medium flex items-center gap-1 whitespace-nowrap"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>{tr('חזור לטבלת אותיות', 'Back to Glyph Grid')}</span>
                  </button>
                )}
                {onAppendImage && (
                  <button
                    type="button"
                    onClick={onAppendImage}
                    className="px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-medium flex items-center gap-1 whitespace-nowrap"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>{tr('הוסף תמונה להשלמה', 'Add image to complete')}</span>
                  </button>
                )}
              </div>
            </div>
            {coverage.missingCore.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-semibold">
                  {tr(`חסרות ${coverage.missingCore.length} אותיות:`, `Missing ${coverage.missingCore.length} letters:`)}
                </span>
                <div className="flex items-center gap-1 flex-wrap" dir={coverage.direction}>
                  {coverage.missingCore.map((ch) => (
                    <span
                      key={ch}
                      className="inline-flex items-center justify-center min-w-[22px] h-5 px-1 rounded bg-white border border-amber-300 font-bold"
                    >
                      {ch}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {coverage.duplicateChars.length > 0 && (
              <div className="text-red-800 font-medium">
                {tr('זוהו תווים כפולים', 'Duplicate characters detected')} ({coverage.duplicateChars.length}): {coverage.duplicateChars.join(' ')}
              </div>
            )}
          </div>
        )}

        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">{tr('הורדת קבצי הפונט', 'Download Font Files')}</h2>
              {compiled ? (
                <p className="text-xs text-zinc-500 tabular-nums mt-0.5">
                  {compiled.familyName} ({compiled.styleName}) · {compiled.glyphCount} {tr('תווים', 'glyphs')} ·{' '}
                  {compiled.kernPairCount} {tr('זוגות קרנינג', 'kern pairs')}
                  {(compiled.gsubRuleCount ?? 0) > 0
                    ? ` · ${compiled.gsubRuleCount} ${tr('חוקי ליגטורות/חלופות (GSUB)', 'GSUB rules')}`
                    : ''}
                  {' '}· UPM {metadata.unitsPerEm} ({metadata.ascender}/{metadata.descender})
                </p>
              ) : (
                <p className="text-xs text-zinc-500 mt-0.5">
                  {isCompiling
                    ? tr('מכין את קבצי הפונט להורדה...', 'Preparing font files...')
                    : tr('לחץ על "עדכן פונט" כדי לייצר קבצים.', 'Click "Rebuild Font" to generate files.')}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={!compiled || isZipping || isCompiling}
              onClick={handleDownloadZip}
              className="px-4 py-2.5 text-sm font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-2 disabled:opacity-50 whitespace-nowrap"
            >
              <Archive className="w-4 h-4" />
              <span>{isZipping ? tr('אורז חבילה...', 'Packaging ZIP...') : tr('הורד את כל הפורמטים (ZIP)', 'Download All Formats (ZIP)')}</span>
            </button>
          </div>

          {glyphs.some(
            (g) => g.glyphMode === 'raster' || (!g.fontPathD && Boolean(g.rasterDataUrl))
          ) && (
            <div className="px-5 py-3 bg-blue-50/75 border-b border-blue-100 text-xs text-blue-950 leading-relaxed">
              {tr(
                'פונט זה נבנה ישירות מתמונות המקור (ללא וקטוריזציה) ומוטמע בטבלאות צבע ותמונה תקניות ',
                'This font is built directly from original images (no vectorization) and embedded using standard color/bitmap tables '
              )}
              (<span className="font-mono">OpenType SVG + CBLC/CBDT</span>).{' '}
              {tr('מומלץ להוריד ', 'Recommended: ')}
              <span className="font-semibold">TTF</span>, <span className="font-semibold">OTF</span>{' '}
              {tr('או ', 'or ')}
              <span className="font-semibold">WOFF2</span>.
            </div>
          )}

          {/* Primary Desktop & Design Formats */}
          <div className="divide-y divide-zinc-200">
            {DESKTOP_FORMATS.map((item) => {
              const asset = compiled?.assets[item.format];
              return (
                <div
                  key={item.format}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-zinc-50/70 transition-colors"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs font-bold text-[#1D4ED8] w-10" dir="ltr">
                        {item.label}
                      </span>
                      <span className="text-sm font-semibold text-zinc-900">
                        {isEn ? item.titleEn : item.titleHe}
                      </span>
                      {asset && (
                        <span className="text-xs font-mono tabular-nums text-zinc-500" dir="ltr">
                          · {formatBytes(asset.byteSize)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-600">{isEn ? item.descEn : item.descHe}</p>
                  </div>

                  <button
                    type="button"
                    disabled={!asset || isCompiling}
                    onClick={() => asset && triggerDownloadAsset(asset)}
                    className="px-4 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-900 rounded-lg transition-colors flex items-center gap-1.5 shrink-0 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{tr(`הורד ${item.label}`, `Download ${item.label}`)}</span>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Web & Legacy Formats Toggle */}
          <div className="border-t border-zinc-200 bg-zinc-50/50">
            <button
              type="button"
              onClick={() => setShowWebFormats((v) => !v)}
              className="w-full px-5 py-3 flex items-center justify-between text-xs font-medium text-zinc-700 hover:text-zinc-950 transition-colors"
            >
              <span>{tr('פורמטים לאתרי אינטרנט וקוד (WOFF2, WOFF, SVG, EOT)', 'Web & code formats (WOFF2, WOFF, SVG, EOT)')}</span>
              <ChevronDown
                className={`w-4 h-4 text-zinc-500 transition-transform ${
                  showWebFormats ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showWebFormats && (
              <div className="divide-y divide-zinc-200 border-t border-zinc-200 bg-white">
                {WEB_FORMATS.map((item) => {
                  const asset = compiled?.assets[item.format];
                  return (
                    <div
                      key={item.format}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-50/70 transition-colors"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-zinc-800 w-12" dir="ltr">
                            {item.label}
                          </span>
                          <span className="text-xs font-semibold text-zinc-900" dir="ltr">
                            {isEn ? item.titleEn : item.titleHe}
                          </span>
                          {asset && (
                            <span className="text-xs font-mono tabular-nums text-zinc-500" dir="ltr">
                              · {formatBytes(asset.byteSize)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-600">{isEn ? item.descEn : item.descHe}</p>
                      </div>

                      <button
                        type="button"
                        disabled={!asset || isCompiling}
                        onClick={() => asset && triggerDownloadAsset(asset)}
                        className="px-3.5 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 shrink-0 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{tr(`הורד ${item.label}`, `Download ${item.label}`)}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Zero-Pill Collapsible QA Summary Card */}
        {compiled?.qaReport && (
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900">
                    {tr('בדיקת תקינות הפונט (OpenType)', 'OpenType Font Validation')}
                  </h3>
                  <p className="text-xs text-zinc-500 tabular-nums">
                    {tr('עברית:', 'Hebrew:')} {compiled.qaReport.hebrewBasePresent}/{compiled.qaReport.hebrewBaseTotal} {tr('אותיות', 'letters')} ·{' '}
                    {compiled.qaReport.hebrewSofiotPresent}/{compiled.qaReport.hebrewSofiotTotal} {tr('סופיות', 'final forms')}
                    {compiled.qaReport.missingHebrewChars.length > 0
                      ? ` · ${tr('חסרות:', 'Missing:')} ${compiled.qaReport.missingHebrewChars.join(' ')}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-4 text-xs tabular-nums">
                <div className="flex items-center gap-2 text-zinc-700 font-mono">
                  <span className="font-semibold text-zinc-950">
                    {tr('תקן', 'Score')} {compiled.qaReport.score}%
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-700">{compiled.qaReport.passedCount} {tr('תקין', 'pass')}</span>
                  {compiled.qaReport.warnCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-700">{compiled.qaReport.warnCount} {tr('אזהרות', 'warn')}</span>
                    </>
                  )}
                  {compiled.qaReport.failCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-red-700 font-semibold">
                        {compiled.qaReport.failCount} {tr('כשלים', 'fail')}
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowQaDetails((v) => !v)}
                  className="text-xs font-medium text-[#2563EB] hover:underline flex items-center gap-1 whitespace-nowrap"
                >
                  <span>{showQaDetails ? tr('הסתר פירוט', 'Hide details') : tr('הצג פירוט', 'Show details')}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      showQaDetails ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>
            </div>

            {showQaDetails && (
              <div className="divide-y divide-zinc-200 border-t border-zinc-200">
                {compiled.qaReport.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      {chk.status === 'pass' ? (
                        <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : chk.status === 'warn' ? (
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                      <span className="font-medium text-zinc-900">{chk.label}</span>
                    </div>
                    <div className="flex items-center gap-3 sm:justify-end">
                      <span className="text-zinc-600">{chk.detail}</span>
                      <span
                        className={`font-medium shrink-0 ${
                          chk.status === 'pass'
                            ? 'text-emerald-700'
                            : chk.status === 'warn'
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }`}
                      >
                        {chk.status === 'pass'
                          ? tr('תקין', 'Pass')
                          : chk.status === 'warn'
                          ? tr('אזהרה', 'Warn')
                          : tr('כשל', 'Fail')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* @font-face CSS Snippet (shown when Web formats expanded) */}
        {compiled && showWebFormats && (
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-zinc-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-800">{tr('קוד הטמעה לאתר (@font-face CSS)', 'Web embed snippet (@font-face CSS)')}</span>
              <button
                type="button"
                onClick={handleCopyCss}
                className="px-2.5 py-1 text-xs font-medium text-zinc-700 hover:text-zinc-900 border border-zinc-200 rounded-md flex items-center gap-1"
              >
                {copiedCss ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCss ? tr('הועתק', 'Copied') : tr('העתק CSS', 'Copy CSS')}</span>
              </button>
            </div>
            <pre
              dir="ltr"
              className="p-4 text-xs font-mono text-zinc-800 bg-zinc-50 overflow-x-auto leading-relaxed"
            >
              {compiled.cssSnippet}
            </pre>
          </div>
        )}

        {/* OpenType Feature Code (.fea) when active */}
        {compiled?.featureCode && (compiled.gsubRuleCount ?? 0) > 0 && (
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-zinc-200 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-zinc-800">
                {tr(
                  `קוד OpenType Feature (.fea) — ${compiled.gsubRuleCount} חוקים מוטמעים ב-GSUB`,
                  `OpenType Feature Code (.fea) — ${compiled.gsubRuleCount} rules compiled into GSUB`
                )}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyFea()}
                  className="px-2.5 py-1 text-xs font-medium text-zinc-700 hover:text-zinc-900 border border-zinc-200 rounded-md flex items-center gap-1"
                >
                  {copiedFea ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedFea ? tr('הועתק', 'Copied') : tr('העתק', 'Copy')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadFea}
                  className="px-2.5 py-1 text-xs font-medium text-zinc-700 hover:text-zinc-900 border border-zinc-200 rounded-md flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>features.fea</span>
                </button>
              </div>
            </div>
            <pre
              dir="ltr"
              className="p-4 text-xs font-mono text-zinc-800 bg-zinc-50 overflow-x-auto leading-relaxed max-h-64"
            >
              {compiled.featureCode}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
};
