export interface ResolvedKernPair {
  leftId: number;
  rightId: number;
  value: number;
}

export interface ResolvedBaseAnchor {
  glyphId: number;
  centerX: number;
  topY: number;
  bottomY: number;
  midY: number;
}

export interface ResolvedMarkAnchor {
  glyphId: number;
  anchorClass: 0 | 1 | 2; // 0 = bottom, 1 = top, 2 = center (dagesh)
  markX: number;
  markY: number;
}

/**
 * Builds a standard TrueType 'kern' Format 0 binary table (horizontal kerning).
 */
export function buildKernTableBytes(pairs: ResolvedKernPair[]): number[] | null {
  if (pairs.length === 0) return null;

  const sorted = [...pairs]
    .filter((p) => p.value !== 0 && p.leftId >= 0 && p.rightId >= 0)
    .sort((a, b) => (a.leftId !== b.leftId ? a.leftId - b.leftId : a.rightId - b.rightId));

  if (sorted.length === 0) return null;

  const unique: ResolvedKernPair[] = [];
  for (const p of sorted) {
    const last = unique[unique.length - 1];
    if (last && last.leftId === p.leftId && last.rightId === p.rightId) {
      last.value = p.value;
    } else {
      unique.push({ ...p });
    }
  }

  const nPairs = Math.min(unique.length, 10000);
  const subtableLength = 14 + nPairs * 6;
  const totalLength = 4 + subtableLength;
  const buf = new ArrayBuffer(totalLength);
  const view = new DataView(buf);

  let offset = 0;
  view.setUint16(offset, 0); offset += 2;
  view.setUint16(offset, 1); offset += 2;

  view.setUint16(offset, 0); offset += 2;
  view.setUint16(offset, subtableLength); offset += 2;
  view.setUint16(offset, 1); offset += 2;

  const maxPow2 = Math.pow(2, Math.floor(Math.log2(nPairs)));
  const searchRange = maxPow2 * 6;
  const entrySelector = Math.floor(Math.log2(maxPow2));
  const rangeShift = nPairs * 6 - searchRange;

  view.setUint16(offset, nPairs); offset += 2;
  view.setUint16(offset, searchRange); offset += 2;
  view.setUint16(offset, entrySelector); offset += 2;
  view.setUint16(offset, rangeShift); offset += 2;

  for (let i = 0; i < nPairs; i++) {
    const p = unique[i];
    view.setUint16(offset, p.leftId); offset += 2;
    view.setUint16(offset, p.rightId); offset += 2;
    view.setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(p.value)))); offset += 2;
  }

  return Array.from(new Uint8Array(buf));
}

function writeU16(out: number[], v: number): void {
  out.push((v >> 8) & 0xff, v & 0xff);
}

function writeI16(out: number[], v: number): void {
  const clamped = Math.max(-32768, Math.min(32767, Math.round(v)));
  const u = clamped < 0 ? 0x10000 + clamped : clamped;
  out.push((u >> 8) & 0xff, u & 0xff);
}

function writeTag(out: number[], tag: string): void {
  for (let i = 0; i < 4; i++) out.push(tag.charCodeAt(i));
}

function buildPairPosLookupBytes(pairs: ResolvedKernPair[]): number[] | null {
  const valid = pairs
    .filter((p) => p.value !== 0 && p.leftId >= 0 && p.rightId >= 0)
    .sort((a, b) => (a.leftId !== b.leftId ? a.leftId - b.leftId : a.rightId - b.rightId));

  if (valid.length === 0) return null;

  const byLeft = new Map<number, Array<{ rightId: number; value: number }>>();
  for (const p of valid) {
    let arr = byLeft.get(p.leftId);
    if (!arr) {
      arr = [];
      byLeft.set(p.leftId, arr);
    }
    const last = arr[arr.length - 1];
    if (last && last.rightId === p.rightId) {
      last.value = p.value;
    } else {
      arr.push({ rightId: p.rightId, value: Math.round(p.value) });
    }
  }

  const leftGlyphs = Array.from(byLeft.keys()).sort((a, b) => a - b);
  if (leftGlyphs.length === 0) return null;

  const pairPosHeaderSize = 10 + leftGlyphs.length * 2;
  const coverageSize = 4 + leftGlyphs.length * 2;
  const coverageRelOffset = pairPosHeaderSize;

  let pairSetCursor = pairPosHeaderSize + coverageSize;
  const pairSetOffsets: number[] = [];
  for (const lg of leftGlyphs) {
    pairSetOffsets.push(pairSetCursor);
    pairSetCursor += 2 + byLeft.get(lg)!.length * 4;
  }

  const lookupBytes: number[] = [];
  // Lookup table header: lookupType(2), lookupFlag(0), subTableCount(1), subTableOffset(8)
  writeU16(lookupBytes, 2);
  writeU16(lookupBytes, 0);
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, 8);

  // PairPosFormat1
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, coverageRelOffset);
  writeU16(lookupBytes, 0x0004); // valueFormat1 = XAdvance
  writeU16(lookupBytes, 0x0000);
  writeU16(lookupBytes, leftGlyphs.length);
  for (const off of pairSetOffsets) writeU16(lookupBytes, off);

  // Coverage Format 1
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, leftGlyphs.length);
  for (const lg of leftGlyphs) writeU16(lookupBytes, lg);

  // PairSets
  for (const lg of leftGlyphs) {
    const list = byLeft.get(lg)!;
    writeU16(lookupBytes, list.length);
    for (const item of list) {
      writeU16(lookupBytes, item.rightId);
      writeI16(lookupBytes, item.value);
    }
  }

  return lookupBytes;
}

