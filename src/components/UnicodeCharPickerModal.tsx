import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  UNICODE_CATALOG,
  UNICODE_CATEGORIES,
  type UnicodeCategoryId,
  type UnicodeCharEntry,
} from '../lib/unicodeCatalog';
import { useI18n } from '../lib/i18n';

interface UnicodeCharPickerModalProps {
  isOpen: boolean;
  currentChar?: string;
  initialCategory?: UnicodeCategoryId;
  onSelect: (entry: UnicodeCharEntry) => void;
  onClose: () => void;
}

export const UnicodeCharPickerModal: React.FC<UnicodeCharPickerModalProps> = ({
  isOpen,
  currentChar,
  initialCategory = 'niqqud',
  onSelect,
  onClose,
}) => {
  const { tr, isEn, dir } = useI18n();
  const [category, setCategory] = useState<UnicodeCategoryId>(initialCategory);
  const [query, setQuery] = useState('');

  const getCategoryText = (cat: (typeof UNICODE_CATEGORIES)[number]) => {
    if (!isEn) return { label: cat.label, description: cat.description };
    switch (cat.id) {
      case 'hebrew':
        return {
          label: 'Hebrew Letters',
          description: '22 standard Hebrew letters and 5 final forms (Sofiot).',
        };
      case 'niqqud':
        return {
          label: 'Niqqud',
          description: 'Hebrew vowel points & marks (automatically assigned zero advance width).',
        };
      case 'taamim':
        return {
          label: "Ta'amim",
          description: 'Hebrew cantillation marks (automatically assigned zero advance width).',
        };
      case 'punctuation':
        return {
          label: 'Punctuation',
          description: 'Period, comma, Maqaf, Gershayim, ₪, and common symbols.',
        };
      case 'digits':
        return {
          label: 'Digits',
          description: 'Numerals 0–9.',
        };
      case 'latin':
        return {
          label: 'Latin',
          description: 'Uppercase and lowercase letters A–Z / a–z.',
        };
      default:
        return { label: cat.label, description: cat.description };
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return UNICODE_CATALOG.filter((item) => {
      if (!q && item.category !== category) return false;
      if (!q) return true;
      return (
        item.char === q ||
        item.nameHe.toLowerCase().includes(q) ||
        (item.nameEn?.toLowerCase().includes(q) ?? false) ||
        item.hex.toLowerCase().includes(q) ||
        (item.keywords?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [category, query]);

  if (!isOpen) return null;

  const activeCategory = UNICODE_CATEGORIES.find((c) => c.id === category);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] flex flex-col bg-[#252525] border border-[#4a4a4a] rounded-[6px] shadow-2xl overflow-hidden text-[#e8e8e8]"
        onClick={(e) => e.stopPropagation()}
        dir={dir}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#2c2c2c] border-b border-[#3f3f3f] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">
              {tr('טבלת בחירת תווים — אותיות, ניקוד וטעמים', "Character Picker — Letters, Niqqud & Ta'amim")}
            </h2>
            <p className="text-[11px] text-[#a3a3a3]">
              {tr(
                'בחר ישירות מתוך הטבלה בלי לדעת את קוד היוניקוד. ניקוד וטעמים מקבלים רוחב אפס אוטומטית.',
                'Pick directly from the visual table without knowing Unicode hex codes. Combining marks get zero width automatically.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-[3px] text-[#b8b8b8] hover:text-white hover:bg-[#3e3e3e]"
            aria-label={tr('סגור טבלת תווים', 'Close character picker')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Category Tabs */}
        <div className="px-4 py-2.5 bg-[#222222] border-b border-[#3a3a3a] space-y-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#888] absolute start-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr(
                'חפש לפי שם בעברית (למשל: קמץ, אתנחתא, דגש, זקף) או קוד (05B8)...',
                'Search by name (e.g. kamatz, dagesh, etnahta) or hex code (05B8)...'
              )}
              className="w-full ps-8 pe-3 py-1.5 text-xs bg-[#181818] border border-[#464646] rounded-[3px] text-white focus:outline-none focus:border-[#2680eb]"
              autoFocus
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {UNICODE_CATEGORIES.map((cat) => {
              const active = !query.trim() && category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setCategory(cat.id);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-[3px] border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1473e6] border-[#2680eb] text-white'
                      : 'bg-[#2e2e2e] border-[#444] text-[#d0d0d0] hover:bg-[#383838]'
                  }`}
                >
                  {getCategoryText(cat).label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tiles Grid */}
        <div className="flex-1 overflow-y-auto p-4">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#9e9e9e]">
              {tr(`לא נמצאו תווים תואמים לחיפוש "${query}".`, `No characters found matching "${query}".`)}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2">
              {filtered.map((item) => {
                const isCurrent = currentChar === item.char;
                const displayGlyph = item.isCombiningMark
                  ? `${item.previewBase ?? 'א'}${item.char}`
                  : item.char;
                return (
                  <button
                    key={item.hex}
                    type="button"
                    onClick={() => {
                      onSelect(item);
                      onClose();
                    }}
                    className={`group rounded-[4px] border p-2.5 flex flex-col items-center justify-between gap-1.5 transition-colors text-center ${
                      isCurrent
                        ? 'bg-[#1473e6]/25 border-[#2680eb]'
                        : 'bg-[#1d1d1d] border-[#3d3d3d] hover:border-[#2680eb] hover:bg-[#2a2a2a]'
                    }`}
                  >
                    <span
                      className="w-full h-12 rounded-[3px] bg-white text-[#09090b] flex items-center justify-center text-3xl leading-none font-normal border border-[#525252]"
                      dir="rtl"
                    >
                      {displayGlyph}
                    </span>
                    <span className="text-[11px] font-medium text-[#f0f0f0] leading-tight">
                      {isEn && item.nameEn ? item.nameEn : item.nameHe}
                    </span>
                    <span className="text-[10px] font-mono text-[#969696] tabular-nums">
                      {item.hex}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2 bg-[#222222] border-t border-[#3a3a3a] flex items-center justify-between text-[11px] text-[#9e9e9e]">
          <span>
            {query.trim()
              ? tr(`מציג ${filtered.length} תוצאות`, `Showing ${filtered.length} results`)
              : activeCategory
              ? getCategoryText(activeCategory).description
              : ''}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded-[3px] bg-[#323232] border border-[#4a4a4a] text-[#e8e8e8] hover:bg-[#404040]"
          >
            {tr('סגור', 'Close')}
          </button>
        </div>
      </div>
    </div>
  );
};
