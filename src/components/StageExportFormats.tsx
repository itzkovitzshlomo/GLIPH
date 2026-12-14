import React, { useState } from 'react';
import {
  Download,
  Archive,
  Copy,
  Check,
  RefreshCw,
  Code2,
  ShieldCheck,
  AlertTriangle,
  XCircle,
} from 'lucide-react';
import type { CompileFontResponse, ExtractedGlyph, FontFormat, FontMetadata } from '../types/font';
import { downloadCompleteFontBundleZip, triggerDownloadAsset } from '../lib/fontExporter';

interface StageExportFormatsProps {
  metadata: FontMetadata;
  compiled: CompileFontResponse | null;
  glyphs: ExtractedGlyph[];
  isCompiling: boolean;
  compileError: string | null;
  onChangeMetadata: (next: FontMetadata) => void;
  onCompile: () => void;
}

const FORMAT_DETAILS: Array<{
  format: FontFormat;
  label: string;
  title: string;
  desc: string;
}> = [
  {
    format: 'otf',
    label: 'OTF',
    title: 'OpenType CFF (.otf)',
    desc: 'פורמט הדגל לדפוס, עיצוב גרפי, Adobe Illustrator / Photoshop / Figma — שומר עקומות בזייה קוביות מקוריות.',
  },
  {
    format: 'ttf',
    label: 'TTF',
    title: 'TrueType Font (.ttf)',
    desc: 'תאימות מלאה להתקנה במערכות Windows, macOS, Linux, Microsoft Word ו-Android.',
  },
  {
    format: 'woff2',
    label: 'WOFF2',
    title: 'Web Open Font 2 (.woff2)',
    desc: 'הפורמט המומלץ לאתרי אינטרנט — דחוס ב-Brotli (WASM) לטעינה מהירה בדפדפנים מודרניים.',
  },
  {
    format: 'woff',
    label: 'WOFF',
    title: 'Web Open Font (.woff)',
    desc: 'פורמט ווב אוניברסלי לגיבוי תאימות בדפדפנים ותיקים יותר.',
  },
  {
    format: 'svg',
    label: 'SVG',
    title: 'SVG Font (.svg)',
    desc: 'פונט וקטורי מבוסס XML לעבודה עם כלי גרפיקה, חיתוך בלייזר ועיבוד קוד פתוח.',
  },
  {
    format: 'eot',
    label: 'EOT',
    title: 'Embedded OpenType (.eot)',
    desc: 'פורמט תמיכה למערכות Legacy ואינטרנט אקספלורר ישן.',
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
  isCompiling,
  compileError,
  onChangeMetadata,
  onCompile,
}) => {
  const [copiedCss, setCopiedCss] = useState(false);
  const [isZipping, setIsZipping] = useState(false);

  const handleCopyCss = async () => {
    if (!compiled?.cssSnippet) return;
    await navigator.clipboard.writeText(compiled.cssSnippet);
    setCopiedCss(true);
    setTimeout(() => setCopiedCss(false), 1800);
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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-6 items-start">
      {/* Font Metadata Panel */}
      <aside className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-900">פרטי הפונט ומטריקה</h2>

        <label className="block space-y-1">
          <span className="text-xs text-zinc-600">שם משפחת הפונט (Font Family)</span>
          <input
            type="text"
            dir="ltr"
            value={metadata.familyName}
            onChange={(e) => onChangeMetadata({ ...metadata, familyName: e.target.value })}
            className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs text-zinc-600">סגנון / משקל</span>
            <input
              type="text"
              dir="ltr"
              value={metadata.styleName}
              onChange={(e) => onChangeMetadata({ ...metadata, styleName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-600">גרסה</span>
            <input
              type="text"
              dir="ltr"
              value={metadata.version}
              onChange={(e) => onChangeMetadata({ ...metadata, version: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs text-zinc-600">יוצר / סטודיו</span>
            <input
              type="text"
              value={metadata.designer}
              onChange={(e) => onChangeMetadata({ ...metadata, designer: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-600">מזהה ספק (achVendID)</span>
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
              className="w-full px-3 py-2 text-sm font-mono uppercase border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs text-zinc-600">זכויות יוצרים (Copyright)</span>
          <input
            type="text"
            dir="ltr"
            value={metadata.copyright ?? ''}
            onChange={(e) => onChangeMetadata({ ...metadata, copyright: e.target.value })}
            className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs text-zinc-600">רישיון (License)</span>
            <input
              type="text"
              dir="ltr"
              value={metadata.license ?? 'SIL Open Font License 1.1 (OFL-1.1)'}
              onChange={(e) => onChangeMetadata({ ...metadata, license: e.target.value })}
              className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-zinc-600">כתובת רישיון</span>
            <input
              type="text"
              dir="ltr"
              value={metadata.licenseUrl ?? 'https://scripts.sil.org/OFL'}
              onChange={(e) => onChangeMetadata({ ...metadata, licenseUrl: e.target.value })}
              className="w-full px-3 py-1.5 text-xs border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
            />
          </label>
        </div>

        <div className="space-y-2 border border-zinc-200 rounded-lg p-3 bg-zinc-50/70">
          <label className="flex items-center justify-between cursor-pointer text-xs text-zinc-800">
            <span>השלם פיסוק עברי, גרש (׳) וגרשיים (״)</span>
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
            <span>כלול ניקוד בסיסי + טבלת GPOS Mark-to-Base</span>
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

        <button
          type="button"
          disabled={isCompiling}
          onClick={onCompile}
          className="w-full py-2.5 px-4 text-sm font-medium bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${isCompiling ? 'animate-spin' : ''}`} />
          <span>{isCompiling ? 'מקמפל את כל הפורמטים...' : 'בנה מחדש עם ההגדרות'}</span>
        </button>

        {/* Open-Source GitHub Engine Attribution */}
        <div className="pt-3 border-t border-zinc-200 space-y-2">
          <h3 className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5">
            <Code2 className="w-3.5 h-3.5 text-zinc-500" />
            <span>ספריות קוד פתוח מ-GitHub המשולבות במנוע</span>
          </h3>
          <ul className="text-xs text-zinc-600 space-y-1.5 leading-relaxed">
            <li>
              <span className="font-mono text-zinc-800">@cadit-app/potrace-ts</span> — וקטוריזציה והחלקת עקומות בזייה (אלגוריתם Potrace).
            </li>
            <li>
              <span className="font-mono text-zinc-800">opentype.js</span> — בניית קובץ OTF מקורי ובדיקת טבלאות OpenType.
            </li>
            <li>
              <span className="font-mono text-zinc-800">fonteditor-core</span> — המרה וקומפילציה ל-TTF, WOFF, WOFF2 (WASM), SVG ו-EOT.
            </li>
            <li>
              <span className="font-mono text-zinc-800">svgpath</span> + <span className="font-mono text-zinc-800">jszip</span> — נרמול קואורדינטות 1000 UPM ואריזת חבילת ZIP.
            </li>
          </ul>
        </div>
      </aside>

      {/* Export Formats & CSS */}
      <section className="space-y-6">
        {compileError && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-800">
            {compileError}
          </div>
        )}

        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">הורדת קבצי הפונט בכל הפורמטים</h2>
              {compiled && (
                <p className="text-xs text-zinc-500 font-mono tabular-nums mt-0.5">
                  {compiled.familyName} ({compiled.styleName}) · {compiled.glyphCount} גליפים פעילים
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={!compiled || isZipping || isCompiling}
              onClick={handleDownloadZip}
              className="px-4 py-2 text-sm font-medium bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-2 disabled:opacity-50 whitespace-nowrap"
            >
              <Archive className="w-4 h-4" />
              <span>{isZipping ? 'אורז חבילה...' : 'הורד חבילה מלאה (ZIP)'}</span>
            </button>
          </div>

          <div className="divide-y divide-zinc-200">
            {FORMAT_DETAILS.map((item) => {
              const asset = compiled?.assets[item.format];
              return (
                <div
                  key={item.format}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-zinc-50/70 transition-colors"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-xs font-bold text-zinc-900 w-12" dir="ltr">
                        {item.label}
                      </span>
                      <span className="text-sm font-semibold text-zinc-900" dir="ltr">
                        {item.title}
                      </span>
                      {asset && (
                        <span className="text-xs font-mono tabular-nums text-zinc-500" dir="ltr">
                          {formatBytes(asset.byteSize)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-600">{item.desc}</p>
                  </div>

                  <button
                    type="button"
                    disabled={!asset || isCompiling}
                    onClick={() => asset && triggerDownloadAsset(asset)}
                    className="px-3.5 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 shrink-0 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>הורד {item.label}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Binary Font QA Report Card */}
        {compiled?.qaReport && (
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900">
                    דוח בקרת איכות בינארית ותקן OpenType (QA)
                  </h3>
                  <p className="text-xs text-zinc-500 font-mono tabular-nums">
                    כיסוי עברית: {compiled.qaReport.hebrewBasePresent}/{compiled.qaReport.hebrewBaseTotal} רגילות ·{' '}
                    {compiled.qaReport.hebrewSofiotPresent}/{compiled.qaReport.hebrewSofiotTotal} סופיות
                    {compiled.qaReport.missingHebrewChars.length > 0
                      ? ` · חסרות: ${compiled.qaReport.missingHebrewChars.join(' ')}`
                      : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                <span className="px-2.5 py-1 border border-zinc-200 bg-zinc-50 rounded text-zinc-900 font-semibold">
                  ציון תקן: {compiled.qaReport.score}%
                </span>
                <span className="text-emerald-700">{compiled.qaReport.passedCount} תקין</span>
                {compiled.qaReport.warnCount > 0 && (
                  <span className="text-amber-700">{compiled.qaReport.warnCount} אזהרות</span>
                )}
                {compiled.qaReport.failCount > 0 && (
                  <span className="text-red-700 font-semibold">{compiled.qaReport.failCount} כשלים</span>
                )}
              </div>
            </div>

            <div className="divide-y divide-zinc-200">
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
                      className={`px-2 py-0.5 border rounded font-medium shrink-0 ${
                        chk.status === 'pass'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : chk.status === 'warn'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-red-200 bg-red-50 text-red-800'
                      }`}
                    >
                      {chk.status === 'pass' ? 'תקין' : chk.status === 'warn' ? 'אזהרה' : 'כשל'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* @font-face CSS Snippet */}
        {compiled && (
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3 border-b border-zinc-200 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-800">קוד הטמעה לאתר (@font-face CSS)</span>
              <button
                type="button"
                onClick={handleCopyCss}
                className="px-2.5 py-1 text-xs font-medium text-zinc-700 hover:text-zinc-900 border border-zinc-200 rounded-md flex items-center gap-1"
              >
                {copiedCss ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCss ? 'הועתק' : 'העתק CSS'}</span>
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
      </section>
    </div>
  );
};