function buildMarkToBaseLookupBytes(
  bases: ResolvedBaseAnchor[],
  marks: ResolvedMarkAnchor[]
): number[] | null {
  if (bases.length === 0 || marks.length === 0) return null;

  const sortedMarks = [...marks].sort((a, b) => a.glyphId - b.glyphId);
  const sortedBases = [...bases].sort((a, b) => a.glyphId - b.glyphId);
  const classCount = 3; // 0: bottom, 1: top, 2: center

  // Subtable layout:
  // Header (12 bytes): posFormat(1), markCovOff, baseCovOff, markClassCount(3), markArrayOff, baseArrayOff
  const subHeaderSize = 12;
  const markCovSize = 4 + sortedMarks.length * 2;
  const baseCovSize = 4 + sortedBases.length * 2;

  const markCovOff = subHeaderSize;
  const baseCovOff = markCovOff + markCovSize;
  const markArrayOff = baseCovOff + baseCovSize;

  // MarkArray: markCount(2) + N * (class(2) + anchorOff(2)) + N * AnchorFormat1(6)
  const markArrayHeaderSize = 2 + sortedMarks.length * 4;
  const markArrayTotalSize = markArrayHeaderSize + sortedMarks.length * 6;
  const baseArrayOff = markArrayOff + markArrayTotalSize;

  // BaseArray: baseCount(2) + B * classCount * 2 (offsets) + B * classCount * AnchorFormat1(6)
  const baseArrayHeaderSize = 2 + sortedBases.length * classCount * 2;

  const lookupBytes: number[] = [];
  // Lookup table header: lookupType(4 = MarkToBase), lookupFlag(0), subTableCount(1), subTableOffset(8)
  writeU16(lookupBytes, 4);
  writeU16(lookupBytes, 0);
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, 8);

  // MarkBasePosFormat1 header
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, markCovOff);
  writeU16(lookupBytes, baseCovOff);
  writeU16(lookupBytes, classCount);
  writeU16(lookupBytes, markArrayOff);
  writeU16(lookupBytes, baseArrayOff);

  // MarkCoverage
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, sortedMarks.length);
  for (const m of sortedMarks) writeU16(lookupBytes, m.glyphId);

  // BaseCoverage
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, sortedBases.length);
  for (const b of sortedBases) writeU16(lookupBytes, b.glyphId);

  // MarkArray
  writeU16(lookupBytes, sortedMarks.length);
  for (let i = 0; i < sortedMarks.length; i++) {
    writeU16(lookupBytes, sortedMarks[i].anchorClass);
    writeU16(lookupBytes, markArrayHeaderSize + i * 6);
  }
  for (const m of sortedMarks) {
    writeU16(lookupBytes, 1); // AnchorFormat1
    writeI16(lookupBytes, m.markX);
    writeI16(lookupBytes, m.markY);
  }

  // BaseArray
  writeU16(lookupBytes, sortedBases.length);
  let anchorCursor = baseArrayHeaderSize;
  for (let i = 0; i < sortedBases.length; i++) {
    for (let c = 0; c < classCount; c++) {
      writeU16(lookupBytes, anchorCursor);
      anchorCursor += 6;
    }
  }
  for (const b of sortedBases) {
    // Class 0: bottom
    writeU16(lookupBytes, 1);
    writeI16(lookupBytes, b.centerX);
    writeI16(lookupBytes, b.bottomY);
    // Class 1: top
    writeU16(lookupBytes, 1);
    writeI16(lookupBytes, b.centerX);
    writeI16(lookupBytes, b.topY);
    // Class 2: center (dagesh)
    writeU16(lookupBytes, 1);
    writeI16(lookupBytes, b.centerX);
    writeI16(lookupBytes, b.midY);
  }

  return lookupBytes;
}

