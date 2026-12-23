import opentype from 'opentype.js';
import type { FontMetadata, FontQaCheckItem, FontQaReport } from '../src/types/font.ts';
import type { GlyphInput } from './fontCompiler.ts';

const HEBREW_BASE_LETTERS = Array.from('אבגדהוזחטיכלמנסעפצקרשת');
const HEBREW_SOFIOT = Array.from('ךםןףץ');

function parseSfntDirectory(buf: Buffer): {
  tables: Map<string, Buffer>;
  cmapPlatforms: Array<[number, number]>;
  namePlatforms: Set<string>;
} {
  const tables = new Map<string, Buffer>();
  const cmapPlatforms: Array<[number, number]> = [];
  const namePlatforms = new Set<string>();

  if (buf.length < 12) return { tables, cmapPlatforms, namePlatforms };
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const numTables = view.getUint16(4);

  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (rec + 16 > buf.length) break;
    const tag = buf.toString('ascii', rec, rec + 4);
    const off = view.getUint32(rec + 8);
    const len = view.getUint32(rec + 12);
    if (off + len <= buf.length) {
      tables.set(tag, buf.subarray(off, off + len));
    }
  }

  const cmapBuf = tables.get('cmap');
  if (cmapBuf && cmapBuf.length >= 4) {
    const cv = new DataView(cmapBuf.buffer, cmapBuf.byteOffset, cmapBuf.byteLength);
    const n = cv.getUint16(2);
    for (let i = 0; i < n; i++) {
      const r = 4 + i * 8;
      if (r + 8 > cmapBuf.length) break;
      cmapPlatforms.push([cv.getUint16(r), cv.getUint16(r + 2)]);
    }
  }

  const nameBuf = tables.get('name');
  if (nameBuf && nameBuf.length >= 6) {
    const nv = new DataView(nameBuf.buffer, nameBuf.byteOffset, nameBuf.byteLength);
    const count = nv.getUint16(2);
    for (let i = 0; i < count; i++) {
      const r = 6 + i * 12;
      if (r + 12 > nameBuf.length) break;
      namePlatforms.add(`${nv.getUint16(r)},${nv.getUint16(r + 2)}`);
    }
  }

  return { tables, cmapPlatforms, namePlatforms };
}

function readOs2Raw(os2Buf: Buffer | undefined): {
  usWeightClass: number;
  usWidthClass: number;
  ulUnicodeRange1: number;
  ulUnicodeRange2: number;
  achVendID: string;
  sTypoAscender: number;
  sTypoDescender: number;
  usWinAscent: number;
  usWinDescent: number;
  ulCodePageRange1: number;
} | null {
  if (!os2Buf || os2Buf.length < 82) return null;
  const v = new DataView(os2Buf.buffer, os2Buf.byteOffset, os2Buf.byteLength);
  return {
    usWeightClass: v.getUint16(4),
    usWidthClass: v.getUint16(6),
    ulUnicodeRange1: v.getUint32(42),
    ulUnicodeRange2: v.getUint32(46),
    achVendID: os2Buf.toString('ascii', 58, 62),
    sTypoAscender: v.getInt16(68),
    sTypoDescender: v.getInt16(70),
    usWinAscent: v.getUint16(74),
    usWinDescent: v.getUint16(76),
    ulCodePageRange1: v.getUint32(78),
  };
}

