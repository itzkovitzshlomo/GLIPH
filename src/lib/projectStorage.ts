import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import svgpath from 'svgpath';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { DEFAULT_CLEANUP, DEFAULT_METADATA, DEFAULT_SMOOTH } from './defaults';
import { measureSvgPathBounds } from './vectorSmoother';
import type {
  ExtractedGlyph,
  FontMetadata,
  GlyphContour,
  GlyphSubstitutionRule,
  ImageCleanupSettings,
  KerningPair,
  VectorSmoothSettings,
} from '../types/font';

export interface SavedProjectSummary {
  id: string;
  ownerId: string;
  name: string;
  direction: 'rtl' | 'ltr';
  singleGlyphMode: boolean;
  targetOpticalGap: number;
  glyphCount: number;
  kernPairCount: number;
  previewText: string;
  familyName: string;
  styleName: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface LoadedCloudProject {
  id: string;
  name: string;
  direction: 'rtl' | 'ltr';
  singleGlyphMode: boolean;
  targetOpticalGap: number;
  metadata: FontMetadata;
  cleanup: ImageCleanupSettings;
  smooth: VectorSmoothSettings;
  glyphs: ExtractedGlyph[];
  kerningPairs: KerningPair[];
  gsubRules?: GlyphSubstitutionRule[];
  sourceDataUrl: string | null;
}

export interface SaveProjectPayload {
  existingProjectId?: string | null;
  name: string;
  direction: 'rtl' | 'ltr';
  singleGlyphMode: boolean;
  targetOpticalGap: number;
  metadata: FontMetadata;
  cleanup: ImageCleanupSettings;
  smooth: VectorSmoothSettings;
  glyphs: ExtractedGlyph[];
  kerningPairs: KerningPair[];
  gsubRules?: GlyphSubstitutionRule[];
  sourceDataUrl: string | null;
}

const IDB_NAME = 'glyphcraft_local_assets';
const IDB_STORE = 'project_sources';

function clampNum(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function clampInt(val: number, min: number, max: number, fallback: number): number {
  return Math.round(clampNum(val, min, max, fallback));
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || 'item_0';
}

export function generateSafeProjectId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `proj_${Date.now()}_${rand}`;
}

function makeKerningDocId(leftChar: string, rightChar: string, idx: number): string {
  const l = Array.from(leftChar)
    .map((c) => (c.codePointAt(0) ?? 0).toString(16))
    .join('_');
  const r = Array.from(rightChar)
    .map((c) => (c.codePointAt(0) ?? 0).toString(16))
    .join('_');
  return sanitizeId(`kp_${l}_${r}_${idx}`);
}

function timestampToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'seconds' in val) {
    const sec = Number((val as { seconds?: unknown }).seconds);
    if (Number.isFinite(sec)) return sec * 1000;
  }
  return Date.now();
}

function openAssetsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveLocalProjectSource(projectId: string, sourceDataUrl: string | null): Promise<void> {
  if (!sourceDataUrl) return;
  const database = await openAssetsDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(sourceDataUrl, projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadLocalProjectSource(projectId: string): Promise<string | null> {
  const database = await openAssetsDb();
  if (!database) return null;
  return new Promise<string | null>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(projectId);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function deleteLocalProjectSource(projectId: string): Promise<void> {
  const database = await openAssetsDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(projectId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function drawSvgPathOnCanvas(ctx: CanvasRenderingContext2D, pathD: string): void {
  if (!pathD.trim()) return;
  const abs = svgpath(pathD).abs().unshort().unarc().toString();
  const tokens = abs.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)/g);
  if (!tokens) return;

  ctx.beginPath();
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        ctx.closePath();
        continue;
      }
    }
    if (cmd === 'M') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.moveTo(cx, cy);
      cmd = 'L';
    } else if (cmd === 'L') {
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.lineTo(cx, cy);
    } else if (cmd === 'C') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      const x2 = Number(tokens[i++]);
      const y2 = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.bezierCurveTo(x1, y1, x2, y2, cx, cy);
    } else if (cmd === 'Q') {
      const x1 = Number(tokens[i++]);
      const y1 = Number(tokens[i++]);
      cx = Number(tokens[i++]);
      cy = Number(tokens[i++]);
      ctx.quadraticCurveTo(x1, y1, cx, cy);
    } else {
      i++;
    }
  }
}