function buildNoOpSinglePosLookupBytes(glyphIds: number[]): number[] | null {
  const uniqueSorted = Array.from(new Set(glyphIds.filter((g) => g >= 0))).sort((a, b) => a - b);
  if (uniqueSorted.length === 0) return null;

  const lookupBytes: number[] = [];
  // Lookup table header: lookupType(1 = SinglePos), lookupFlag(0), subTableCount(1), subTableOffset(8)
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, 0);
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, 8);

  // SinglePosFormat1: posFormat(1), coverageOffset(6), valueFormat(0)
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, 6);
  writeU16(lookupBytes, 0);

  // Coverage Format 1
  writeU16(lookupBytes, 1);
  writeU16(lookupBytes, uniqueSorted.length);
  for (const gid of uniqueSorted) writeU16(lookupBytes, gid);

  return lookupBytes;
}

/**
 * Builds an OpenType GPOS v1.0 binary table supporting:
 * - 'kern' feature (LookupType 2 PairPosFormat1, or no-op SinglePosFormat1 fallback for script presence)
 * - 'mark' feature (LookupType 4 MarkToBasePosFormat1 for Hebrew Niqqud)
 * Declares 'DFLT' and 'hebr' (with DefaultLangSys + 'IWR ' LangSys), and optionally 'latn'.
 */
export function buildGposKernTableBytes(
  pairs: ResolvedKernPair[],
  markData?: { bases: ResolvedBaseAnchor[]; marks: ResolvedMarkAnchor[] },
  options?: { fallbackGlyphIds?: number[]; includeLatinScript?: boolean }
): number[] | null {
  const kernLookup = buildPairPosLookupBytes(pairs);
  const markLookup = markData ? buildMarkToBaseLookupBytes(markData.bases, markData.marks) : null;
  const fallbackLookup =
    !kernLookup && !markLookup && options?.fallbackGlyphIds?.length
      ? buildNoOpSinglePosLookupBytes(options.fallbackGlyphIds)
      : null;

  const lookups: number[][] = [];
  const features: Array<{ tag: string; lookupIndex: number }> = [];

  if (kernLookup) {
    features.push({ tag: 'kern', lookupIndex: lookups.length });
    lookups.push(kernLookup);
  } else if (fallbackLookup) {
    features.push({ tag: 'kern', lookupIndex: lookups.length });
    lookups.push(fallbackLookup);
  }
  if (markLookup) {
    features.push({ tag: 'mark', lookupIndex: lookups.length });
    lookups.push(markLookup);
  }

  if (lookups.length === 0) return null;

  const scriptTags = options?.includeLatinScript
    ? ['DFLT', 'hebr', 'latn']
    : ['DFLT', 'hebr'];

  const out: number[] = [];
  const scriptListOffset = 10;

  // Build ScriptList with shared DefaultLangSys and 'IWR ' LangSys for 'hebr'
  const featureIndicesCount = features.length;
  const langSysSize = 6 + featureIndicesCount * 2;
  const simpleScriptSize = 4 + langSysSize; // defaultLangSysOffset(2) + langSysCount=0(2) + LangSys
  const hebrScriptSize = 4 + 6 + langSysSize; // defaultLangSysOffset(2) + langSysCount=1(2) + LangSysRec(6) + LangSys

  const scriptRecordsSize = 2 + scriptTags.length * 6;
  const simpleScriptRel = scriptRecordsSize;
  const hebrScriptRel = simpleScriptRel + simpleScriptSize;
  const scriptListSize = scriptRecordsSize + simpleScriptSize + hebrScriptSize;

  const featureListOffset = scriptListOffset + scriptListSize;
  const featureListHeaderSize = 2 + features.length * 6;
  const featureTableSizeEach = 6; // featureParams(2) + lookupCount(2) + lookupIdx(2)
  const featureListSize = featureListHeaderSize + features.length * featureTableSizeEach;

  const lookupListOffset = featureListOffset + featureListSize;

  // Header
  writeU16(out, 1);
  writeU16(out, 0);
  writeU16(out, scriptListOffset);
  writeU16(out, featureListOffset);
  writeU16(out, lookupListOffset);

  // ScriptList
  writeU16(out, scriptTags.length);
  for (const tag of scriptTags) {
    writeTag(out, tag);
    writeU16(out, tag === 'hebr' ? hebrScriptRel : simpleScriptRel);
  }

  // Shared ScriptTable (for DFLT and optional latn)
  writeU16(out, 4); // defaultLangSysOffset
  writeU16(out, 0); // langSysCount
  // DefaultLangSys
  writeU16(out, 0);
  writeU16(out, 0xffff);
  writeU16(out, featureIndicesCount);
  for (let i = 0; i < featureIndicesCount; i++) writeU16(out, i);

  // 'hebr' ScriptTable with DefaultLangSys + 'IWR ' LangSys
  const hebrLangSysOff = 4 + 6;
  writeU16(out, hebrLangSysOff); // defaultLangSysOffset
  writeU16(out, 1); // langSysCount
  writeTag(out, 'IWR ');
  writeU16(out, hebrLangSysOff);
  // Shared Hebrew LangSys
  writeU16(out, 0);
  writeU16(out, 0xffff);
  writeU16(out, featureIndicesCount);
  for (let i = 0; i < featureIndicesCount; i++) writeU16(out, i);

  // FeatureList (sorted alphabetically: 'kern' < 'mark')
  writeU16(out, features.length);
  for (let i = 0; i < features.length; i++) {
    writeTag(out, features[i].tag);
    writeU16(out, featureListHeaderSize + i * featureTableSizeEach);
  }
  for (const f of features) {
    writeU16(out, 0); // featureParamsOffset
    writeU16(out, 1); // lookupIndexCount
    writeU16(out, f.lookupIndex);
  }

  // LookupList
  writeU16(out, lookups.length);
  let cursor = 2 + lookups.length * 2;
  for (const l of lookups) {
    writeU16(out, cursor);
    cursor += l.length;
  }
  for (const l of lookups) {
    for (const b of l) out.push(b);
  }

  return out;
}

