import { app, BrowserWindow, Menu, dialog, ipcMain, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { compileAllFontFormats } from '../server/fontCompiler.ts';
import { recognizeAnnotatedGlyphs } from '../server/geminiVision.ts';
import { attachMcpRoutes, McpWorkspaceHub } from '../server/mcpServer.ts';

type UpdaterStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error';

type UpdaterMode = 'nsis-auto' | 'github-release';

interface UpdaterConfig {
  githubRepo: string;
  autoCheck: boolean;
}

interface DesktopUpdaterState {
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

interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: GitHubAsset[];
}

let mainWindow: BrowserWindow | null = null;
let httpServer: http.Server | null = null;
let mcpHttpServer: http.Server | null = null;
let pendingAssetDownloadUrl: string | null = null;
let updaterInitialized = false;
let pendingOpenProjectPath: string | null = null;

interface McpConfig {
  enabled: boolean;
  port: number;
}

const DEFAULT_MCP_PORT = 47831;
const mcpHub = new McpWorkspaceHub();

function extractProjectPathFromArgv(argv: string[]): string | null {
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue;
    const cleaned = arg.replace(/^"|"$/g, '');
    if (!/\.glyphcraft$/i.test(cleaned)) continue;
    try {
      const resolved = path.resolve(cleaned);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    } catch {
      // ignore invalid path args
    }
  }
  return null;
}

function readSafeProjectFile(filePath: string): { filePath: string; content: string } {
  const resolved = path.resolve(filePath);
  if (!/\.(glyphcraft|json)$/i.test(resolved)) {
    throw new Error('ניתן לפתוח רק קובצי פרויקט בסיומת .glyphcraft או .json.');
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error('הנתיב שנבחר אינו קובץ.');
  }
  if (stat.size > 100 * 1024 * 1024) {
    throw new Error('קובץ הפרויקט גדול מדי (מעל 100MB).');
  }
  const content = fs.readFileSync(resolved, 'utf8');
  return { filePath: resolved, content };
}

pendingOpenProjectPath = extractProjectPathFromArgv(process.argv);

function resolveAppRoot(): string {
  // When bundled as dist-electron/main.cjs, __dirname is <appRoot>/dist-electron
  return path.resolve(__dirname, '..');
}

export function normalizeGitHubRepoInput(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/github\.com[/:]([^/\s]+)\/([^/\s?#]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (urlMatch) {
    return `${urlMatch[1]}/${urlMatch[2]}`;
  }
  const slugMatch = trimmed.replace(/^\/+|\/+$/g, '').match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (slugMatch) {
    return `${slugMatch[1]}/${slugMatch[2]}`;
  }
  return '';
}

function readPackageMetadata(): { version: string; defaultRepo: string } {
  try {
    const pkgPath = path.join(resolveAppRoot(), 'package.json');
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as {
      version?: string;
      repository?: string | { url?: string };
      build?: { publish?: Array<{ provider?: string; owner?: string; repo?: string }> | { provider?: string; owner?: string; repo?: string } };
    };
    const version = typeof pkg.version === 'string' && pkg.version ? pkg.version : app.getVersion();

    let defaultRepo = '';
    const pub = Array.isArray(pkg.build?.publish) ? pkg.build?.publish[0] : pkg.build?.publish;
    if (pub && pub.owner && pub.repo) {
      defaultRepo = `${pub.owner}/${pub.repo}`;
    } else if (typeof pkg.repository === 'string') {
      defaultRepo = normalizeGitHubRepoInput(pkg.repository);
    } else if (pkg.repository && typeof pkg.repository.url === 'string') {
      defaultRepo = normalizeGitHubRepoInput(pkg.repository.url);
    }

    return { version, defaultRepo };
  } catch {
    return { version: app.getVersion() || '1.10.0', defaultRepo: '' };
  }
}

function getUpdaterConfigPath(): string {
  return path.join(app.getPath('userData'), 'updater-config.json');
}

function loadUpdaterConfig(defaultRepo: string): UpdaterConfig {
  try {
    const cfgPath = getUpdaterConfigPath();
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<UpdaterConfig>;
      const storedRepo = typeof parsed.githubRepo === 'string' ? normalizeGitHubRepoInput(parsed.githubRepo) : '';
      return {
        githubRepo: storedRepo || defaultRepo,
        autoCheck: parsed.autoCheck !== false,
      };
    }
  } catch {
    // Ignore malformed config file
  }
  return {
    githubRepo: defaultRepo,
    autoCheck: true,
  };
}