export function renderGlyphPreviewFromVector(
  smoothSvgPath: string,
  bboxWidth: number,
  bboxHeight: number
): string {
  const pad = 4;
  const cw = Math.max(24, Math.min(240, Math.round(bboxWidth + pad * 2)));
  const ch = Math.max(24, Math.min(240, Math.round(bboxHeight + pad * 2)));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);

  const scale = Math.min(cw / Math.max(1, bboxWidth + pad * 2), ch / Math.max(1, bboxHeight + pad * 2));
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = '#09090B';
  drawSvgPathOnCanvas(ctx, smoothSvgPath);
  ctx.fill('evenodd');
  ctx.restore();
  return canvas.toDataURL('image/png');
}

export function synthesizeSpecimenDataUrlFromGlyphs(glyphs: ExtractedGlyph[]): string | null {
  if (glyphs.length === 0) return null;
  let maxX = 400;
  let maxY = 200;
  for (const g of glyphs) {
    maxX = Math.max(maxX, Math.ceil(g.bbox.x + g.bbox.width + 40));
    maxY = Math.max(maxY, Math.ceil(g.bbox.y + g.bbox.height + 40));
  }
  const w = Math.min(3600, maxX);
  const h = Math.min(3600, maxY);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#000000';
  for (const g of glyphs) {
    ctx.save();
    ctx.translate(Math.max(0, g.bbox.x - 4), Math.max(0, g.bbox.y - 4));
    drawSvgPathOnCanvas(ctx, g.smoothSvgPath || g.rawSvgPath);
    ctx.fill('evenodd');
    ctx.restore();
  }
  return canvas.toDataURL('image/png');
}

function serializeMetadata(m: FontMetadata) {
  return {
    familyName: (m.familyName || 'UntitledFont').slice(0, 80),
    styleName: (m.styleName || 'Regular').slice(0, 40),
    designer: (m.designer || '').slice(0, 80),
    vendorId: (m.vendorId || 'GLYF').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4).padEnd(4, 'F'),
    copyright: (m.copyright || '').slice(0, 160),
    license: (m.license || '').slice(0, 120),
    licenseUrl: (m.licenseUrl || '').slice(0, 200),
    version: (m.version || '1.000').slice(0, 32),
    unitsPerEm: clampInt(m.unitsPerEm, 100, 4096, 1000),
    ascender: clampInt(m.ascender, 0, 4096, 800),
    descender: clampInt(m.descender, -2048, 0, -200),
    direction: m.direction === 'ltr' ? 'ltr' : 'rtl',
    includeAutoPunctuation: Boolean(m.includeAutoPunctuation ?? true),
    includeNiqqudGpos: Boolean(m.includeNiqqudGpos ?? false),
  };
}

function serializeCleanup(c: ImageCleanupSettings) {
  return {
    upscaleFactor: clampInt(c.upscaleFactor, 1, 4, DEFAULT_CLEANUP.upscaleFactor),
    denoiseRadius: clampNum(c.denoiseRadius, 0, 10, DEFAULT_CLEANUP.denoiseRadius),
    sharpenAmount: clampNum(c.sharpenAmount, 0, 5, DEFAULT_CLEANUP.sharpenAmount),
    thresholdMode:
      c.thresholdMode === 'otsu' || c.thresholdMode === 'manual' ? c.thresholdMode : 'adaptive',
    manualThreshold: clampNum(c.manualThreshold, 0, 255, DEFAULT_CLEANUP.manualThreshold),
    adaptiveBlockSize: clampInt(c.adaptiveBlockSize, 3, 101, DEFAULT_CLEANUP.adaptiveBlockSize),
    adaptiveBias: clampNum(c.adaptiveBias, -60, 60, DEFAULT_CLEANUP.adaptiveBias),
    despeckleStrength: clampInt(c.despeckleStrength, 0, 6, DEFAULT_CLEANUP.despeckleStrength),
    invert: Boolean(c.invert),
  };
}

