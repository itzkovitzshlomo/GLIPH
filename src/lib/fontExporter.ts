import JSZip from 'jszip';
import type {
  CompiledFontAsset,
  CompileFontResponse,
  ExtractedGlyph,
  FontFormat,
  FontMetadata,
  GlyphSubstitutionRule,
} from '../types/font';

export function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export async function requestCompileFont(
  metadata: FontMetadata,
  glyphs: ExtractedGlyph[],
  kerningPairs: Array<{ leftChar: string; rightChar: string; value: number }> = [],
  gsubRules: GlyphSubstitutionRule[] = []
): Promise<CompileFontResponse> {
  const enabledGlyphs = glyphs
    .filter(
      (g) =>
        g.enabled &&
        (g.char.trim().length > 0 || g.isAlternate) &&
        (g.fontPathD.trim().length > 0 || (g.glyphMode === 'raster' && Boolean(g.rasterDataUrl && g.rasterFrame)))
    )
    .map((g) => ({
      id: g.id,
      char: g.char,
      unicode: g.isAlternate ? g.unicode : g.char.codePointAt(0) ?? g.unicode,
      name: g.name,
      isAlternate: Boolean(g.isAlternate),
      glyphMode: g.glyphMode ?? 'vector',
      fontPathD: g.fontPathD,
      rasterDataUrl: g.rasterDataUrl,
      rasterFrame: g.rasterFrame,
      advanceWidth: g.advanceWidth,
      leftSideBearing: g.leftSideBearing,
      strokeWeightPx: g.strokeWeightPx,
      hasSelfIntersection: g.hasSelfIntersection,
      selfIntersectionCount: g.selfIntersectionCount,
      bbox: g.bbox,
    }));

  if (enabledGlyphs.length === 0) {
    throw new Error('אין גליפים פעילים עם תו מוגדר לקומפילציה.');
  }

  const res = await fetch('/api/compile-font', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ metadata, glyphs: enabledGlyphs, kerningPairs, gsubRules }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'שגיאה בבניית קובץ הפונט');
  }

  return data as CompileFontResponse;
}

export async function loadCompiledFontIntoDocument(
  compiled: CompileFontResponse,
  uniqueSlotName: string
): Promise<void> {
  const asset = compiled.assets.woff2 || compiled.assets.ttf || compiled.assets.otf;
  if (!asset) return;

  const bytes = base64ToUint8Array(asset.base64);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);

  // Remove previous instance of same preview slot if present
  for (const existing of Array.from(document.fonts)) {
    if (existing.family === uniqueSlotName) {
      document.fonts.delete(existing);
    }
  }

  const face = new FontFace(uniqueSlotName, buffer);
  await face.load();
  document.fonts.add(face);
}

export function triggerDownloadAsset(asset: CompiledFontAsset): void {
  const bytes = base64ToUint8Array(asset.base64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: asset.mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = asset.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadCompleteFontBundleZip(
  compiled: CompileFontResponse,
  glyphs: ExtractedGlyph[]
): Promise<void> {
  const zip = new JSZip();
  const formats: FontFormat[] = ['otf', 'ttf', 'woff2', 'woff', 'svg', 'eot'];

  for (const fmt of formats) {
    const asset = compiled.assets[fmt];
    if (asset) {
      zip.file(asset.fileName, base64ToUint8Array(asset.base64));
    }
  }

  zip.file('stylesheet.css', compiled.cssSnippet);
  if (compiled.featureCode && (compiled.gsubRuleCount ?? 0) > 0) {
    zip.file('features.fea', compiled.featureCode);
  }

  const sampleChars = glyphs
    .filter((g) => g.enabled)
    .map((g) => g.char)
    .join(' ');

  const specimenHtml = `<!doctype html>
<html lang="he" dir="auto">
<head>
  <meta charset="utf-8" />
  <title>${compiled.familyName} — Specimen</title>
  <link rel="stylesheet" href="./stylesheet.css" />
  <style>
    body { font-family: system-ui, sans-serif; margin: 48px auto; max-width: 900px; padding: 0 24px; color: #18181b; background: #fafafa; }
    .sample { font-family: '${compiled.familyName}', sans-serif; font-size: 56px; line-height: 1.35; margin: 24px 0; word-break: break-word; }
    .meta { font-size: 13px; color: #52525b; border-bottom: 1px solid #e4e4e7; padding-bottom: 12px; }
  </style>
</head>
<body>
  <div class="meta">${compiled.familyName} (${compiled.styleName}) · ${compiled.glyphCount} glyphs · OTF / TTF / WOFF2 / WOFF / SVG / EOT</div>
  <div class="sample" contenteditable="true">${sampleChars}</div>
</body>
</html>`;

  zip.file('specimen.html', specimenHtml);

  const blob = await zip.generateAsync({ type: 'blob' });
  const slug =
    compiled.familyName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-') || 'font-bundle';

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug}-all-formats.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