function saveUpdaterConfig(cfg: UpdaterConfig): void {
  try {
    const cfgPath = getUpdaterConfigPath();
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (err) {
    console.warn('Failed to persist updater config:', err);
  }
}

function parseSemverParts(version: string): { nums: number[]; pre: string } {
  const cleaned = String(version || '').trim().replace(/^v/i, '');
  const [mainPart, prePart = ''] = cleaned.split('-', 2);
  const nums = mainPart.split('.').map((p) => {
    const n = Number.parseInt(p, 10);
    return Number.isFinite(n) ? n : 0;
  });
  while (nums.length < 3) nums.push(0);
  return { nums, pre: prePart };
}

function compareVersions(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  const len = Math.max(pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i++) {
    const va = pa.nums[i] ?? 0;
    const vb = pb.nums[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre !== pb.pre) return pa.pre > pb.pre ? 1 : -1;
  return 0;
}

function normalizeReleaseNotes(notes: unknown): string | null {
  if (!notes) return null;
  if (typeof notes === 'string') {
    return notes.trim() || null;
  }
  if (Array.isArray(notes)) {
    const text = notes
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object' && 'note' in item) {
          return String((item as { note?: string }).note || '');
        }
        return '';
      })
      .filter(Boolean)
      .join('\n\n')
      .trim();
    return text || null;
  }
  return null;
}

const pkgMeta = readPackageMetadata();
let updaterConfig = loadUpdaterConfig(pkgMeta.defaultRepo);

const updaterState: DesktopUpdaterState = {
  isDesktop: true,
  isPackaged: app.isPackaged,
  isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
  currentVersion: pkgMeta.version,
  githubRepo: updaterConfig.githubRepo,
  autoCheck: updaterConfig.autoCheck,
  status: 'idle',
  mode: app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE ? 'nsis-auto' : 'github-release',
  availableVersion: null,
  releaseNotes: null,
  releaseUrl: null,
  downloadAssetName: null,
  downloadProgress: 0,
  downloadedPath: null,
  lastCheckedAt: null,
  error: null,
};

function broadcastUpdaterState(patch: Partial<DesktopUpdaterState>): DesktopUpdaterState {
  Object.assign(updaterState, patch);
  const snapshot: DesktopUpdaterState = { ...updaterState };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:state', snapshot);
  }
  return snapshot;
}