export function runBinaryFontQa(params: {
  otfBuffer: Buffer;
  ttfBuffer: Buffer;
  compiledGlyphs: GlyphInput[];
  userSourceGlyphs: GlyphInput[];
  metadata: FontMetadata;
  envelope: { xMin: number; yMin: number; xMax: number; yMax: number };
  kernPairCount: number;
  hasGposMarkToBase: boolean;
  gsubRuleCount?: number;
  gsubFeatureTags?: string[];
}): FontQaReport {
  const checks: FontQaCheckItem[] = [];

  // 1. Round-trip parse verification with opentype.js
  let otfParsed: opentype.Font | null = null;
  let ttfParsed: opentype.Font | null = null;
  let otfReparseOk = false;
  let ttfReparseOk = false;

  try {
    const ab = new Uint8Array(params.otfBuffer).buffer;
    otfParsed = opentype.parse(ab);
    otfReparseOk = otfParsed.glyphs.length > 0;
  } catch {
    otfReparseOk = false;
  }

  try {
    const ab = new Uint8Array(params.ttfBuffer).buffer;
    ttfParsed = opentype.parse(ab);
    ttfReparseOk = ttfParsed.glyphs.length > 0;
  } catch {
    ttfReparseOk = false;
  }

  checks.push({
    id: 'roundtrip-parse',
    category: 'tables',
    label: 'טעינה חוזרת ואימות בינארי (OTF + TTF)',
    status: otfReparseOk && ttfReparseOk ? 'pass' : 'fail',
    detail:
      otfReparseOk && ttfReparseOk
        ? `שני הקבצים נטענו מחדש ללא שגיאות (${otfParsed?.glyphs.length ?? 0} גליפים)`
        : 'כשלון בטעינה חוזרת של אחד מקבצי הפונט',
  });

  // 2. cmap (0,3) & (3,1) + name (1,0) & (3,1)
  const otfDir = parseSfntDirectory(params.otfBuffer);
  const ttfDir = parseSfntDirectory(params.ttfBuffer);

  const hasPlat = (list: Array<[number, number]>, p: number, e: number) =>
    list.some(([a, b]) => a === p && b === e);

  const cmapOk =
    hasPlat(otfDir.cmapPlatforms, 0, 3) &&
    hasPlat(otfDir.cmapPlatforms, 3, 1) &&
    hasPlat(ttfDir.cmapPlatforms, 0, 3) &&
    hasPlat(ttfDir.cmapPlatforms, 3, 1);

  checks.push({
    id: 'cmap-platforms',
    category: 'tables',
    label: 'טבלת cmap: פלטפורמות (0,3) Unicode ו-(3,1) Windows',
    status: cmapOk ? 'pass' : 'fail',
    detail: cmapOk ? 'קיים מיפוי מלא ב-OTF וב-TTF' : 'חסרה תת-טבלת cmap נדרשת',
  });

  const nameOk =
    otfDir.namePlatforms.has('1,0') &&
    otfDir.namePlatforms.has('3,1') &&
    ttfDir.namePlatforms.has('1,0') &&
    ttfDir.namePlatforms.has('3,1');

  checks.push({
    id: 'name-platforms',
    category: 'tables',
    label: 'טבלת name: פלטפורמות (1,0) Mac ו-(3,1) Windows',
    status: nameOk ? 'pass' : 'warn',
    detail: nameOk ? 'רשומות שם ומשפחה תקינות בשתי הפלטפורמות' : 'חלק מרשומות name חסרות',
  });

  // 3. OS/2 checks (usWeightClass, usWidthClass, Hebrew bit 11, CP1255 bit 7, achVendID, vertical metrics)
  const otfOs2 = readOs2Raw(otfDir.tables.get('OS/2'));
  const ttfOs2 = readOs2Raw(ttfDir.tables.get('OS/2'));

  const weightOk =
    Boolean(otfOs2 && otfOs2.usWeightClass >= 100) &&
    Boolean(ttfOs2 && ttfOs2.usWeightClass >= 100);
  const widthOk =
    Boolean(otfOs2 && otfOs2.usWidthClass === 5) &&
    Boolean(ttfOs2 && ttfOs2.usWidthClass === 5);

  checks.push({
    id: 'os2-weight-width',
    category: 'tables',
    label: 'טבלת OS/2: usWeightClass ו-usWidthClass',
    status: weightOk && widthOk ? 'pass' : 'fail',
    detail: `Weight=${ttfOs2?.usWeightClass ?? 0}, Width=${ttfOs2?.usWidthClass ?? 0}`,
  });

  const hebrewBitOk =
    Boolean(otfOs2 && (otfOs2.ulUnicodeRange1 & (1 << 11)) !== 0) &&
    Boolean(ttfOs2 && (ttfOs2.ulUnicodeRange1 & (1 << 11)) !== 0);
  const noStrayRange2 =
    Boolean(otfOs2 && otfOs2.ulUnicodeRange2 === 0) &&
    Boolean(ttfOs2 && ttfOs2.ulUnicodeRange2 === 0);
  const cp1255Ok =
    Boolean(otfOs2 && (otfOs2.ulCodePageRange1 & (1 << 5)) !== 0) &&
    Boolean(ttfOs2 && (ttfOs2.ulCodePageRange1 & (1 << 5)) !== 0);
  const hasGsubHebr =
    Boolean(otfParsed?.tables.gsub?.scripts?.some((s: { tag: string }) => s.tag === 'hebr')) &&
    Boolean(ttfParsed?.tables.gsub?.scripts?.some((s: { tag: string }) => s.tag === 'hebr')) &&
    (otfParsed?.tables.gsub?.lookups?.length ?? 0) > 0 &&
    (ttfParsed?.tables.gsub?.lookups?.length ?? 0) > 0;
  const hasMetaTable = otfDir.tables.has('meta') && ttfDir.tables.has('meta');
  const hebrewWinOk = hebrewBitOk && noStrayRange2 && cp1255Ok && hasGsubHebr && hasMetaTable;

  checks.push({
    id: 'os2-hebrew-bits',
    category: 'tables',
    label: 'זיהוי עברית ב-Windows/Word: OS/2 CP1255, GSUB hebr וטבלת meta',
    status: hebrewWinOk ? 'pass' : 'fail',
    detail: hebrewWinOk
      ? 'CP1255 (Bit 5), טווח Unicode עברי נקי, GSUB hebr/IWR וטבלת meta (dlng/slng) פעילים ב-OTF וב-TTF'
      : `בעיה בזיהוי עברית: bit11=${hebrewBitOk}, cp1255=${cp1255Ok}, gsub=${hasGsubHebr}, meta=${hasMetaTable}`,
  });

  const vendorBadValues = new Set(['unde', 'XXXX', '    ', '']);
  const vendIdOk =
    Boolean(otfOs2 && !vendorBadValues.has(otfOs2.achVendID.trim())) &&
    Boolean(ttfOs2 && !vendorBadValues.has(ttfOs2.achVendID.trim()));

  checks.push({
    id: 'metadata-vendor',
    category: 'metadata',
    label: 'מטא-דאטה: achVendID, זכויות יוצרים ורישיון',
    status:
      vendIdOk && params.metadata.copyright.trim().length > 0 ? 'pass' : 'warn',
    detail: `VendorID="${ttfOs2?.achVendID ?? '????'}" · גרסה ${params.metadata.version || '1.000'}`,
  });

  // 4. Vertical metrics & head/hhea alignment vs actual glyph bounding boxes
  const hheaParsed = ttfParsed?.tables.hhea;
  const winBoxSafe =
    Boolean(ttfOs2 && ttfOs2.usWinAscent >= params.envelope.yMax) &&
    Boolean(ttfOs2 && ttfOs2.usWinDescent >= Math.abs(Math.min(0, params.envelope.yMin)));
  const hheaSynced =
    Boolean(
      hheaParsed &&
        ttfOs2 &&
        hheaParsed.ascender === ttfOs2.sTypoAscender &&
        hheaParsed.descender === ttfOs2.sTypoDescender
    );

  checks.push({
    id: 'vertical-metrics-bbox',
    category: 'metrics',
    label: 'מדדי שורה (OS/2, hhea, WinAscent/Descent) תואמים ל-Bounding Box',
    status: winBoxSafe && hheaSynced ? 'pass' : 'warn',
    detail: `Ascent=${ttfOs2?.sTypoAscender ?? 0}, Descent=${ttfOs2?.sTypoDescender ?? 0} (טווח גליפים ${params.envelope.yMin}..${params.envelope.yMax})`,
  });

  // 5. hmtx advanceWidth > 0 for mapped spacing/base glyphs (marks U+05B0..U+05C7 & BiDi 200E/200F allowed 0)
  const zeroAdvBaseGlyphs = params.compiledGlyphs.filter(
    (g) => (g.unicode < 0x0591 || g.unicode > 0x05c7) && g.unicode !== 0x200e && g.unicode !== 0x200f && g.advanceWidth <= 0
  );
  const hasSpace =
    Boolean(otfParsed?.charToGlyph(' ')) &&
    (otfParsed?.charToGlyph(' ')?.advanceWidth ?? 0) > 0 &&
    Boolean(otfParsed?.charToGlyph('\u00A0')) &&
    (otfParsed?.charToGlyph('\u00A0')?.advanceWidth ?? 0) > 0;

  checks.push({
    id: 'hmtx-advance',
    category: 'metrics',
    label: 'טבלת hmtx ורווח תקין (U+0020)',
    status: zeroAdvBaseGlyphs.length === 0 && hasSpace ? 'pass' : 'fail',
    detail:
      zeroAdvBaseGlyphs.length === 0 && hasSpace
        ? `רוחב רווח=${otfParsed?.charToGlyph(' ')?.advanceWidth ?? 0} UPM, לכל האותיות advance > 0`
        : 'נמצאו גליפים עם advanceWidth=0 או חוסר ברווח',
  });

  // 6. Hebrew Unicode Coverage (22 base + 5 sofiot + Geresh/Gershayim)
  const unicodeSet = new Set(params.compiledGlyphs.map((g) => g.unicode));
  const missingBase = HEBREW_BASE_LETTERS.filter((c) => !unicodeSet.has(c.codePointAt(0)!));
  const missingSofiot = HEBREW_SOFIOT.filter((c) => !unicodeSet.has(c.codePointAt(0)!));
  const missingAll = [...missingBase, ...missingSofiot];
  const hasGeresh = unicodeSet.has(0x05f3) && unicodeSet.has(0x05f4);

  checks.push({
    id: 'hebrew-coverage',
    category: 'unicode',
    label: 'כיסוי אותיות עבריות (22 + 5 סופיות + גרש/גרשיים)',
    status: missingAll.length === 0 && hasGeresh ? 'pass' : 'warn',
    detail:
      missingAll.length === 0
        ? `27/27 אותיות מלאות${hasGeresh ? ' + גרש וגרשיים (׳ ״)' : ''}`
        : `קיימות ${22 - missingBase.length}/22 רגילות ו-${5 - missingSofiot.length}/5 סופיות · חסרות: ${missingAll.join(' ')}`,
  });

  // 7. Geometry / Color Bitmap Image Font validation
  const rasterCount = params.userSourceGlyphs.filter(
    (g) => g.glyphMode === 'raster' || (Boolean(g.rasterDataUrl) && !g.fontPathD.trim())
  ).length;
  const isRasterFont = rasterCount > 0;

  if (isRasterFont) {
    const hasSvgTable = otfDir.tables.has('SVG ') && ttfDir.tables.has('SVG ');
    const hasCblcCbdt = ttfDir.tables.has('CBLC') && ttfDir.tables.has('CBDT');
    checks.push({
      id: 'geometry-stroke',
      category: 'geometry',
      label: 'גליפים מתמונה מקורית (OpenType SVG + CBLC/CBDT)',
      status: hasSvgTable && hasCblcCbdt ? 'pass' : hasSvgTable || hasCblcCbdt ? 'warn' : 'fail',
      detail:
        hasSvgTable && hasCblcCbdt
          ? `מוטמעות ${rasterCount} תמונות PNG מקוריות בטבלאות OpenType SVG ו-CBLC/CBDT ללא וקטוריזציה`
          : `סטטוס טבלאות תמונה: SVG=${hasSvgTable}, CBLC/CBDT=${hasCblcCbdt}`,
    });
  } else {
    const selfHits = params.userSourceGlyphs.filter((g) => g.hasSelfIntersection);
    const strokes = params.userSourceGlyphs
      .map((g) => g.strokeWeightPx ?? 0)
      .filter((w) => w > 0)
      .sort((a, b) => a - b);
    let strokeStatus: 'pass' | 'warn' = 'pass';
    let strokeDetail = 'אין הצטלבויות עצמיות בקונטור';
    if (selfHits.length > 0) {
      strokeDetail = `נמצאו הצטלבויות עצמיות ב-${selfHits.length} גליפים (${selfHits.map((g) => g.char).join(', ')})`;
    }
    if (strokes.length >= 3) {
      const med = strokes[Math.floor(strokes.length * 0.5)];
      const minS = strokes[0];
      const maxS = strokes[strokes.length - 1];
      const maxRatio = Math.max(med / Math.max(0.5, minS), maxS / Math.max(0.5, med));
      if (maxRatio > 1.55) {
        strokeStatus = 'warn';
        strokeDetail += ` · סטיית עובי קו בין אותיות (${minS.toFixed(1)}–${maxS.toFixed(1)}px, חציון ${med.toFixed(1)}px)`;
      } else {
        strokeDetail += ` · עובי קו אחיד (חציון ${med.toFixed(1)}px)`;
      }
    }

    checks.push({
      id: 'geometry-stroke',
      category: 'geometry',
      label: 'גאומטריית קונטור, מניעת Self-Intersection ועובי קו אחיד',
      status: selfHits.length > 0 ? 'warn' : strokeStatus,
      detail: strokeDetail,
    });
  }

  const hasGpos = otfDir.tables.has('GPOS') && ttfDir.tables.has('GPOS');
  checks.push({
    id: 'gpos-features',
    category: 'tables',
    label: 'טבלאות GPOS (קרנינג אוטומטי + MarkToBase)',
    status: hasGpos || params.kernPairCount > 0 || params.hasGposMarkToBase ? 'pass' : 'warn',
    detail: `${params.kernPairCount} זוגות קרנינג${params.hasGposMarkToBase ? ' + ניקוד GPOS Mark-to-Base ו-GDEF' : hasGpos ? ' · טבלת GPOS פעילה לעברית' : ''}`,
  });

  if ((params.gsubRuleCount ?? 0) > 0) {
    const otfLookups = otfParsed?.tables.gsub?.lookups?.length ?? 0;
    const ttfLookups = ttfParsed?.tables.gsub?.lookups?.length ?? 0;
    const tags = (params.gsubFeatureTags ?? []).join(', ');
    checks.push({
      id: 'gsub-ligatures',
      category: 'tables',
      label: 'טבלת GSUB: ליגטורות, חלופות וסיומות מעוטרות (OpenType)',
      status: otfLookups > 1 && ttfLookups > 1 ? 'pass' : 'warn',
      detail: `${params.gsubRuleCount} חוקים פעילים (${tags || 'liga'}) · OTF=${otfLookups} lookups, TTF=${ttfLookups} lookups`,
    });
  }

  const passedCount = checks.filter((c) => c.status === 'pass').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const failCount = checks.filter((c) => c.status === 'fail').length;
  const score = Math.round(((passedCount + warnCount * 0.6) / checks.length) * 100);

  return {
    score,
    passedCount,
    warnCount,
    failCount,
    otfReparseOk,
    ttfReparseOk,
    hebrewBasePresent: 22 - missingBase.length,
    hebrewBaseTotal: 22,
    hebrewSofiotPresent: 5 - missingSofiot.length,
    hebrewSofiotTotal: 5,
    missingHebrewChars: missingAll,
    checks,
  };
}
