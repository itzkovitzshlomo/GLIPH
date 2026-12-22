import React, { useEffect, useState } from 'react';
import { Check, Copy, Plug, RefreshCw, Terminal, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { McpServerStatusSnapshot } from '../../server/mcpTypes';

interface McpConnectModalProps {
  isOpen: boolean;
  status: McpServerStatusSnapshot | null;
  onRefreshStatus: () => void;
  onUpdateDesktopConfig?: (patch: { enabled?: boolean; port?: number }) => Promise<void>;
  onClose: () => void;
}

export const McpConnectModal: React.FC<McpConnectModalProps> = ({
  isOpen,
  status,
  onRefreshStatus,
  onUpdateDesktopConfig,
  onClose,
}) => {
  const { tr, dir } = useI18n();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [portInput, setPortInput] = useState('47831');
  const [savingPort, setSavingPort] = useState(false);

  useEffect(() => {
    if (!isOpen || !status) return;
    setPortInput(String(status.port || 47831));
  }, [isOpen, status?.port]);

  if (!isOpen) return null;

  const isDesktop = Boolean(status?.isDesktop || window.glyphCraftDesktop?.isDesktop);
  const running = status ? status.running : true;
  const httpUrl =
    status?.httpUrl ||
    (typeof window !== 'undefined' ? `${window.location.origin}/mcp` : 'http://localhost:3000/mcp');
  const stdioPath = status?.stdioScriptPath || 'dist-electron/mcp-server.cjs';
  const appExecPath = status?.appExecPath;

  const claudeCodeHttpCmd = `claude mcp add --transport http glyphcraft ${httpUrl}`;

  const claudeDesktopHttpConfig = JSON.stringify(
    {
      mcpServers: {
        glyphcraft: {
          command: 'npx',
          args: ['-y', 'mcp-remote', httpUrl],
        },
      },
    },
    null,
    2
  );

  const claudeDesktopStdioConfig = JSON.stringify(
    {
      mcpServers: {
        glyphcraft: isDesktop && appExecPath
          ? {
              command: appExecPath,
              args: [stdioPath],
              env: {
                ELECTRON_RUN_AS_NODE: '1',
                GLYPHCRAFT_MCP_URL: httpUrl,
              },
            }
          : {
              command: 'node',
              args: [stdioPath],
              env: {
                GLYPHCRAFT_MCP_URL: httpUrl,
              },
            },
      },
    },
    null,
    2
  );

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSavePort = async () => {
    if (!onUpdateDesktopConfig) return;
    const parsed = Number.parseInt(portInput, 10);
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) return;
    setSavingPort(true);
    try {
      await onUpdateDesktopConfig({ port: parsed, enabled: true });
    } finally {
      setSavingPort(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      dir={dir}
      onClick={onClose}
    >
      <div
        className="bg-white border border-zinc-200 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Plug className="w-5 h-5 text-[#2563EB]" />
            <div>
              <h2 className="text-base font-semibold text-zinc-950">
                {tr('חיבור רציף ל-Claude (MCP מובנה)', 'Continuous Claude Integration (Built-in MCP)')}
              </h2>
              <p className="text-xs text-zinc-500">
                {tr(
                  'מאפשר ל-Claude לקרוא, לתקן אותיות, לחבר חלקים, לכוונן קרנינג ולקמפל פונטים בזמן אמת',
                  'Lets Claude inspect, refine glyphs, merge parts, tune kerning, and compile fonts in real time'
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
        <div className="p-6 overflow-y-auto space-y-5 text-sm">
          {/* Live Status Card */}
          <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    running ? 'bg-emerald-500' : 'bg-zinc-400'
                  }`}
                />
                <span className="text-sm font-semibold text-zinc-900">
                  {running ? tr('שרת ה-MCP פעיל ומוכן לעבודה', 'MCP server is running and ready') : tr('שרת ה-MCP מושהה', 'MCP server is paused')}
                </span>
              </div>
              <div className="text-xs text-zinc-600 font-mono" dir="ltr">
                {httpUrl}
              </div>
              {status?.workspaceSummary && (
                <div className="text-xs text-zinc-500 tabular-nums pt-0.5">
                  {tr('פרויקט פעיל:', 'Active project:')}{' '}
                  <span className="font-medium text-zinc-800">{status.workspaceSummary.projectName}</span>
                  {' · '}
                  {status.workspaceSummary.enabledGlyphCount}/{status.workspaceSummary.glyphCount} {tr('אותיות', 'glyphs')}
                  {' · '}
                  {status.workspaceSummary.kernPairCount} {tr('זוגות קרנינג', 'kern pairs')}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onRefreshStatus}
                className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 rounded-lg flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{tr('רענן', 'Refresh')}</span>
              </button>

              {isDesktop && onUpdateDesktopConfig && (
                <button
                  type="button"
                  onClick={() => void onUpdateDesktopConfig({ enabled: !running })}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                    running
                      ? 'border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800'
                      : 'border-[#2563EB] bg-[#2563EB] text-white'
                  }`}
                >
                  {running ? tr('השהה שרת', 'Pause Server') : tr('הפעל שרת', 'Start Server')}
                </button>
              )}
            </div>
          </div>

          {isDesktop && onUpdateDesktopConfig && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border border-zinc-200 rounded-xl bg-white">
              <div>
                <div className="text-xs font-semibold text-zinc-800">
                  {tr('פורט מקומי קבוע (Localhost)', 'Fixed local port (Localhost)')}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {tr(
                    'פורט קבוע מאפשר ל-Claude להישאר מחובר אוטומטית בכל פתיחה מחדש של התוכנה',
                    'A fixed port keeps Claude connected automatically every time the app restarts'
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2" dir="ltr">
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                  className="w-24 px-2.5 py-1.5 text-xs font-mono border border-zinc-300 rounded-lg focus:outline-none focus:border-[#2563EB]"
                />
                <button
                  type="button"
                  disabled={savingPort}
                  onClick={() => void handleSavePort()}
                  className="px-3 py-1.5 text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg disabled:opacity-50"
                >
                  {savingPort ? tr('שומר...', 'Saving...') : tr('החל פורט', 'Apply Port')}
                </button>
              </div>
            </div>
          )}

          {/* Option 1: Claude Code CLI */}
          <div className="space-y-2 border border-zinc-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#2563EB]" />
                <h3 className="text-xs font-semibold text-zinc-900">
                  {tr('1. חיבור מהיר ל-Claude Code (פקודת טרמינל אחת)', '1. Quick connect for Claude Code (single terminal command)')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => void copyText('claude-code', claudeCodeHttpCmd)}
                className="px-2.5 py-1 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-md flex items-center gap-1"
              >
                {copiedKey === 'claude-code' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'claude-code' ? tr('הועתק', 'Copied') : tr('העתק פקודה', 'Copy Command')}</span>
              </button>
            </div>
            <pre
              dir="ltr"
              className="p-3 text-xs font-mono bg-zinc-900 text-zinc-100 rounded-lg overflow-x-auto"
            >
              {claudeCodeHttpCmd}
            </pre>
          </div>

          {/* Option 2: Claude Desktop direct Stdio bridge (Zero npm / works with EXE!) */}
          <div className="space-y-2 border border-zinc-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-zinc-900">
                  {tr(
                    '2. הגדרה ל-Claude Desktop (claude_desktop_config.json) — גשר מובנה ישיר',
                    '2. Claude Desktop config (claude_desktop_config.json) — direct built-in bridge'
                  )}
                </h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {tr(
                    'עובד ישירות מול התוכנה הפתוחה, וגם ישירות על קובצי ',
                    'Works live with the open app, and directly on '
                  )}
                  <code className="font-mono">.glyphcraft</code>{' '}
                  {tr('כשהתוכנה סגורה.', 'files even when closed.')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void copyText('stdio-cfg', claudeDesktopStdioConfig)}
                className="px-2.5 py-1 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-md flex items-center gap-1 shrink-0"
              >
                {copiedKey === 'stdio-cfg' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'stdio-cfg' ? tr('הועתק', 'Copied') : tr('העתק JSON', 'Copy JSON')}</span>
              </button>
            </div>
            <pre
              dir="ltr"
              className="p-3 text-[11px] font-mono bg-zinc-50 border border-zinc-200 text-zinc-800 rounded-lg overflow-x-auto leading-relaxed"
            >
              {claudeDesktopStdioConfig}
            </pre>
          </div>

          {/* Option 3: HTTP mcp-remote fallback */}
          <div className="space-y-2 border border-zinc-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-zinc-900">
                {tr('3. חיבור HTTP אוניברסלי (mcp-remote / SSE: ', '3. Universal HTTP connection (mcp-remote / SSE: ')}
                <span className="font-mono">/sse</span>)
              </h3>
              <button
                type="button"
                onClick={() => void copyText('http-cfg', claudeDesktopHttpConfig)}
                className="px-2.5 py-1 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-50 rounded-md flex items-center gap-1"
              >
                {copiedKey === 'http-cfg' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'http-cfg' ? tr('הועתק', 'Copied') : tr('העתק JSON', 'Copy JSON')}</span>
              </button>
            </div>
            <pre
              dir="ltr"
              className="p-3 text-[11px] font-mono bg-zinc-50 border border-zinc-200 text-zinc-800 rounded-lg overflow-x-auto leading-relaxed"
            >
              {claudeDesktopHttpConfig}
            </pre>
          </div>

          {/* Recent Claude Tool Activity */}
          {status?.activityLog && status.activityLog.length > 0 && (
            <div className="space-y-2 border border-zinc-200 rounded-xl p-4">
              <h3 className="text-xs font-semibold text-zinc-900">
                {tr('פעילות אחרונה מ-Claude', 'Recent Claude Activity')}
              </h3>
              <div className="divide-y divide-zinc-100 max-h-40 overflow-y-auto text-xs">
                {status.activityLog.map((item) => (
                  <div key={item.id} className="py-1.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          item.ok ? 'bg-emerald-500' : 'bg-red-500'
                        }`}
                      />
                      <span className="font-mono font-semibold text-zinc-800">{item.toolName}</span>
                      <span className="text-zinc-600 truncate">{item.summary}</span>
                    </div>
                    <span className="text-[11px] font-mono text-zinc-400 shrink-0" dir="ltr">
                      {new Date(item.at).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