function setupAutoUpdaterEvents(): void {
  if (updaterInitialized) return;
  updaterInitialized = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('checking-for-update', () => {
    broadcastUpdaterState({
      status: 'checking',
      error: null,
      downloadProgress: 0,
    });
  });

  autoUpdater.on('update-available', (info) => {
    broadcastUpdaterState({
      status: 'available',
      mode: 'nsis-auto',
      availableVersion: info.version,
      releaseNotes: normalizeReleaseNotes(info.releaseNotes),
      releaseUrl: updaterState.githubRepo
        ? `https://github.com/${updaterState.githubRepo}/releases/tag/v${info.version}`
        : null,
      downloadAssetName: Array.isArray(info.files) && info.files[0]?.url ? info.files[0].url : null,
      downloadProgress: 0,
      lastCheckedAt: new Date().toISOString(),
      error: null,
    });
  });

  autoUpdater.on('update-not-available', () => {
    broadcastUpdaterState({
      status: 'up-to-date',
      availableVersion: null,
      releaseNotes: null,
      downloadProgress: 0,
      lastCheckedAt: new Date().toISOString(),
      error: null,
    });
  });

  autoUpdater.on('download-progress', (progress) => {
    broadcastUpdaterState({
      status: 'downloading',
      downloadProgress: Math.max(0, Math.min(100, Math.round(progress.percent || 0))),
      error: null,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    broadcastUpdaterState({
      status: 'downloaded',
      mode: 'nsis-auto',
      availableVersion: info.version,
      downloadProgress: 100,
      downloadedPath: (info as { downloadedFile?: string }).downloadedFile || null,
      error: null,
    });
  });

  autoUpdater.on('error', (err) => {
    // Only surface if we aren't actively falling back to REST check
    if (updaterState.mode === 'nsis-auto' && updaterState.status === 'downloading') {
      broadcastUpdaterState({
        status: 'error',
        error: err instanceof Error ? err.message : 'שגיאה בהורדת העדכון מ-GitHub.',
      });
    }
  });
}

async function checkUpdatesViaGitHubApi(repo: string): Promise<DesktopUpdaterState> {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'GlyphCraft-Font-Studio',
    },
  });

  if (response.status === 404) {
    return broadcastUpdaterState({
      status: 'up-to-date',
      mode: 'github-release',
      availableVersion: null,
      releaseNotes: null,
      releaseUrl: `https://github.com/${repo}/releases`,
      downloadAssetName: null,
      downloadProgress: 0,
      lastCheckedAt: new Date().toISOString(),
      error: 'לא פורסמו עדיין גרסאות (Releases) במאגר זה ב-GitHub.',
    });
  }

  if (!response.ok) {
    throw new Error(`GitHub API השיב שגיאה (${response.status})`);
  }

  const release = (await response.json()) as GitHubReleaseResponse;
  const tag = String(release.tag_name || release.name || '').trim();
  const cleanVersion = tag.replace(/^v/i, '');
  const nowIso = new Date().toISOString();

  if (!cleanVersion || compareVersions(cleanVersion, updaterState.currentVersion) <= 0) {
    pendingAssetDownloadUrl = null;
    return broadcastUpdaterState({
      status: 'up-to-date',
      mode: 'github-release',
      availableVersion: null,
      releaseNotes: null,
      releaseUrl: release.html_url || `https://github.com/${repo}/releases`,
      downloadAssetName: null,
      downloadProgress: 0,
      lastCheckedAt: nowIso,
      error: null,
    });
  }

  const assets = Array.isArray(release.assets) ? release.assets : [];
  const preferPortable = updaterState.isPortable;
  const chosenAsset =
    assets.find((a) =>
      preferPortable
        ? /portable.*\.exe$/i.test(a.name)
        : /(setup|installer).*\.exe$/i.test(a.name)
    ) ??
    assets.find((a) => /\.exe$/i.test(a.name)) ??
    null;

  pendingAssetDownloadUrl = chosenAsset?.browser_download_url || null;

  return broadcastUpdaterState({
    status: 'available',
    mode: 'github-release',
    availableVersion: cleanVersion,
    releaseNotes: release.body ? release.body.trim() : null,
    releaseUrl: release.html_url || `https://github.com/${repo}/releases/latest`,
    downloadAssetName: chosenAsset?.name || null,
    downloadProgress: 0,
    downloadedPath: null,
    lastCheckedAt: nowIso,
    error: null,
  });
}

async function performUpdateCheck(repoOverride?: string): Promise<DesktopUpdaterState> {
  if (typeof repoOverride === 'string') {
    const normalized = normalizeGitHubRepoInput(repoOverride);
    if (repoOverride.trim() && !normalized) {
      return broadcastUpdaterState({
        status: 'error',
        error: 'פורמט מאגר לא תקין. הזן owner/repo (למשל username/glyphcraft).',
      });
    }
    updaterConfig = { ...updaterConfig, githubRepo: normalized };
    saveUpdaterConfig(updaterConfig);
    broadcastUpdaterState({ githubRepo: normalized });
  }

  const repo = updaterState.githubRepo;
  if (!repo) {
    return broadcastUpdaterState({
      status: 'error',
      error: 'יש להגדיר מאגר GitHub (owner/repo) כדי לבדוק עדכונים.',
    });
  }

  const [owner, repoName] = repo.split('/');
  broadcastUpdaterState({
    status: 'checking',
    error: null,
    downloadProgress: 0,
  });

  // Use native NSIS electron-updater when running as installed Windows EXE
  if (app.isPackaged && !updaterState.isPortable) {
    try {
      setupAutoUpdaterEvents();
      autoUpdater.setFeedURL({
        provider: 'github',
        owner,
        repo: repoName,
      });
      const result = await autoUpdater.checkForUpdates();
      if (result && result.updateInfo) {
        const hasNewer = compareVersions(result.updateInfo.version, updaterState.currentVersion) > 0;
        if (!hasNewer) {
          return broadcastUpdaterState({
            status: 'up-to-date',
            mode: 'nsis-auto',
            availableVersion: null,
            releaseNotes: null,
            lastCheckedAt: new Date().toISOString(),
            error: null,
          });
        }
        return { ...updaterState };
      }
    } catch (err) {
      console.warn('NSIS autoUpdater check failed, falling back to GitHub Releases API:', err);
    }
  }

  try {
    return await checkUpdatesViaGitHubApi(repo);
  } catch (err) {
    return broadcastUpdaterState({
      status: 'error',
      lastCheckedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'שגיאה בבדיקת עדכונים מ-GitHub.',
    });
  }
}