function serializeSmooth(s: VectorSmoothSettings) {
  return {
    turdSize: clampNum(s.turdSize, 0, 200, DEFAULT_SMOOTH.turdSize),
    alphaMax: clampNum(s.alphaMax, 0, 2, DEFAULT_SMOOTH.alphaMax),
    optTolerance: clampNum(s.optTolerance, 0, 5, DEFAULT_SMOOTH.optTolerance),
    curveSimplifyTolerance: clampNum(
      s.curveSimplifyTolerance,
      0,
      20,
      DEFAULT_SMOOTH.curveSimplifyTolerance
    ),
    straightenThresholdDeg: clampNum(
      s.straightenThresholdDeg,
      0,
      15,
      DEFAULT_SMOOTH.straightenThresholdDeg
    ),
    autoBaseline: Boolean(s.autoBaseline),
    opticalOvershoot: Boolean(s.opticalOvershoot ?? true),
    targetCapHeight: clampNum(s.targetCapHeight, 200, 1400, DEFAULT_SMOOTH.targetCapHeight),
    sideBearing: clampNum(s.sideBearing, -100, 400, DEFAULT_SMOOTH.sideBearing),
    fontWeightDelta: clampNum(s.fontWeightDelta, -10, 10, DEFAULT_SMOOTH.fontWeightDelta),
  };
}

function serializeContours(contours: GlyphContour[]): GlyphContour[] {
  return contours.slice(0, 120).map((c, idx) => ({
    id: sanitizeId(c.id || `contour_${idx}`).slice(0, 64),
    d: String(c.d || '').slice(0, 32000),
    nodeCount: clampInt(c.nodeCount, 0, 50000, 0),
    areaEstimate: clampNum(c.areaEstimate, 0, 1e9, 0),
    enabled: Boolean(c.enabled),
    selfIntersectionCount: clampInt(c.selfIntersectionCount ?? 0, 0, 500, 0),
  }));
}

async function commitBatchedOperations(
  ops: Array<(batch: WriteBatch) => void>,
  pathForError: string,
  opType: OperationType,
  maxBatchSize = 8
): Promise<void> {
  if (ops.length === 0) return;
  const batches: Array<Array<(batch: WriteBatch) => void>> = [];
  for (let i = 0; i < ops.length; i += maxBatchSize) {
    batches.push(ops.slice(i, i + maxBatchSize));
  }

  try {
    // Commit first batch (parent project doc + first child slice) sequentially so parent exists before later batches
    const firstSlice = batches[0];
    const firstBatch = writeBatch(db);
    for (const apply of firstSlice) {
      apply(firstBatch);
    }
    await firstBatch.commit();

    // Commit remaining batches in small parallel waves while staying strictly under 20 rule-lookups per batch
    const WAVE_SIZE = 4;
    for (let i = 1; i < batches.length; i += WAVE_SIZE) {
      const wave = batches.slice(i, i + WAVE_SIZE);
      await Promise.all(
        wave.map(async (slice) => {
          const batch = writeBatch(db);
          for (const apply of slice) {
            apply(batch);
          }
          await batch.commit();
        })
      );
    }
  } catch (error) {
    handleFirestoreError(error, opType, pathForError);
  }
}

