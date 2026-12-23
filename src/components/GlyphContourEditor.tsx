import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ChevronRight,
  ChevronLeft,
  Sparkles,
  Trash2,
  RotateCcw,
  Eye,
  Layers,
  SlidersHorizontal,
  Check,
  Scissors,
  Merge,
  AlignVerticalJustifyCenter,
  Minus,
  Plus,
  AlertTriangle,
  Eraser,
  MousePointer,
  MousePointer2,
  PlusCircle,
  Undo2,
  ZoomIn,
  ZoomOut,
  Spline,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  MoveHorizontal,
  ChevronDown,
  Redo2,
  RotateCw,
  FlipHorizontal2,
  FlipVertical2,
  Move,
  Grid3X3,
  Minimize2,
  Maximize2,
  Wand2,
  CornerDownRight,
  Grid,
} from 'lucide-react';
import { UnicodeCharPickerModal } from './UnicodeCharPickerModal';
import {
  addAnchorPointAtPosition,
  deleteAnchorPointFromContours,
  deleteAnchorsNearPoint,
  extractEditableNodesWithHandles,
  measureSvgPathBounds,
  moveAnchorPointInContours,
  moveBezierHandleInContours,
  simplifyContours,
  toggleAnchorCurveTypeInContours,
  toggleAnchorSmoothCorner,
  transformContours,
} from '../lib/vectorSmoother';
import type { SplitAxis, SplitDirection } from '../lib/glyphExtractor';
import { useI18n } from '../lib/i18n';
import type {
  CustomGuideLine,
  ExtractedGlyph,
  GlyphContour,
  TypographicGuides,
  VectorSmoothSettings,
} from '../types/font';

type OutlineTool =
  | 'selectGlyph'
  | 'moveNode'
  | 'addAnchor'
  | 'deleteAnchor'
  | 'convertAnchor'
  | 'toggle'
  | 'deleteContour'
  | 'split';

interface SelectedAnchorRef {
  contourId: string;
  anchorIndex: number;
}

type ActiveNodeDrag =
  | {
      kind: 'anchor';
      contourId: string;
      anchorIndex: number;
    }
  | {
      kind: 'handle';
      contourId: string;
      anchorIndex: number;
      which: 'in' | 'out';
    }
  | {
      kind: 'erase';
    }
  | {
      kind: 'moveGlyph';
      startX: number;
      startY: number;
    }
  | {
      kind: 'guideLine';
      guideTarget: 'ascender' | 'capHeight' | 'baseline' | 'descender' | { customId: string; axis: 'horizontal' | 'vertical' };
      startX: number;
      startY: number;
      initValue: number;
    };

type ActiveMetricsDrag =
  | {
      kind: 'glyphBody';
      startSvgX: number;
      startSvgY: number;
      initLsb: number;
      initRsb: number;
      initVerticalOffset: number;
    }
  | {
      kind: 'leftWall';
      startSvgX: number;
      initLsb: number;
    }
  | {
      kind: 'rightWall';
      startSvgX: number;
      initRsb: number;
    }
  | {
      kind: 'guideLine';
      guideTarget: 'ascender' | 'capHeight' | 'baseline' | 'descender' | { customId: string; axis: 'horizontal' | 'vertical' };
      startSvgX: number;
      startSvgY: number;
      initValue: number;
    };

interface GlyphContourEditorProps {
  glyph: ExtractedGlyph;
  allGlyphs?: ExtractedGlyph[];
  direction?: 'rtl' | 'ltr';
  globalSmooth: VectorSmoothSettings;
  hasPrev: boolean;
  hasNext: boolean;
  canSplitGlyph: boolean;
  canMergeNext: boolean;
  recommendedSplitRatio: number;
  recommendedHorizontalSplitRatio?: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onUpdateGlyph: (id: string, patch: Partial<ExtractedGlyph>) => void;
  onToggleContour: (glyphId: string, contourId: string) => void;
  onUpdateContours: (glyphId: string, contours: GlyphContour[]) => void;
  onDeleteGlyph: (glyphId: string) => void;
  onRetraceSingleGlyph: (glyphId: string, customSmooth: VectorSmoothSettings) => void;
  onApplySmoothToAll: (smooth: VectorSmoothSettings) => void;
  onRemoveSmallContours: (glyphId: string) => void;
  onSplitGlyph: (
    glyphId: string,
    splitRatio?: number,
    splitAxis?: SplitAxis,
    splitSide?: SplitDirection
  ) => void;
  onMergeWithNext: (glyphId: string) => void;
  onAutoOptimizeGlyphSpacing?: (glyphId: string) => void;
  guides?: TypographicGuides;
  onChangeGuides?: (next: TypographicGuides) => void;
  onShiftAllGlyphsBaseline?: (deltaY: number) => void;
}