async function performUpdateDownload(): Promise<DesktopUpdaterState> {
  if (updaterState.mode === 'nsis-auto' && app.isPackaged && !updaterState.isPortable) {
    try {
      broadcastUpdaterState({ status: 'downloading', downloadProgress: 0, error: null });
      await autoUpdater.downloadUpdate();
      return { ...updaterState };
    } catch (err) {
      // Fallback to direct GitHub asset download if blockmap/yml download fails
      console.warn('electron-updater download failed, attempting GitHub asset download:', err);
      if (updaterState.githubRepo) {
        await checkUpdatesViaGitHubApi(updaterState.githubRepo);
      }
    }
  }

  if (!pendingAssetDownloadUrl) {
    if (updaterState.releaseUrl) {
      await shell.openExternal(updaterState.releaseUrl);
    }
    return broadcastUpdaterState({
      status: 'error',
      error: 'לא נמצא קובץ התקנה (.exe) בשחרור. דף השחרור נפתח בדפדפן.',
    });
  }

  try {
    broadcastUpdaterState({ status: 'downloading', downloadProgress: 0, error: null });
    const response = await fetch(pendingAssetDownloadUrl, {
      headers: { 'User-Agent': 'GlyphCraft-Font-Studio' },
    });
    if (!response.ok || !response.body) {
      throw new Error(`הורדת העדכון נכשלה (${response.status})`);
    }

    const totalBytes = Number(response.headers.get('content-length') || 0);
    const safeFileName = (updaterState.downloadAssetName || 'GlyphCraft-Update.exe').replace(
      /[^A-Za-z0-9._-]/g,
      '_'
    );
    const destPath = path.join(app.getPath('downloads'), safeFileName);
    let receivedBytes = 0;

    const reader = response.body.getReader();
    const nodeStream = new Readable({
      async read() {
        try {
          const { done, value } = await reader.read();
          if (done) {
            this.push(null);
            return;
          }
          receivedBytes += value.byteLength;
          if (totalBytes > 0) {
            const pct = Math.min(99, Math.round((receivedBytes / totalBytes) * 100));
            if (pct !== updaterState.downloadProgress) {
              broadcastUpdaterState({ status: 'downloading', downloadProgress: pct });
            }
          }
          this.push(Buffer.from(value));
        } catch (readErr) {
          this.destroy(readErr instanceof Error ? readErr : new Error('Stream read error'));
        }
      },
    });

    await pipeline(nodeStream, fs.createWriteStream(destPath));

    return broadcastUpdaterState({
      status: 'downloaded',
      mode: 'github-release',
      downloadProgress: 100,
      downloadedPath: destPath,
      error: null,
    });
  } catch (err) {
    return broadcastUpdaterState({
      status: 'error',
      error: err instanceof Error ? err.message : 'שגיאה בהורדת קובץ העדכון.',
    });
  }
}

