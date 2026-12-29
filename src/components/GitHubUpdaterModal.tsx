import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  GitBranch,
  RefreshCw,
  RotateCw,
  X,
  AlertCircle,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { DesktopUpdaterState } from '../types/desktop';

interface GitHubUpdaterModalProps {
  isOpen: boolean;
  desktopState: DesktopUpdaterState | null;
  onDesktopStateChange: (next: DesktopUpdaterState) => void;
  onClose: () => void;
}

interface WebReleaseResult {
  version: string;
  notes: string | null;
  releaseUrl: string;
  exeUrl: string | null;
  exeName: string | null;
}

const WEB_REPO_STORAGE_KEY = 'glyphcraft_github_repo';

function normalizeRepoSlug(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/github\.com[/:]([^/\s]+)\/([^/\s?#]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (urlMatch) {
    return `${urlMatch[1]}/${urlMatch[2]}`;
  }
  const slugMatch = trimmed.replace(/^\/+|\/+$/g, '').match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  return slugMatch ? `${slugMatch[1]}/${slugMatch[2]}` : '';
}

export const GitHubUpdaterModal: React.FC<GitHubUpdaterModalProps> = ({
  isOpen,
  desktopState,
  onDesktopStateChange,
  onClose,
}) => {
  const { tr, dir } = useI18n();
  const bridge = typeof window !== 'undefined' ? window.glyphCraftDesktop : undefined;
  const isDesktop = Boolean(bridge?.isDesktop);

  const [repoInput, setRepoInput] = useState('');
  const [webChecking, setWebChecking] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [webRelease, setWebRelease] = useState<WebReleaseResult | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setWebError(null);
    if (isDesktop && desktopState) {
      setRepoInput(desktopState.githubRepo || '');
    } else if (!isDesktop) {
      try {
        setRepoInput(localStorage.getItem(WEB_REPO_STORAGE_KEY) || '');
      } catch {
        setRepoInput('');
      }
    }
  }, [isOpen, isDesktop, desktopState?.githubRepo]);

  if (!isOpen) return null;

  const handleDesktopCheck = async () => {
    if (!bridge) return;
    const next = await bridge.checkForUpdates(repoInput);
    onDesktopStateChange(next);
  };

  const handleDesktopToggleAutoCheck = async (checked: boolean) => {
    if (!bridge) return;
    const next = await bridge.setUpdaterConfig({
      githubRepo: repoInput,
      autoCheck: checked,
    });
    onDesktopStateChange(next);
  };

  const handleDesktopDownload = async () => {
    if (!bridge) return;
    const next = await bridge.downloadUpdate();
    onDesktopStateChange(next);
  };

  const handleDesktopInstall = async () => {
    if (!bridge) return;
    const res = await bridge.installUpdate();
    if (!res.ok && res.error && desktopState) {
      onDesktopStateChange({ ...desktopState, status: 'error', error: res.error });
    }
  };

  const handleWebCheck = async () => {
    const slug = normalizeRepoSlug(repoInput);
    if (!slug) {
      setWebError(
        tr(
          'הזן מאגר GitHub תקין בפורמט owner/repo (או הדבק כתובת מלאה מ-GitHub).',
          'Enter a valid GitHub repository as owner/repo (or paste a full GitHub URL).'
        )
      );
      return;
    }
    try {
      localStorage.setItem(WEB_REPO_STORAGE_KEY, slug);
    } catch {
      // Ignore storage error
    }
    setRepoInput(slug);
    setWebChecking(true);
    setWebError(null);
    setWebRelease(null);
    try {
      const res = await fetch(`https://api.github.com/repos/${slug}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' },
      });
      if (res.status === 404) {
        setWebError(
          tr(
            'עדיין לא פורסם Release ב-GitHub למאגר זה (יש להריץ Release או לדחוף תגית v1.10.0).',
            'No GitHub Release published for this repository yet (create a release or push a v1.10.0 tag).'
          )
        );
        return;
      }
      if (!res.ok) {
        throw new Error(
          tr(`שגיאה בבדיקה מול GitHub (${res.status})`, `GitHub check failed (${res.status})`)
        );
      }
      const data = (await res.json()) as {
        tag_name?: string;
        name?: string;
        body?: string;
        html_url?: string;
        assets?: Array<{ name: string; browser_download_url: string }>;
      };
      const assets = Array.isArray(data.assets) ? data.assets : [];
      const setupAsset =
        assets.find((a) => /(setup|installer).*\.exe$/i.test(a.name)) ??
        assets.find((a) => /\.exe$/i.test(a.name)) ??
        null;
      setWebRelease({
        version: String(data.tag_name || data.name || '').replace(/^v/i, ''),
        notes: data.body ? data.body.trim() : null,
        releaseUrl: data.html_url || `https://github.com/${slug}/releases`,
        exeUrl: setupAsset?.browser_download_url || null,
        exeName: setupAsset?.name || null,
      });
    } catch (err) {
      setWebError(
        err instanceof Error
          ? err.message
          : tr('שגיאה בגישה ל-GitHub Releases', 'Failed to reach GitHub Releases')
      );
    } finally {
      setWebChecking(false);
    }
  };

  const status = desktopState?.status ?? 'idle';
  const busy = status === 'checking' || status === 'downloading' || webChecking;

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      dir={dir}
      onClick={onClose}
    >
      <div
        className="bg-white border border-zinc-200 rounded-2xl w-full max-w-xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <GitBranch className="w-5 h-5 text-[#2563EB]" />
            <div>
              <h2 className="text-base font-semibold text-zinc-950">
                {tr('עדכון תוכנה אוטומטי מ-GitHub', 'GitHub Auto-Updater')}
              </h2>
              <p className="text-xs text-zinc-500">
                {tr(
                  'בדיקת גרסאות חדשות ישירות מ-GitHub Releases והתקנה בלחיצת כפתור',
                  'Check for new releases directly from GitHub Releases and install in one click'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg transition-colors"
            aria-label={tr('סגור', 'Close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-sm">
          {/* Current Version Card */}
          <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs text-zinc-500">{tr('גרסה מותקנת כעת', 'Installed version')}</div>
              <div className="text-base font-bold text-zinc-950 font-mono tabular-nums mt-0.5">
                v{desktopState?.currentVersion || import.meta.env.VITE_APP_VERSION || '1.10.0'}
              </div>
            </div>
            <div className="text-end text-xs text-zinc-600">
              {isDesktop
                ? desktopState?.isPortable
                  ? tr('אפליקציית Windows (Portable EXE)', 'Windows App (Portable EXE)')
                  : desktopState?.isPackaged
                    ? tr('אפליקציית Windows מותקנת (עדכון אוטומטי מלא)', 'Installed Windows App (full auto-update)')
                    : tr('מצב פיתוח Desktop', 'Desktop Dev Mode')
                : tr('גרסת דפדפן (Web)', 'Browser Version (Web)')}
            </div>
          </div>

          {/* GitHub Repository Config */}
          <div className="space-y-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-zinc-800">
                {tr('מאגר GitHub לעדכונים (owner/repo או קישור מלא)', 'GitHub repository (owner/repo or full URL)')}
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="username/GlyphCraft-Font-Studio"
                  className="flex-1 px-3 py-2 text-xs font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void (isDesktop ? handleDesktopCheck() : handleWebCheck())}
                  className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  <span>{busy ? tr('בודק...', 'Checking...') : tr('בדוק עדכונים עכשיו', 'Check Now')}</span>
                </button>
              </div>
            </label>

            {isDesktop && (
              <label className="flex items-center gap-2 text-xs text-zinc-700 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={desktopState?.autoCheck ?? true}
                  onChange={(e) => void handleDesktopToggleAutoCheck(e.target.checked)}
                  className="accent-[#2563EB] rounded"
                />
                <span>{tr('בדוק עדכונים אוטומטית בכל פתיחה של התוכנה', 'Automatically check for updates on startup')}</span>
              </label>
            )}
          </div>

          {/* Desktop Updater States */}
          {isDesktop && desktopState && (
            <div className="space-y-3">
              {status === 'up-to-date' && !desktopState.error && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex items-center gap-2.5 text-xs text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{tr('התוכנה מעודכנת לגרסה האחרונה הזמינה ב-GitHub.', 'You are running the latest version available on GitHub.')}</span>
                </div>
              )}

              {desktopState.error && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{desktopState.error}</span>
                </div>
              )}

              {(status === 'available' || status === 'downloading' || status === 'downloaded') &&
                desktopState.availableVersion && (
                  <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-blue-950">
                          {tr(`זמינה גרסה חדשה: v${desktopState.availableVersion}`, `New version available: v${desktopState.availableVersion}`)}
                        </div>
                        {desktopState.downloadAssetName && (
                          <div className="text-[11px] text-blue-800/80 font-mono mt-0.5">
                            {desktopState.downloadAssetName}
                          </div>
                        )}
                      </div>
                      {desktopState.releaseUrl && (
                        <button
                          type="button"
                          onClick={() => void bridge?.openExternalUrl(desktopState.releaseUrl!)}
                          className="text-xs text-[#1D4ED8] hover:underline flex items-center gap-1"
                        >
                          <span>{tr('צפה ב-GitHub', 'View on GitHub')}</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {desktopState.releaseNotes && (
                      <div className="text-xs text-zinc-700 bg-white border border-blue-100 rounded-lg p-2.5 max-h-28 overflow-y-auto whitespace-pre-wrap">
                        {desktopState.releaseNotes}
                      </div>
                    )}

                    {status === 'downloading' && (
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs text-blue-900 font-medium">
                          <span>{tr('מוריד עדכון מ-GitHub...', 'Downloading update from GitHub...')}</span>
                          <span className="font-mono tabular-nums">
                            {desktopState.downloadProgress}%
                          </span>
                        </div>
                        <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#2563EB] transition-all duration-150"
                            style={{ width: `${desktopState.downloadProgress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {status === 'available' && (
                      <button
                        type="button"
                        onClick={() => void handleDesktopDownload()}
                        className="w-full py-2.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center justify-center gap-2"
                      >
                        <Download className="w-4 h-4" />
                        <span>{tr(`הורד והכן עדכון (v${desktopState.availableVersion})`, `Download update (v${desktopState.availableVersion})`)}</span>
                      </button>
                    )}

                    {status === 'downloaded' && (
                      <div className="space-y-2">
                        <div className="text-xs text-emerald-800 font-medium flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          <span>
                            {desktopState.isPortable
                              ? tr('העדכון הורד בהצלחה לתיקיית ההורדות.', 'Update downloaded to your Downloads folder.')
                              : tr('העדכון הורד בהצלחה ומוכן להתקנה.', 'Update downloaded and ready to install.')}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDesktopInstall()}
                          className="w-full py-2.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors flex items-center justify-center gap-2"
                        >
                          <RotateCw className="w-4 h-4" />
                          <span>
                            {desktopState.isPortable
                              ? tr('פתח קובץ גרסה חדשה', 'Open new version file')
                              : tr('התקן עדכון והפעל מחדש עכשיו', 'Install update & restart now')}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
            </div>
          )}

          {/* Browser Fallback State */}
          {!isDesktop && (
            <div className="space-y-3">
              {webError && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{webError}</span>
                </div>
              )}

              {webRelease && (
                <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-blue-950">
                      {tr(`הגרסה האחרונה ב-GitHub: v${webRelease.version}`, `Latest on GitHub: v${webRelease.version}`)}
                    </span>
                    <a
                      href={webRelease.releaseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-[#1D4ED8] hover:underline flex items-center gap-1"
                    >
                      <span>{tr('דף השחרור', 'Release page')}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  {webRelease.notes && (
                    <div className="text-xs text-zinc-700 bg-white border border-blue-100 rounded-lg p-2.5 max-h-28 overflow-y-auto whitespace-pre-wrap">
                      {webRelease.notes}
                    </div>
                  )}
                  {webRelease.exeUrl && (
                    <a
                      href={webRelease.exeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span>{tr(`הורד תוכנה מעודכנת (${webRelease.exeName})`, `Download installer (${webRelease.exeName})`)}</span>
                    </a>
                  )}
                </div>
              )}
            </div>
          )}

          <p className="text-[11px] text-zinc-500 leading-relaxed border-t border-zinc-200 pt-3">
            {tr(
              'בכל ייצוא או דחיפה לענף הראשי ב-GitHub, פעולת ',
              'On every push to the main branch on GitHub, '
            )}
            <code className="font-mono bg-zinc-100 px-1 rounded">Build Windows EXE</code>{' '}
            {tr(
              'בונה את קובץ ההתקנה ומפרסמת אוטומטית גרסה חדשה ב-GitHub Releases (או לפי מספר גרסה שתזין ידנית). התוכנה המותקנת ב-Windows תזהה ותתקין אותה אוטומטית.',
              'builds the installer and publishes a new release automatically to GitHub Releases. The installed Windows app detects and installs updates automatically.'
            )}
          </p>
        </div>
      </div>
    </div>
  );
};