/**
 * Builds GDEF v1.0 GlyphClassDef Format 1 classifying Base Hebrew glyphs (1) and Niqqud Marks (3).
 */
export function buildGdefTableBytes(
  totalGlyphCount: number,
  baseGlyphIds: Set<number>,
  markGlyphIds: Set<number>
): number[] | null {
  if (totalGlyphCount <= 0 || markGlyphIds.size === 0) return null;
  const out: number[] = [];
  // GDEF Header (12 bytes)
  writeU16(out, 1);
  writeU16(out, 0);
  writeU16(out, 12); // glyphClassDefOffset
  writeU16(out, 0);  // attachListOffset
  writeU16(out, 0);  // ligCaretListOffset
  writeU16(out, 0);  // markAttachClassDefOffset

  // ClassDefFormat1
  writeU16(out, 1);
  writeU16(out, 0); // startGlyphID
  writeU16(out, totalGlyphCount);
  for (let gid = 0; gid < totalGlyphCount; gid++) {
    if (markGlyphIds.has(gid)) {
      writeU16(out, 3);
    } else if (baseGlyphIds.has(gid)) {
      writeU16(out, 1);
    } else {
      writeU16(out, 0);
    }
  }
  return out;
}

/**
 * Builds a valid, non-empty OpenType GSUB v1.0 table declaring 'DFLT', 'hebr' (DefaultLangSys + 'IWR '),
 * and optional 'latn' scripts with a real identity SingleSubstFormat1 'locl' lookup covering mapped Hebrew glyphs.
 */