function registerUpdaterIpc(): void {
  ipcMain.handle('updater:get-state', () => {
    return { ...updaterState };
  });

  ipcMain.handle('updater:set-config', (_event, patch?: { githubRepo?: string; autoCheck?: boolean }) => {
    if (patch && typeof patch.githubRepo === 'string') {
      const trimmed = patch.githubRepo.trim();
      const normalized = trimmed ? normalizeGitHubRepoInput(trimmed) : '';
      if (trimmed && !normalized) {
        return broadcastUpdaterState({
          status: 'error',
          error: 'פורמט מאגר לא תקין. הזן owner/repo (למשל username/glyphcraft).',
        });
      }
      updaterConfig.githubRepo = normalized;
      updaterState.githubRepo = normalized;
    }
    if (patch && typeof patch.autoCheck === 'boolean') {
      updaterConfig.autoCheck = patch.autoCheck;
      updaterState.autoCheck = patch.autoCheck;
    }
    saveUpdaterConfig(updaterConfig);
    return broadcastUpdaterState({ error: null });
  });

  ipcMain.handle('updater:check', async (_event, repoOverride?: string) => {
    return await performUpdateCheck(repoOverride);
  });

  ipcMain.handle('updater:download', async () => {
    return await performUpdateDownload();
  });

  ipcMain.handle('updater:install', async () => {
    if (updaterState.mode === 'nsis-auto' && updaterState.status === 'downloaded') {
      setImmediate(() => {
        autoUpdater.quitAndInstall(false, true);
      });
      return { ok: true };
    }

    if (updaterState.downloadedPath && fs.existsSync(updaterState.downloadedPath)) {
      if (updaterState.isPortable) {
        shell.showItemInFolder(updaterState.downloadedPath);
      }
      const openErr = await shell.openPath(updaterState.downloadedPath);
      if (openErr) {
        return { ok: false, error: openErr };
      }
      if (!updaterState.isPortable) {
        setTimeout(() => app.quit(), 600);
      }
      return { ok: true };
    }

    return { ok: false, error: 'קובץ העדכון עדיין לא הורד.' };
  });

  ipcMain.handle('updater:open-external', async (_event, url: string) => {
    if (typeof url === 'string' && (url.startsWith('https://') || url.startsWith('http://'))) {
      await shell.openExternal(url);
    }
  });
}

function registerProjectFileIpc(): void {
  ipcMain.handle(
    'project:save-file',
    async (
      _event,
      args?: { content?: string; suggestedName?: string; existingFilePath?: string | null }
    ) => {
      try {
        const content = typeof args?.content === 'string' ? args.content : '';
        if (!content) {
          return { ok: false, error: 'אין תוכן לשמירה.' };
        }
        const rawName = String(args?.suggestedName || 'glyphcraft-project.glyphcraft');
        const safeDefault = rawName.endsWith('.glyphcraft') ? rawName : `${rawName}.glyphcraft`;
        const defaultPath =
          args?.existingFilePath && typeof args.existingFilePath === 'string'
            ? args.existingFilePath
            : path.join(app.getPath('documents'), safeDefault);

        const res = await dialog.showSaveDialog(mainWindow ?? undefined, {
          title: 'שמור פרויקט GlyphCraft',
          defaultPath,
          filters: [
            { name: 'פרויקט GlyphCraft (*.glyphcraft)', extensions: ['glyphcraft'] },
            { name: 'כל הקבצים', extensions: ['*'] },
          ],
        });

        if (res.canceled || !res.filePath) {
          return { ok: false, canceled: true };
        }

        let targetPath = res.filePath;
        if (!targetPath.toLowerCase().endsWith('.glyphcraft')) {
          targetPath = `${targetPath}.glyphcraft`;
        }
        fs.writeFileSync(targetPath, content, 'utf8');
        return { ok: true, filePath: targetPath };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'שגיאה בשמירת הקובץ.',
        };
      }
    }
  );

  ipcMain.handle('project:open-file', async () => {
    try {
      const res = await dialog.showOpenDialog(mainWindow ?? undefined, {
        title: 'פתח פרויקט GlyphCraft',
        defaultPath: app.getPath('documents'),
        properties: ['openFile'],
        filters: [
          { name: 'פרויקט GlyphCraft (*.glyphcraft)', extensions: ['glyphcraft', 'json'] },
          { name: 'כל הקבצים', extensions: ['*'] },
        ],
      });

      if (res.canceled || !res.filePaths.length) {
        return { ok: false, canceled: true };
      }

      const loaded = readSafeProjectFile(res.filePaths[0]);
      return { ok: true, filePath: loaded.filePath, content: loaded.content };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'שגיאה בפתיחת הקובץ.',
      };
    }
  });

  ipcMain.handle('project:consume-pending-open', () => {
    if (!pendingOpenProjectPath) return null;
    const target = pendingOpenProjectPath;
    pendingOpenProjectPath = null;
    try {
      const loaded = readSafeProjectFile(target);
      return { ok: true, filePath: loaded.filePath, content: loaded.content };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'שגיאה בפתיחת הקובץ.',
      };
    }
  });
}