export async function listUserProjects(): Promise<SavedProjectSummary[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = `users/${uid}/projects`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const list: SavedProjectSummary[] = snap.docs.map((d) => {
      const data = d.data();
      const meta = (data.metadata ?? {}) as Partial<FontMetadata>;
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        name: String(data.name || 'פרויקט ללא שם'),
        direction: data.direction === 'ltr' ? 'ltr' : 'rtl',
        singleGlyphMode: Boolean(data.singleGlyphMode),
        targetOpticalGap: Number(data.targetOpticalGap ?? 125),
        glyphCount: Number(data.glyphCount ?? 0),
        kernPairCount: Number(data.kernPairCount ?? 0),
        previewText: String(data.previewText || ''),
        familyName: String(meta.familyName || 'UntitledFont'),
        styleName: String(meta.styleName || 'Regular'),
        createdAtMs: timestampToMs(data.createdAt),
        updatedAtMs: timestampToMs(data.updatedAt),
      };
    });
    list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveProjectToCloud(payload: SaveProjectPayload): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('יש להתחבר עם חשבון Google כדי לשמור פרויקטים בענן.');
  }

  const isUpdate = Boolean(payload.existingProjectId);
  const projectId = isUpdate
    ? sanitizeId(payload.existingProjectId!)
    : generateSafeProjectId();

  const projectPath = `users/${uid}/projects/${projectId}`;
  const projectRef = doc(db, 'users', uid, 'projects', projectId);

  const boundedGlyphs = payload.glyphs.slice(0, 500);
  const boundedPairs = payload.kerningPairs.slice(0, 350);
  const previewChars = boundedGlyphs
    .slice(0, 14)
    .map((g) => g.char)
    .join('')
    .slice(0, 80);

  const cleanName = payload.name.trim().slice(0, 120) || payload.metadata.familyName || 'פרויקט פונט';

  const baseProjectData = {
    ownerId: uid,
    name: cleanName,
    direction: payload.direction === 'ltr' ? 'ltr' : 'rtl',
    singleGlyphMode: Boolean(payload.singleGlyphMode),
    targetOpticalGap: clampNum(payload.targetOpticalGap, 0, 500, 125),
    glyphCount: clampInt(boundedGlyphs.length, 0, 500, 0),
    kernPairCount: clampInt(boundedPairs.length, 0, 2000, 0),
    previewText: previewChars,
    metadata: serializeMetadata(payload.metadata),
    cleanup: serializeCleanup(payload.cleanup),
    smooth: serializeSmooth(payload.smooth),
    gsubRules: (payload.gsubRules ?? []).slice(0, 200).map((r) => ({
      id: sanitizeId(r.id).slice(0, 64),
      feature: r.feature,
      sequence: String(r.sequence || '').slice(0, 32),
      targetGlyphId: String(r.targetGlyphId || '').slice(0, 64),
      enabled: Boolean(r.enabled),
      ...(r.note ? { note: String(r.note).slice(0, 120) } : {}),
    })),
    updatedAt: serverTimestamp(),
  };

  // If updating an existing project, discover stale child docs first so splits/merges/re-runs stay clean
  let staleGlyphIds: string[] = [];
  let staleKernIds: string[] = [];
  if (isUpdate) {
    try {
      const [oldGlyphSnap, oldKernSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'users', uid, 'projects', projectId, 'glyphs'),
            where('ownerId', '==', uid),
            limit(400)
          )
        ),
        getDocs(
          query(
            collection(db, 'users', uid, 'projects', projectId, 'kerning'),
            where('ownerId', '==', uid),
            limit(400)
          )
        ),
      ]);
      const nextGlyphIds = new Set(boundedGlyphs.map((_, i) => `glyph_${i}`));
      const nextKernIds = new Set(
        boundedPairs.map((p, i) => makeKerningDocId(p.leftChar, p.rightChar, i))
      );
      staleGlyphIds = oldGlyphSnap.docs.map((d) => d.id).filter((id) => !nextGlyphIds.has(id));
      staleKernIds = oldKernSnap.docs.map((d) => d.id).filter((id) => !nextKernIds.has(id));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `${projectPath}/glyphs`);
    }
  }

  const deleteOps: Array<(batch: WriteBatch) => void> = [];
  for (const staleId of staleGlyphIds) {
    const ref = doc(db, 'users', uid, 'projects', projectId, 'glyphs', staleId);
    deleteOps.push((batch) => batch.delete(ref));
  }
  for (const staleId of staleKernIds) {
    const ref = doc(db, 'users', uid, 'projects', projectId, 'kerning', staleId);
    deleteOps.push((batch) => batch.delete(ref));
  }

  if (deleteOps.length > 0) {
    await commitBatchedOperations(deleteOps, projectPath, OperationType.DELETE, 400);
  }

  const ops: Array<(batch: WriteBatch) => void> = [];

  if (isUpdate) {
    ops.push((batch) => {
      batch.update(projectRef, {
        name: baseProjectData.name,
        direction: baseProjectData.direction,
        singleGlyphMode: baseProjectData.singleGlyphMode,
        targetOpticalGap: baseProjectData.targetOpticalGap,
        glyphCount: baseProjectData.glyphCount,
        kernPairCount: baseProjectData.kernPairCount,
        previewText: baseProjectData.previewText,
        metadata: baseProjectData.metadata,
        cleanup: baseProjectData.cleanup,
        smooth: baseProjectData.smooth,
        gsubRules: baseProjectData.gsubRules,
        updatedAt: serverTimestamp(),
      });
    });
  } else {
    ops.push((batch) => {
      batch.set(projectRef, {
        ...baseProjectData,
        createdAt: serverTimestamp(),
      });
    });
  }

  boundedGlyphs.forEach((g, idx) => {
    const glyphDocId = `glyph_${idx}`;
    const ref = doc(db, 'users', uid, 'projects', projectId, 'glyphs', glyphDocId);
    const glyphData: Record<string, unknown> = {
      ownerId: uid,
      projectId,
      glyphIndex: idx,
      char: (g.char || '?').slice(0, 8),
      unicode: clampInt(g.unicode, 0, 1114111, 63),
      name: (g.name || `glyph_${idx}`).slice(0, 64),
      bbox: {
        x: clampNum(g.bbox.x, 0, 20000, 0),
        y: clampNum(g.bbox.y, 0, 20000, 0),
        width: clampNum(g.bbox.width, 1, 20000, 10),
        height: clampNum(g.bbox.height, 1, 20000, 10),
      },
      rowBaselineY: clampNum(g.rowBaselineY, -5000, 25000, 0),
      rowCapHeight: clampNum(g.rowCapHeight, 1, 20000, 50),
      verticalOffset: clampNum(g.verticalOffset, -1000, 1000, 0),
      scalePercent: clampNum(g.scalePercent ?? 100, 10, 300, 100),
      rawSvgPath: String(g.rawSvgPath || '').slice(0, 64000),
      contours: serializeContours(g.contours || []),
      smoothSvgPath: String(g.smoothSvgPath || '').slice(0, 64000),
      fontPathD: String(g.fontPathD || '').slice(0, 64000),
      advanceWidth: clampNum(g.advanceWidth, 0, 4096, 600),
      leftSideBearing: clampNum(g.leftSideBearing, -500, 1000, 60),
      nodeCountRaw: clampInt(g.nodeCountRaw, 0, 50000, 0),
      nodeCountSmooth: clampInt(g.nodeCountSmooth, 0, 50000, 0),
      contourCount: clampInt(g.contourCount, 0, 500, 0),
      enabled: Boolean(g.enabled),
      updatedAt: serverTimestamp(),
    };
    if (typeof g.strokeWeightPx === 'number' && Number.isFinite(g.strokeWeightPx)) {
      glyphData.strokeWeightPx = clampNum(g.strokeWeightPx, 0, 5000, 0);
    }
    if (typeof g.hasSelfIntersection === 'boolean') {
      glyphData.hasSelfIntersection = g.hasSelfIntersection;
    }
    if (typeof g.selfIntersectionCount === 'number' && Number.isFinite(g.selfIntersectionCount)) {
      glyphData.selfIntersectionCount = clampInt(g.selfIntersectionCount, 0, 1000, 0);
    }
    if (g.aiConfidence) {
      glyphData.aiConfidence = String(g.aiConfidence).slice(0, 16);
    }
    if (g.customSmooth) {
      glyphData.customSmooth = serializeSmooth(g.customSmooth);
    }
    if (g.isAlternate) {
      glyphData.isAlternate = true;
    }
    if (g.alternateLabel) {
      glyphData.alternateLabel = String(g.alternateLabel).slice(0, 120);
    }
    ops.push((batch) => batch.set(ref, glyphData));
  });

  boundedPairs.forEach((p, idx) => {
    const pairDocId = makeKerningDocId(p.leftChar, p.rightChar, idx);
    const ref = doc(db, 'users', uid, 'projects', projectId, 'kerning', pairDocId);
    ops.push((batch) =>
      batch.set(ref, {
        ownerId: uid,
        projectId,
        leftChar: (p.leftChar || '?').slice(0, 8),
        rightChar: (p.rightChar || '?').slice(0, 8),
        value: clampNum(p.value, -500, 500, 0),
        autoValue: clampNum(p.autoValue, -500, 500, 0),
        rawGap: clampNum(p.rawGap, -1000, 2000, 120),
        kernedGap: clampNum(p.kernedGap, -1000, 2000, 120),
        updatedAt: serverTimestamp(),
      })
    );
  });

  // Strict maxBatchSize=8 ensures at most 8*2=16 existsAfter/getAfter calls per batch (Firestore limit is 20)
  await commitBatchedOperations(
    ops,
    projectPath,
    isUpdate ? OperationType.UPDATE : OperationType.CREATE,
    8
  );

  await saveLocalProjectSource(projectId, payload.sourceDataUrl);
  return projectId;
}

