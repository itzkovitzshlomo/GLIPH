export type UnicodeCategoryId =
  | 'hebrew'
  | 'niqqud'
  | 'taamim'
  | 'punctuation'
  | 'digits'
  | 'latin';

export interface UnicodeCharEntry {
  char: string;
  codePoint: number;
  hex: string; // e.g. "U+05B8"
  nameHe: string;
  nameEn?: string;
  category: UnicodeCategoryId;
  isCombiningMark?: boolean;
  previewBase?: string; // e.g. "א" or "ש" for combining marks so user clearly sees placement
  keywords?: string;
}

export const UNICODE_CATEGORIES: Array<{
  id: UnicodeCategoryId;
  label: string;
  description: string;
}> = [
  { id: 'hebrew', label: 'אותיות עברית', description: '22 אותיות א-ת ו-5 אותיות סופיות' },
  { id: 'niqqud', label: 'ניקוד', description: 'קמץ, פתח, צירה, חיריק, חולם, דגש, שין ועוד' },
  { id: 'taamim', label: 'טעמי המקרא', description: 'אתנחתא, זקף, טפחא, רביע, שלשלת, מונח ועוד' },
  { id: 'punctuation', label: 'פיסוק וסמלים', description: 'נקודה, פסיק, מקף, גרשיים, ₪ וסמלים נפוצים' },
  { id: 'digits', label: 'מספרים', description: 'ספרות 0 עד 9' },
  { id: 'latin', label: 'אנגלית', description: 'אותיות גדולות וקטנות A-Z / a-z' },
];

function entry(
  codePoint: number,
  nameHe: string,
  category: UnicodeCategoryId,
  opts?: { isCombiningMark?: boolean; previewBase?: string; nameEn?: string; keywords?: string }
): UnicodeCharEntry {
  return {
    char: String.fromCodePoint(codePoint),
    codePoint,
    hex: `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`,
    nameHe,
    nameEn: opts?.nameEn,
    category,
    isCombiningMark: opts?.isCombiningMark,
    previewBase: opts?.previewBase,
    keywords: opts?.keywords,
  };
}

export function isHebrewCombiningMarkCode(codePoint: number): boolean {
  return (
    (codePoint >= 0x0591 && codePoint <= 0x05bd) ||
    codePoint === 0x05bf ||
    codePoint === 0x05c1 ||
    codePoint === 0x05c2 ||
    codePoint === 0x05c4 ||
    codePoint === 0x05c5 ||
    codePoint === 0x05c7
  );
}

export function isHebrewCombiningMark(ch: string): boolean {
  if (!ch) return false;
  const cp = ch.codePointAt(0);
  return cp !== undefined && isHebrewCombiningMarkCode(cp);
}

export function findUnicodeEntry(ch: string): UnicodeCharEntry | undefined {
  if (!ch) return undefined;
  const cp = ch.codePointAt(0);
  if (cp === undefined) return undefined;
  return UNICODE_CATALOG.find((e) => e.codePoint === cp);
}

const HEBREW_ENTRIES: UnicodeCharEntry[] = [
  entry(0x05d0, 'אל״ף', 'hebrew'),
  entry(0x05d1, 'בי״ת', 'hebrew'),
  entry(0x05d2, 'גימ״ל', 'hebrew'),
  entry(0x05d3, 'דל״ת', 'hebrew'),
  entry(0x05d4, 'ה״א', 'hebrew'),
  entry(0x05d5, 'וי״ו', 'hebrew'),
  entry(0x05d6, 'זי״ן', 'hebrew'),
  entry(0x05d7, 'חי״ת', 'hebrew'),
  entry(0x05d8, 'טי״ת', 'hebrew'),
  entry(0x05d9, 'יו״ד', 'hebrew'),
  entry(0x05db, 'כ״ף', 'hebrew'),
  entry(0x05da, 'כ״ף סופית', 'hebrew'),
  entry(0x05dc, 'למ״ד', 'hebrew'),
  entry(0x05de, 'מ״ם', 'hebrew'),
  entry(0x05dd, 'מ״ם סופית', 'hebrew'),
  entry(0x05e0, 'נו״ן', 'hebrew'),
  entry(0x05df, 'נו״ן סופית', 'hebrew'),
  entry(0x05e1, 'סמ״ך', 'hebrew'),
  entry(0x05e2, 'עי״ן', 'hebrew'),
  entry(0x05e4, 'פ״א', 'hebrew'),
  entry(0x05e3, 'פ״א סופית', 'hebrew'),
  entry(0x05e6, 'צד״י', 'hebrew'),
  entry(0x05e5, 'צד״י סופית', 'hebrew'),
  entry(0x05e7, 'קו״ף', 'hebrew'),
  entry(0x05e8, 'רי״ש', 'hebrew'),
  entry(0x05e9, 'שי״ן', 'hebrew'),
  entry(0x05ea, 'ת״ו', 'hebrew'),
];

