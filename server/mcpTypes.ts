import type {
  FontBuildMode,
  FontMetadata,
  ExtractedGlyph,
  ImageCleanupSettings,
  KerningPair,
  VectorSmoothSettings,
} from '../src/types/font.ts';

export type StudioTab = 'upload' | 'glyphs' | 'kerning' | 'alternates' | 'preview' | 'export';

export interface McpWorkspaceSnapshot {
  projectName: string;
  localFilePath?: string | null;
  activeTab: StudioTab;
  editingGlyphId: string | null;
  direction: 'rtl' | 'ltr';
  singleGlyphMode: boolean;
  fontMode: FontBuildMode;
  rasterRemoveBg: boolean;
  rasterBgTolerance: number;
  targetOpticalGap: number;
  metadata: FontMetadata;
  cleanup: ImageCleanupSettings;
  smooth: VectorSmoothSettings;
  glyphs: ExtractedGlyph[];
  kerningPairs: KerningPair[];
  sourceDataUrl?: string | null;
  untouchedSourceDataUrl?: string | null;
  qaScore?: number | null;
  compiledAt?: string | null;
  updatedAt: string;
}

export type McpUiAction =
  | {
      id: string;
      type: 'update_glyph';
      glyphId: string;
      patch: Partial<ExtractedGlyph>;
    }
  | {
      id: string;
      type: 'batch_update_glyphs';
      updates: Array<{ glyphId: string; patch: Partial<ExtractedGlyph> }>;
    }
  | {
      id: string;
      type: 'update_contours';
      glyphId: string;
      contours: ExtractedGlyph['contours'];
      retraceSmooth?: Partial<VectorSmoothSettings>;
    }
  | {
      id: string;
      type: 'merge_glyphs';
      glyphIds: string[];
    }
  | {
      id: string;
      type: 'split_glyph';
      glyphId: string;
      splitRatio?: number;
      splitAxis?: 'vertical' | 'horizontal';
      splitSide?: 'left' | 'right' | 'top' | 'bottom';
    }
  | {
      id: string;
      type: 'delete_glyphs';
      glyphIds: string[];
    }
  | {
      id: string;
      type: 'update_kerning_pairs';
      pairs: Array<{ leftChar: string; rightChar: string; value: number }>;
    }
  | {
      id: string;
      type: 'run_auto_kern';
      targetOpticalGap?: number;
    }
  | {
      id: string;
      type: 'optimize_sidebearings';
      glyphId?: string;
    }
  | {
      id: string;
      type: 'update_project_settings';
      patch: {
        projectName?: string;
        direction?: 'rtl' | 'ltr';
        singleGlyphMode?: boolean;
        fontMode?: FontBuildMode;
        rasterRemoveBg?: boolean;
        rasterBgTolerance?: number;
        targetOpticalGap?: number;
        metadata?: Partial<FontMetadata>;
        cleanup?: Partial<ImageCleanupSettings>;
        smooth?: Partial<VectorSmoothSettings>;
      };
    }
  | {
      id: string;
      type: 'navigate_ui';
      activeTab?: StudioTab;
      editingGlyphId?: string | null;
    }
  | {
      id: string;
      type: 'compile_font';
    }
  | {
      id: string;
      type: 'load_project_json';
      filePath?: string | null;
      projectJson: string;
    };

export interface McpActivityEntry {
  id: string;
  at: string;
  toolName: string;
  summary: string;
  ok: boolean;
}

export interface McpServerStatusSnapshot {
  enabled: boolean;
  running: boolean;
  isDesktop: boolean;
  host: string;
  port: number;
  httpUrl: string;
  sseUrl: string;
  stdioScriptPath: string | null;
  appExecPath: string | null;
  uiConnected: boolean;
  mcpClientCount: number;
  oauthEnabled?: boolean;
  oauthClientCount?: number;
  lastActivityAt: string | null;
  activityLog: McpActivityEntry[];
  workspaceSummary: {
    projectName: string;
    activeTab: StudioTab;
    glyphCount: number;
    enabledGlyphCount: number;
    kernPairCount: number;
    fontMode: FontBuildMode;
    direction: 'rtl' | 'ltr';
    familyName: string;
    qaScore: number | null;
  };
}