export async function loadProjectFromCloud(projectId: string): Promise<LoadedCloudProject> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('יש להתחבר כדי לטעון פרויקט.');
  }

  const safeId = sanitizeId(projectId);
  const projectPath = `users/${uid}/projects/${safeId}`;

  try {
    // Load project doc via query or getDoc
    const projectListSnap = await getDocs(
      query(collection(db, 'users', uid, 'projects'), where('ownerId', '==', uid), limit(50))
    );
    const projectDoc = projectListSnap.docs.find((d) => d.id === safeId);
    if (!projectDoc) {
      throw new Error('הפרויקט המבוקש לא נמצא.');
    }
    const pData = projectDoc.data();

    const [glyphSnap, kernSnap, localSource] = await Promise.all([
      getDocs(
        query(
          collection(db, 'users', uid, 'projects', safeId, 'glyphs'),
          where('ownerId', '==', uid),
          limit(400)
        )
      ),
      getDocs(
        query(
          collection(db, 'users', uid, 'projects', safeId, 'kerning'),
          where('ownerId', '==', uid),
          limit(400)
        )
      ),
      loadLocalProjectSource(safeId),
    ]);

    const sortedGlyphDocs = [...glyphSnap.docs].sort(
      (a, b) => Number(a.data().glyphIndex ?? 0) - Number(b.data().glyphIndex ?? 0)
    );

    const glyphs: ExtractedGlyph[] = sortedGlyphDocs.map((d, idx) => {
      const g = d.data();
      const bbox = g.bbox || { x: 0, y: 0, width: 40, height: 40 };
      const smoothSvgPath = String(g.smoothSvgPath || '');
      const previewUrl = renderGlyphPreviewFromVector(smoothSvgPath, bbox.width, bbox.height);

      const fontPathD = String(g.fontPathD || '');
      const advanceWidth = Number(g.advanceWidth ?? 600);
      const leftSideBearing = Number(g.leftSideBearing ?? 60);
      const pathBounds = fontPathD ? measureSvgPathBounds(fontPathD) : { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
      const rightSideBearing = pathBounds.valid
        ? Math.max(-500, Math.min(800, Math.round(advanceWidth - pathBounds.maxX)))
        : leftSideBearing;

      return {
        id: `glyph-${idx}`,
        char: String(g.char || '?'),
        unicode: Number(g.unicode ?? 63),
        name: String(g.name || `glyph-${idx}`),
        ...(g.isAlternate ? { isAlternate: true } : {}),
        ...(typeof g.alternateLabel === 'string' ? { alternateLabel: g.alternateLabel } : {}),
        bbox: {
          x: Number(bbox.x ?? 0),
          y: Number(bbox.y ?? 0),
          width: Number(bbox.width ?? 40),
          height: Number(bbox.height ?? 40),
        },
        rowBaselineY: Number(g.rowBaselineY ?? 0),
        rowCapHeight: Number(g.rowCapHeight ?? 50),
        verticalOffset: Number(g.verticalOffset ?? 0),
        scalePercent: Number(g.scalePercent ?? 100),
        rawSvgPath: String(g.rawSvgPath || ''),
        contours: Array.isArray(g.contours) ? (g.contours as GlyphContour[]) : [],
        smoothSvgPath,
        fontPathD,
        advanceWidth,
        leftSideBearing,
        rightSideBearing,
        nodeCountRaw: Number(g.nodeCountRaw ?? 0),
        nodeCountSmooth: Number(g.nodeCountSmooth ?? 0),
        contourCount: Number(g.contourCount ?? 0),
        strokeWeightPx: typeof g.strokeWeightPx === 'number' ? g.strokeWeightPx : undefined,
        hasSelfIntersection:
          typeof g.hasSelfIntersection === 'boolean' ? g.hasSelfIntersection : undefined,
        selfIntersectionCount:
          typeof g.selfIntersectionCount === 'number' ? g.selfIntersectionCount : undefined,
        previewDataUrl: previewUrl,
        rawPreviewDataUrl: previewUrl,
        customSmooth: g.customSmooth
          ? { ...DEFAULT_SMOOTH, ...(g.customSmooth as Partial<VectorSmoothSettings>) }
          : undefined,
        enabled: Boolean(g.enabled ?? true),
        aiConfidence: typeof g.aiConfidence === 'string' ? g.aiConfidence : undefined,
        manuallyLabeled: true,
      };
    });

    const kerningPairs: KerningPair[] = kernSnap.docs.map((d) => {
      const k = d.data();
      const leftChar = String(k.leftChar || '?');
      const rightChar = String(k.rightChar || '?');
      return {
        id: `${leftChar}::${rightChar}`,
        leftChar,
        rightChar,
        value: Number(k.value ?? 0),
        autoValue: Number(k.autoValue ?? 0),
        rawGap: Number(k.rawGap ?? 120),
        kernedGap: Number(k.kernedGap ?? 120),
      };
    });
    kerningPairs.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));

    const sourceDataUrl = localSource || synthesizeSpecimenDataUrlFromGlyphs(glyphs);

    return {
      id: safeId,
      name: String(pData.name || 'פרויקט'),
      direction: pData.direction === 'ltr' ? 'ltr' : 'rtl',
      singleGlyphMode: Boolean(pData.singleGlyphMode),
      targetOpticalGap: Number(pData.targetOpticalGap ?? 125),
      metadata: { ...DEFAULT_METADATA, ...(pData.metadata as Partial<FontMetadata>) },
      cleanup: { ...DEFAULT_CLEANUP, ...(pData.cleanup as Partial<ImageCleanupSettings>) },
      smooth: { ...DEFAULT_SMOOTH, ...(pData.smooth as Partial<VectorSmoothSettings>) },
      glyphs,
      kerningPairs,
      gsubRules: Array.isArray(pData.gsubRules) ? (pData.gsubRules as GlyphSubstitutionRule[]) : [],
      sourceDataUrl,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, projectPath);
  }
}