export function buildHebrewGsubTableBytes(
  hebrewGlyphIds: number[] = [],
  includeLatinScript = false
): number[] {
  const uniqueSorted = Array.from(new Set(hebrewGlyphIds.filter((g) => g >= 0))).sort((a, b) => a - b);
  const hasLookup = uniqueSorted.length > 0;

  const scriptTags = includeLatinScript ? ['DFLT', 'hebr', 'latn'] : ['DFLT', 'hebr'];
  const scriptListOffset = 10;
  const langSysSize = 8; // lookupOrder(2) + reqFeatureIdx(2) + featureCount(2) + featureIdx[0](2)
  const simpleScriptSize = 4 + langSysSize; // 12
  const hebrScriptSize = 4 + 6 + langSysSize; // 18

  const scriptRecordsSize = 2 + scriptTags.length * 6;
  const simpleScriptRel = scriptRecordsSize;
  const hebrScriptRel = simpleScriptRel + simpleScriptSize;
  const scriptListSize = scriptRecordsSize + simpleScriptSize + hebrScriptSize;

  const featureListOffset = scriptListOffset + scriptListSize;
  // FeatureList: featureCount(2) + 1 FeatureRecord(6) + FeatureTable(params=2 + lookupCount=2 + [lookupIdx=2 if hasLookup])
  const featureTableSize = hasLookup ? 6 : 4;
  const featureListSize = 8 + featureTableSize;
  const lookupListOffset = featureListOffset + featureListSize;

  const out: number[] = [];

  // GSUB Header v1.0
  writeU16(out, 1);
  writeU16(out, 0);
  writeU16(out, scriptListOffset);
  writeU16(out, featureListOffset);
  writeU16(out, lookupListOffset);

  // ScriptList
  writeU16(out, scriptTags.length);
  for (const tag of scriptTags) {
    writeTag(out, tag);
    writeU16(out, tag === 'hebr' ? hebrScriptRel : simpleScriptRel);
  }

  // Shared ScriptTable (DFLT and optional latn)
  writeU16(out, 4); // defaultLangSysOffset
  writeU16(out, 0); // langSysCount
  writeU16(out, 0); // lookupOrderOffset
  writeU16(out, 0xffff); // requiredFeatureIndex
  writeU16(out, 1); // featureIndexCount
  writeU16(out, 0); // featureIndex[0] -> 'locl'

  // 'hebr' ScriptTable (DefaultLangSys + 'IWR ')
  const hebrLangSysOff = 4 + 6;
  writeU16(out, hebrLangSysOff);
  writeU16(out, 1);
  writeTag(out, 'IWR ');
  writeU16(out, hebrLangSysOff);
  writeU16(out, 0); // lookupOrderOffset
  writeU16(out, 0xffff); // requiredFeatureIndex
  writeU16(out, 1); // featureIndexCount
  writeU16(out, 0); // featureIndex[0] -> 'locl'

  // FeatureList
  writeU16(out, 1);
  writeTag(out, 'locl');
  writeU16(out, 8); // FeatureTable relative offset
  writeU16(out, 0); // featureParamsOffset
  if (hasLookup) {
    writeU16(out, 1); // lookupIndexCount
    writeU16(out, 0); // lookupIndex[0]
  } else {
    writeU16(out, 0);
  }

  // LookupList
  if (hasLookup) {
    writeU16(out, 1); // lookupCount = 1
    writeU16(out, 4); // Lookup[0] offset from LookupList start
    // Lookup[0]: lookupType(1 = SingleSubst), lookupFlag(0), subTableCount(1), subTableOffset(8)
    writeU16(out, 1);
    writeU16(out, 0);
    writeU16(out, 1);
    writeU16(out, 8);
    // SingleSubstFormat1: substFormat(1), coverageOffset(6), deltaGlyphID(0 = identity)
    writeU16(out, 1);
    writeU16(out, 6);
    writeI16(out, 0);
    // Coverage Format 1
    writeU16(out, 1);
    writeU16(out, uniqueSorted.length);
    for (const gid of uniqueSorted) writeU16(out, gid);
  } else {
    writeU16(out, 0);
  }

  return out;
}

export function buildMinimalHebrewGsubTableBytes(): number[] {
  return buildHebrewGsubTableBytes([], false);
}

/**
 * Builds an OpenType 'meta' table v1 declaring Design Languages ('dlng') and Supported Languages ('slng')
 * so Windows 10/11 DirectWrite, Windows Fonts Settings, and Microsoft Office recognize Hebrew script affinity.
 */
