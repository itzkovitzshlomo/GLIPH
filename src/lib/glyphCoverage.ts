import type { ExtractedGlyph } from '../types/font';

export const HEBREW_BASE_22 = Array.from('אבגדהוזחטיכלמנסעפצקרשת');
export const HEBREW_FINALS_5 = Array.from('ךםןףץ');
export const LATIN_UPPER_26 = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
export const DIGITS_10 = Array.from('0123456789');
export const BASIC_PUNCT = Array.from('.,?!-:"\'()');

export interface FontCoverageReport {
  direction: 'rtl' | 'ltr';
  expectedCoreCount: number;
  presentCoreCount: number;
  missingBase: string[];
  missingFinals: string[];
  missingCore: string[];
  missingDigits: string[];
  missingPunctuation: string[];
  duplicateChars: string[];
  hasDigits: boolean;
  hasNiqqud: boolean;
  hasTaamim: boolean;
  completionPercent: number;
}

export function computeFontCoverage(
  glyphs: ExtractedGlyph[],
  direction: 'rtl' | 'ltr'
): FontCoverageReport {
  const counts = new Map<string, number>();
  let hasNiqqud = false;
  let hasTaamim = false;

  for (const g of glyphs) {
    if (!g.enabled || g.isAlternate || !g.char) continue;
    counts.set(g.char, (counts.get(g.char) ?? 0) + 1);
    const cp = g.char.codePointAt(0) ?? 0;
    if (cp >= 0x05b0 && cp <= 0x05c7) hasNiqqud = true;
    if (cp >= 0x0591 && cp <= 0x05af) hasTaamim = true;
  }

  const duplicateChars: string[] = [];
  for (const [ch, cnt] of counts.entries()) {
    if (cnt > 1) duplicateChars.push(ch);
  }

  const missingBase =
    direction === 'rtl'
      ? HEBREW_BASE_22.filter((ch) => !counts.has(ch))
      : LATIN_UPPER_26.filter((ch) => !counts.has(ch));

  const missingFinals =
    direction === 'rtl' ? HEBREW_FINALS_5.filter((ch) => !counts.has(ch)) : [];

  const missingCore = [...missingBase, ...missingFinals];
  const expectedCoreCount =
    direction === 'rtl'
      ? HEBREW_BASE_22.length + HEBREW_FINALS_5.length
      : LATIN_UPPER_26.length;
  const presentCoreCount = expectedCoreCount - missingCore.length;

  const missingDigits = DIGITS_10.filter((d) => !counts.has(d));
  const missingPunctuation = BASIC_PUNCT.filter((p) => !counts.has(p));

  return {
    direction,
    expectedCoreCount,
    presentCoreCount,
    missingBase,
    missingFinals,
    missingCore,
    missingDigits,
    missingPunctuation,
    duplicateChars,
    hasDigits: missingDigits.length < DIGITS_10.length,
    hasNiqqud,
    hasTaamim,
    completionPercent:
      expectedCoreCount > 0 ? Math.round((presentCoreCount / expectedCoreCount) * 100) : 100,
  };
}
