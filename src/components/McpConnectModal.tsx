import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Plug,
  RefreshCw,
  ShieldOff,
  Terminal,
  X,
} from 'lucide-react';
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
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revokeMsg, setRevokeMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !status) return;
    setPortInput(String(status.port || 47831));
  }, [isOpen, status?.port]);

  useEffect(() => {
    if (!isOpen) setRevokeMsg(null);
  }, [isOpen]);

  if (!isOpen) return null;

  const isDesktop = Boolean(status?.isDesktop || window.glyphCraftDesktop?.isDesktop);
  const running = status ? status.running : true;
  const webOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const httpUrl = isDesktop
    ? status?.httpUrl || 'http://127.0.0.1:47831/mcp'
    : `${webOrigin}/mcp`;
  const stdioPath = status?.stdioScriptPath || 'dist-electron/mcp-server.cjs';
  const appExecPath = status?.appExecPath;
  const oauthClientCount = status?.oauthClientCount ?? 0;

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
        glyphcraft:
          isDesktop && appExecPath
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

  const handleRevokeAll = async () => {
    setRevoking(true);
    setRevokeMsg(null);
    try {
      const res = await fetch('/api/mcp/oauth/revoke-all', { method: 'POST' });
      if (res.ok) {
        setRevokeMsg(tr('כל החיבורים הפעילים נותקו.', 'All active connections were disconnected.'));
        onRefreshStatus();
      } else {
        setRevokeMsg(tr('לא ניתן היה לנתק את החיבורים כעת.', 'Could not disconnect right now.'));
      }
    } catch {
      setRevokeMsg(tr('שגיאת תקשורת בניתוק החיבורים.', 'Connection error while disconnecting.'));
    } finally {
      setRevoking(false);
    }
  };

  const steps = [
    {
      num: tr('א', '1'),
      content: (
        <>
          {tr('ב־Claude נכנסים ל־', 'In Claude, open ')}
          <span className="font-semibold underline underline-offset-4 decoration-[#9c8256]">
            Customize → Connectors
          </span>
          {tr(', לוחצים ', ', click ')}
          <strong className="font-bold text-[#2f2518]">Add</strong>
          {tr(' ובוחרים ', ' and select ')}
          <strong className="font-bold text-[#2f2518]">Add custom connector</strong>.
        </>
      ),
    },
    {
      num: tr('ב', '2'),
      content: (
        <div className="space-y-3">
          <div>
            {tr('מדביקים את הכתובת הזאת ולוחצים ', 'Paste this address and click ')}
            <strong className="font-bold text-[#2f2518]">Continue</strong>.
          </div>
          <div
            className="flex items-stretch border border-[#9d8150] bg-[#f5efe1] rounded-[3px] overflow-hidden"
            dir="ltr"
          >
            <input
              type="text"
              readOnly
              value={httpUrl}
              onFocus={(e) => e.currentTarget.select()}
              aria-label={tr('כתובת MCP להעתקה', 'MCP URL to copy')}
              className="flex-1 min-w-0 px-3 py-2.5 text-xs sm:text-[13px] font-mono text-[#2f2518] bg-transparent focus:outline-none select-all"
            />
            <button
              type="button"
              onClick={() => void copyText('main-url', httpUrl)}
              className="shrink-0 px-4 py-2 text-xs sm:text-[13px] font-bold text-[#4a371b] bg-[#efe5ce] hover:bg-[#e5d6b5] border-s border-[#9d8150] transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              {copiedKey === 'main-url' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                  <span>{tr('הועתק', 'Copied')}</span>
                </>
              ) : (
                <span>{tr('העתקה', 'Copy')}</span>
              )}
            </button>
          </div>
          {isDesktop && (
            <p className="text-[11px] text-[#7c694b] leading-relaxed">
              {tr(
                'בגרסת המחשב הכתובת היא מקומית (Localhost). לחיבור ישיר מתוך האפליקציה של Claude Desktop אפשר להשתמש גם ב"הגדרות מתקדמות" למטה.',
                'In the desktop app this is a local (localhost) URL. To connect directly to Claude Desktop, you can also use "Advanced settings" below.'
              )}
            </p>
          )}
        </div>
      ),
    },
    {
      num: tr('ג', '3'),
      content: (
        <>
          {tr('כותבים את השם ', 'Enter the name ')}
          <strong className="font-bold text-[#2f2518]">GlyphCraft</strong>
          {tr(' ולוחצים ', ' and click ')}
          <strong className="font-bold text-[#2f2518]">Add</strong>.{' '}
          {tr('את שאר ההגדרות Claude ממלא לבד.', 'Claude fills in the rest automatically.')}
        </>
      ),
    },
    {
      num: tr('ד', '4'),
      content: (
        <>
          {tr('לוחצים ', 'Click ')}
          <strong className="font-bold text-[#2f2518]">Connect</strong>
          {tr(
            ', מאשרים את החיבור ל־GlyphCraft — וזהו, מוכן לעבודה.',
            ', approve the connection to GlyphCraft — and you are ready.'
          )}
        </>
      ),
    },
  ];

  const promptExamples = [
    tr(
      '״בדוק את האות למד. למה הרווח שלה לא מאוזן, ותקן אותו״',
      '“Inspect the letter Lamed. Why is its spacing unbalanced, and fix it”'
    ),
    tr(
      '״אזן את הרווחים והקרנינג האופטי בין כל האותיות בפונט״',
      '“Balance optical spacing and kerning across all glyphs in the font”'
    ),
    tr(
      '״מזג את החלקים המפוצלים של האות שׁ לאות אחת נקייה״',
      '“Merge the split parts of the glyph Shin into one clean character”'
    ),
    tr(
      '״אילו אותיות, סימני ניקוד או טעמים חסרים כרגע בפונט?״',
      '“Which letters, niqqud, or cantillation marks are currently missing?”'
    ),
    tr(
      '״קמפל את הפונט ל־OTF ו־TTF והרץ בדיקת איכות מלאה״',
      '“Compile the font to OTF and TTF and run a full quality check”'
    ),
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/65 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      dir={dir}
      onClick={onClose}
    >
      <div
        className="bg-[#faf7f0] border border-[#b89d72] rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="px-5 py-3 bg-[#f3ecdc] border-b border-[#d4c2a1] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Plug className="w-4 h-4 text-[#6b4f26]" />
            <h2 className="text-sm font-bold text-[#2f2518]">
              {tr('חיבור GlyphCraft ל־Claude (MCP מובנה)', 'Connect GlyphCraft to Claude (Built-in MCP)')}
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold rounded border ${
                running
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-zinc-100 text-zinc-600 border-zinc-300'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${running ? 'bg-emerald-500' : 'bg-zinc-400'}`}
              />
              {running ? tr('פעיל', 'Active') : tr('מושהה', 'Paused')}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {oauthClientCount > 0 && (
              <button
                type="button"
                disabled={revoking}
                onClick={() => void handleRevokeAll()}
                className="px-2.5 py-1 text-[11px] font-semibold border border-red-200 bg-white hover:bg-red-50 text-red-700 rounded flex items-center gap-1 disabled:opacity-50 cursor-pointer"
              >
                <ShieldOff className="w-3 h-3" />
                <span>
                  {tr(
                    `נתק חיבורים (${oauthClientCount})`,
                    `Disconnect (${oauthClientCount})`
                  )}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onRefreshStatus}
              className="px-2.5 py-1 text-[11px] font-medium border border-[#c8b38c] bg-[#fffdf8] hover:bg-[#f5efe1] text-[#4a371b] rounded flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{tr('רענן', 'Refresh')}</span>
            </button>

            {isDesktop && onUpdateDesktopConfig && (
              <button
                type="button"
                onClick={() => void onUpdateDesktopConfig({ enabled: !running })}
                className="px-2.5 py-1 text-[11px] font-semibold border border-[#8a6b38] bg-[#5c431f] hover:bg-[#4a3517] text-[#fffdf8] rounded cursor-pointer"
              >
                {running ? tr('השהה שרת', 'Pause') : tr('הפעל שרת', 'Start')}
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#6b5a42] hover:text-[#2f2518] hover:bg-[#e8dcc2] rounded transition-colors cursor-pointer"
              aria-label={tr('סגור', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5">
          {revokeMsg && (
            <div className="px-3.5 py-2 text-xs font-medium bg-[#efe5ce] border border-[#c4a977] text-[#3f301a] rounded">
              {revokeMsg}
            </div>
          )}

          {/* Reference-style framed 3-column guide */}
          <div className="border-2 border-[#6b4f26] p-1 bg-[#fffdf8] shadow-sm">
            <div className="border border-[#b89d72] px-5 py-6 sm:px-7 sm:py-7">
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.95fr_1fr] gap-7 lg:gap-0 items-start">
                {/* Column 1 (Right in RTL / Left in LTR): How it works */}
                <section className="lg:pe-6 lg:border-e border-[#d6c5a7] space-y-4">
                  <h3 className="text-center text-base font-bold text-[#5c431f] pb-2 border-b border-[#b89d72]">
                    {tr('איך עובדים', 'How it works')}
                  </h3>
                  <div className="space-y-3.5 text-[13px] leading-relaxed text-[#3f3222]">
                    <p>
                      {tr(
                        'פותחים את GlyphCraft עם הפונט שלך, ומשאירים את החלון פתוח כל זמן שהעוזר עובד.',
                        'Open GlyphCraft with your font and keep the window open while Claude works.'
                      )}
                    </p>
                    <p>
                      {tr(
                        'כל שינוי מופיע על המסך ברגע שהוא נעשה, ו״ביטול״ (Ctrl+Z) מחזיר אותו.',
                        'Every change appears live on screen as soon as it is made, and Undo (Ctrl+Z) reverts it.'
                      )}
                    </p>
                    <p>
                      {tr(
                        'הפונט נשמר כשאתם שומרים, או כשאתם מבקשים מהעוזר לשמור או לקמפל.',
                        'Your font is saved when you save, or when you ask Claude to save or compile.'
                      )}
                    </p>
                    <p>
                      {tr(
                        'נתוני הגליפים שהעוזר קורא נשלחים לספק שמפעיל אותו, כמו Anthropic.',
                        'Glyph data that the assistant reads is sent to its provider, such as Anthropic.'
                      )}
                    </p>
                  </div>
                </section>

                {/* Column 2 (Center): Claude Setup Steps */}
                <section className="lg:px-8 space-y-5">
                  <div className="flex justify-center">
                    <div className="border-2 border-[#7b5d2d] p-0.5 bg-[#fffdf8]">
                      <div className="border border-[#b89d72] px-9 py-2.5">
                        <h3 className="text-2xl font-serif font-bold tracking-tight text-[#4f3918]">
                          Claude
                        </h3>
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-[#dfd0b4]">
                    {steps.map((step) => (
                      <div key={step.num} className="py-4 first:pt-2 flex items-start gap-4">
                        <span className="shrink-0 w-7 text-center text-xl font-serif font-bold text-[#8a6b38] leading-snug">
                          {step.num}
                        </span>
                        <div className="flex-1 min-w-0 text-[13.5px] leading-relaxed text-[#2f2518]">
                          {step.content}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="pt-3 border-t border-[#dfd0b4] text-center space-y-3">
                    <p className="text-xs leading-relaxed text-[#7c694b] max-w-md mx-auto">
                      {tr(
                        'בחשבון חינמי של Claude אפשר להוסיף חיבור אחד כזה. בחשבון של צוות או ארגון, בעל החשבון מוסיף אותו, ואז כל אחד לוחץ Connect אצלו.',
                        'On a free Claude account you can add one custom connector. On team or org accounts, an admin adds it once and each member clicks Connect.'
                      )}
                    </p>
                    <p className="text-sm font-bold text-[#4f3918]">
                      {tr(
                        'אין שום מפתח או סיסמה להעתיק.',
                        'No API key or password to copy.'
                      )}
                    </p>
                  </div>
                </section>

                {/* Column 3 (Left in RTL / Right in LTR): What you can ask */}
                <section className="lg:ps-6 lg:border-s border-[#d6c5a7] space-y-4">
                  <h3 className="text-center text-base font-bold text-[#5c431f] pb-2 border-b border-[#b89d72]">
                    {tr('מה אפשר לבקש', 'What you can ask')}
                  </h3>
                  <div className="space-y-3.5 text-[13px] leading-relaxed text-[#3f3222]">
                    {promptExamples.map((example, idx) => (
                      <p key={idx}>{example}</p>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          </div>

          {/* Active workspace summary bar */}
          {status?.workspaceSummary && (
            <div className="px-4 py-2.5 bg-[#f5efe1] border border-[#d6c5a7] rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-[#4a3d2d]">
              <div className="tabular-nums">
                {tr('פרויקט פעיל:', 'Active project:')}{' '}
                <strong className="text-[#2f2518]">{status.workspaceSummary.projectName}</strong>
                {' · '}
                {status.workspaceSummary.enabledGlyphCount}/{status.workspaceSummary.glyphCount}{' '}
                {tr('אותיות', 'glyphs')}
                {' · '}
                {status.workspaceSummary.kernPairCount} {tr('זוגות קרנינג', 'kern pairs')}
              </div>
              <div className="tabular-nums text-[#6d5b42]">
                {oauthClientCount > 0
                  ? tr(`מחוברים כעת: ${oauthClientCount} מחברי Claude`, `Connected: ${oauthClientCount} Claude connector(s)`)
                  : tr('אין מחברי Claude מאושרים כרגע', 'No authorized Claude connectors yet')}
              </div>
            </div>
          )}

          {/* Collapsible Advanced Settings (CLI, local desktop bridge, mcp-remote, port) */}
          <div className="border border-[#d4c2a1] rounded-lg bg-[#fffdf8] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-3 text-xs font-semibold text-[#4a371b] hover:bg-[#f5efe1] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Terminal className="w-3.5 h-3.5 text-[#8a6b38]" />
                <span>
                  {tr(
                    'הגדרות מתקדמות (Claude Code / Claude Desktop מקומי / פורט)',
                    'Advanced settings (Claude Code / Local Claude Desktop / Port)'
                  )}
                </span>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[#8a6b38] transition-transform ${
                  showAdvanced ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showAdvanced && (
              <div className="p-4 pt-3 border-t border-[#e5d8be] space-y-4 text-xs">
                {isDesktop && onUpdateDesktopConfig && (
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3 border border-[#dfd0b4] rounded-lg bg-[#faf7f0]">
                    <div>
                      <div className="font-semibold text-[#2f2518]">
                        {tr('פורט מקומי קבוע (Localhost)', 'Fixed local port (Localhost)')}
                      </div>
                      <div className="text-[11px] text-[#6d5b42]">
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
                        className="w-24 px-2.5 py-1.5 text-xs font-mono border border-[#c8b38c] bg-white rounded focus:outline-none focus:border-[#6b4f26]"
                      />
                      <button
                        type="button"
                        disabled={savingPort}
                        onClick={() => void handleSavePort()}
                        className="px-3 py-1.5 text-xs font-semibold bg-[#5c431f] hover:bg-[#4a3517] text-white rounded disabled:opacity-50 cursor-pointer"
                      >
                        {savingPort ? tr('שומר...', 'Saving...') : tr('החל פורט', 'Apply Port')}
                      </button>
                    </div>
                  </div>
                )}

                {/* Claude Code CLI */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#2f2518]">
                      {tr('1. חיבור מהיר ל-Claude Code (פקודת טרמינל אחת)', '1. Quick connect for Claude Code (single terminal command)')}
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText('claude-code', claudeCodeHttpCmd)}
                      className="px-2 py-1 text-[11px] font-medium border border-[#c8b38c] bg-white hover:bg-[#f5efe1] rounded flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'claude-code' ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedKey === 'claude-code' ? tr('הועתק', 'Copied') : tr('העתק', 'Copy')}</span>
                    </button>
                  </div>
                  <pre dir="ltr" className="p-2.5 text-[11px] font-mono bg-zinc-900 text-zinc-100 rounded overflow-x-auto">
                    {claudeCodeHttpCmd}
                  </pre>
                </div>

                {/* Claude Desktop direct stdio bridge */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[#2f2518]">
                        {tr(
                          '2. הגדרה ל-Claude Desktop (claude_desktop_config.json) — גשר מובנה ישיר',
                          '2. Claude Desktop config (claude_desktop_config.json) — direct built-in bridge'
                        )}
                      </div>
                      <div className="text-[11px] text-[#6d5b42]">
                        {tr('עובד ישירות מול התוכנה הפתוחה וגם על קובצי ', 'Works live with the open app and directly on ')}
                        <code className="font-mono">.glyphcraft</code>
                        {tr(' כשהתוכנה סגורה.', ' files when closed.')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText('stdio-cfg', claudeDesktopStdioConfig)}
                      className="px-2 py-1 text-[11px] font-medium border border-[#c8b38c] bg-white hover:bg-[#f5efe1] rounded flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'stdio-cfg' ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedKey === 'stdio-cfg' ? tr('הועתק', 'Copied') : tr('העתק JSON', 'Copy JSON')}</span>
                    </button>
                  </div>
                  <pre dir="ltr" className="p-2.5 text-[11px] font-mono bg-[#faf7f0] border border-[#dfd0b4] text-[#2f2518] rounded overflow-x-auto">
                    {claudeDesktopStdioConfig}
                  </pre>
                </div>

                {/* mcp-remote fallback */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#2f2518]">
                      {tr('3. חיבור HTTP אוניברסלי (mcp-remote / SSE: ', '3. Universal HTTP connection (mcp-remote / SSE: ')}
                      <span className="font-mono">/sse</span>)
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText('http-cfg', claudeDesktopHttpConfig)}
                      className="px-2 py-1 text-[11px] font-medium border border-[#c8b38c] bg-white hover:bg-[#f5efe1] rounded flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'http-cfg' ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedKey === 'http-cfg' ? tr('הועתק', 'Copied') : tr('העתק JSON', 'Copy JSON')}</span>
                    </button>
                  </div>
                  <pre dir="ltr" className="p-2.5 text-[11px] font-mono bg-[#faf7f0] border border-[#dfd0b4] text-[#2f2518] rounded overflow-x-auto">
                    {claudeDesktopHttpConfig}
                  </pre>
                </div>
              </div>
            )}
          </div>

          {/* Recent Claude activity */}
          {status?.activityLog && status.activityLog.length > 0 && (
            <div className="space-y-2 border border-[#d4c2a1] rounded-lg p-4 bg-[#fffdf8]">
              <h3 className="text-xs font-bold text-[#4a371b]">
                {tr('פעילות אחרונה מ-Claude', 'Recent Claude Activity')}
              </h3>
              <div className="divide-y divide-[#efe5ce] max-h-36 overflow-y-auto text-xs">
                {status.activityLog.map((item) => (
                  <div key={item.id} className="py-1.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          item.ok ? 'bg-emerald-500' : 'bg-red-500'
                        }`}
                      />
                      <span className="font-mono font-semibold text-[#2f2518]">{item.toolName}</span>
                      <span className="text-[#5e503c] truncate">{item.summary}</span>
                    </div>
                    <span className="text-[11px] font-mono text-[#8b7a62] shrink-0" dir="ltr">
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