function getMcpConfigPath(): string {
  return path.join(app.getPath('userData'), 'mcp-config.json');
}

function loadMcpConfig(): McpConfig {
  try {
    const cfgPath = getMcpConfigPath();
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<McpConfig>;
      const port = Number(parsed.port);
      return {
        enabled: parsed.enabled !== false,
        port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_MCP_PORT,
      };
    }
  } catch {
    // ignore malformed config
  }
  return { enabled: true, port: DEFAULT_MCP_PORT };
}

function saveMcpConfig(cfg: McpConfig): void {
  try {
    const cfgPath = getMcpConfigPath();
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (err) {
    console.warn('Failed to persist MCP config:', err);
  }
}

function resolveStdioScriptPath(): string {
  const appRoot = resolveAppRoot();
  const rawPath = path.join(appRoot, 'dist-electron', 'mcp-server.cjs');
  const unpackedPath = rawPath.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  return fs.existsSync(unpackedPath) ? unpackedPath : rawPath;
}

let mcpConfig: McpConfig = loadMcpConfig();

async function stopDedicatedMcpServer(): Promise<void> {
  if (!mcpHttpServer) return;
  const srv = mcpHttpServer;
  mcpHttpServer = null;
  await new Promise<void>((resolve) => {
    srv.close(() => resolve());
  });
}

async function listenOnFirstAvailablePort(
  expressApp: express.Express,
  startPort: number
): Promise<{ srv: http.Server; port: number }> {
  for (let offset = 0; offset < 20; offset++) {
    const candidate = startPort + offset;
    try {
      const srv = await new Promise<http.Server>((resolve, reject) => {
        const s = expressApp.listen(candidate, '127.0.0.1', () => resolve(s));
        s.on('error', reject);
      });
      return { srv, port: candidate };
    } catch {
      // Try next port if candidate is busy
    }
  }
  const srv = await new Promise<http.Server>((resolve, reject) => {
    const s = expressApp.listen(0, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
  });
  const addr = srv.address();
  const port = addr && typeof addr === 'object' ? addr.port : startPort;
  return { srv, port };
}

async function startOrRestartDedicatedMcpServer(): Promise<void> {
  await stopDedicatedMcpServer();
  const stdioScriptPath = resolveStdioScriptPath();

  if (!mcpConfig.enabled) {
    mcpHub.setHostInfo({
      isDesktop: true,
      enabled: false,
      running: false,
      host: '127.0.0.1',
      port: mcpConfig.port,
      stdioScriptPath,
      appExecPath: process.execPath,
    });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mcp:status', mcpHub.getStatusSnapshot());
    }
    return;
  }

  const mcpExpress = express();
  mcpExpress.use(express.json({ limit: '50mb' }));
  attachMcpRoutes(mcpExpress, mcpHub, { exposeUiSyncRoutes: true });

  const { srv, port } = await listenOnFirstAvailablePort(mcpExpress, mcpConfig.port);
  mcpHttpServer = srv;
  mcpHub.setHostInfo({
    isDesktop: true,
    enabled: true,
    running: true,
    host: '127.0.0.1',
    port,
    stdioScriptPath,
    appExecPath: process.execPath,
  });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('mcp:status', mcpHub.getStatusSnapshot());
  }
}

function registerMcpIpc(): void {
  ipcMain.handle('mcp:get-status', () => {
    return mcpHub.getStatusSnapshot();
  });

  ipcMain.handle('mcp:set-config', async (_event, patch?: { enabled?: boolean; port?: number }) => {
    if (patch && typeof patch.enabled === 'boolean') {
      mcpConfig.enabled = patch.enabled;
    }
    if (patch && typeof patch.port === 'number' && Number.isInteger(patch.port)) {
      if (patch.port >= 1024 && patch.port <= 65535) {
        mcpConfig.port = patch.port;
      }
    }
    saveMcpConfig(mcpConfig);
    await startOrRestartDedicatedMcpServer();
    return mcpHub.getStatusSnapshot();
  });
}

