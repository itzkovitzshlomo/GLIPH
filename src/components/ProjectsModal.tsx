import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  FolderOpen,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
  Check,
  RefreshCw,
  HardDriveDownload,
  FileUp,
} from 'lucide-react';
import type { SavedProjectSummary } from '../lib/projectStorage';

interface ProjectsModalProps {
  isOpen: boolean;
  user: User | null;
  authReady: boolean;
  projects: SavedProjectSummary[];
  currentProjectId: string | null;
  currentProjectName: string;
  hasActiveGlyphs: boolean;
  isLoadingList: boolean;
  isSaving: boolean;
  loadingProjectId: string | null;
  errorMessage: string | null;
  noticeMessage: string | null;
  onClose: () => void;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onSaveProject: (name: string, asNew: boolean) => Promise<void>;
  onLoadProject: (projectId: string) => Promise<void>;
  onRenameProject: (projectId: string, nextName: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onSaveLocalFile: () => Promise<void>;
  onOpenLocalFile: () => void;
  currentLocalFileName?: string | null;
}

function formatHebrewDate(ms: number): string {
  try {
    return new Intl.DateTimeFormat('he-IL', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({
  isOpen,
  user,
  authReady,
  projects,
  currentProjectId,
  currentProjectName,
  hasActiveGlyphs,
  isLoadingList,
  isSaving,
  loadingProjectId,
  errorMessage,
  noticeMessage,
  onClose,
  onSignIn,
  onSignOut,
  onRefresh,
  onSaveProject,
  onLoadProject,
  onRenameProject,
  onDeleteProject,
  onSaveLocalFile,
  onOpenLocalFile,
  currentLocalFileName,
}) => {
  const [saveName, setSaveName] = useState(currentProjectName || 'פרויקט פונט חדש');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSaveName(currentProjectName || 'פרויקט פונט חדש');
      setRenamingId(null);
      setConfirmDeleteId(null);
    }
  }, [isOpen, currentProjectName]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="bg-white border border-zinc-200 rounded-2xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="w-5 h-5 text-[#2563EB]" />
            <div>
              <h2 className="text-base font-semibold text-zinc-950">פרויקטים שמורים</h2>
              <p className="text-xs text-zinc-500">
                שמירה וטעינה של פונטים, קווי מתאר, עובי, גדלים וקרנינג בענן
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg transition-colors"
            aria-label="סגור"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Local .glyphcraft Computer File Card */}
          <div className="bg-white border border-zinc-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="text-sm font-semibold text-zinc-900">קובץ פרויקט במחשב (.glyphcraft)</div>
              <div className="text-xs text-zinc-500">
                {currentLocalFileName
                  ? `קובץ פעיל: ${currentLocalFileName}`
                  : 'שמור את כל הפונט, הגליפים, התמונות והקרנינג בקובץ ייעודי של GlyphCraft לפתיחה מיידית בעתיד.'}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenLocalFile}
                className="px-3.5 py-2 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>פתח קובץ .glyphcraft</span>
              </button>
              <button
                type="button"
                disabled={!hasActiveGlyphs}
                onClick={() => void onSaveLocalFile()}
                className="px-3.5 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <HardDriveDownload className="w-3.5 h-3.5" />
                <span>שמור למחשב (.glyphcraft)</span>
              </button>
            </div>
          </div>

          {/* Auth Account Row */}
          <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            {!authReady ? (
              <span className="text-xs text-zinc-500">טוען פרטי חשבון...</span>
            ) : user ? (
              <>
                <div className="space-y-0.5">
                  <div className="text-sm font-medium text-zinc-900">
                    {user.displayName || user.email}
                  </div>
                  {user.displayName && user.email && (
                    <div className="text-xs text-zinc-500 font-mono" dir="ltr">
                      {user.email}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onRefresh()}
                    disabled={isLoadingList}
                    className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingList ? 'animate-spin' : ''}`} />
                    <span>רענן</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSignOut()}
                    className="px-3 py-1.5 text-xs font-medium border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 rounded-lg transition-colors flex items-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>התנתק</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="w-full flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-zinc-600 leading-relaxed">
                  התחבר עם חשבון Google כדי לשמור פרויקטים לענן ולפתוח אותם מכל מכשיר.
                </div>
                <button
                  type="button"
                  onClick={() => void onSignIn()}
                  className="px-4 py-2 text-xs font-semibold bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center gap-2 shrink-0"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>התחבר עם Google</span>
                </button>
              </div>
            )}
          </div>

          {errorMessage && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-800">
              {errorMessage}
            </div>
          )}

          {noticeMessage && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-800">
              {noticeMessage}
            </div>
          )}

          {/* Save Current Workspace Card */}
          {user && (
            <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-zinc-900">שמירת הפרויקט הנוכחי</h3>
                {!hasActiveGlyphs && (
                  <span className="text-[11px] text-zinc-500">
                    העלה תמונה או טען דוגמה כדי לשמור גליפים
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && hasActiveGlyphs && !isSaving) {
                      void onSaveProject(saveName, !currentProjectId);
                    }
                  }}
                  maxLength={120}
                  placeholder="שם הפרויקט..."
                  className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-zinc-200 rounded-lg focus:outline-none focus:border-[#2563EB]"
                />
                {currentProjectId && (
                  <button
                    type="button"
                    disabled={isSaving || !hasActiveGlyphs}
                    onClick={() => void onSaveProject(saveName, false)}
                    className="px-4 py-2 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{isSaving ? 'שומר...' : 'עדכן פרויקט קיים'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSaving || !hasActiveGlyphs}
                  onClick={() => void onSaveProject(saveName, true)}
                  className="px-4 py-2 text-xs font-semibold bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isSaving ? 'שומר...' : 'שמור כפרויקט חדש'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Saved Projects List */}
          {user && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-zinc-900 tabular-nums">
                הספרייה שלך ({projects.length})
              </h3>

              {isLoadingList ? (
                <div className="border border-zinc-200 rounded-xl p-8 text-center text-xs text-zinc-500">
                  טוען פרויקטים שמורים...
                </div>
              ) : projects.length === 0 ? (
                <div className="border border-dashed border-zinc-300 rounded-xl p-8 text-center text-xs text-zinc-500">
                  עדיין לא שמרת פרויקטים בענן. ערוך פונט ולחץ על &quot;שמור כפרויקט חדש&quot;.
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 border border-zinc-200 rounded-xl overflow-hidden bg-white">
                  {projects.map((proj) => {
                    const isCurrent = proj.id === currentProjectId;
                    const isRenaming = renamingId === proj.id;
                    const isDeleting = confirmDeleteId === proj.id;
                    const isLoadingThis = loadingProjectId === proj.id;

                    return (
                      <div
                        key={proj.id}
                        className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          isCurrent ? 'bg-blue-50/40' : 'hover:bg-zinc-50/70'
                        }`}
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          {isRenaming ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={async (e) => {
                                  if (e.key === 'Enter') {
                                    const trimmed = renameDraft.trim();
                                    if (trimmed) {
                                      await onRenameProject(proj.id, trimmed);
                                    }
                                    setRenamingId(null);
                                  } else if (e.key === 'Escape') {
                                    setRenamingId(null);
                                  }
                                }}
                                maxLength={120}
                                className="px-2.5 py-1 text-sm border border-[#2563EB] rounded-md bg-white flex-1 min-w-0"
                                autoFocus
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  const trimmed = renameDraft.trim();
                                  if (trimmed) {
                                    await onRenameProject(proj.id, trimmed);
                                  }
                                  setRenamingId(null);
                                }}
                                className="p-1.5 bg-[#2563EB] text-white rounded-md hover:bg-[#1D4ED8]"
                                title="שמור שם"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingId(null)}
                                className="p-1.5 border border-zinc-200 text-zinc-600 rounded-md hover:bg-zinc-100"
                                title="ביטול"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-zinc-900 truncate">
                                {proj.name}
                              </span>
                              <span
                                className="text-xs font-mono text-zinc-500"
                                dir="ltr"
                              >
                                {proj.familyName}
                              </span>
                              {isCurrent && (
                                <span className="text-[11px] font-medium text-[#2563EB]">
                                  (פתוח כעת)
                                </span>
                              )}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500 font-mono tabular-nums">
                            <span>{proj.glyphCount} גליפים</span>
                            <span>{proj.kernPairCount} זוגות קרנינג</span>
                            <span>{proj.direction === 'rtl' ? 'RTL' : 'LTR'}</span>
                            <span>עודכן: {formatHebrewDate(proj.updatedAtMs)}</span>
                          </div>

                          {proj.previewText && (
                            <div
                              className="text-xs text-zinc-700 truncate pt-0.5"
                              dir={proj.direction}
                            >
                              {proj.previewText}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {isDeleting ? (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  await onDeleteProject(proj.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="px-3 py-1.5 text-xs font-medium bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors"
                              >
                                אשר מחיקה
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2.5 py-1.5 text-xs border border-zinc-200 text-zinc-600 rounded-lg hover:bg-zinc-100"
                              >
                                ביטול
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={Boolean(loadingProjectId)}
                                onClick={() => void onLoadProject(proj.id)}
                                className="px-3.5 py-1.5 text-xs font-medium bg-[#09090B] hover:bg-zinc-800 text-white rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
                              >
                                {isLoadingThis ? 'טוען...' : 'טען פרויקט'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingId(proj.id);
                                  setRenameDraft(proj.name);
                                }}
                                className="p-1.5 border border-zinc-200 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 rounded-lg transition-colors"
                                title="שנה שם"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(proj.id)}
                                className="p-1.5 border border-zinc-200 text-zinc-600 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                title="מחק פרויקט"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