export const GlyphContourEditor: React.FC<GlyphContourEditorProps> = ({
  glyph,
  allGlyphs = [],
  direction = 'rtl',
  globalSmooth,
  hasPrev,
  hasNext,
  canSplitGlyph,
  canMergeNext,
  recommendedSplitRatio,
  recommendedHorizontalSplitRatio = 0.5,
  onPrev,
  onNext,
  onClose,
  onUpdateGlyph,
  onToggleContour,
  onUpdateContours,
  onDeleteGlyph,
  onRetraceSingleGlyph,
  onApplySmoothToAll,
  onRemoveSmallContours,
  onSplitGlyph,
  onMergeWithNext,
  onAutoOptimizeGlyphSpacing,
  guides: externalGuides,
  onChangeGuides,
  onShiftAllGlyphsBaseline,
}) => {
  const { tr } = useI18n();
  const isRasterGlyph =
    (glyph.glyphMode === 'raster' || (!glyph.fontPathD && Boolean(glyph.rasterDataUrl))) &&
    Boolean(glyph.rasterDataUrl);

  const [canvasMode, setCanvasMode] = useState<'outlines' | 'metrics' | 'split' | 'overlay'>(
    () => (glyph.glyphMode === 'raster' || (!glyph.fontPathD && Boolean(glyph.rasterDataUrl)) ? 'metrics' : 'outlines')
  );
  const [outlineTool, setOutlineTool] = useState<OutlineTool>('moveNode');
  const [outlineZoom, setOutlineZoom] = useState<number>(1);
  const [selectedAnchor, setSelectedAnchor] = useState<SelectedAnchorRef | null>(null);
  const [hoveredAnchorKey, setHoveredAnchorKey] = useState<string | null>(null);
  const [hoveredHandleKey, setHoveredHandleKey] = useState<string | null>(null);
  const [hoveredContourId, setHoveredContourId] = useState<string | null>(null);
  const [splitPercent, setSplitPercent] = useState(50);
  const [showHandles, setShowHandles] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(false);
  const [anchorBrushPct, setAnchorBrushPct] = useState(6);
  const [cursorSvgPos, setCursorSvgPos] = useState<{ x: number; y: number } | null>(null);
  const [contourHistory, setContourHistory] = useState<GlyphContour[][]>([]);
  const [contourRedoHistory, setContourRedoHistory] = useState<GlyphContour[][]>([]);
  const [manualSplitAxis, setManualSplitAxis] = useState<SplitAxis>('vertical');
  const [manualSplitRatio, setManualSplitRatio] = useState(recommendedSplitRatio);
  const [contextSampleText, setContextSampleText] = useState('');
  const [showAdvancedSmooth, setShowAdvancedSmooth] = useState(false);
  const [metricsNudgeStep, setMetricsNudgeStep] = useState<number>(10);
  const [showCharPicker, setShowCharPicker] = useState(false);
  const [showGuides, setShowGuides] = useState(true);
  const [snapToGuides, setSnapToGuides] = useState(true);
  const [localGuides, setLocalGuides] = useState<TypographicGuides>({
    ascender: 880,
    capHeight: globalSmooth.targetCapHeight,
    baseline: 0,
    descender: -220,
    customGuides: [],
  });

  const guides = externalGuides ?? localGuides;
  const updateGuides = useCallback(
    (updater: (prev: TypographicGuides) => TypographicGuides) => {
      if (onChangeGuides) {
        onChangeGuides(updater(guides));
      } else {
        setLocalGuides(updater);
      }
    },
    [guides, onChangeGuides]
  );

  const setGuideValue = useCallback(
    (
      target: 'ascender' | 'capHeight' | 'baseline' | 'descender' | { customId: string; axis: 'horizontal' | 'vertical' },
      nextVal: number
    ) => {
      const clamped =
        typeof target === 'string'
          ? Math.max(-500, Math.min(1150, Math.round(nextVal)))
          : target.axis === 'horizontal'
          ? Math.max(-550, Math.min(1150, Math.round(nextVal)))
          : Math.max(-500, Math.min(1400, Math.round(nextVal)));
      updateGuides((prev) => {
        if (typeof target === 'string') {
          return { ...prev, [target]: clamped };
        }
        return {
          ...prev,
          customGuides: prev.customGuides.map((g) =>
            g.id === target.customId ? { ...g, value: clamped } : g
          ),
        };
      });
    },
    [updateGuides]
  );

  const addCustomGuide = useCallback(
    (axis: 'horizontal' | 'vertical') => {
      setShowGuides(true);
      const id = `g_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const existingCount = guides.customGuides.filter((g) => g.axis === axis).length;
      const defaultValue =
        axis === 'horizontal'
          ? Math.round(350 + ((existingCount % 3) - 1) * 90)
          : Math.round(glyph.advanceWidth / 2 + ((existingCount % 3) - 1) * 80);
      const nextGuide: CustomGuideLine = { id, axis, value: defaultValue };
      updateGuides((prev) => ({
        ...prev,
        customGuides: [...prev.customGuides, nextGuide],
      }));
    },
    [guides.customGuides, glyph.advanceWidth, updateGuides]
  );

  const removeCustomGuide = useCallback(
    (id: string) => {
      updateGuides((prev) => ({
        ...prev,
        customGuides: prev.customGuides.filter((g) => g.id !== id),
      }));
    },
    [updateGuides]
  );

  const resetAllGuides = useCallback(() => {
    updateGuides(() => ({
      ascender: 880,
      capHeight: globalSmooth.targetCapHeight,
      baseline: 0,
      descender: -220,
      customGuides: [],
    }));
  }, [globalSmooth.targetCapHeight, updateGuides]);

  const guidesModified =
    guides.ascender !== 880 ||
    guides.capHeight !== globalSmooth.targetCapHeight ||
    guides.baseline !== 0 ||
    guides.descender !== -220 ||
    guides.customGuides.length > 0;

  const outlineSvgRef = useRef<SVGSVGElement>(null);
  const metricsSvgRef = useRef<SVGSVGElement>(null);
  const activeNodeDragRef = useRef<ActiveNodeDrag | null>(null);
  const activeMetricsDragRef = useRef<ActiveMetricsDrag | null>(null);
  const dragBaselineContoursRef = useRef<GlyphContour[] | null>(null);
  const workingContoursRef = useRef<GlyphContour[]>(glyph.contours);
  const didMutateDuringDragRef = useRef(false);

  const splitGuideActive = outlineTool === 'split';

  useEffect(() => {
    setManualSplitAxis('vertical');
    setManualSplitRatio(recommendedSplitRatio);
    setOutlineTool((prev) => (prev === 'split' ? 'moveNode' : prev));
    setContourHistory([]);
    setCursorSvgPos(null);
    setSelectedAnchor(null);
    setHoveredAnchorKey(null);
    setHoveredHandleKey(null);
    setOutlineZoom(1);
    activeNodeDragRef.current = null;
    activeMetricsDragRef.current = null;
    dragBaselineContoursRef.current = null;
    if (isRasterGlyph) {
      setCanvasMode((prev) => (prev === 'outlines' || prev === 'overlay' ? 'metrics' : prev));
    }
  }, [glyph.id, recommendedSplitRatio, isRasterGlyph]);

  useEffect(() => {
    if (!activeNodeDragRef.current) {
      workingContoursRef.current = glyph.contours;
    }
  }, [glyph.contours]);

  const activeSmooth = glyph.customSmooth ?? globalSmooth;

  const padW = glyph.bbox.width + 8;
  const padH = glyph.bbox.height + 8;

  const zoomViewWidth = padW / outlineZoom;
  const zoomViewHeight = padH / outlineZoom;
  const zoomViewMinX = (padW - zoomViewWidth) / 2;
  const zoomViewMinY = (padH - zoomViewHeight) / 2;

  const editableNodes = useMemo(
    () => extractEditableNodesWithHandles(glyph.contours),
    [glyph.contours]
  );

  const selectedNodeObj = useMemo(() => {
    if (!selectedAnchor) return null;
    return (
      editableNodes.find(
        (n) =>
          n.contourId === selectedAnchor.contourId &&
          n.anchorIndex === selectedAnchor.anchorIndex
      ) ?? null
    );
  }, [editableNodes, selectedAnchor]);

  const glyphFontBounds = useMemo(() => {
    if (isRasterGlyph && glyph.rasterFrame) {
      return {
        minX: glyph.rasterFrame.minX,
        minY: glyph.rasterFrame.minY,
        maxX: glyph.rasterFrame.maxX,
        maxY: glyph.rasterFrame.maxY,
        valid: true,
      };
    }
    return glyph.fontPathD
      ? measureSvgPathBounds(glyph.fontPathD)
      : { minX: 0, minY: 0, maxX: 0, maxY: 0, valid: false };
  }, [glyph.fontPathD, glyph.rasterFrame, isRasterGlyph]);

  const effectiveRightSideBearing = useMemo(() => {
    if (typeof glyph.rightSideBearing === 'number' && Number.isFinite(glyph.rightSideBearing)) {
      return Math.round(glyph.rightSideBearing);
    }
    if (glyphFontBounds.valid) {
      return Math.round(glyph.advanceWidth - glyphFontBounds.maxX);
    }
    return Math.max(20, Math.round(glyph.leftSideBearing));
  }, [glyph.rightSideBearing, glyphFontBounds, glyph.advanceWidth, glyph.leftSideBearing]);

  const nodeStroke = Math.max(0.55, padW / 145 / Math.sqrt(outlineZoom));
  const nodeRadius = Math.max(0.95, padW / 80 / Math.sqrt(outlineZoom));
  const anchorBrushSvg = Math.max(
    nodeRadius * 1.6,
    (Math.max(padW, padH) * anchorBrushPct) / 100
  );

  const pushContourUndoAndApply = useCallback(
    (nextContours: GlyphContour[]) => {
      setContourHistory((prev) => [...prev.slice(-29), glyph.contours]);
      setContourRedoHistory([]);
      onUpdateContours(glyph.id, nextContours);
    },
    [glyph.contours, glyph.id, onUpdateContours]
  );

  const handleUndoContours = useCallback(() => {
    setContourHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setContourRedoHistory((r) => [...r.slice(-29), glyph.contours]);
      onUpdateContours(glyph.id, last);
      return prev.slice(0, -1);
    });
  }, [glyph.contours, glyph.id, onUpdateContours]);

  const handleRedoContours = useCallback(() => {
    setContourRedoHistory((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setContourHistory((h) => [...h.slice(-29), glyph.contours]);
      onUpdateContours(glyph.id, next);
      return prev.slice(0, -1);
    });
  }, [glyph.contours, glyph.id, onUpdateContours]);

  const applyContourTransform = useCallback(
    (options: Parameters<typeof transformContours>[1]) => {
      if (glyph.contours.length === 0) return;
      const next = transformContours(glyph.contours, options);
      pushContourUndoAndApply(next);
    },
    [glyph.contours, pushContourUndoAndApply]
  );

  const handleSimplifyGlyphContours = useCallback(() => {
    if (glyph.contours.length === 0) return;
    const next = simplifyContours(glyph.contours, 1.8);
    pushContourUndoAndApply(next);
  }, [glyph.contours, pushContourUndoAndApply]);

  const nudgeSelectedAnchor = useCallback(
    (dx: number, dy: number) => {
      if (!selectedAnchor) return;
      const node = editableNodes.find(
        (n) =>
          n.contourId === selectedAnchor.contourId &&
          n.anchorIndex === selectedAnchor.anchorIndex
      );
      if (!node) return;
      const next = moveAnchorPointInContours(
        glyph.contours,
        selectedAnchor.contourId,
        selectedAnchor.anchorIndex,
        node.x + dx,
        node.y + dy,
        true
      );
      pushContourUndoAndApply(next);
    },
    [selectedAnchor, editableNodes, glyph.contours, pushContourUndoAndApply]
  );

  // Keyboard arrow nudging inside metrics (positioning) mode
  useEffect(() => {
    if (canvasMode !== 'metrics') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const step = e.shiftKey ? 25 : 5;
      const lsbVal = Math.round(glyph.leftSideBearing);
      const vVal = Math.round(glyph.verticalOffset);
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        onUpdateGlyph(glyph.id, { verticalOffset: Math.min(700, vVal + step) });
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        onUpdateGlyph(glyph.id, { verticalOffset: Math.max(-600, vVal - step) });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextLsb = Math.max(-500, lsbVal - step);
        const dx = nextLsb - lsbVal;
        onUpdateGlyph(glyph.id, {
          leftSideBearing: nextLsb,
          rightSideBearing: Math.min(800, effectiveRightSideBearing - dx),
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const nextLsb = Math.min(800, lsbVal + step);
        const dx = nextLsb - lsbVal;
        onUpdateGlyph(glyph.id, {
          leftSideBearing: nextLsb,
          rightSideBearing: Math.max(-500, effectiveRightSideBearing - dx),
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canvasMode, glyph.id, glyph.leftSideBearing, glyph.verticalOffset, effectiveRightSideBearing, onUpdateGlyph]);

  // Keyboard precision nudging, Undo/Redo (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y) & Illustrator shortcuts
  useEffect(() => {
    if (canvasMode !== 'outlines') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod) {
        const isZ = e.code === 'KeyZ' || e.key.toLowerCase() === 'z';
        const isY = e.code === 'KeyY' || e.key.toLowerCase() === 'y';
        if (isZ && e.shiftKey) {
          e.preventDefault();
          handleRedoContours();
          return;
        }
        if (isZ) {
          e.preventDefault();
          handleUndoContours();
          return;
        }
        if (isY) {
          e.preventDefault();
          handleRedoContours();
          return;
        }
        if (e.code === 'Equal' || e.key === '+') {
          e.preventDefault();
          setOutlineZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))));
          return;
        }
        if (e.code === 'Minus' || e.key === '-') {
          e.preventDefault();
          setOutlineZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))));
          return;
        }
        if (e.code === 'Digit0' || e.key === '0') {
          e.preventDefault();
          setOutlineZoom(1);
          return;
        }
      }

      // Classic Adobe Illustrator single-key tool shortcuts (via e.code so Hebrew layout works!)
      if (!mod && !e.altKey) {
        if (e.code === 'KeyV') {
          setOutlineTool('selectGlyph');
          return;
        }
        if (e.code === 'KeyA') {
          setOutlineTool('moveNode');
          return;
        }
        if (e.code === 'KeyP') {
          setOutlineTool('addAnchor');
          return;
        }
        if (e.code === 'KeyC' && e.shiftKey) {
          setOutlineTool('convertAnchor');
          return;
        }
        if (e.code === 'KeyC') {
          setOutlineTool('split');
          return;
        }
        if (e.code === 'KeyE' && e.shiftKey) {
          setOutlineTool('deleteAnchor');
          return;
        }
        if (e.code === 'KeyK') {
          setOutlineTool('toggle');
          return;
        }
        if (e.code === 'KeyR' && !e.shiftKey) {
          applyContourTransform({ rotateDeg: 15 });
          return;
        }
        if (e.code === 'KeyR' && e.shiftKey) {
          applyContourTransform({ rotateDeg: -15 });
          return;
        }
      }

      if (outlineTool === 'selectGlyph') {
        const step = e.shiftKey ? 5 : 1;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          applyContourTransform({ translateX: -step });
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          applyContourTransform({ translateX: step });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          applyContourTransform({ translateY: -step });
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          applyContourTransform({ translateY: step });
        }
        return;
      }

      if (!selectedAnchor || outlineTool !== 'moveNode') return;
      const step = e.shiftKey ? 3 : 0.75;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        nudgeSelectedAnchor(-step, 0);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        nudgeSelectedAnchor(step, 0);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        nudgeSelectedAnchor(0, -step);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        nudgeSelectedAnchor(0, step);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const next = deleteAnchorPointFromContours(
          glyph.contours,
          selectedAnchor.contourId,
          selectedAnchor.anchorIndex
        );
        pushContourUndoAndApply(next);
        setSelectedAnchor(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    canvasMode,
    outlineTool,
    selectedAnchor,
    glyph.contours,
    handleUndoContours,
    handleRedoContours,
    applyContourTransform,
    nudgeSelectedAnchor,
    pushContourUndoAndApply,
  ]);

  const getSvgPointFromRef = (
    svg: SVGSVGElement | null,
    e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>,
    fallbackMinX: number,
    fallbackMinY: number,
    fallbackW: number,
    fallbackH: number
  ) => {
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const mapped = pt.matrixTransform(ctm.inverse());
      return { x: mapped.x, y: mapped.y };
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: fallbackMinX + ((e.clientX - rect.left) / rect.width) * fallbackW,
      y: fallbackMinY + ((e.clientY - rect.top) / rect.height) * fallbackH,
    };
  };

  const getOutlineSvgPoint = (
    e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>
  ) =>
    getSvgPointFromRef(
      outlineSvgRef.current,
      e,
      zoomViewMinX,
      zoomViewMinY,
      zoomViewWidth,
      zoomViewHeight
    );

  const contoursEqual = (a: GlyphContour[], b: GlyphContour[]) =>
    a.length === b.length && a.every((item, idx) => item.id === b[idx].id && item.d === b[idx].d);

  const applyAnchorEraserAt = (svgX: number, svgY: number, singleIfHit: boolean) => {
    const curr = workingContoursRef.current;
    let next = curr;

    if (singleIfHit) {
      let closest: { contourId: string; anchorIndex: number; d: number } | null = null;
      const singleThreshold = Math.max(nodeRadius * 2.5, anchorBrushSvg * 0.7);
      for (const a of editableNodes) {
        const d = Math.hypot(a.x - svgX, a.y - svgY);
        if (d <= singleThreshold && (!closest || d < closest.d)) {
          closest = { contourId: a.contourId, anchorIndex: a.anchorIndex, d };
        }
      }
      if (closest) {
        next = deleteAnchorPointFromContours(curr, closest.contourId, closest.anchorIndex);
      } else {
        next = deleteAnchorsNearPoint(curr, svgX, svgY, anchorBrushSvg);
      }
    } else {
      next = deleteAnchorsNearPoint(curr, svgX, svgY, anchorBrushSvg);
    }

    if (!contoursEqual(curr, next)) {
      workingContoursRef.current = next;
      didMutateDuringDragRef.current = true;
      onUpdateContours(glyph.id, next);
    }
  };

  const finishOutlinePointerDrag = () => {
    if (!activeNodeDragRef.current) return;
    activeNodeDragRef.current = null;
    if (didMutateDuringDragRef.current && dragBaselineContoursRef.current) {
      const snapshot = dragBaselineContoursRef.current;
      setContourHistory((prev) => [...prev.slice(-29), snapshot]);
    }
    dragBaselineContoursRef.current = null;
    didMutateDuringDragRef.current = false;
  };

  const handleOutlinePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = getOutlineSvgPoint(e);
    if (!pt) return;

    if (outlineTool === 'selectGlyph') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragBaselineContoursRef.current = glyph.contours;
      workingContoursRef.current = glyph.contours;
      didMutateDuringDragRef.current = false;
      activeNodeDragRef.current = {
        kind: 'moveGlyph',
        startX: pt.x,
        startY: pt.y,
      };
      return;
    }

    if (outlineTool === 'convertAnchor') {
      e.preventDefault();
      const anchorHitThresh = Math.max(nodeRadius * 3.2, padW * 0.036);
      let bestAnchor: { contourId: string; anchorIndex: number; d: number } | null = null;
      for (const n of editableNodes) {
        const d = Math.hypot(n.x - pt.x, n.y - pt.y);
        if (d <= anchorHitThresh && (!bestAnchor || d < bestAnchor.d)) {
          bestAnchor = { contourId: n.contourId, anchorIndex: n.anchorIndex, d };
        }
      }
      if (bestAnchor) {
        const next = toggleAnchorSmoothCorner(
          glyph.contours,
          bestAnchor.contourId,
          bestAnchor.anchorIndex
        );
        pushContourUndoAndApply(next);
        setSelectedAnchor({ contourId: bestAnchor.contourId, anchorIndex: bestAnchor.anchorIndex });
      }
      return;
    }

    if (outlineTool === 'deleteAnchor') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragBaselineContoursRef.current = glyph.contours;
      workingContoursRef.current = glyph.contours;
      didMutateDuringDragRef.current = false;
      activeNodeDragRef.current = { kind: 'erase' };
      setCursorSvgPos(pt);
      applyAnchorEraserAt(pt.x, pt.y, true);
      return;
    }

    if (outlineTool === 'addAnchor') {
      e.preventDefault();
      const maxEdgeDist = Math.max(nodeRadius * 3.5, padW * 0.045);
      const added = addAnchorPointAtPosition(glyph.contours, pt.x, pt.y, maxEdgeDist);
      if (added.inserted) {
        pushContourUndoAndApply(added.contours);
        setSelectedAnchor(added.inserted);
      }
      return;
    }

    if (outlineTool === 'moveNode') {
      // Check Bezier control handles first so handles overlaying near anchors can be grabbed accurately
      const handleHitThresh = Math.max(nodeRadius * 2.4, padW * 0.028);
      if (showHandles) {
        let bestHandle: {
          contourId: string;
          anchorIndex: number;
          which: 'in' | 'out';
          d: number;
        } | null = null;

        for (const n of editableNodes) {
          if (n.inHandle) {
            const d = Math.hypot(n.inHandle.x - pt.x, n.inHandle.y - pt.y);
            if (d <= handleHitThresh && (!bestHandle || d < bestHandle.d)) {
              bestHandle = {
                contourId: n.contourId,
                anchorIndex: n.anchorIndex,
                which: 'in',
                d,
              };
            }
          }
          if (n.outHandle) {
            const d = Math.hypot(n.outHandle.x - pt.x, n.outHandle.y - pt.y);
            if (d <= handleHitThresh && (!bestHandle || d < bestHandle.d)) {
              bestHandle = {
                contourId: n.contourId,
                anchorIndex: n.anchorIndex,
                which: 'out',
                d,
              };
            }
          }
        }

        if (bestHandle) {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setSelectedAnchor({
            contourId: bestHandle.contourId,
            anchorIndex: bestHandle.anchorIndex,
          });
          dragBaselineContoursRef.current = glyph.contours;
          workingContoursRef.current = glyph.contours;
          didMutateDuringDragRef.current = false;
          activeNodeDragRef.current = {
            kind: 'handle',
            contourId: bestHandle.contourId,
            anchorIndex: bestHandle.anchorIndex,
            which: bestHandle.which,
          };
          return;
        }
      }

      // Check anchor points
      const anchorHitThresh = Math.max(nodeRadius * 2.8, padW * 0.032);
      let bestAnchor: { contourId: string; anchorIndex: number; d: number } | null = null;
      for (const n of editableNodes) {
        const d = Math.hypot(n.x - pt.x, n.y - pt.y);
        if (d <= anchorHitThresh && (!bestAnchor || d < bestAnchor.d)) {
          bestAnchor = { contourId: n.contourId, anchorIndex: n.anchorIndex, d };
        }
      }

      if (bestAnchor) {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setSelectedAnchor({
          contourId: bestAnchor.contourId,
          anchorIndex: bestAnchor.anchorIndex,
        });
        dragBaselineContoursRef.current = glyph.contours;
        workingContoursRef.current = glyph.contours;
        didMutateDuringDragRef.current = false;
        activeNodeDragRef.current = {
          kind: 'anchor',
          contourId: bestAnchor.contourId,
          anchorIndex: bestAnchor.anchorIndex,
        };
      } else {
        setSelectedAnchor(null);
      }
    }
  };

  const handleOutlinePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = getOutlineSvgPoint(e);
    if (!pt) return;
    setCursorSvgPos(pt);

    const drag = activeNodeDragRef.current;
    if (!drag) return;

    if (drag.kind === 'erase') {
      applyAnchorEraserAt(pt.x, pt.y, false);
      return;
    }

    if (drag.kind === 'guideLine') {
      if (typeof drag.guideTarget !== 'string' && drag.guideTarget.axis === 'vertical') {
        const dxOutline = pt.x - drag.startX;
        const fontSpanX = glyphFontBounds.valid
          ? Math.max(10, glyphFontBounds.maxX - glyphFontBounds.minX)
          : Math.max(10, glyph.advanceWidth - glyph.leftSideBearing);
        const outlineSpanX = Math.max(1, padW - 8);
        setGuideValue(drag.guideTarget, drag.initValue + (dxOutline / outlineSpanX) * fontSpanX);
      } else {
        const dyOutline = pt.y - drag.startY;
        const deltaFontY = -dyOutline * outlineFontScale;
        setGuideValue(drag.guideTarget, drag.initValue + deltaFontY);
      }
      return;
    }

    if (drag.kind === 'moveGlyph' && dragBaselineContoursRef.current) {
      let dx = pt.x - drag.startX;
      let dy = pt.y - drag.startY;
      if (snapToGrid) {
        const gStep = Math.max(1, Math.round(padW / 24));
        dx = Math.round(dx / gStep) * gStep;
        dy = Math.round(dy / gStep) * gStep;
      }
      if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) {
        const next = transformContours(dragBaselineContoursRef.current, {
          translateX: dx,
          translateY: dy,
        });
        workingContoursRef.current = next;
        didMutateDuringDragRef.current = true;
        onUpdateContours(glyph.id, next);
      }
      return;
    }

    if (drag.kind === 'anchor') {
      let targetX = pt.x;
      let targetY = pt.y;
      if (snapToGrid) {
        const gStep = Math.max(1, Math.round(padW / 24));
        targetX = Math.round(targetX / gStep) * gStep;
        targetY = Math.round(targetY / gStep) * gStep;
      }
      if (snapToGuides && showGuides) {
        const snapThresh = Math.max(1.2, padH * 0.025);
        for (const hy of allHorizontalGuideFontYs) {
          const gy = fontYToOutlineY(hy);
          if (Math.abs(targetY - gy) <= snapThresh) {
            targetY = gy;
            break;
          }
        }
        for (const cg of guides.customGuides) {
          if (cg.axis !== 'vertical') continue;
          const gx = fontXToOutlineX(cg.value);
          if (Math.abs(targetX - gx) <= snapThresh) {
            targetX = gx;
            break;
          }
        }
      }
      const next = moveAnchorPointInContours(
        workingContoursRef.current,
        drag.contourId,
        drag.anchorIndex,
        targetX,
        targetY,
        true
      );
      if (!contoursEqual(workingContoursRef.current, next)) {
        workingContoursRef.current = next;
        didMutateDuringDragRef.current = true;
        onUpdateContours(glyph.id, next);
      }
      return;
    }

    if (drag.kind === 'handle') {
      const next = moveBezierHandleInContours(
        workingContoursRef.current,
        drag.contourId,
        drag.anchorIndex,
        drag.which,
        pt.x,
        pt.y
      );
      if (!contoursEqual(workingContoursRef.current, next)) {
        workingContoursRef.current = next;
        didMutateDuringDragRef.current = true;
        onUpdateContours(glyph.id, next);
      }
    }
  };

  const updateLocalSmooth = (patch: Partial<VectorSmoothSettings>) => {
    const next = { ...activeSmooth, ...patch };
    onRetraceSingleGlyph(glyph.id, next);
  };

  const applyExtraPolish = () => {
    updateLocalSmooth({
      curveSimplifyTolerance: Math.min(5, activeSmooth.curveSimplifyTolerance + 1.2),
      alphaMax: 1.25,
      optTolerance: Math.min(1.2, activeSmooth.optTolerance + 0.25),
      straightenThresholdDeg: Math.max(3.0, activeSmooth.straightenThresholdDeg),
    });
  };

  const computeBaselinePresetOffset = (target: 'auto' | 'top' | 'baseline' | 'descender'): number => {
    if (target === 'auto') return 0;
    const effectiveCapH = activeSmooth.autoBaseline
      ? Math.max(16, glyph.rowCapHeight)
      : Math.max(16, glyph.bbox.height);
    const glyphMultiplier = Math.max(0.25, Math.min(2.5, (glyph.scalePercent || 100) / 100));
    const scale = (activeSmooth.targetCapHeight / effectiveCapH) * glyphMultiplier;
    const baselinePixelY = activeSmooth.autoBaseline
      ? glyph.rowBaselineY
      : glyph.bbox.y + glyph.bbox.height;

    const topAtZero = (baselinePixelY - glyph.bbox.y) * scale;
    const bottomAtZero = (baselinePixelY - (glyph.bbox.y + glyph.bbox.height)) * scale;

    if (target === 'top') {
      return Math.round(activeSmooth.targetCapHeight - topAtZero);
    }
    if (target === 'baseline') {
      return Math.round(-bottomAtZero);
    }
    return Math.round(-200 - bottomAtZero);
  };

  const outlineFontScale = useMemo(() => {
    const effectiveCapH = activeSmooth.autoBaseline
      ? Math.max(16, glyph.rowCapHeight)
      : Math.max(16, glyph.bbox.height);
    const glyphMultiplier = Math.max(0.25, Math.min(2.5, (glyph.scalePercent || 100) / 100));
    return Math.max(0.01, (activeSmooth.targetCapHeight / effectiveCapH) * glyphMultiplier);
  }, [activeSmooth.autoBaseline, activeSmooth.targetCapHeight, glyph.rowCapHeight, glyph.bbox.height, glyph.scalePercent]);

  const outlineBaselinePixelY = activeSmooth.autoBaseline
    ? glyph.rowBaselineY
    : glyph.bbox.y + glyph.bbox.height;

  const fontYToOutlineY = (fontY: number) =>
    4 + (outlineBaselinePixelY - (fontY - glyph.verticalOffset) / outlineFontScale - glyph.bbox.y);

  const fontXToOutlineX = (fontX: number) => {
    const minX = glyphFontBounds.valid ? glyphFontBounds.minX : glyph.leftSideBearing;
    const maxX = glyphFontBounds.valid ? glyphFontBounds.maxX : Math.max(minX + 10, glyph.advanceWidth);
    const span = Math.max(1, maxX - minX);
    return 4 + ((fontX - minX) / span) * Math.max(1, padW - 8);
  };

  const allHorizontalGuideFontYs = useMemo(
    () => [
      guides.ascender,
      guides.capHeight,
      guides.baseline,
      guides.descender,
      ...guides.customGuides.filter((g) => g.axis === 'horizontal').map((g) => g.value),
    ],
    [guides]
  );

  const outlineTrueZeroY = fontYToOutlineY(0);

  const alignGlyphToGuide = (edge: 'top' | 'bottom', targetFontY: number) => {
    if (glyphFontBounds.valid) {
      const currentEdge = edge === 'top' ? glyphFontBounds.maxY : glyphFontBounds.minY;
      const delta = Math.round(targetFontY - currentEdge);
      const nextV = Math.max(-600, Math.min(700, Math.round(glyph.verticalOffset) + delta));
      onUpdateGlyph(glyph.id, { verticalOffset: nextV });
    } else {
      const preset = edge === 'top' ? 'top' : 'baseline';
      const baseOff = computeBaselinePresetOffset(preset);
      const refY = edge === 'top' ? activeSmooth.targetCapHeight : 0;
      onUpdateGlyph(glyph.id, {
        verticalOffset: Math.max(-600, Math.min(700, baseOff + (targetFontY - refY))),
      });
    }
  };

  const startOutlineGuideDrag = (
    guideTarget: 'ascender' | 'capHeight' | 'baseline' | 'descender' | { customId: string; axis: 'horizontal' | 'vertical' },
    initValue: number,
    e: React.PointerEvent<SVGElement>
  ) => {
    const pt = getOutlineSvgPoint(e as unknown as React.PointerEvent<SVGSVGElement>);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    outlineSvgRef.current?.setPointerCapture(e.pointerId);
    didMutateDuringDragRef.current = false;
    activeNodeDragRef.current = {
      kind: 'guideLine',
      guideTarget,
      startX: pt.x,
      startY: pt.y,
      initValue,
    };
  };

  // Neighbor glyphs layout around the active glyph in 'metrics' mode
  const neighborPreview = useMemo(() => {
    const byChar = new Map<string, ExtractedGlyph>();
    for (const g of allGlyphs) {
      if (g.enabled && g.char && !byChar.has(g.char)) {
        byChar.set(g.char, g);
      }
    }

    const enabledList = allGlyphs.filter((g) => g.enabled && g.id !== glyph.id);
    const defaultBefore = enabledList.find((g) => g.char === 'מ' || g.char === 'ה') ?? enabledList[0] ?? glyph;
    const defaultAfter =
      enabledList.find((g) => g.char === 'ר' || g.char === 'א' || g.char === 'י') ??
      enabledList[1] ??
      enabledList[0] ??
      glyph;

    let beforeGlyph = defaultBefore;
    let afterGlyph = defaultAfter;

    const customChars = Array.from(contextSampleText.trim());
    if (customChars.length >= 2) {
      beforeGlyph = byChar.get(customChars[0]) ?? defaultBefore;
      afterGlyph = byChar.get(customChars[customChars.length - 1]) ?? defaultAfter;
    }

    // Visually left/right of [0 .. advanceWidth]
    // In RTL: logical before (previous letter) stands to the RIGHT (+advanceWidth), logical after sits to the LEFT (-leftGlyph.advanceWidth)
    const visualLeftGlyph = direction === 'rtl' ? afterGlyph : beforeGlyph;
    const visualRightGlyph = direction === 'rtl' ? beforeGlyph : afterGlyph;

    return {
      visualLeftGlyph,
      visualRightGlyph,
      leftOffsetX: -(visualLeftGlyph?.advanceWidth ?? 0),
      rightOffsetX: glyph.advanceWidth,
    };
  }, [allGlyphs, glyph, direction, contextSampleText]);

  const metricsLeftBound = Math.min(
    -260,
    Math.floor(glyph.leftSideBearing) - 120,
    glyphFontBounds.valid ? Math.floor(glyphFontBounds.minX) - 100 : -260,
    neighborPreview.leftOffsetX - 60,
    ...guides.customGuides.filter((g) => g.axis === 'vertical').map((g) => g.value - 80)
  );
  const metricsRightBound = Math.max(
    glyph.advanceWidth + 260,
    glyphFontBounds.valid ? Math.ceil(glyphFontBounds.maxX) + 100 : glyph.advanceWidth + 260,
    neighborPreview.rightOffsetX + (neighborPreview.visualRightGlyph?.advanceWidth ?? 0) + 60,
    ...guides.customGuides.filter((g) => g.axis === 'vertical').map((g) => g.value + 80)
  );
  const metricsTopBound = Math.min(
    -980,
    ...allHorizontalGuideFontYs.map((y) => Math.floor(-y) - 110),
    glyphFontBounds.valid ? Math.floor(-glyphFontBounds.maxY) - 100 : -980
  );
  const metricsBottomBound = Math.max(
    340,
    ...allHorizontalGuideFontYs.map((y) => Math.ceil(-y) + 110),
    glyphFontBounds.valid ? Math.ceil(-glyphFontBounds.minY) + 100 : 340
  );
  const metricsViewMinX = metricsLeftBound;
  const metricsViewWidth = Math.max(1000, metricsRightBound - metricsLeftBound);
  const metricsViewMinY = metricsTopBound;
  const metricsViewHeight = Math.max(1320, metricsBottomBound - metricsTopBound);

  const getMetricsSvgPoint = (e: React.PointerEvent<SVGSVGElement>) =>
    getSvgPointFromRef(
      metricsSvgRef.current,
      e,
      metricsViewMinX,
      metricsViewMinY,
      metricsViewWidth,
      metricsViewHeight
    );

  const startMetricsBodyDrag = (e: React.PointerEvent<SVGElement>) => {
    const pt = getMetricsSvgPoint(e as unknown as React.PointerEvent<SVGSVGElement>);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    metricsSvgRef.current?.setPointerCapture(e.pointerId);
    activeMetricsDragRef.current = {
      kind: 'glyphBody',
      startSvgX: pt.x,
      startSvgY: pt.y,
      initLsb: Math.round(glyph.leftSideBearing),
      initRsb: effectiveRightSideBearing,
      initVerticalOffset: Math.round(glyph.verticalOffset),
    };
  };

  const startMetricsWallDrag = (kind: 'leftWall' | 'rightWall', e: React.PointerEvent<SVGElement>) => {
    const pt = getMetricsSvgPoint(e as unknown as React.PointerEvent<SVGSVGElement>);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    metricsSvgRef.current?.setPointerCapture(e.pointerId);
    if (kind === 'leftWall') {
      activeMetricsDragRef.current = {
        kind: 'leftWall',
        startSvgX: pt.x,
        initLsb: Math.round(glyph.leftSideBearing),
      };
    } else {
      activeMetricsDragRef.current = {
        kind: 'rightWall',
        startSvgX: pt.x,
        initRsb: effectiveRightSideBearing,
      };
    }
  };

  const startMetricsGuideDrag = (
    guideTarget: 'ascender' | 'capHeight' | 'baseline' | 'descender' | { customId: string; axis: 'horizontal' | 'vertical' },
    initValue: number,
    e: React.PointerEvent<SVGElement>
  ) => {
    const pt = getMetricsSvgPoint(e as unknown as React.PointerEvent<SVGSVGElement>);
    if (!pt) return;
    e.preventDefault();
    e.stopPropagation();
    metricsSvgRef.current?.setPointerCapture(e.pointerId);
    activeMetricsDragRef.current = {
      kind: 'guideLine',
      guideTarget,
      startSvgX: pt.x,
      startSvgY: pt.y,
      initValue,
    };
  };

  const handleMetricsPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = getMetricsSvgPoint(e);
    if (!pt) return;

    if (showGuides) {
      const hHit = Math.max(22, metricsViewHeight * 0.02);
      const coreGuides: Array<{
        key: 'ascender' | 'capHeight' | 'baseline' | 'descender';
        y: number;
      }> = [
        { key: 'baseline', y: guides.baseline },
        { key: 'capHeight', y: guides.capHeight },
        { key: 'ascender', y: guides.ascender },
        { key: 'descender', y: guides.descender },
      ];
      for (const cg of guides.customGuides) {
        if (cg.axis === 'horizontal' && Math.abs(pt.y - -cg.value) <= hHit) {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          activeMetricsDragRef.current = {
            kind: 'guideLine',
            guideTarget: { customId: cg.id, axis: 'horizontal' },
            startSvgX: pt.x,
            startSvgY: pt.y,
            initValue: cg.value,
          };
          return;
        }
        if (cg.axis === 'vertical' && Math.abs(pt.x - cg.value) <= hHit) {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          activeMetricsDragRef.current = {
            kind: 'guideLine',
            guideTarget: { customId: cg.id, axis: 'vertical' },
            startSvgX: pt.x,
            startSvgY: pt.y,
            initValue: cg.value,
          };
          return;
        }
      }
      for (const item of coreGuides) {
        if (Math.abs(pt.y - -item.y) <= hHit) {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          activeMetricsDragRef.current = {
            kind: 'guideLine',
            guideTarget: item.key,
            startSvgX: pt.x,
            startSvgY: pt.y,
            initValue: item.y,
          };
          return;
        }
      }
    }

    const wallThreshold = Math.max(22, metricsViewWidth * 0.022);
    if (Math.abs(pt.x - 0) <= wallThreshold) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      activeMetricsDragRef.current = {
        kind: 'leftWall',
        startSvgX: pt.x,
        initLsb: Math.round(glyph.leftSideBearing),
      };
      return;
    }

    if (Math.abs(pt.x - glyph.advanceWidth) <= wallThreshold) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      activeMetricsDragRef.current = {
        kind: 'rightWall',
        startSvgX: pt.x,
        initRsb: effectiveRightSideBearing,
      };
      return;
    }

    const bodyMinX = Math.min(0, glyphFontBounds.valid ? glyphFontBounds.minX - 40 : 0);
    const bodyMaxX = Math.max(
      glyph.advanceWidth,
      glyphFontBounds.valid ? glyphFontBounds.maxX + 40 : glyph.advanceWidth
    );
    if (pt.x >= bodyMinX && pt.x <= bodyMaxX) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      activeMetricsDragRef.current = {
        kind: 'glyphBody',
        startSvgX: pt.x,
        startSvgY: pt.y,
        initLsb: Math.round(glyph.leftSideBearing),
        initRsb: effectiveRightSideBearing,
        initVerticalOffset: Math.round(glyph.verticalOffset),
      };
    }
  };

  const handleMetricsPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = activeMetricsDragRef.current;
    if (!drag) return;
    const pt = getMetricsSvgPoint(e);
    if (!pt) return;

    if (drag.kind === 'leftWall') {
      const dx = pt.x - drag.startSvgX;
      // Moving left wall left (negative dx) widens leftSideBearing
      const nextLsb = Math.max(-500, Math.min(800, Math.round(drag.initLsb - dx)));
      onUpdateGlyph(glyph.id, {
        leftSideBearing: nextLsb,
        rightSideBearing: effectiveRightSideBearing,
      });
      return;
    }

    if (drag.kind === 'rightWall') {
      const dx = pt.x - drag.startSvgX;
      // Moving right wall right (positive dx) widens rightSideBearing
      const nextRsb = Math.max(-500, Math.min(800, Math.round(drag.initRsb + dx)));
      onUpdateGlyph(glyph.id, {
        leftSideBearing: glyph.leftSideBearing,
        rightSideBearing: nextRsb,
      });
      return;
    }

    if (drag.kind === 'guideLine') {
      if (typeof drag.guideTarget !== 'string' && drag.guideTarget.axis === 'vertical') {
        const dx = pt.x - drag.startSvgX;
        setGuideValue(drag.guideTarget, drag.initValue + dx);
      } else {
        const dy = pt.y - drag.startSvgY;
        setGuideValue(drag.guideTarget, drag.initValue - dy);
      }
      return;
    }

    if (drag.kind === 'glyphBody') {
      const dx = Math.round(pt.x - drag.startSvgX);
      const dy = Math.round(pt.y - drag.startSvgY);
      // SVG Y is negated vs Y-up font coordinates -> dragging up (negative dy) increases verticalOffset
      let nextV = Math.max(-600, Math.min(700, drag.initVerticalOffset - dy));
      // Moving glyph inside its advance box preserves total width while shifting LSB <-> RSB
      const totalBearings = drag.initLsb + drag.initRsb;
      const minLsb = Math.max(-500, totalBearings - 800);
      const maxLsb = Math.min(800, totalBearings + 500);
      let nextLsb = Math.max(minLsb, Math.min(maxLsb, Math.round(drag.initLsb + dx)));

      // Magnetic snap to visible guide lines when moving glyph body
      if (snapToGuides && showGuides && glyphFontBounds.valid) {
        const snapTol = 12;
        const curV = Math.round(glyph.verticalOffset);
        const curBottom = glyphFontBounds.minY - curV + nextV;
        const curTop = glyphFontBounds.maxY - curV + nextV;
        for (const hy of allHorizontalGuideFontYs) {
          if (Math.abs(curBottom - hy) <= snapTol) {
            nextV = Math.max(-600, Math.min(700, Math.round(nextV + (hy - curBottom))));
            break;
          }
          if (Math.abs(curTop - hy) <= snapTol) {
            nextV = Math.max(-600, Math.min(700, Math.round(nextV + (hy - curTop))));
            break;
          }
        }

        const curLsb = Math.round(glyph.leftSideBearing);
        const glyphWidth = glyphFontBounds.maxX - glyphFontBounds.minX;
        const targetLeft = nextLsb;
        const targetRight = nextLsb + glyphWidth;
        const vSnapTargets = [
          0,
          glyph.advanceWidth,
          ...guides.customGuides.filter((g) => g.axis === 'vertical').map((g) => g.value),
        ];
        for (const vx of vSnapTargets) {
          if (Math.abs(targetLeft - vx) <= snapTol && Math.abs(vx - curLsb) > 0) {
            nextLsb = Math.max(minLsb, Math.min(maxLsb, Math.round(vx)));
            break;
          }
          if (Math.abs(targetRight - vx) <= snapTol) {
            nextLsb = Math.max(minLsb, Math.min(maxLsb, Math.round(vx - glyphWidth)));
            break;
          }
        }
      }

      const nextRsb = totalBearings - nextLsb;
      onUpdateGlyph(glyph.id, {
        leftSideBearing: nextLsb,
        rightSideBearing: nextRsb,
        verticalOffset: nextV,
      });
    }
  };

  const finishMetricsDrag = () => {
    activeMetricsDragRef.current = null;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-zinc-200 rounded-xl w-full max-w-6xl max-h-[93vh] overflow-hidden flex flex-col shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!hasPrev}
                onClick={onPrev}
                className="p-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 disabled:opacity-35"
                title={tr('אות קודמת', 'Previous glyph')}
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!hasNext}
                onClick={onNext}
                className="p-1.5 rounded-lg border border-zinc-200 hover:bg-zinc-50 disabled:opacity-35"
                title={tr('אות הבאה', 'Next glyph')}
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                {tr(`עורך האות "${glyph.char}"`, `Glyph Editor "${glyph.char}"`)}
              </h2>
              <p className="text-xs text-zinc-500 font-mono tabular-nums">
                {isRasterGlyph
                  ? `${glyph.name} · ${glyph.rasterWidthPx ?? Math.round(glyph.bbox.width)}×${glyph.rasterHeightPx ?? Math.round(glyph.bbox.height)}px · ${tr('תמונה מקורית', 'Original image')}`
                  : `${glyph.name} · ${editableNodes.length} ${tr('נקודות', 'nodes')} · ${glyph.contours.length} ${tr('צורות', 'contours')}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 p-1 bg-zinc-100 rounded-lg">
              {!isRasterGlyph && (
                <button
                  type="button"
                  onClick={() => setCanvasMode('outlines')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    canvasMode === 'outlines' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  {tr('נקודות וקווים', 'Outlines & Nodes')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setCanvasMode('metrics')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  canvasMode === 'metrics' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                }`}
              >
                {tr('מיקום ורווחים בשורה', 'Baseline & Spacing')}
              </button>
              <button
                type="button"
                onClick={() => setCanvasMode('split')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  canvasMode === 'split' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                }`}
              >
                {tr('לפני / אחרי', 'Before / After')}
              </button>
              {!isRasterGlyph && (
                <button
                  type="button"
                  onClick={() => setCanvasMode('overlay')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    canvasMode === 'overlay' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600'
                  }`}
                >
                  {tr('גולמי מול חלק', 'Raw vs Smooth')}
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
              aria-label={tr('סגור', 'Close')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body Split */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-[1fr_380px]">
          {/* Interactive Canvas */}
          <div className="p-5 adobe-pasteboard flex flex-col items-center justify-center relative min-h-[480px] border-b lg:border-b-0 lg:border-e border-[#3f3f3f]">
            {canvasMode === 'outlines' && (
              <div className="w-full max-w-[540px] space-y-2.5">
                {/* Illustrator-Style Outline Tool Switcher */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-zinc-200 rounded-md p-1.5 shadow-2xs">
                  <div className="flex items-center gap-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setOutlineTool('selectGlyph')}
                      title={tr('כלי בחירה והזזת כל האות (V)', 'Selection Tool — move whole glyph (V)')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-[3px] flex items-center gap-1 transition-colors whitespace-nowrap ${
                        outlineTool === 'selectGlyph'
                          ? 'bg-[#1473e6] text-white'
                          : 'text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      <Move className="w-3.5 h-3.5" />
                      <span>{tr('הזז אות (V)', 'Move (V)')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutlineTool('moveNode')}
                      title={tr('בחירה ישירה - הזזת נקודות וידיות בזייה (A)', 'Direct Selection — move nodes & handles (A)')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-[3px] flex items-center gap-1 transition-colors whitespace-nowrap ${
                        outlineTool === 'moveNode'
                          ? 'bg-[#1473e6] text-white'
                          : 'text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      <MousePointer2 className="w-3.5 h-3.5" />
                      <span>{tr('נקודות (A)', 'Nodes (A)')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutlineTool('addAnchor')}
                      title={tr('הוסף נקודת עיגון על קו המתאר (P)', 'Add Anchor Point on contour (P)')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-[3px] flex items-center gap-1 transition-colors whitespace-nowrap ${
                        outlineTool === 'addAnchor'
                          ? 'bg-[#1473e6] text-white'
                          : 'text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>{tr('הוסף (P)', 'Add (P)')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutlineTool('convertAnchor')}
                      title={tr('המר נקודת פינה ↔ עקומה חלקה (Shift+C)', 'Convert Anchor Point — corner ↔ smooth (Shift+C)')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-[3px] flex items-center gap-1 transition-colors whitespace-nowrap ${
                        outlineTool === 'convertAnchor'
                          ? 'bg-[#1473e6] text-white'
                          : 'text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      <CornerDownRight className="w-3.5 h-3.5" />
                      <span>{tr('המר פינה', 'Convert')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutlineTool('deleteAnchor')}
                      title={tr('מחק נקודות עיגון במברשת (Shift+E)', 'Erase Anchor Points brush (Shift+E)')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-[3px] flex items-center gap-1 transition-colors whitespace-nowrap ${
                        outlineTool === 'deleteAnchor'
                          ? 'bg-red-600 text-white'
                          : 'text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      <Eraser className="w-3.5 h-3.5" />
                      <span>{tr('מחק נק׳', 'Erase Pts')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutlineTool('toggle')}
                      title={tr('הסתר/הצג מסלול (K)', 'Hide/show contour (K)')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-[3px] flex items-center gap-1 transition-colors whitespace-nowrap ${
                        outlineTool === 'toggle'
                          ? 'bg-[#1473e6] text-white'
                          : 'text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      <MousePointer className="w-3.5 h-3.5" />
                      <span>{tr('הסתר צורה', 'Toggle')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setOutlineTool('deleteContour')}
                      title={tr('מחק צורה/מסלול', 'Delete contour/path')}
                      className={`px-2 py-1 text-[11px] font-medium rounded-[3px] flex items-center gap-1 transition-colors whitespace-nowrap ${
                        outlineTool === 'deleteContour'
                          ? 'bg-red-600 text-white'
                          : 'text-zinc-700 hover:bg-zinc-100'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{tr('מחק צורה', 'Del Path')}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={contourHistory.length === 0}
                      onClick={handleUndoContours}
                      title={tr('בטל שינוי (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                      className="px-2 py-1 text-[11px] font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-[3px] flex items-center gap-1 disabled:opacity-35"
                    >
                      <Undo2 className="w-3 h-3" />
                      <span>{tr('בטל', 'Undo')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={contourRedoHistory.length === 0}
                      onClick={handleRedoContours}
                      title={tr('בצע מחדש (Ctrl+Shift+Z)', 'Redo (Ctrl+Shift+Z)')}
                      className="px-2 py-1 text-[11px] font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-[3px] flex items-center gap-1 disabled:opacity-35"
                    >
                      <Redo2 className="w-3 h-3" />
                      <span>{tr('חזרה', 'Redo')}</span>
                    </button>
                  </div>
                </div>

                {/* Adobe Transform & Pathfinder Strip (Rotate, Flip, Scale, Simplify) */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 bg-white border border-zinc-200 rounded-md px-2 py-1.5 text-[11px]">
                  <div className="flex items-center gap-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => applyContourTransform({ rotateDeg: -90 })}
                      title={tr('סובב 90° שמאלה', 'Rotate 90° CCW')}
                      className="px-1.5 py-0.5 rounded-[3px] border border-zinc-200 hover:bg-zinc-100 flex items-center gap-0.5"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span className="tabular-nums">90°</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyContourTransform({ rotateDeg: -5 })}
                      title={tr('סובב 5° שמאלה', 'Rotate 5° CCW')}
                      className="px-1.5 py-0.5 rounded-[3px] border border-zinc-200 hover:bg-zinc-100 tabular-nums"
                    >
                      -5°
                    </button>
                    <button
                      type="button"
                      onClick={() => applyContourTransform({ rotateDeg: 5 })}
                      title={tr('סובב 5° ימינה', 'Rotate 5° CW')}
                      className="px-1.5 py-0.5 rounded-[3px] border border-zinc-200 hover:bg-zinc-100 tabular-nums"
                    >
                      +5°
                    </button>
                    <button
                      type="button"
                      onClick={() => applyContourTransform({ rotateDeg: 90 })}
                      title={tr('סובב 90° ימינה', 'Rotate 90° CW')}
                      className="px-1.5 py-0.5 rounded-[3px] border border-zinc-200 hover:bg-zinc-100 flex items-center gap-0.5"
                    >
                      <RotateCw className="w-3 h-3" />
                      <span className="tabular-nums">90°</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => applyContourTransform({ flipH: true })}
                      title={tr('היפוך אופקי (מראה)', 'Flip horizontally')}
                      className="p-1 rounded-[3px] border border-zinc-200 hover:bg-zinc-100"
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => applyContourTransform({ flipV: true })}
                      title={tr('היפוך אנכי', 'Flip vertically')}
                      className="p-1 rounded-[3px] border border-zinc-200 hover:bg-zinc-100"
                    >
                      <FlipVertical2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => applyContourTransform({ scaleX: 0.92, scaleY: 0.92 })}
                      title={tr('הקטן ב-8%', 'Scale down 8%')}
                      className="p-1 rounded-[3px] border border-zinc-200 hover:bg-zinc-100"
                    >
                      <Minimize2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => applyContourTransform({ scaleX: 1.08, scaleY: 1.08 })}
                      title={tr('הגדל ב-8%', 'Scale up 8%')}
                      className="p-1 rounded-[3px] border border-zinc-200 hover:bg-zinc-100"
                    >
                      <Maximize2 className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleSimplifyGlyphContours}
                      title={tr('פשט קווי מתאר והפחת נקודות מיותרות (Path → Simplify)', 'Simplify contours & reduce extra nodes (Path → Simplify)')}
                      className="px-2 py-0.5 rounded-[3px] border border-zinc-200 hover:bg-zinc-100 flex items-center gap-1 font-medium"
                    >
                      <Wand2 className="w-3 h-3 text-[#6cb0ff]" />
                      <span>{tr('פשט נתיב', 'Simplify')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveSmallContours(glyph.id)}
                      title={tr('נקה חלקיקים/נקודות רעש זעירים', 'Remove tiny stray specks')}
                      className="px-2 py-0.5 rounded-[3px] border border-zinc-200 hover:bg-zinc-100"
                    >
                      {tr('נקה לכלוך', 'Clean Specks')}
                    </button>
                  </div>
                </div>

                {/* Zoom, Grid & Handles Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-zinc-200 rounded-md px-2.5 py-1.5 text-xs">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setOutlineZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                      disabled={outlineZoom <= 1}
                      className="p-1 rounded hover:bg-zinc-100 disabled:opacity-35"
                      title={tr('הקטן תצוגה (Ctrl+-)', 'Zoom out (Ctrl+-)')}
                    >
                      <ZoomOut className="w-3.5 h-3.5 text-zinc-700" />
                    </button>
                    <span className="font-mono tabular-nums text-zinc-700 min-w-[44px] text-center">
                      {Math.round(outlineZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setOutlineZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
                      disabled={outlineZoom >= 4}
                      className="p-1 rounded hover:bg-zinc-100 disabled:opacity-35"
                      title={tr('הגדל תצוגה (Ctrl++)', 'Zoom in (Ctrl++)')}
                    >
                      <ZoomIn className="w-3.5 h-3.5 text-zinc-700" />
                    </button>
                    {outlineZoom > 1 && (
                      <button
                        type="button"
                        onClick={() => setOutlineZoom(1)}
                        className="text-[11px] text-[#6cb0ff] hover:underline px-1"
                      >
                        {tr('אפס זום', 'Reset')}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowGrid((v) => !v)}
                      title={tr('הצג/הסתר רשת', 'Show/hide grid')}
                      className={`px-2 py-0.5 rounded-[3px] border text-[11px] font-medium flex items-center gap-1 ${
                        showGrid
                          ? 'border-[#2680eb] bg-blue-50 text-[#1D4ED8]'
                          : 'border-zinc-200 bg-white text-zinc-600'
                      }`}
                    >
                      <Grid3X3 className="w-3 h-3" />
                      <span>{tr('רשת', 'Grid')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSnapToGrid((v) => !v)}
                      title={tr('הצמד נקודות והזזות לרשת', 'Snap nodes to grid')}
                      className={`px-2 py-0.5 rounded-[3px] border text-[11px] font-medium ${
                        snapToGrid
                          ? 'border-[#2680eb] bg-blue-50 text-[#1D4ED8]'
                          : 'border-zinc-200 bg-white text-zinc-600'
                      }`}
                    >
                      {tr('הצמדה', 'Snap')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowGuides((v) => !v)}
                      title={tr('הצג/הסתר קווי עזר', 'Show/hide guide lines')}
                      className={`px-2 py-0.5 rounded-[3px] border text-[11px] font-medium ${
                        showGuides
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                          : 'border-zinc-200 bg-white text-zinc-600'
                      }`}
                    >
                      {tr('קווי עזר', 'Guides')}
                    </button>
                    <button
                      type="button"
                      onClick={() => addCustomGuide('horizontal')}
                      title={tr('הוסף קו עזר אופקי', 'Add horizontal guide')}
                      className="px-1.5 py-0.5 rounded-[3px] border border-cyan-300 bg-cyan-50 text-cyan-800 text-[11px] font-medium hover:bg-cyan-100"
                    >
                      {tr('+ אופקי', '+ H')}
                    </button>
                    <button
                      type="button"
                      onClick={() => addCustomGuide('vertical')}
                      title={tr('הוסף קו עזר אנכי', 'Add vertical guide')}
                      className="px-1.5 py-0.5 rounded-[3px] border border-cyan-300 bg-cyan-50 text-cyan-800 text-[11px] font-medium hover:bg-cyan-100"
                    >
                      {tr('+ אנכי', '+ V')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowHandles((v) => !v)}
                      className={`px-2 py-0.5 rounded-[3px] border text-[11px] font-medium ${
                        showHandles
                          ? 'border-[#2680eb] bg-blue-50 text-[#1D4ED8]'
                          : 'border-zinc-200 bg-white text-zinc-600'
                      }`}
                    >
                      {showHandles ? tr('ידיות: פעיל', 'Handles: On') : tr('הצג ידיות', 'Show Handles')}
                    </button>
                  </div>
                </div>

                {outlineTool === 'deleteAnchor' && (
                  <div className="bg-red-50/80 border border-red-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-red-950">
                    <span>{tr(`לחץ או גרור על נקודות בסיס להסרה (${editableNodes.length} נקודות)`, `Click or drag over anchor points to remove (${editableNodes.length} nodes)`)}</span>
                    <label className="flex items-center gap-2">
                      <span>{tr('רדיוס מחק:', 'Brush radius:')}</span>
                      <input
                        type="range"
                        min={2}
                        max={16}
                        step={1}
                        value={anchorBrushPct}
                        onChange={(e) => setAnchorBrushPct(Number(e.target.value))}
                        className="w-20 accent-red-600"
                      />
                      <span className="font-mono tabular-nums">{anchorBrushPct}%</span>
                    </label>
                  </div>
                )}

                <div
                  className={`aspect-square adobe-artboard border border-[#525252] rounded-[4px] p-5 relative flex items-center justify-center shadow-xs select-none overflow-hidden ${
                    showGrid ? 'vector-grid-bg' : 'bg-white'
                  }`}
                >
                  <svg
                    ref={outlineSvgRef}
                    viewBox={`${zoomViewMinX} ${zoomViewMinY} ${zoomViewWidth} ${zoomViewHeight}`}
                    onPointerDown={handleOutlinePointerDown}
                    onPointerMove={handleOutlinePointerMove}
                    onPointerUp={finishOutlinePointerDrag}
                    onPointerCancel={finishOutlinePointerDrag}
                    onPointerLeave={() => {
                      setCursorSvgPos(null);
                      setHoveredAnchorKey(null);
                      setHoveredHandleKey(null);
                    }}
                    onClick={(e) => {
                      if (!splitGuideActive) return;
                      const pt = getOutlineSvgPoint(e);
                      if (!pt) return;
                      const ratio =
                        manualSplitAxis === 'horizontal'
                          ? (pt.y - 4) / Math.max(1, glyph.bbox.height)
                          : (pt.x - 4) / Math.max(1, glyph.bbox.width);
                      setManualSplitRatio(Math.max(0.08, Math.min(0.92, ratio)));
                    }}
                    className={`w-full h-full overflow-visible touch-none ${
                      splitGuideActive ||
                      outlineTool === 'deleteAnchor' ||
                      outlineTool === 'addAnchor' ||
                      outlineTool === 'convertAnchor'
                        ? 'cursor-crosshair'
                        : outlineTool === 'selectGlyph'
                          ? 'cursor-move'
                          : ''
                    }`}
                  >
                    {/* All Draggable Typographic & Custom Guide Lines in Outlines Mode */}
                    {showGuides && (
                      <>
                        {guides.baseline !== 0 && (
                          <line
                            x1={-padW * 0.4}
                            y1={outlineTrueZeroY}
                            x2={padW * 1.4}
                            y2={outlineTrueZeroY}
                            stroke="#16A34A"
                            strokeWidth={nodeStroke * 0.65}
                            strokeDasharray="2.5 2.5"
                            opacity={0.4}
                            pointerEvents="none"
                          />
                        )}
                        {(
                          [
                            { key: 'ascender' as const, y: guides.ascender, color: '#60A5FA', dash: '3 2.5' },
                            { key: 'capHeight' as const, y: guides.capHeight, color: '#2563EB', dash: '4 2' },
                            { key: 'baseline' as const, y: guides.baseline, color: guides.baseline !== 0 ? '#059669' : '#16A34A', dash: guides.baseline !== 0 ? '4 2' : undefined },
                            { key: 'descender' as const, y: guides.descender, color: '#EF4444', dash: '3 2.5' },
                          ]
                        ).map((gl) => {
                          const oy = fontYToOutlineY(gl.y);
                          return (
                            <g
                              key={`outline-guide-${gl.key}`}
                              className="cursor-ns-resize"
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) => startOutlineGuideDrag(gl.key, gl.y, e)}
                            >
                              <line
                                x1={-padW * 0.4}
                                y1={oy}
                                x2={padW * 1.4}
                                y2={oy}
                                stroke="transparent"
                                strokeWidth={Math.max(4, nodeRadius * 3.2)}
                              />
                              <line
                                x1={-padW * 0.4}
                                y1={oy}
                                x2={padW * 1.4}
                                y2={oy}
                                stroke={gl.color}
                                strokeWidth={gl.key === 'baseline' ? nodeStroke * 1.2 : nodeStroke * 0.9}
                                strokeDasharray={gl.dash}
                                opacity={0.85}
                              />
                            </g>
                          );
                        })}
                        {guides.customGuides.map((cg) => {
                          if (cg.axis === 'horizontal') {
                            const oy = fontYToOutlineY(cg.value);
                            return (
                              <g
                                key={`outline-cg-${cg.id}`}
                                className="cursor-ns-resize"
                                onClick={(e) => e.stopPropagation()}
                                onPointerDown={(e) =>
                                  startOutlineGuideDrag({ customId: cg.id, axis: 'horizontal' }, cg.value, e)
                                }
                              >
                                <line
                                  x1={-padW * 0.4}
                                  y1={oy}
                                  x2={padW * 1.4}
                                  y2={oy}
                                  stroke="transparent"
                                  strokeWidth={Math.max(4, nodeRadius * 3.2)}
                                />
                                <line
                                  x1={-padW * 0.4}
                                  y1={oy}
                                  x2={padW * 1.4}
                                  y2={oy}
                                  stroke="#0891B2"
                                  strokeWidth={nodeStroke * 1.0}
                                  strokeDasharray="3 2"
                                  opacity={0.9}
                                />
                              </g>
                            );
                          }
                          const ox = fontXToOutlineX(cg.value);
                          return (
                            <g
                              key={`outline-cg-${cg.id}`}
                              className="cursor-ew-resize"
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) =>
                                startOutlineGuideDrag({ customId: cg.id, axis: 'vertical' }, cg.value, e)
                              }
                            >
                              <line
                                x1={ox}
                                y1={-padH * 0.4}
                                x2={ox}
                                y2={padH * 1.4}
                                stroke="transparent"
                                strokeWidth={Math.max(4, nodeRadius * 3.2)}
                              />
                              <line
                                x1={ox}
                                y1={-padH * 0.4}
                                x2={ox}
                                y2={padH * 1.4}
                                stroke="#0891B2"
                                strokeWidth={nodeStroke * 1.0}
                                strokeDasharray="3 2"
                                opacity={0.9}
                              />
                            </g>
                          );
                        })}
                      </>
                    )}

                    {/* Clickable individual contours */}
                    {glyph.contours.map((contour: GlyphContour) => {
                      const isHovered = hoveredContourId === contour.id;
                      const isDeleteMode = outlineTool === 'deleteContour';
                      const contourClickable =
                        outlineTool === 'toggle' || outlineTool === 'deleteContour';
                      return (
                        <path
                          key={contour.id}
                          d={contour.d}
                          onClick={(e) => {
                            if (!contourClickable) return;
                            e.stopPropagation();
                            if (isDeleteMode) {
                              pushContourUndoAndApply(
                                glyph.contours.filter((c) => c.id !== contour.id)
                              );
                            } else {
                              onToggleContour(glyph.id, contour.id);
                            }
                          }}
                          onMouseEnter={() => contourClickable && setHoveredContourId(contour.id)}
                          onMouseLeave={() => contourClickable && setHoveredContourId(null)}
                          fill={
                            !contour.enabled
                              ? 'rgba(220, 38, 38, 0.08)'
                              : isHovered && isDeleteMode
                              ? 'rgba(220, 38, 38, 0.28)'
                              : isHovered && contourClickable
                              ? 'rgba(37, 99, 235, 0.22)'
                              : 'rgba(9, 9, 11, 0.07)'
                          }
                          stroke={
                            !contour.enabled || (isHovered && isDeleteMode)
                              ? '#DC2626'
                              : isHovered && contourClickable
                              ? '#1D4ED8'
                              : '#2563EB'
                          }
                          strokeWidth={
                            isHovered && contourClickable ? nodeStroke * 1.9 : nodeStroke * 1.25
                          }
                          strokeDasharray={!contour.enabled ? '3 2' : undefined}
                          className={contourClickable ? 'cursor-pointer transition-colors' : ''}
                        />
                      );
                    })}

                    {/* Interactive Horizontal or Vertical Split Cut Line */}
                    {splitGuideActive && manualSplitAxis === 'vertical' && (
                      <line
                        x1={4 + glyph.bbox.width * manualSplitRatio}
                        y1={-2}
                        x2={4 + glyph.bbox.width * manualSplitRatio}
                        y2={padH + 2}
                        stroke="#DC2626"
                        strokeWidth={nodeStroke * 2.1}
                        strokeDasharray="4 2.5"
                        pointerEvents="none"
                      />
                    )}
                    {splitGuideActive && manualSplitAxis === 'horizontal' && (
                      <line
                        x1={-2}
                        y1={4 + glyph.bbox.height * manualSplitRatio}
                        x2={padW + 2}
                        y2={4 + glyph.bbox.height * manualSplitRatio}
                        stroke="#DC2626"
                        strokeWidth={nodeStroke * 2.1}
                        strokeDasharray="4 2.5"
                        pointerEvents="none"
                      />
                    )}

                    {/* Illustrator Bezier Control Handles & Anchor Points */}
                    {showHandles &&
                      editableNodes.map((node) => {
                        const anchorKey = `${node.contourId}:${node.anchorIndex}`;
                        const isSelected =
                          selectedAnchor?.contourId === node.contourId &&
                          selectedAnchor?.anchorIndex === node.anchorIndex;
                        const isInteractive = outlineTool === 'moveNode';
                        const inKey = `${anchorKey}:in`;
                        const outKey = `${anchorKey}:out`;
                        const showNodeHandles =
                          outlineTool === 'moveNode' ||
                          outlineTool === 'convertAnchor' ||
                          isSelected ||
                          outlineZoom >= 1.5;

                        if (!showNodeHandles) return null;

                        return (
                          <g key={`handles-${anchorKey}`}>
                            {node.inHandle && (
                              <g>
                                <line
                                  x1={node.x}
                                  y1={node.y}
                                  x2={node.inHandle.x}
                                  y2={node.inHandle.y}
                                  stroke={isSelected ? '#2563EB' : '#60A5FA'}
                                  strokeWidth={
                                    isSelected ? nodeStroke * 0.9 : nodeStroke * 0.65
                                  }
                                  opacity={isSelected ? 0.95 : 0.65}
                                  pointerEvents="none"
                                />
                                <circle
                                  cx={node.inHandle.x}
                                  cy={node.inHandle.y}
                                  r={
                                    hoveredHandleKey === inKey || isSelected
                                      ? nodeRadius * 0.95
                                      : nodeRadius * 0.72
                                  }
                                  fill={hoveredHandleKey === inKey ? '#2563EB' : '#FFFFFF'}
                                  stroke="#2563EB"
                                  strokeWidth={nodeStroke * 0.8}
                                  className={isInteractive ? 'cursor-grab' : ''}
                                  onMouseEnter={() => isInteractive && setHoveredHandleKey(inKey)}
                                  onMouseLeave={() => setHoveredHandleKey(null)}
                                />
                              </g>
                            )}
                            {node.outHandle && (
                              <g>
                                <line
                                  x1={node.x}
                                  y1={node.y}
                                  x2={node.outHandle.x}
                                  y2={node.outHandle.y}
                                  stroke={isSelected ? '#2563EB' : '#60A5FA'}
                                  strokeWidth={
                                    isSelected ? nodeStroke * 0.9 : nodeStroke * 0.65
                                  }
                                  opacity={isSelected ? 0.95 : 0.65}
                                  pointerEvents="none"
                                />
                                <circle
                                  cx={node.outHandle.x}
                                  cy={node.outHandle.y}
                                  r={
                                    hoveredHandleKey === outKey || isSelected
                                      ? nodeRadius * 0.95
                                      : nodeRadius * 0.72
                                  }
                                  fill={hoveredHandleKey === outKey ? '#2563EB' : '#FFFFFF'}
                                  stroke="#2563EB"
                                  strokeWidth={nodeStroke * 0.8}
                                  className={isInteractive ? 'cursor-grab' : ''}
                                  onMouseEnter={() => isInteractive && setHoveredHandleKey(outKey)}
                                  onMouseLeave={() => setHoveredHandleKey(null)}
                                />
                              </g>
                            )}
                          </g>
                        );
                      })}

                    {editableNodes.map((node) => {
                      const key = `${node.contourId}:${node.anchorIndex}`;
                      const isHot = hoveredAnchorKey === key;
                      const isSelected =
                        selectedAnchor?.contourId === node.contourId &&
                        selectedAnchor?.anchorIndex === node.anchorIndex;

                      if (outlineTool === 'deleteAnchor') {
                        return (
                          <circle
                            key={key}
                            cx={node.x}
                            cy={node.y}
                            r={isHot ? nodeRadius * 1.5 : nodeRadius * 1.1}
                            fill={isHot ? '#DC2626' : '#FFFFFF'}
                            stroke="#DC2626"
                            strokeWidth={nodeStroke * 0.9}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredAnchorKey(key)}
                            onMouseLeave={() => setHoveredAnchorKey(null)}
                          />
                        );
                      }

                      const half = isSelected
                        ? nodeRadius * 1.25
                        : isHot
                        ? nodeRadius * 1.1
                        : nodeRadius * 0.85;
                      return (
                        <rect
                          key={key}
                          x={node.x - half}
                          y={node.y - half}
                          width={half * 2}
                          height={half * 2}
                          rx={
                            node.inSegmentType === 'C' || node.outSegmentType === 'C'
                              ? half * 0.45
                              : 0
                          }
                          fill={isSelected ? '#2563EB' : isHot ? '#DBEAFE' : '#FFFFFF'}
                          stroke={isSelected ? '#1E3A8A' : '#09090B'}
                          strokeWidth={isSelected ? nodeStroke * 1.15 : nodeStroke * 0.8}
                          className={outlineTool === 'moveNode' ? 'cursor-move' : ''}
                          onMouseEnter={() =>
                            outlineTool === 'moveNode' && setHoveredAnchorKey(key)
                          }
                          onMouseLeave={() => setHoveredAnchorKey(null)}
                        />
                      );
                    })}

                    {/* Anchor Eraser Brush Ring Preview */}
                    {outlineTool === 'deleteAnchor' && cursorSvgPos && (
                      <circle
                        cx={cursorSvgPos.x}
                        cy={cursorSvgPos.y}
                        r={anchorBrushSvg}
                        fill="rgba(220, 38, 38, 0.1)"
                        stroke="#DC2626"
                        strokeWidth={nodeStroke * 0.9}
                        strokeDasharray="2.5 2"
                        pointerEvents="none"
                      />
                    )}
                  </svg>

                  <div className="pointer-events-none absolute bottom-2 left-3 right-3 text-[11px] text-zinc-600 bg-white/90 px-2.5 py-1 rounded border border-zinc-200/80">
                    {splitGuideActive
                      ? manualSplitAxis === 'horizontal'
                        ? tr('לחץ על האות במיקום הגובה שבו תרצה לפצל למעלה ולמטה', 'Click the glyph at the height where you want to split top and bottom')
                        : tr('לחץ על האות במקום שבו תרצה להפריד בין ימין לשמאל', 'Click the glyph where you want to split left and right')
                      : outlineTool === 'moveNode'
                      ? tr('גרור נקודה או ידית עקומה · מקשי חצים להזזה מדויקת · Ctrl+Z לביטול', 'Drag a node or Bezier handle · Arrow keys to nudge · Ctrl+Z to undo')
                      : outlineTool === 'addAnchor'
                      ? tr('לחץ על הקו הכחול כדי להוסיף נקודה חדשה', 'Click on the blue contour to add a new anchor point')
                      : outlineTool === 'deleteContour'
                      ? tr('לחץ על צורה כדי למחוק אותה', 'Click a contour to delete it')
                      : outlineTool === 'deleteAnchor'
                      ? tr('לחץ או גרור על נקודות מיותרות כדי למחוק אותן', 'Click or drag over extra points to remove them')
                      : tr('לחץ על צורה כדי להסתיר או להחזיר אותה', 'Click a contour to hide or restore it')}
                  </div>
                </div>

                {/* Selected Anchor Inspector Bar */}
                {outlineTool === 'moveNode' && selectedNodeObj && (
                  <div className="bg-white border border-blue-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-2xs">
                    <div className="flex items-center gap-2 font-mono tabular-nums text-zinc-800">
                      <span className="font-sans font-semibold text-[#1D4ED8]">
                        {tr(`נקודה #${selectedNodeObj.anchorIndex + 1}`, `Node #${selectedNodeObj.anchorIndex + 1}`)}
                      </span>
                      <span>
                        X:{selectedNodeObj.x.toFixed(1)} Y:{selectedNodeObj.y.toFixed(1)}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => nudgeSelectedAnchor(-0.75, 0)}
                        className="p-1 rounded border border-zinc-200 hover:bg-zinc-100"
                        title={tr('הזז שמאלה', 'Nudge left')}
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeSelectedAnchor(0, -0.75)}
                        className="p-1 rounded border border-zinc-200 hover:bg-zinc-100"
                        title={tr('הזז למעלה', 'Nudge up')}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeSelectedAnchor(0, 0.75)}
                        className="p-1 rounded border border-zinc-200 hover:bg-zinc-100"
                        title={tr('הזז למטה', 'Nudge down')}
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => nudgeSelectedAnchor(0.75, 0)}
                        className="p-1 rounded border border-zinc-200 hover:bg-zinc-100"
                        title={tr('הזז ימינה', 'Nudge right')}
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const next = toggleAnchorCurveTypeInContours(
                            glyph.contours,
                            selectedNodeObj.contourId,
                            selectedNodeObj.anchorIndex
                          );
                          pushContourUndoAndApply(next);
                        }}
                        className="px-2 py-1 text-[11px] font-medium border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 rounded flex items-center gap-1"
                        title={tr('הפוך פינה חדה לקימור בזייה או להיפך', 'Toggle corner vs Bezier curve')}
                      >
                        <Spline className="w-3 h-3 text-[#2563EB]" />
                        <span>
                          {selectedNodeObj.inSegmentType === 'C' ||
                          selectedNodeObj.outSegmentType === 'C'
                            ? tr('המר לפינה חדה', 'Convert to corner')
                            : tr('המר לעקומת בזייה', 'Convert to curve')}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = deleteAnchorPointFromContours(
                            glyph.contours,
                            selectedNodeObj.contourId,
                            selectedNodeObj.anchorIndex
                          );
                          pushContourUndoAndApply(next);
                          setSelectedAnchor(null);
                        }}
                        className="px-2 py-1 text-[11px] font-medium border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 rounded flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{tr('מחק נקודה', 'Delete Node')}</span>
                      </button>
                    </div>
                  </div>
                )}

                {splitGuideActive && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 font-medium">
                      <span>{tr('כיוון וכוונון קו הפיצול האדום', 'Red split line direction & position')}</span>
                      <div className="flex items-center gap-1 p-0.5 bg-white border border-amber-200 rounded-md">
                        <button
                          type="button"
                          onClick={() => {
                            setManualSplitAxis('vertical');
                            setManualSplitRatio(recommendedSplitRatio);
                          }}
                          className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                            manualSplitAxis === 'vertical'
                              ? 'bg-amber-600 text-white'
                              : 'text-amber-900 hover:bg-amber-50'
                          }`}
                        >
                          {tr('ימין ↔ שמאל (|)', 'Left ↔ Right (|)')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setManualSplitAxis('horizontal');
                            setManualSplitRatio(recommendedHorizontalSplitRatio);
                          }}
                          className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                            manualSplitAxis === 'horizontal'
                              ? 'bg-amber-600 text-white'
                              : 'text-amber-900 hover:bg-amber-50'
                          }`}
                        >
                          {tr('למעלה ↕ למטה (—)', 'Top ↕ Bottom (—)')}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0.08}
                        max={0.92}
                        step={0.01}
                        value={manualSplitRatio}
                        onChange={(e) => setManualSplitRatio(Number(e.target.value))}
                        className="flex-1 accent-amber-600"
                      />
                      <span className="font-mono tabular-nums text-xs text-amber-950 w-10 text-start">
                        {Math.round(manualSplitRatio * 100)}%
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      <button
                        type="button"
                        disabled={glyph.bbox.height < 8}
                        onClick={() => onSplitGlyph(glyph.id, undefined, 'horizontal', 'top')}
                        className="py-1 px-2 text-[11px] font-medium bg-white hover:bg-amber-100 border border-amber-200 text-amber-950 rounded flex items-center justify-center gap-1 disabled:opacity-40"
                      >
                        <ArrowUp className="w-3 h-3" />
                        <span>{tr('למעלה', 'Top')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={glyph.bbox.height < 8}
                        onClick={() => onSplitGlyph(glyph.id, undefined, 'horizontal', 'bottom')}
                        className="py-1 px-2 text-[11px] font-medium bg-white hover:bg-amber-100 border border-amber-200 text-amber-950 rounded flex items-center justify-center gap-1 disabled:opacity-40"
                      >
                        <ArrowDown className="w-3 h-3" />
                        <span>{tr('למטה', 'Bottom')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={glyph.bbox.width < 8}
                        onClick={() => onSplitGlyph(glyph.id, undefined, 'vertical', 'right')}
                        className="py-1 px-2 text-[11px] font-medium bg-white hover:bg-amber-100 border border-amber-200 text-amber-950 rounded flex items-center justify-center gap-1 disabled:opacity-40"
                      >
                        <ArrowRight className="w-3 h-3" />
                        <span>{tr('ימין', 'Right')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={glyph.bbox.width < 8}
                        onClick={() => onSplitGlyph(glyph.id, undefined, 'vertical', 'left')}
                        className="py-1 px-2 text-[11px] font-medium bg-white hover:bg-amber-100 border border-amber-200 text-amber-950 rounded flex items-center justify-center gap-1 disabled:opacity-40"
                      >
                        <ArrowLeft className="w-3 h-3" />
                        <span>{tr('שמאל', 'Left')}</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSplitGlyph(glyph.id, manualSplitRatio, manualSplitAxis)}
                        className="flex-1 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-md"
                      >
                        {tr('בצע פיצול לשתי אותיות בקו המסומן', 'Split glyph along the marked line')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutlineTool('moveNode')}
                        className="px-3 py-1.5 text-xs border border-amber-300 text-amber-900 rounded-md hover:bg-amber-100/70"
                      >
                        {tr('ביטול', 'Cancel')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {canvasMode === 'metrics' && (
              <div className="w-full max-w-[540px] space-y-2.5">
                {/* Neighbor Context Selector */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-zinc-200 rounded-lg px-3 py-2 text-xs">
                  <span className="font-medium text-zinc-700">{tr('בדיקה בין אותיות סמוכות:', 'Neighbor context test:')}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={contextSampleText}
                      onChange={(e) => setContextSampleText(e.target.value)}
                      placeholder={tr(`דוגמה: מה (לפני ואחרי ${glyph.char})`, `e.g. AB (around ${glyph.char})`)}
                      maxLength={8}
                      className="px-2 py-1 text-xs border border-zinc-200 rounded w-44 focus:outline-none focus:border-[#2563EB]"
                    />
                    {onAutoOptimizeGlyphSpacing && (
                      <button
                        type="button"
                        onClick={() => onAutoOptimizeGlyphSpacing(glyph.id)}
                        className="px-2.5 py-1 text-[11px] font-medium bg-blue-50 hover:bg-blue-100 text-[#1D4ED8] border border-blue-200 rounded flex items-center gap-1 whitespace-nowrap"
                      >
                        <MoveHorizontal className="w-3 h-3" />
                        <span>{tr('אזן מרווחים אופטית', 'Auto Optical Space')}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Unified Movable Guides Toolbar */}
                <div className="bg-zinc-50 border border-zinc-200 rounded-lg px-2.5 py-2 space-y-2 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-zinc-800">
                        {tr('קווי עזר (גרור כל קו על המסך):', 'Guides (drag any line):')}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowGuides((v) => !v)}
                        className={`px-1.5 py-0.5 rounded border font-medium ${
                          showGuides
                            ? 'border-emerald-400 bg-emerald-50 text-emerald-800'
                            : 'border-zinc-300 bg-white text-zinc-600'
                        }`}
                      >
                        {showGuides ? tr('מוצג', 'Shown') : tr('מוסתר', 'Hidden')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSnapToGuides((v) => !v)}
                        className={`px-1.5 py-0.5 rounded border font-medium ${
                          snapToGuides
                            ? 'border-blue-400 bg-blue-50 text-blue-800'
                            : 'border-zinc-300 bg-white text-zinc-600'
                        }`}
                      >
                        {tr('הצמדה לקווים', 'Snap')}
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => addCustomGuide('horizontal')}
                        className="px-1.5 py-0.5 rounded border border-cyan-300 bg-cyan-50 hover:bg-cyan-100 text-cyan-800 font-medium whitespace-nowrap"
                      >
                        {tr('+ קו אופקי', '+ H Guide')}
                      </button>
                      <button
                        type="button"
                        onClick={() => addCustomGuide('vertical')}
                        className="px-1.5 py-0.5 rounded border border-cyan-300 bg-cyan-50 hover:bg-cyan-100 text-cyan-800 font-medium whitespace-nowrap"
                      >
                        {tr('+ קו אנכי', '+ V Guide')}
                      </button>
                      {guidesModified && (
                        <button
                          type="button"
                          onClick={resetAllGuides}
                          className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 font-medium flex items-center gap-0.5 whitespace-nowrap"
                          title={tr('אפס את כל קווי העזר לברירת המחדל', 'Reset all guides to defaults')}
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{tr('אפס', 'Reset')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Numeric Quick Controls for all 4 core horizontal guides */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {(
                      [
                        { key: 'ascender' as const, label: tr('עליון (Asc)', 'Ascender'), ring: 'border-sky-300 bg-sky-50/70 text-sky-900', alignEdge: 'top' as const },
                        { key: 'capHeight' as const, label: tr('גג (Cap)', 'Cap-Height'), ring: 'border-blue-300 bg-blue-50/70 text-blue-900', alignEdge: 'top' as const },
                        { key: 'baseline' as const, label: tr('בסיס (Base)', 'Baseline'), ring: 'border-emerald-300 bg-emerald-50/70 text-emerald-900', alignEdge: 'bottom' as const },
                        { key: 'descender' as const, label: tr('תחתית (Desc)', 'Descender'), ring: 'border-red-300 bg-red-50/70 text-red-900', alignEdge: 'bottom' as const },
                      ]
                    ).map((gItem) => (
                      <div key={gItem.key} className={`flex items-center justify-between gap-1 px-1.5 py-1 rounded border ${gItem.ring}`}>
                        <button
                          type="button"
                          onClick={() => alignGlyphToGuide(gItem.alignEdge, guides[gItem.key])}
                          title={tr(`יישר את האות לקו ${gItem.label}`, `Align glyph to ${gItem.label}`)}
                          className="font-semibold hover:underline truncate"
                        >
                          {gItem.label}
                        </button>
                        <input
                          type="number"
                          min={-500}
                          max={1150}
                          step={5}
                          value={guides[gItem.key]}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) setGuideValue(gItem.key, n);
                          }}
                          dir="ltr"
                          className="w-12 px-1 py-0.5 rounded border border-white/80 bg-white text-center font-mono tabular-nums text-[10px] text-zinc-900 focus:outline-none focus:border-zinc-500"
                          aria-label={gItem.label}
                        />
                      </div>
                    ))}
                  </div>

                  {/* Quick action when baseline guide is shifted */}
                  {guides.baseline !== 0 && onShiftAllGlyphsBaseline && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-emerald-800">
                        {tr(
                          `קו הבסיס הוזז ל־${guides.baseline > 0 ? `+${guides.baseline}` : guides.baseline} UPM`,
                          `Baseline shifted to ${guides.baseline > 0 ? `+${guides.baseline}` : guides.baseline} UPM`
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => onShiftAllGlyphsBaseline(-guides.baseline)}
                        className="px-2 py-0.5 text-[11px] font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded whitespace-nowrap"
                      >
                        {tr('קבע קו בסיס זה כ-0 לכל הפונט', 'Set this baseline as 0 for all')}
                      </button>
                    </div>
                  )}
                </div>

                <div className="aspect-[5/4] bg-white border border-zinc-200 rounded-xl p-3 relative shadow-xs select-none">
                  <svg
                    ref={metricsSvgRef}
                    viewBox={`${metricsViewMinX} ${metricsViewMinY} ${metricsViewWidth} ${metricsViewHeight}`}
                    onPointerDown={handleMetricsPointerDown}
                    onPointerMove={handleMetricsPointerMove}
                    onPointerUp={finishMetricsDrag}
                    onPointerCancel={finishMetricsDrag}
                    className="w-full h-full touch-none"
                  >
                    {/* Active Advance Box Highlight */}
                    <rect
                      x={0}
                      y={metricsViewMinY + 40}
                      width={glyph.advanceWidth}
                      height={metricsViewHeight - 90}
                      fill="rgba(37, 99, 235, 0.035)"
                      pointerEvents="none"
                    />

                    {showGuides && (
                      <>
                        {/* True Baseline 0 reference when shifted */}
                        {guides.baseline !== 0 && (
                          <>
                            <line
                              x1={metricsViewMinX}
                              y1={0}
                              x2={metricsViewMinX + metricsViewWidth}
                              y2={0}
                              stroke="#16A34A"
                              strokeWidth={3}
                              strokeDasharray="10 8"
                              opacity={0.38}
                              pointerEvents="none"
                            />
                            <text
                              x={metricsViewMinX + 14}
                              y={32}
                              fontSize="22"
                              fill="#15803D"
                              opacity={0.6}
                              pointerEvents="none"
                            >
                              {tr('0 (מקורי)', '0 (true)')}
                            </text>
                          </>
                        )}

                        {/* Draggable Ascender Guide */}
                        <g
                          className="cursor-ns-resize"
                          onPointerDown={(e) => startMetricsGuideDrag('ascender', guides.ascender, e)}
                        >
                          <line
                            x1={metricsViewMinX}
                            y1={-guides.ascender}
                            x2={metricsViewMinX + metricsViewWidth}
                            y2={-guides.ascender}
                            stroke="transparent"
                            strokeWidth={42}
                          />
                          <line
                            x1={metricsViewMinX}
                            y1={-guides.ascender}
                            x2={metricsViewMinX + metricsViewWidth}
                            y2={-guides.ascender}
                            stroke="#60A5FA"
                            strokeWidth={4.5}
                            strokeDasharray="12 8"
                          />
                          <rect
                            x={metricsViewMinX + 10}
                            y={-guides.ascender - 24}
                            width={255}
                            height={38}
                            rx={7}
                            fill="#3B82F6"
                          />
                          <text
                            x={metricsViewMinX + 22}
                            y={-guides.ascender + 3}
                            fontSize="22"
                            fontWeight="bold"
                            fill="#FFFFFF"
                          >
                            {tr(`Ascender (${guides.ascender}) ⇅`, `Ascender (${guides.ascender}) ⇅`)}
                          </text>
                        </g>

                        {/* Draggable Cap-Height Guide */}
                        <g
                          className="cursor-ns-resize"
                          onPointerDown={(e) => startMetricsGuideDrag('capHeight', guides.capHeight, e)}
                        >
                          <line
                            x1={metricsViewMinX}
                            y1={-guides.capHeight}
                            x2={metricsViewMinX + metricsViewWidth}
                            y2={-guides.capHeight}
                            stroke="transparent"
                            strokeWidth={42}
                          />
                          <line
                            x1={metricsViewMinX}
                            y1={-guides.capHeight}
                            x2={metricsViewMinX + metricsViewWidth}
                            y2={-guides.capHeight}
                            stroke="#2563EB"
                            strokeWidth={4.5}
                            strokeDasharray="14 6"
                            opacity={0.85}
                          />
                          <rect
                            x={metricsViewMinX + 10}
                            y={-guides.capHeight - 24}
                            width={265}
                            height={38}
                            rx={7}
                            fill="#1D4ED8"
                          />
                          <text
                            x={metricsViewMinX + 22}
                            y={-guides.capHeight + 3}
                            fontSize="22"
                            fontWeight="bold"
                            fill="#FFFFFF"
                          >
                            {tr(`גג השורה (${guides.capHeight}) ⇅`, `Cap-Height (${guides.capHeight}) ⇅`)}
                          </text>
                        </g>

                        {/* Draggable Baseline Guide */}
                        <g
                          className="cursor-ns-resize"
                          onPointerDown={(e) => startMetricsGuideDrag('baseline', guides.baseline, e)}
                        >
                          <line
                            x1={metricsViewMinX}
                            y1={-guides.baseline}
                            x2={metricsViewMinX + metricsViewWidth}
                            y2={-guides.baseline}
                            stroke="transparent"
                            strokeWidth={44}
                          />
                          <line
                            x1={metricsViewMinX}
                            y1={-guides.baseline}
                            x2={metricsViewMinX + metricsViewWidth}
                            y2={-guides.baseline}
                            stroke={guides.baseline !== 0 ? '#059669' : '#16A34A'}
                            strokeWidth={guides.baseline !== 0 ? 6.5 : 5.5}
                            strokeDasharray={guides.baseline !== 0 ? '18 10' : undefined}
                          />
                          <rect
                            x={metricsViewMinX + 10}
                            y={-guides.baseline - 24}
                            width={260}
                            height={40}
                            rx={7}
                            fill={guides.baseline !== 0 ? '#059669' : '#16A34A'}
                          />
                          <text
                            x={metricsViewMinX + 22}
                            y={-guides.baseline + 4}
                            fontSize="22"
                            fontWeight="bold"
                            fill="#FFFFFF"
                          >
                            {tr(`קו בסיס (${guides.baseline > 0 ? `+${guides.baseline}` : guides.baseline}) ⇅`, `Baseline (${guides.baseline > 0 ? `+${guides.baseline}` : guides.baseline}) ⇅`)}
                          </text>
                        </g>

                        {/* Draggable Descender Guide */}
                        <g
                          className="cursor-ns-resize"
                          onPointerDown={(e) => startMetricsGuideDrag('descender', guides.descender, e)}
                        >
                          <line
                            x1={metricsViewMinX}
                            y1={-guides.descender}
                            x2={metricsViewMinX + metricsViewWidth}
                            y2={-guides.descender}
                            stroke="transparent"
                            strokeWidth={42}
                          />
                          <line
                            x1={metricsViewMinX}
                            y1={-guides.descender}
                            x2={metricsViewMinX + metricsViewWidth}
                            y2={-guides.descender}
                            stroke="#EF4444"
                            strokeWidth={4.5}
                            strokeDasharray="12 8"
                          />
                          <rect
                            x={metricsViewMinX + 10}
                            y={-guides.descender - 24}
                            width={265}
                            height={38}
                            rx={7}
                            fill="#DC2626"
                          />
                          <text
                            x={metricsViewMinX + 22}
                            y={-guides.descender + 3}
                            fontSize="22"
                            fontWeight="bold"
                            fill="#FFFFFF"
                          >
                            {tr(`Descender (${guides.descender}) ⇅`, `Descender (${guides.descender}) ⇅`)}
                          </text>
                        </g>

                        {/* Draggable Custom Illustrator Guides */}
                        {guides.customGuides.map((cg) => {
                          if (cg.axis === 'horizontal') {
                            return (
                              <g
                                key={`metrics-cg-${cg.id}`}
                                className="cursor-ns-resize"
                                onPointerDown={(e) =>
                                  startMetricsGuideDrag({ customId: cg.id, axis: 'horizontal' }, cg.value, e)
                                }
                              >
                                <line
                                  x1={metricsViewMinX}
                                  y1={-cg.value}
                                  x2={metricsViewMinX + metricsViewWidth}
                                  y2={-cg.value}
                                  stroke="transparent"
                                  strokeWidth={38}
                                />
                                <line
                                  x1={metricsViewMinX}
                                  y1={-cg.value}
                                  x2={metricsViewMinX + metricsViewWidth}
                                  y2={-cg.value}
                                  stroke="#0891B2"
                                  strokeWidth={4}
                                  strokeDasharray="10 6"
                                />
                                <g
                                  className="cursor-pointer"
                                  onPointerDown={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    removeCustomGuide(cg.id);
                                  }}
                                >
                                  <rect
                                    x={metricsViewMinX + metricsViewWidth - 180}
                                    y={-cg.value - 22}
                                    width={166}
                                    height={36}
                                    rx={7}
                                    fill="#0891B2"
                                  />
                                  <text
                                    x={metricsViewMinX + metricsViewWidth - 97}
                                    y={-cg.value + 3}
                                    textAnchor="middle"
                                    fontSize="20"
                                    fontWeight="bold"
                                    fill="#FFFFFF"
                                  >
                                    {`Y: ${Math.round(cg.value)}  ×`}
                                  </text>
                                </g>
                              </g>
                            );
                          }
                          return (
                            <g
                              key={`metrics-cg-${cg.id}`}
                              className="cursor-ew-resize"
                              onPointerDown={(e) =>
                                startMetricsGuideDrag({ customId: cg.id, axis: 'vertical' }, cg.value, e)
                              }
                            >
                              <line
                                x1={cg.value}
                                y1={metricsViewMinY + 30}
                                x2={cg.value}
                                y2={metricsViewMinY + metricsViewHeight - 30}
                                stroke="transparent"
                                strokeWidth={38}
                              />
                              <line
                                x1={cg.value}
                                y1={metricsViewMinY + 30}
                                x2={cg.value}
                                y2={metricsViewMinY + metricsViewHeight - 30}
                                stroke="#0891B2"
                                strokeWidth={4}
                                strokeDasharray="10 6"
                              />
                              <g
                                className="cursor-pointer"
                                onPointerDown={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  removeCustomGuide(cg.id);
                                }}
                              >
                                <rect
                                  x={cg.value - 66}
                                  y={metricsViewMinY + metricsViewHeight - 66}
                                  width={132}
                                  height={36}
                                  rx={7}
                                  fill="#0891B2"
                                />
                                <text
                                  x={cg.value}
                                  y={metricsViewMinY + metricsViewHeight - 40}
                                  textAnchor="middle"
                                  fontSize="20"
                                  fontWeight="bold"
                                  fill="#FFFFFF"
                                >
                                  {`X: ${Math.round(cg.value)} ×`}
                                </text>
                              </g>
                            </g>
                          );
                        })}
                      </>
                    )}

                    {/* Visual Left Neighbor Ghost Glyph */}
                    {neighborPreview.visualLeftGlyph && (() => {
                      const nb = neighborPreview.visualLeftGlyph;
                      const nbRaster =
                        (nb.glyphMode === 'raster' || (!nb.fontPathD && Boolean(nb.rasterDataUrl))) &&
                        Boolean(nb.rasterDataUrl && nb.rasterFrame);
                      return nbRaster && nb.rasterDataUrl && nb.rasterFrame ? (
                        <g
                          transform={`translate(${neighborPreview.leftOffsetX}, 0)`}
                          opacity={0.34}
                          pointerEvents="none"
                        >
                          <image
                            href={nb.rasterDataUrl}
                            x={nb.rasterFrame.minX}
                            y={-nb.rasterFrame.maxY}
                            width={Math.max(10, nb.rasterFrame.maxX - nb.rasterFrame.minX)}
                            height={Math.max(10, nb.rasterFrame.maxY - nb.rasterFrame.minY)}
                            preserveAspectRatio="none"
                          />
                        </g>
                      ) : (
                        <g
                          transform={`translate(${neighborPreview.leftOffsetX}, 0) scale(1, -1)`}
                          opacity={0.34}
                          pointerEvents="none"
                        >
                          <path d={nb.fontPathD} fill="#52525B" fillRule="evenodd" />
                        </g>
                      );
                    })()}

                    {/* Visual Right Neighbor Ghost Glyph */}
                    {neighborPreview.visualRightGlyph && (() => {
                      const nb = neighborPreview.visualRightGlyph;
                      const nbRaster =
                        (nb.glyphMode === 'raster' || (!nb.fontPathD && Boolean(nb.rasterDataUrl))) &&
                        Boolean(nb.rasterDataUrl && nb.rasterFrame);
                      return nbRaster && nb.rasterDataUrl && nb.rasterFrame ? (
                        <g
                          transform={`translate(${neighborPreview.rightOffsetX}, 0)`}
                          opacity={0.34}
                          pointerEvents="none"
                        >
                          <image
                            href={nb.rasterDataUrl}
                            x={nb.rasterFrame.minX}
                            y={-nb.rasterFrame.maxY}
                            width={Math.max(10, nb.rasterFrame.maxX - nb.rasterFrame.minX)}
                            height={Math.max(10, nb.rasterFrame.maxY - nb.rasterFrame.minY)}
                            preserveAspectRatio="none"
                          />
                        </g>
                      ) : (
                        <g
                          transform={`translate(${neighborPreview.rightOffsetX}, 0) scale(1, -1)`}
                          opacity={0.34}
                          pointerEvents="none"
                        >
                          <path d={nb.fontPathD} fill="#52525B" fillRule="evenodd" />
                        </g>
                      );
                    })()}

                    {/* Active Glyph (Draggable body: direct hit target so crossing x=0/advanceWidth never blocks moving) */}
                    {isRasterGlyph && glyph.rasterDataUrl && glyph.rasterFrame ? (
                      <g className="cursor-move" onPointerDown={startMetricsBodyDrag}>
                        <image
                          href={glyph.rasterDataUrl}
                          x={glyph.rasterFrame.minX}
                          y={-glyph.rasterFrame.maxY}
                          width={Math.max(10, glyph.rasterFrame.maxX - glyph.rasterFrame.minX)}
                          height={Math.max(10, glyph.rasterFrame.maxY - glyph.rasterFrame.minY)}
                          preserveAspectRatio="none"
                        />
                        <rect
                          x={glyph.rasterFrame.minX}
                          y={-glyph.rasterFrame.maxY}
                          width={Math.max(10, glyph.rasterFrame.maxX - glyph.rasterFrame.minX)}
                          height={Math.max(10, glyph.rasterFrame.maxY - glyph.rasterFrame.minY)}
                          fill="transparent"
                          stroke="#2563EB"
                          strokeWidth={3.5}
                          strokeDasharray="10 6"
                        />
                      </g>
                    ) : (
                      <g
                        transform="scale(1, -1)"
                        className="cursor-move"
                        onPointerDown={startMetricsBodyDrag}
                      >
                        <path
                          d={glyph.fontPathD}
                          fill="rgba(9, 9, 11, 0.9)"
                          stroke="#2563EB"
                          strokeWidth={5}
                          fillRule="evenodd"
                        />
                      </g>
                    )}

                    {/* Left Margin Boundary Wall (Draggable LSB) */}
                    <g
                      className="cursor-ew-resize"
                      onPointerDown={(e) => startMetricsWallDrag('leftWall', e)}
                    >
                      <rect
                        x={-20}
                        y={metricsViewMinY + 40}
                        width={40}
                        height={metricsViewHeight - 90}
                        fill="transparent"
                      />
                      <line
                        x1={0}
                        y1={metricsViewMinY + 40}
                        x2={0}
                        y2={metricsViewMinY + metricsViewHeight - 50}
                        stroke="#2563EB"
                        strokeWidth={5}
                      />
                      <rect x={-16} y={-440} width={32} height={90} rx={8} fill="#2563EB" />
                      <text
                        x={0}
                        y={metricsViewMinY + 30}
                        textAnchor="middle"
                        fontSize="26"
                        fontWeight="bold"
                        fill="#1D4ED8"
                      >
                        {tr('שמאל:', 'LSB:')} {Math.round(glyph.leftSideBearing)}
                      </text>
                    </g>

                    {/* Right Margin Boundary Wall (Draggable RSB / AdvanceWidth) */}
                    <g
                      className="cursor-ew-resize"
                      onPointerDown={(e) => startMetricsWallDrag('rightWall', e)}
                    >
                      <rect
                        x={glyph.advanceWidth - 20}
                        y={metricsViewMinY + 40}
                        width={40}
                        height={metricsViewHeight - 90}
                        fill="transparent"
                      />
                      <line
                        x1={glyph.advanceWidth}
                        y1={metricsViewMinY + 40}
                        x2={glyph.advanceWidth}
                        y2={metricsViewMinY + metricsViewHeight - 50}
                        stroke="#2563EB"
                        strokeWidth={5}
                      />
                      <rect
                        x={glyph.advanceWidth - 16}
                        y={-440}
                        width={32}
                        height={90}
                        rx={8}
                        fill="#2563EB"
                      />
                      <text
                        x={glyph.advanceWidth}
                        y={metricsViewMinY + 30}
                        textAnchor="middle"
                        fontSize="26"
                        fontWeight="bold"
                        fill="#1D4ED8"
                      >
                        {tr('ימין:', 'RSB:')} {effectiveRightSideBearing}
                      </text>
                    </g>
                  </svg>
                </div>

                <p className="text-xs text-zinc-600 text-center">
                  {tr(
                    'גרור כל קו עזר (עליון, גג, בסיס, תחתית או קווים שהוספת), את גוף האות, או את הקווים הכחולים בצדדים לרווחים.',
                    'Drag any guide line (Ascender, Cap-Height, Baseline, Descender, or custom guides), the glyph body, or the blue side walls.'
                  )}
                </p>
              </div>
            )}

            {canvasMode === 'split' && (
              <div className="w-full max-w-[440px] space-y-4">
                <div className="aspect-square bg-white border border-zinc-200 rounded-xl relative overflow-hidden select-none shadow-xs">
                  <div className="absolute inset-0 p-6 flex items-center justify-center vector-grid-bg">
                    {isRasterGlyph && glyph.rasterDataUrl ? (
                      <img
                        src={glyph.rasterDataUrl}
                        alt={tr('תמונת אות חתוכה', 'Cropped glyph image')}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <svg viewBox={`0 0 ${padW} ${padH}`} className="w-full h-full">
                        <path d={glyph.smoothSvgPath} fill="#09090B" fillRule="evenodd" />
                      </svg>
                    )}
                  </div>

                  <div
                    className="absolute inset-0 p-6 flex items-center justify-center raster-checker-bg"
                    style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                  >
                    <img
                      src={glyph.rawPreviewDataUrl || glyph.previewDataUrl}
                      alt={tr('מקור לפני ניקוי', 'Source before cleanup')}
                      className="w-full h-full object-contain"
                    />
                  </div>

                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-[#2563EB] pointer-events-none"
                    style={{ left: `${splitPercent}%` }}
                  />

                  <span className="absolute top-2.5 left-2.5 text-[11px] font-medium bg-white/90 px-2 py-0.5 rounded border border-zinc-200 text-zinc-700">
                    {tr('מקור מטושטש', 'Raw Source')}
                  </span>
                  <span className="absolute top-2.5 right-2.5 text-[11px] font-medium bg-white/90 px-2 py-0.5 rounded border border-zinc-200 text-[#1D4ED8]">
                    {isRasterGlyph ? tr('תמונה מקורית', 'Original Image') : tr('וקטור מוחלק', 'Smooth Vector')}
                  </span>
                </div>

                <label className="block space-y-1">
                  <div className="flex justify-between text-xs text-zinc-600">
                    <span>{tr('גרור להשוואה בין המקור המטושטש לווקטור הנקי', 'Drag to compare the raw source against the clean vector')}</span>
                    <span className="font-mono tabular-nums">{splitPercent}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={splitPercent}
                    onChange={(e) => setSplitPercent(Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                </label>
              </div>
            )}

            {canvasMode === 'overlay' && (
              <div className="w-full max-w-[440px] aspect-square bg-white border border-zinc-200 rounded-xl p-6 relative flex items-center justify-center shadow-xs">
                <svg viewBox={`0 0 ${padW} ${padH}`} className="w-full h-full">
                  <path
                    d={glyph.rawSvgPath}
                    fill="none"
                    stroke="#DC2626"
                    strokeWidth={nodeStroke * 1.1}
                    strokeDasharray="2.5 2"
                    opacity={0.75}
                  />
                  <path
                    d={glyph.smoothSvgPath}
                    fill="rgba(37, 99, 235, 0.14)"
                    stroke="#2563EB"
                    strokeWidth={nodeStroke * 1.5}
                    fillRule="evenodd"
                  />
                </svg>
                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between text-[11px] text-zinc-600">
                  <span>{tr('אדום מקווקו = קו גולמי רועד · כחול = קו מוחלק ללא גבשושים', 'Red dashed = raw contour · Blue = smoothed contour')}</span>
                </div>
              </div>
            )}
          </div>

          {/* Per-Glyph Improvement, Metrics, Sidebearings & Smoothing Controls */}
          <div className="p-5 space-y-4 bg-white">
            {glyph.hasSelfIntersection && (
              <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  {tr(
                    `זוהתה הצטלבות עצמית בקונטור (${glyph.selfIntersectionCount || 1}). הפעל החלקה או הזז נקודה חופפת.`,
                    `Contour self-intersection detected (${glyph.selfIntersectionCount || 1}). Apply smoothing or move overlapping node.`
                  )}
                </span>
              </div>
            )}

            {/* Character & Box Split / Merge */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-xs text-zinc-600 block">{tr('תו משויך', 'Assigned char')}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      maxLength={2}
                      value={glyph.char}
                      onChange={(e) => {
                        const val = e.target.value;
                        const cp = val.codePointAt(0) ?? glyph.unicode;
                        onUpdateGlyph(glyph.id, {
                          char: val,
                          unicode: cp,
                          name: `uni${cp.toString(16).toUpperCase().padStart(4, '0')}`,
                        });
                      }}
                      className="flex-1 min-w-0 px-3 py-1.5 text-base font-bold border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCharPicker(true)}
                      className="px-2 py-2 text-xs font-medium border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 rounded-lg text-zinc-800 flex items-center gap-1 shrink-0"
                      title={tr('בחר מתוך טבלת אותיות, ניקוד וטעמי המקרא', 'Pick from letters, Niqqud & Ta\'amim table')}
                    >
                      <Grid className="w-3.5 h-3.5 text-amber-600" />
                      <span>{tr('טבלה', 'Table')}</span>
                    </button>
                  </div>
                </div>
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-600">{tr('כלול בפונט', 'Include in font')}</span>
                  <button
                    type="button"
                    onClick={() => onUpdateGlyph(glyph.id, { enabled: !glyph.enabled })}
                    className={`w-full py-2 px-3 text-xs font-medium rounded-lg border transition-colors ${
                      glyph.enabled
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-600'
                    }`}
                  >
                    {glyph.enabled ? tr('פעיל בפונט', 'Enabled') : tr('מוחרג מייצוא', 'Excluded')}
                  </button>
                </label>
              </div>

              {!isRasterGlyph && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={applyExtraPolish}
                    className="px-3 py-2 text-xs font-medium bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{tr('החלק ומרק אות זו', 'Polish & Smooth')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveSmallContours(glyph.id)}
                    className="px-3 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-zinc-500" />
                    <span>{tr('נקה כתמים זעירים', 'Clean Specks')}</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!canSplitGlyph}
                  onClick={() => {
                    if (isRasterGlyph) {
                      onSplitGlyph(glyph.id, recommendedSplitRatio, 'vertical');
                    } else if (splitGuideActive) {
                      onSplitGlyph(glyph.id, manualSplitRatio, manualSplitAxis);
                    } else {
                      setCanvasMode('outlines');
                      setOutlineTool('split');
                    }
                  }}
                  className={`px-2.5 py-2 text-xs font-medium border rounded-lg transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap ${
                    splitGuideActive && !isRasterGlyph
                      ? 'border-amber-500 bg-amber-500 text-white'
                      : 'border-amber-300 bg-amber-50/70 hover:bg-amber-100/70 text-amber-900'
                  }`}
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>{splitGuideActive && !isRasterGlyph ? tr('חתוך בקו האדום', 'Cut at red line') : tr('פצל עם קו ידני', 'Manual split line')}</span>
                </button>
                <button
                  type="button"
                  disabled={!canMergeNext}
                  onClick={() => onMergeWithNext(glyph.id)}
                  className="px-2.5 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-800 rounded-lg transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                >
                  <Merge className="w-3.5 h-3.5 text-zinc-500" />
                  <span>{tr('אחד עם האות הבאה', 'Merge with next')}</span>
                </button>
              </div>

              {canSplitGlyph && (
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    disabled={glyph.bbox.height < 8}
                    onClick={() => onSplitGlyph(glyph.id, undefined, 'horizontal', 'top')}
                    className="py-1.5 px-1.5 text-[11px] font-medium border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-amber-950 rounded-lg flex items-center justify-center gap-1 disabled:opacity-40"
                    title={tr('פיצול מהיר מהחלק העליון', 'Quick split from top')}
                  >
                    <ArrowUp className="w-3 h-3" />
                    <span>{tr('למעלה', 'Top')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={glyph.bbox.height < 8}
                    onClick={() => onSplitGlyph(glyph.id, undefined, 'horizontal', 'bottom')}
                    className="py-1.5 px-1.5 text-[11px] font-medium border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-amber-950 rounded-lg flex items-center justify-center gap-1 disabled:opacity-40"
                    title={tr('פיצול מהיר מהחלק התחתון', 'Quick split from bottom')}
                  >
                    <ArrowDown className="w-3 h-3" />
                    <span>{tr('למטה', 'Bottom')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={glyph.bbox.width < 8}
                    onClick={() => onSplitGlyph(glyph.id, undefined, 'vertical', 'right')}
                    className="py-1.5 px-1.5 text-[11px] font-medium border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-amber-950 rounded-lg flex items-center justify-center gap-1 disabled:opacity-40"
                    title={tr('פיצול מהיר מהצד הימני', 'Quick split from right')}
                  >
                    <ArrowRight className="w-3 h-3" />
                    <span>{tr('ימין', 'Right')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={glyph.bbox.width < 8}
                    onClick={() => onSplitGlyph(glyph.id, undefined, 'vertical', 'left')}
                    className="py-1.5 px-1.5 text-[11px] font-medium border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 text-amber-950 rounded-lg flex items-center justify-center gap-1 disabled:opacity-40"
                    title={tr('פיצול מהיר מהצד השמאלי', 'Quick split from left')}
                  >
                    <ArrowLeft className="w-3 h-3" />
                    <span>{tr('שמאל', 'Left')}</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => onDeleteGlyph(glyph.id)}
                className="w-full py-1.5 px-3 text-xs font-medium border border-red-200 bg-red-50/60 hover:bg-red-100/70 text-red-700 rounded-lg transition-colors flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tr('מחק גליף מהפונט לצמיתות', 'Permanently delete glyph')}</span>
              </button>
            </div>

            <hr className="border-zinc-200" />

            {/* Vertical Alignment & Horizontal Spacing Controls */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5">
                  <AlignVerticalJustifyCenter className="w-3.5 h-3.5 text-zinc-500" />
                  <span>{tr('מיקום מדויק, גובה ורווחי צד', 'Position, height & bearings')}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateGlyph(glyph.id, { verticalOffset: 0 });
                    setCanvasMode('metrics');
                  }}
                  className="text-[11px] text-[#2563EB] hover:underline"
                >
                  {tr('אפס גובה', 'Reset Y')}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateGlyph(glyph.id, {
                      verticalOffset: computeBaselinePresetOffset('top'),
                    });
                    setCanvasMode('metrics');
                  }}
                  className="px-2 py-1.5 text-[11px] font-medium border border-zinc-200 hover:border-[#2563EB] hover:bg-blue-50/40 rounded-lg text-zinc-800 text-center"
                >
                  {tr('תלוי מלמעלה (י׳)', 'Top hanging (י)')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateGlyph(glyph.id, {
                      verticalOffset: computeBaselinePresetOffset('baseline'),
                    });
                    setCanvasMode('metrics');
                  }}
                  className="px-2 py-1.5 text-[11px] font-medium border border-zinc-200 hover:border-[#2563EB] hover:bg-blue-50/40 rounded-lg text-zinc-800 text-center"
                >
                  {tr('יושב על השורה', 'On baseline')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateGlyph(glyph.id, {
                      verticalOffset: computeBaselinePresetOffset('descender'),
                    });
                    setCanvasMode('metrics');
                  }}
                  className="px-2 py-1.5 text-[11px] font-medium border border-zinc-200 hover:border-[#2563EB] hover:bg-blue-50/40 rounded-lg text-zinc-800 text-center"
                >
                  {tr('יורד למטה (ק׳ / ך׳)', 'Descender (ק / ך)')}
                </button>
              </div>

              {/* Full 4-Way Directional Position Pad */}
              <div className="border border-zinc-200 rounded-lg p-2.5 bg-zinc-50/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-800">
                    {tr('הזזה חופשית (למעלה / למטה / ימין / שמאל)', '4-way nudge (Up / Down / Left / Right)')}
                  </span>
                  <div className="flex items-center gap-0.5 bg-zinc-200/70 p-0.5 rounded-md">
                    {[1, 10, 30].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setMetricsNudgeStep(s)}
                        className={`px-1.5 py-0.5 text-[10px] font-mono rounded transition-colors ${
                          metricsNudgeStep === s
                            ? 'bg-white text-zinc-900 shadow-2xs font-semibold'
                            : 'text-zinc-600 hover:text-zinc-900'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 max-w-[180px] mx-auto" dir="ltr">
                  <div />
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateGlyph(glyph.id, {
                        verticalOffset: Math.min(700, Math.round(glyph.verticalOffset) + metricsNudgeStep),
                      });
                      setCanvasMode('metrics');
                    }}
                    title={tr('הזז למעלה', 'Nudge up')}
                    className="py-1.5 rounded border border-zinc-300 bg-white hover:bg-blue-50 hover:border-[#2563EB] text-zinc-800 flex items-center justify-center transition-colors"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <div />

                  <button
                    type="button"
                    onClick={() => {
                      const lsbVal = Math.round(glyph.leftSideBearing);
                      const nextLsb = Math.max(-500, lsbVal - metricsNudgeStep);
                      const dx = nextLsb - lsbVal;
                      onUpdateGlyph(glyph.id, {
                        leftSideBearing: nextLsb,
                        rightSideBearing: Math.min(800, effectiveRightSideBearing - dx),
                      });
                      setCanvasMode('metrics');
                    }}
                    title={tr('הזז שמאלה', 'Nudge left')}
                    className="py-1.5 rounded border border-zinc-300 bg-white hover:bg-blue-50 hover:border-[#2563EB] text-zinc-800 flex items-center justify-center transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateGlyph(glyph.id, { verticalOffset: 0 });
                      setCanvasMode('metrics');
                    }}
                    title={tr('אפס גובה בשורה', 'Reset height to baseline')}
                    className="py-1.5 rounded border border-zinc-200 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 flex items-center justify-center transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const lsbVal = Math.round(glyph.leftSideBearing);
                      const nextLsb = Math.min(800, lsbVal + metricsNudgeStep);
                      const dx = nextLsb - lsbVal;
                      onUpdateGlyph(glyph.id, {
                        leftSideBearing: nextLsb,
                        rightSideBearing: Math.max(-500, effectiveRightSideBearing - dx),
                      });
                      setCanvasMode('metrics');
                    }}
                    title={tr('הזז ימינה', 'Nudge right')}
                    className="py-1.5 rounded border border-zinc-300 bg-white hover:bg-blue-50 hover:border-[#2563EB] text-zinc-800 flex items-center justify-center transition-colors"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>

                  <div />
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateGlyph(glyph.id, {
                        verticalOffset: Math.max(-600, Math.round(glyph.verticalOffset) - metricsNudgeStep),
                      });
                      setCanvasMode('metrics');
                    }}
                    title={tr('הזז למטה', 'Nudge down')}
                    className="py-1.5 rounded border border-zinc-300 bg-white hover:bg-blue-50 hover:border-[#2563EB] text-zinc-800 flex items-center justify-center transition-colors"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <div />
                </div>
              </div>

              {/* Independent Right & Left Sidebearings */}
              <div className="space-y-2 border border-zinc-200 rounded-lg p-2.5 bg-zinc-50/70">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs gap-1">
                    <span className="font-medium text-zinc-800">{tr('רווח מימין לאות (RSB)', 'Right side bearing (RSB)')}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateGlyph(glyph.id, {
                            rightSideBearing: Math.max(-500, effectiveRightSideBearing - 5),
                          });
                          setCanvasMode('metrics');
                        }}
                        className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={-500}
                        max={800}
                        step={5}
                        value={effectiveRightSideBearing}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (!Number.isFinite(n)) return;
                          onUpdateGlyph(glyph.id, {
                            rightSideBearing: Math.max(-500, Math.min(800, Math.round(n))),
                          });
                          setCanvasMode('metrics');
                        }}
                        dir="ltr"
                        className="w-14 px-1 py-0.5 rounded border border-zinc-200 bg-white text-center font-mono tabular-nums text-xs text-zinc-900 focus:outline-none focus:border-[#2563EB]"
                        aria-label={tr('רווח מימין לאות', 'Right side bearing')}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateGlyph(glyph.id, {
                            rightSideBearing: Math.min(800, effectiveRightSideBearing + 5),
                          });
                          setCanvasMode('metrics');
                        }}
                        className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={-500}
                    max={800}
                    step={2}
                    value={Math.max(-500, Math.min(800, effectiveRightSideBearing))}
                    onChange={(e) => {
                      onUpdateGlyph(glyph.id, { rightSideBearing: Number(e.target.value) });
                      setCanvasMode('metrics');
                    }}
                    className="w-full accent-[#2563EB]"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs gap-1">
                    <span className="font-medium text-zinc-800">{tr('רווח משמאל לאות (LSB)', 'Left side bearing (LSB)')}</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateGlyph(glyph.id, {
                            leftSideBearing: Math.max(-500, Math.round(glyph.leftSideBearing) - 5),
                          });
                          setCanvasMode('metrics');
                        }}
                        className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={-500}
                        max={800}
                        step={5}
                        value={Math.round(glyph.leftSideBearing)}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (!Number.isFinite(n)) return;
                          onUpdateGlyph(glyph.id, {
                            leftSideBearing: Math.max(-500, Math.min(800, Math.round(n))),
                          });
                          setCanvasMode('metrics');
                        }}
                        dir="ltr"
                        className="w-14 px-1 py-0.5 rounded border border-zinc-200 bg-white text-center font-mono tabular-nums text-xs text-zinc-900 focus:outline-none focus:border-[#2563EB]"
                        aria-label={tr('רווח משמאל לאות', 'Left side bearing')}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateGlyph(glyph.id, {
                            leftSideBearing: Math.min(800, Math.round(glyph.leftSideBearing) + 5),
                          });
                          setCanvasMode('metrics');
                        }}
                        className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={-500}
                    max={800}
                    step={2}
                    value={Math.max(-500, Math.min(800, Math.round(glyph.leftSideBearing)))}
                    onChange={(e) => {
                      onUpdateGlyph(glyph.id, { leftSideBearing: Number(e.target.value) });
                      setCanvasMode('metrics');
                    }}
                    className="w-full accent-[#2563EB]"
                  />
                </div>
              </div>

              <div className="space-y-1.5 border border-zinc-200 rounded-lg p-2.5 bg-zinc-50/70">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-800">{tr('גודל אות זו', 'Glyph scale')}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateGlyph(glyph.id, {
                          scalePercent: Math.max(40, (glyph.scalePercent || 100) - 5),
                        });
                        setCanvasMode('metrics');
                      }}
                      className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="font-mono tabular-nums text-zinc-900 min-w-[40px] text-center">
                      {glyph.scalePercent || 100}%
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateGlyph(glyph.id, {
                          scalePercent: Math.min(180, (glyph.scalePercent || 100) + 5),
                        });
                        setCanvasMode('metrics');
                      }}
                      className="px-1.5 py-0.5 rounded border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    {(glyph.scalePercent || 100) !== 100 && (
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateGlyph(glyph.id, { scalePercent: 100 });
                          setCanvasMode('metrics');
                        }}
                        className="text-[11px] text-[#2563EB] hover:underline ms-1"
                      >
                        {tr('אפס', 'Reset')}
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  min={40}
                  max={180}
                  step={2}
                  value={glyph.scalePercent || 100}
                  onChange={(e) => {
                    onUpdateGlyph(glyph.id, { scalePercent: Number(e.target.value) });
                    setCanvasMode('metrics');
                  }}
                  className="w-full accent-[#2563EB]"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs gap-1">
                  <span className="text-zinc-600">{tr('היסט אנכי בשורה (גובה)', 'Vertical offset (baseline)')}</span>
                  <input
                    type="number"
                    min={-600}
                    max={700}
                    step={5}
                    value={Math.round(glyph.verticalOffset)}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (!Number.isFinite(n)) return;
                      onUpdateGlyph(glyph.id, {
                        verticalOffset: Math.max(-600, Math.min(700, Math.round(n))),
                      });
                      if (canvasMode === 'outlines') setCanvasMode('metrics');
                    }}
                    dir="ltr"
                    className="w-16 px-1 py-0.5 rounded border border-zinc-200 bg-white text-center font-mono tabular-nums text-xs text-zinc-900 focus:outline-none focus:border-[#2563EB]"
                    aria-label={tr('היסט אנכי בשורה', 'Vertical offset')}
                  />
                </div>
                <input
                  type="range"
                  min={-600}
                  max={700}
                  step={5}
                  value={Math.max(-600, Math.min(700, Math.round(glyph.verticalOffset)))}
                  onChange={(e) => {
                    onUpdateGlyph(glyph.id, { verticalOffset: Number(e.target.value) });
                    if (canvasMode === 'outlines') setCanvasMode('metrics');
                  }}
                  className="w-full accent-[#2563EB]"
                />
              </div>
            </div>

            {!isRasterGlyph && (
            <>
            <hr className="border-zinc-200" />

            {/* Collapsible Advanced Smoothing & Sub-Contours */}
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setShowAdvancedSmooth((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-semibold text-zinc-700 hover:text-zinc-950 py-1 transition-colors"
              >
                <span className="flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-500" />
                  <span>{tr(`החלקה מתקדמת וצורות פנימיות (${glyph.contours.length})`, `Advanced smoothing & contours (${glyph.contours.length})`)}</span>
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-zinc-500 transition-transform ${
                    showAdvancedSmooth ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showAdvancedSmooth && (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-800">{tr('כוונון החלקה לאות זו', 'Per-glyph smoothing')}</span>
                    <button
                      type="button"
                      onClick={() => onRetraceSingleGlyph(glyph.id, globalSmooth)}
                      className="text-[11px] text-zinc-500 hover:text-zinc-900 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{tr('אפס לכללי', 'Reset to global')}</span>
                    </button>
                  </div>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('החלקת גבשושים', 'Bump smoothing')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {activeSmooth.curveSimplifyTolerance.toFixed(1)}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={6}
                      step={0.2}
                      value={activeSmooth.curveSimplifyTolerance}
                      onChange={(e) =>
                        updateLocalSmooth({ curveSimplifyTolerance: Number(e.target.value) })
                      }
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('רכות פינות', 'Corner softness')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {activeSmooth.alphaMax.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1.33}
                      step={0.05}
                      value={activeSmooth.alphaMax}
                      onChange={(e) => updateLocalSmooth({ alphaMax: Number(e.target.value) })}
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('סינון לכלוך זעיר', 'Speck filter')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {activeSmooth.turdSize}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={80}
                      step={2}
                      value={activeSmooth.turdSize}
                      onChange={(e) => updateLocalSmooth({ turdSize: Number(e.target.value) })}
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('יישור קווים ישרים', 'Line straightening')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {activeSmooth.straightenThresholdDeg.toFixed(1)}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={6}
                      step={0.5}
                      value={activeSmooth.straightenThresholdDeg}
                      onChange={(e) =>
                        updateLocalSmooth({ straightenThresholdDeg: Number(e.target.value) })
                      }
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-700">{tr('דיוק עקומות בזייה (Opt Tolerance)', 'Bezier curve fit (Opt Tolerance)')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {activeSmooth.optTolerance.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1.2}
                      step={0.05}
                      value={activeSmooth.optTolerance}
                      onChange={(e) =>
                        updateLocalSmooth({ optTolerance: Number(e.target.value) })
                      }
                      className="w-full accent-[#2563EB]"
                    />
                  </label>

                  <label className="flex items-center justify-between pt-0.5 cursor-pointer">
                    <span className="text-xs text-zinc-700">{tr('יישור אוטומטי לגובה שורה (Auto Baseline)', 'Auto baseline alignment')}</span>
                    <input
                      type="checkbox"
                      checked={activeSmooth.autoBaseline}
                      onChange={(e) => updateLocalSmooth({ autoBaseline: e.target.checked })}
                      className="w-4 h-4 accent-[#2563EB] rounded"
                    />
                  </label>

                  <label className="flex items-center justify-between pt-0.5 cursor-pointer">
                    <span className="text-xs text-zinc-700">{tr('איזון אופטי לאותיות עגולות', 'Optical overshoot for round glyphs')}</span>
                    <input
                      type="checkbox"
                      checked={activeSmooth.opticalOvershoot !== false}
                      onChange={(e) =>
                        updateLocalSmooth({ opticalOvershoot: e.target.checked })
                      }
                      className="w-4 h-4 accent-[#2563EB] rounded"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => onApplySmoothToAll(activeSmooth)}
                    className="w-full py-1.5 text-xs font-medium text-[#2563EB] hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors"
                  >
                    {tr('החל כוונון זה על כל האותיות', 'Apply smoothing to all glyphs')}
                  </button>

                  <hr className="border-zinc-200" />

                  <div className="space-y-2">
                    <span className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-zinc-500" />
                      <span>{tr(`צורות פנימיות (${glyph.contours.length})`, `Sub-contours (${glyph.contours.length})`)}</span>
                    </span>
                    <div className="max-h-36 overflow-y-auto divide-y divide-zinc-100 border border-zinc-200 rounded-lg">
                      {glyph.contours.map((c, idx) => (
                        <div
                          key={c.id}
                          onMouseEnter={() => setHoveredContourId(c.id)}
                          onMouseLeave={() => setHoveredContourId(null)}
                          className={`w-full px-3 py-1.5 text-xs flex items-center justify-between hover:bg-zinc-50 transition-colors ${
                            !c.enabled ? 'opacity-55 text-red-600' : 'text-zinc-800'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onToggleContour(glyph.id, c.id)}
                            className={`flex-1 flex items-center justify-between text-start pe-2 ${
                              !c.enabled ? 'line-through' : ''
                            }`}
                          >
                            <span className="font-mono tabular-nums">
                              {tr(`צורה ${idx + 1} · ${c.nodeCount} מקטעים`, `Contour ${idx + 1} · ${c.nodeCount} segments`)}
                            </span>
                            <span className="flex items-center gap-1 text-[11px]">
                              {c.enabled ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  <span>{tr('פעיל', 'Active')}</span>
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3.5 h-3.5 text-zinc-400" />
                                  <span>{tr('מוסתר', 'Hidden')}</span>
                                </>
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              pushContourUndoAndApply(glyph.contours.filter((item) => item.id !== c.id))
                            }
                            className="p-1 text-zinc-400 hover:text-red-600 transition-colors shrink-0"
                            title={tr('מחק צורה', 'Delete contour')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-zinc-600">{tr('רוחב תיבת אות כולל (Advance)', 'Total advance width')}</span>
                      <span className="font-mono tabular-nums text-zinc-500">
                        {glyph.advanceWidth} UPM
                      </span>
                    </div>
                    <input
                      type="range"
                      min={40}
                      max={1500}
                      step={10}
                      value={glyph.advanceWidth}
                      onChange={(e) =>
                        onUpdateGlyph(glyph.id, { advanceWidth: Number(e.target.value) })
                      }
                      className="w-full accent-[#2563EB]"
                    />
                  </label>
                </div>
              )}
            </div>
            </>
            )}
          </div>
        </div>
      </div>

      <UnicodeCharPickerModal
        isOpen={showCharPicker}
        currentChar={glyph.char}
        onSelect={(entry) => {
          onUpdateGlyph(glyph.id, {
            char: entry.char,
            unicode: entry.codePoint,
            name: `uni${entry.codePoint.toString(16).toUpperCase().padStart(4, '0')}`,
          });
        }}
        onClose={() => setShowCharPicker(false)}
      />
    </div>
  );
};