export function buildMetaTableBytes(options: {
  hasHebrew: boolean;
  hasLatinLetters: boolean;
}): number[] {
  let dlngValue = 'Latn';
  let slngValue = 'Latn';
  if (options.hasHebrew && options.hasLatinLetters) {
    dlngValue = 'Hebr, Latn';
    slngValue = 'Hebr, Latn';
  } else if (options.hasHebrew) {
    dlngValue = 'Hebr';
    slngValue = 'Hebr';
  }

  const dlngBytes = Array.from(Buffer.from(dlngValue, 'utf8'));
  const slngBytes = Array.from(Buffer.from(slngValue, 'utf8'));

  const headerSize = 16;
  const dataMapsCount = 2;
  const dataMapsSize = dataMapsCount * 12;
  const dlngOffset = headerSize + dataMapsSize;
  const slngOffset = dlngOffset + dlngBytes.length;

  const out: number[] = [];
  const writeU32 = (v: number) => {
    out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  };

  // MetaHeader
  writeU32(1); // version = 1
  writeU32(0); // flags = 0
  writeU32(0); // reserved (dataOffset = 0 per OpenType spec)
  writeU32(dataMapsCount);

  // DataMap[0]: 'dlng'
  writeTag(out, 'dlng');
  writeU32(dlngOffset);
  writeU32(dlngBytes.length);

  // DataMap[1]: 'slng'
  writeTag(out, 'slng');
  writeU32(slngOffset);
  writeU32(slngBytes.length);

  for (const b of dlngBytes) out.push(b);
  for (const b of slngBytes) out.push(b);

  return out;
}

function encodeMacRomanAscii(value: string): Buffer {
  const clean = value.replace(/[^\x20-\x7E]/g, '').trim() || 'GlyphCraft';
  return Buffer.from(clean, 'latin1');
}

function encodeUtf16BE(value: string): Buffer {
  const buf = Buffer.from(value, 'utf16le');
  buf.swap16();
  return buf;
}

/**
 * Builds a strictly spec-compliant SFNT 'name' table for both Macintosh (1,0,0) and
 * Windows BMP US-English (3,1,0x0409) platforms with properly sorted NameRecords.
 */
export function buildCleanNameTableBytes(fields: {
  copyright: string;
  familyName: string;
  styleName: string;
  uniqueId: string;
  fullName: string;
  version: string;
  postScriptName: string;
  manufacturer: string;
  designer: string;
  license: string;
  licenseUrl: string;
}): number[] {
  const pairs: Array<{ nameId: number; value: string; asciiOnly?: boolean }> = [
    { nameId: 0, value: fields.copyright },
    { nameId: 1, value: fields.familyName },
    { nameId: 2, value: fields.styleName },
    { nameId: 3, value: fields.uniqueId },
    { nameId: 4, value: fields.fullName },
    { nameId: 5, value: fields.version },
    { nameId: 6, value: fields.postScriptName, asciiOnly: true },
    { nameId: 8, value: fields.manufacturer },
    { nameId: 9, value: fields.designer },
    { nameId: 13, value: fields.license },
    { nameId: 14, value: fields.licenseUrl },
    { nameId: 16, value: fields.familyName },
    { nameId: 17, value: fields.styleName },
  ].filter((p) => p.value.trim().length > 0);

  interface RawRecord {
    platformID: number;
    encodingID: number;
    languageID: number;
    nameID: number;
    bytes: Buffer;
  }

  const rawRecords: RawRecord[] = [];
  for (const p of pairs) {
    // Platform 1, Encoding 0, Language 0 (Mac Roman)
    rawRecords.push({
      platformID: 1,
      encodingID: 0,
      languageID: 0,
      nameID: p.nameId,
      bytes: encodeMacRomanAscii(p.value),
    });
    // Platform 3, Encoding 1, Language 0x0409 (Windows Unicode BMP US English)
    rawRecords.push({
      platformID: 3,
      encodingID: 1,
      languageID: 0x0409,
      nameID: p.nameId,
      bytes: encodeUtf16BE(p.asciiOnly ? p.value.replace(/[^\x21-\x7E]/g, '') : p.value),
    });
  }

  rawRecords.sort(
    (a, b) =>
      a.platformID - b.platformID ||
      a.encodingID - b.encodingID ||
      a.languageID - b.languageID ||
      a.nameID - b.nameID
  );

  const count = rawRecords.length;
  const storageOffset = 6 + count * 12;
  const stringChunks: Buffer[] = [];
  let cursor = 0;

  const out: number[] = [];
  writeU16(out, 0); // format 0
  writeU16(out, count);
  writeU16(out, storageOffset);

  for (const rec of rawRecords) {
    writeU16(out, rec.platformID);
    writeU16(out, rec.encodingID);
    writeU16(out, rec.languageID);
    writeU16(out, rec.nameID);
    writeU16(out, rec.bytes.length);
    writeU16(out, cursor);
    stringChunks.push(rec.bytes);
    cursor += rec.bytes.length;
  }

  for (const chunk of stringChunks) {
    for (const b of chunk) out.push(b);
  }

  return out;
}

