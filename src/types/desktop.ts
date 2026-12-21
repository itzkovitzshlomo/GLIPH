import type { McpServerStatusSnapshot } from '../../server/mcpTypes';

export type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error';

export type UpdaterMode = 'nsis-auto' | 'github-release';

export interface DesktopUpdaterState {
  isDesktop: boolean;
  isPackaged: boolean;
  isPortable: boolean;
  currentVersion: string;
  githubRepo: string;
  autoCheck: boolean;
  status: UpdaterStatus;
  mode: UpdaterMode;
  availableVersion: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadAssetName: string | null;
  downloadProgress: number;
  downloadedPath: string | null;
  lastCheckedAt: string | null;
  error: string | null;
}

export interface DesktopUpdaterConfigPatch {
  githubRepo?: string;
  autoCheck?: boolean;
}

export interface ProjectFileSaveResult {
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  error?: string;
}

export interface ProjectFileOpenResult {
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  content?: string;
  error?: string;
}

export interface GlyphCraftDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getUpdaterState: () => Promise<DesktopUpdaterState>;
  setUpdaterConfig: (patch: DesktopUpdaterConfigPatch) => Promise<DesktopUpdaterState>;
  checkForUpdates: (repoOverride?: string) => Promise<DesktopUpdaterState>;
  downloadUpdate: () => Promise<DesktopUpdaterState>;
  installUpdate: () => Promise<{ ok: boolean; error?: string }>;
  openExternalUrl: (url: string) => Promise<void>;
  onUpdaterState: (callback: (state: DesktopUpdaterState) => void) => () => void;
  saveProjectFile: (
    content: string,
    suggestedName: string,
    existingFilePath?: string | null
  ) => Promise<ProjectFileSaveResult>;
  openProjectFile: () => Promise<ProjectFileOpenResult>;
  consumePendingProjectFile: () => Promise<ProjectFileOpenResult | null>;
  onOpenProjectFile: (
    callback: (payload: { filePath: string; content: string }) => void
  ) => () => void;
  getMcpStatus: () => Promise<McpServerStatusSnapshot>;
  setMcpConfig: (patch: { enabled?: boolean; port?: number }) => Promise<McpServerStatusSnapshot>;
  onMcpStatus: (callback: (status: McpServerStatusSnapshot) => void) => () => void;
}

declare global {
  interface Window {
    glyphCraftDesktop?: GlyphCraftDesktopBridge;
  }
}