async function startEmbeddedServer(): Promise<number> {
  const expressApp = express();
  expressApp.use(express.json({ limit: '50mb' }));

  expressApp.get('/api/health', (_req, res) => {
    res.json({ ok: true, desktop: true, version: updaterState.currentVersion });
  });

  expressApp.post('/api/compile-font', async (req, res) => {
    try {
      const { metadata, glyphs, kerningPairs } = req.body ?? {};
      if (!metadata || !Array.isArray(glyphs)) {
        res.status(400).json({ error: 'חסרים נתוני פונט או רשימת גליפים תקינה.' });
        return;
      }
      const result = await compileAllFontFormats(
        metadata,
        glyphs,
        Array.isArray(kerningPairs) ? kerningPairs : []
      );
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'שגיאה בקומפילציית הפונט';
      console.error('compile-font error:', err);
      res.status(500).json({ error: message });
    }
  });

  expressApp.post('/api/recognize-glyphs', async (req, res) => {
    try {
      const { imageBase64, mimeType, expectedIds, hintLanguage } = req.body ?? {};
      if (!imageBase64 || !Array.isArray(expectedIds) || expectedIds.length === 0) {
        res.status(400).json({ error: 'נדרשת תמונה ורשימת תיבות לזיהוי תווים.' });
        return;
      }
      const cleanBase64 = String(imageBase64).replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      const labels = await recognizeAnnotatedGlyphs(
        cleanBase64,
        mimeType || 'image/png',
        expectedIds,
        hintLanguage || 'Hebrew and English'
      );
      res.json({ labels });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'שגיאה בזיהוי תווים באמצעות AI';
      console.error('recognize-glyphs error:', err);
      res.status(500).json({ error: message });
    }
  });

  attachMcpRoutes(expressApp, mcpHub, { exposeUiSyncRoutes: true });

  const appRoot = resolveAppRoot();
  const distDir = path.join(appRoot, 'dist');
  expressApp.use(express.static(distDir));
  expressApp.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });

  return await new Promise<number>((resolve, reject) => {
    const srv = expressApp.listen(0, '127.0.0.1', () => {
      httpServer = srv;
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        resolve(addr.port);
      } else {
        reject(new Error('Failed to bind embedded HTTP server port'));
      }
    });
    srv.on('error', reject);
  });
}

async function createWindow(port: number): Promise<void> {
  const appRoot = resolveAppRoot();
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'GlyphCraft Font Studio',
    backgroundColor: '#F8FAFC',
    show: false,
    webPreferences: {
      preload: path.join(appRoot, 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }: { url: string }) => {
    // Allow Firebase / Google OAuth popups inside Electron, open external links in system browser
    if (
      url.startsWith('https://accounts.google.com') ||
      url.includes('firebaseapp.com/__/auth') ||
      url.startsWith(`http://localhost:${port}`) ||
      url.startsWith(`http://127.0.0.1:${port}`)
    ) {
      return { action: 'allow' };
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://localhost:${port}`);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const fileArg = extractProjectPathFromArgv(commandLine);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (fileArg) {
        try {
          const loaded = readSafeProjectFile(fileArg);
          mainWindow.webContents.send('project:opened-from-os', loaded);
        } catch {
          // ignore malformed second-instance file
        }
      }
    } else if (fileArg) {
      pendingOpenProjectPath = fileArg;
    }
  });

  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (!/\.glyphcraft$/i.test(filePath)) return;
    if (mainWindow) {
      try {
        const loaded = readSafeProjectFile(filePath);
        mainWindow.webContents.send('project:opened-from-os', loaded);
      } catch {
        // ignore invalid file
      }
    } else {
      pendingOpenProjectPath = filePath;
    }
  });

  app.whenReady().then(async () => {
    setupAutoUpdaterEvents();
    registerUpdaterIpc();
    registerProjectFileIpc();
    registerMcpIpc();
    await startOrRestartDedicatedMcpServer();
    const port = await startEmbeddedServer();
    await createWindow(port);

    if (updaterConfig.autoCheck && updaterConfig.githubRepo) {
      setTimeout(() => {
        void performUpdateCheck();
      }, 4000);
    }

    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createWindow(port);
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    if (httpServer) {
      httpServer.close();
      httpServer = null;
    }
    if (mcpHttpServer) {
      mcpHttpServer.close();
      mcpHttpServer = null;
    }
  });
}