const NIQQUD_ENTRIES: UnicodeCharEntry[] = [
  entry(0x05b0, 'שווא', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Sheva' }),
  entry(0x05b1, 'חטף סגול', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Hataf Segol' }),
  entry(0x05b2, 'חטף פתח', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Hataf Patah' }),
  entry(0x05b3, 'חטף קמץ', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Hataf Qamats' }),
  entry(0x05b4, 'חיריק', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Hiriq' }),
  entry(0x05b5, 'צירה', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Tsere' }),
  entry(0x05b6, 'סגול', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Segol' }),
  entry(0x05b7, 'פתח', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Patah' }),
  entry(0x05b8, 'קמץ', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Qamats' }),
  entry(0x05c7, 'קמץ קטן', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Qamats Qatan' }),
  entry(0x05b9, 'חולם', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Holam' }),
  entry(0x05ba, 'חולם חסר לוו', 'niqqud', { isCombiningMark: true, previewBase: 'ו', nameEn: 'Holam Haser for Vav' }),
  entry(0x05bb, 'קובוץ', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Qubuts' }),
  entry(0x05bc, 'דגש / מפיק / שורוק', 'niqqud', { isCombiningMark: true, previewBase: 'ב', nameEn: 'Dagesh / Mapiq', keywords: 'שורוק דגש' }),
  entry(0x05c1, 'נקודת שׁ ימנית', 'niqqud', { isCombiningMark: true, previewBase: 'ש', nameEn: 'Shin Dot', keywords: 'שין ימנית' }),
  entry(0x05c2, 'נקודת שׂ שמאלית', 'niqqud', { isCombiningMark: true, previewBase: 'ש', nameEn: 'Sin Dot', keywords: 'שין שמאלית' }),
  entry(0x05bf, 'רפה', 'niqqud', { isCombiningMark: true, previewBase: 'ב', nameEn: 'Rafe' }),
  entry(0x05bd, 'מתג / סילוק', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Meteg / Siluq', keywords: 'סילוק' }),
  entry(0x05c4, 'נקודה עילית', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Upper Dot' }),
  entry(0x05c5, 'נקודה תחתית', 'niqqud', { isCombiningMark: true, previewBase: 'א', nameEn: 'Lower Dot' }),
  entry(0x05be, 'מקף עברי', 'niqqud', { nameEn: 'Hebrew Maqaf', keywords: 'מקף' }),
  entry(0x05c0, 'פסק', 'niqqud', { nameEn: 'Paseq' }),
  entry(0x05c3, 'סוף פסוק', 'niqqud', { nameEn: 'Sof Pasuq' }),
  entry(0x05c6, 'נון הפוכה', 'niqqud', { nameEn: 'Nun Hafukha' }),
  entry(0x05f3, 'גרש עברי', 'niqqud', { nameEn: 'Geresh' }),
  entry(0x05f4, 'גרשיים עבריים', 'niqqud', { nameEn: 'Gershayim' }),
];

const TAAMIM_ENTRIES: UnicodeCharEntry[] = [
  entry(0x0591, 'אתנחתא', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Etnahta' }),
  entry(0x0592, 'סגול (טעם)', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Segol Accent' }),
  entry(0x0593, 'שלשלת', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Shalshelet' }),
  entry(0x0594, 'זקף קטן', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Zaqef Qatan' }),
  entry(0x0595, 'זקף גדול', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Zaqef Gadol' }),
  entry(0x0596, 'טפחא', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Tipeha' }),
  entry(0x0597, 'רביע', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Revii' }),
  entry(0x0598, 'זרקא', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Zarqa' }),
  entry(0x0599, 'פשטא', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Pashta' }),
  entry(0x059a, 'יתיב', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Yetiv' }),
  entry(0x059b, 'תביר', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Tevir' }),
  entry(0x059c, 'גרש / אזלא', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Geresh' }),
  entry(0x059d, 'גרש מוקדם', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Geresh Muqdam' }),
  entry(0x059e, 'גרשיים (טעם)', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Gershayim Accent' }),
  entry(0x059f, 'קרני פרה', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Qarney Para' }),
  entry(0x05a0, 'תלישא גדולה', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Telisha Gedola' }),
  entry(0x05a1, 'פזר', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Pazer' }),
  entry(0x05a2, 'אתנח הפוך', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Atnah Hafukh' }),
  entry(0x05a3, 'מונח', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Munah' }),
  entry(0x05a4, 'מהפך', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Mahapakh' }),
  entry(0x05a5, 'מרכא', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Merkha' }),
  entry(0x05a6, 'מרכא כפולה', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Merkha Kefula' }),
  entry(0x05a7, 'דרגא', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Darga' }),
  entry(0x05a8, 'קדמא', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Qadma' }),
  entry(0x05a9, 'תלישא קטנה', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Telisha Qetana' }),
  entry(0x05aa, 'ירח בן יומו', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Yerah Ben Yomo' }),
  entry(0x05ab, 'עולה', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Ole' }),
  entry(0x05ac, 'אילוי', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Iluy' }),
  entry(0x05ad, 'דחי', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Dehi' }),
  entry(0x05ae, 'צינור', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Zinor' }),
  entry(0x05af, 'מסורה (עיגול)', 'taamim', { isCombiningMark: true, previewBase: 'א', nameEn: 'Masora Circle' }),
];

const PUNCTUATION_ENTRIES: UnicodeCharEntry[] = [
  entry(0x002e, 'נקודה', 'punctuation'),
  entry(0x002c, 'פסיק', 'punctuation'),
  entry(0x003f, 'סימן שאלה', 'punctuation'),
  entry(0x0021, 'סימן קריאה', 'punctuation'),
  entry(0x003a, 'נקודתיים', 'punctuation'),
  entry(0x003b, 'נקודה ופסיק', 'punctuation'),
  entry(0x002d, 'מקף', 'punctuation'),
  entry(0x2013, 'קו מפריד קצר', 'punctuation'),
  entry(0x2014, 'קו מפריד ארוך', 'punctuation'),
  entry(0x0027, 'גרש', 'punctuation'),
  entry(0x0022, 'מרכאות', 'punctuation'),
  entry(0x0028, 'סוגר פותח (', 'punctuation'),
  entry(0x0029, 'סוגר סוגר )', 'punctuation'),
  entry(0x005b, 'סוגר מרובע [', 'punctuation'),
  entry(0x005d, 'סוגר מרובע ]', 'punctuation'),
  entry(0x007b, 'סוגר מסולסל {', 'punctuation'),
  entry(0x007d, 'סוגר מסולסל }', 'punctuation'),
  entry(0x20aa, 'שקל חדש ₪', 'punctuation', { keywords: 'כסף שקל' }),
  entry(0x0024, 'דולר $', 'punctuation'),
  entry(0x20ac, 'אירו €', 'punctuation'),
  entry(0x0025, 'אחוז %', 'punctuation'),
  entry(0x002b, 'פלוס +', 'punctuation'),
  entry(0x003d, 'שווה =', 'punctuation'),
  entry(0x00d7, 'כפל ×', 'punctuation'),
  entry(0x00f7, 'חילוק ÷', 'punctuation'),
  entry(0x002f, 'לוכסן /', 'punctuation'),
  entry(0x002a, 'כוכבית *', 'punctuation'),
  entry(0x0023, 'סולמית #', 'punctuation'),
  entry(0x0040, 'שטרודל @', 'punctuation'),
  entry(0x0026, 'אמפרסנד &', 'punctuation'),
  entry(0x2022, 'נקודת תבליט •', 'punctuation'),
  entry(0x2026, 'שלוש נקודות …', 'punctuation'),
  entry(0x05f0, 'וו כפולה װ', 'punctuation'),
  entry(0x05f1, 'וי״ו יו״ד ױ', 'punctuation'),
  entry(0x05f2, 'יי כפולה ײ', 'punctuation'),
];

const DIGIT_ENTRIES: UnicodeCharEntry[] = Array.from({ length: 10 }, (_, i) =>
  entry(0x0030 + i, `ספרה ${i}`, 'digits')
);

const LATIN_ENTRIES: UnicodeCharEntry[] = [
  ...Array.from({ length: 26 }, (_, i) =>
    entry(0x0041 + i, `אות גדולה ${String.fromCharCode(0x41 + i)}`, 'latin')
  ),
  ...Array.from({ length: 26 }, (_, i) =>
    entry(0x0061 + i, `אות קטנה ${String.fromCharCode(0x61 + i)}`, 'latin')
  ),
];

export const UNICODE_CATALOG: UnicodeCharEntry[] = [
  ...HEBREW_ENTRIES,
  ...NIQQUD_ENTRIES,
  ...TAAMIM_ENTRIES,
  ...PUNCTUATION_ENTRIES,
  ...DIGIT_ENTRIES,
  ...LATIN_ENTRIES,
];