export async function renameProjectInCloud(projectId: string, nextName: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeId = sanitizeId(projectId);
  const path = `users/${uid}/projects/${safeId}`;
  const cleanName = nextName.trim().slice(0, 120);
  if (!cleanName) return;

  try {
    await updateDoc(doc(db, 'users', uid, 'projects', safeId), {
      name: cleanName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProjectFromCloud(projectId: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeId = sanitizeId(projectId);
  const path = `users/${uid}/projects/${safeId}`;

  try {
    const [glyphSnap, kernSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'users', uid, 'projects', safeId, 'glyphs'),
          where('ownerId', '==', uid),
          limit(400)
        )
      ),
      getDocs(
        query(
          collection(db, 'users', uid, 'projects', safeId, 'kerning'),
          where('ownerId', '==', uid),
          limit(400)
        )
      ),
    ]);

    const ops: Array<(batch: WriteBatch) => void> = [];
    for (const d of glyphSnap.docs) {
      ops.push((batch) => batch.delete(d.ref));
    }
    for (const d of kernSnap.docs) {
      ops.push((batch) => batch.delete(d.ref));
    }
    ops.push((batch) => batch.delete(doc(db, 'users', uid, 'projects', safeId)));

    await commitBatchedOperations(ops, path, OperationType.DELETE, 400);
    await deleteLocalProjectSource(safeId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
