import { useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  BookmarkPlus,
  Cable,
  Check,
  ChevronDown,
  Clock,
  Disc3,
  Download,
  FolderOpen,
  History,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Music,
  Redo2,
  RotateCcw,
  Save,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Wrench,
} from 'lucide-react';
import type { HistoryTimelineItem } from '../hooks/useStudioHistory';
import {
  AspectRatioKey,
  ExportResolution,
  SnapshotKind,
  resolveExportDimensions,
} from '../types/studio';

interface TopBarProps {
  audioFileName: string | null;
  aspectRatio: AspectRatioKey;
  exportResolution: ExportResolution;
  clipDuration: number;
  hasAudio: boolean;
  isGeneratingDemo: boolean;
  isExporting: boolean;
  batchQueueCount: number;
  shareableCount: number;
  activeProjectId: string | null;
  activeProjectName: string;
  activeProjectCompleted: boolean;
  projectCount: number;
  autoSaveProjects: boolean;
  isProjectDirty: boolean;
  isSavingProject: boolean;
  canUndo: boolean;
  canRedo: boolean;
  historyEntries: HistoryTimelineItem[];
  currentHistoryEntryId: string;
  midiActiveCount: number;
  midiConnectedCount: number;
  midiEnabled: boolean;
  mixClipCount: number;
  onUndo: () => void;
  onRedo: () => void;
  onJumpToHistory: (entryId: string) => void;
  onCaptureProjectSnapshot: (label?: string) => void;
  onOpenProjects: () => void;
  onQuickSaveProject: () => void;
  onLoadDemo: () => void;
  onOpenLinkDownloader: () => void;
  onOpenMixStudio: () => void;
  onOpenDjStudio: () => void;
  onOpenMidi: () => void;
  onOpenBatchExport: () => void;
  onOpenShare: () => void;
  onExport: () => void;
}

const KIND_BADGE_MAP: Record<
  SnapshotKind,
  { text: string; className: string }
> = {
  'project-state': {
    text: 'Project State',
    className: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/35',
  },
  media: {
    text: 'Media',
    className: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  },
  lyrics: {
    text: 'Lyrics',
    className: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  },
  settings: {
    text: 'Settings',
    className: 'bg-white/[0.06] text-slate-300 border-white/[0.12]',
  },
};

function formatHistoryTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function TopBar({
  audioFileName,
  aspectRatio,
  exportResolution,
  clipDuration,
  hasAudio,
  isGeneratingDemo,
  isExporting,
  batchQueueCount,
  shareableCount,
  activeProjectId,
  activeProjectName,
  activeProjectCompleted,
  projectCount,
  autoSaveProjects,
  isProjectDirty,
  isSavingProject,
  canUndo,
  canRedo,
  historyEntries,
  currentHistoryEntryId,
  midiActiveCount,
  midiConnectedCount,
  midiEnabled,
  mixClipCount,
  onUndo,
  onRedo,
  onJumpToHistory,
  onCaptureProjectSnapshot,
  onOpenProjects,
  onQuickSaveProject,
  onLoadDemo,
  onOpenLinkDownloader,
  onOpenMixStudio,
  onOpenDjStudio,
  onOpenMidi,
  onOpenBatchExport,
  onOpenShare,
  onExport,
}: TopBarProps) {
  const ratioInfo = resolveExportDimensions(aspectRatio, exportResolution);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const historyMenuRef = useRef<HTMLDivElement | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isHistoryOpen && !isToolsOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        isHistoryOpen &&
        historyMenuRef.current &&
        !historyMenuRef.current.contains(target)
      ) {
        setIsHistoryOpen(false);
      }
      if (
        isToolsOpen &&
        toolsMenuRef.current &&
        !toolsMenuRef.current.contains(target)
      ) {
        setIsToolsOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsHistoryOpen(false);
        setIsToolsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isHistoryOpen, isToolsOpen]);

  const orderedEntries = [...historyEntries].reverse();
  const hasActiveToolsState = mixClipCount > 0 || (midiEnabled && midiActiveCount > 0);

  const handleCaptureSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCaptureProjectSnapshot(snapshotLabel.trim() || undefined);
    setSnapshotLabel('');
  };

  return (
    <header className="h-14 shrink-0 border-b border-white/[0.08] bg-[#121620] px-3 sm:px-4 lg:px-5 flex items-center justify-between gap-2 sm:gap-3">
      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center shrink-0 text-cyan-400">
          <AudioWaveform className="w-4 h-4" />
        </div>
        <span className="hidden sm:inline text-[15px] font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          PulseWave Studio
        </span>

        {/* Projects Library Selector + Quick Save */}
        <div className="flex items-center gap-1.5 sm:pl-2.5 sm:border-l sm:border-white/[0.08] min-w-0">
          <button
            type="button"
            onClick={onOpenProjects}
            disabled={isExporting}
            title={`Projects (${projectCount}) — ${activeProjectName} (${
              activeProjectCompleted ? 'Completed' : 'In progress'
            })`}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#090b10] hover:bg-white/[0.07] text-slate-200 border border-white/[0.08] transition-colors flex items-center gap-1.5 min-w-0 cursor-pointer disabled:opacity-40"
          >
            <FolderOpen className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="font-semibold text-slate-100 shrink-0">
              Projects
              {projectCount > 0 && (
                <span className="ml-1 font-mono tabular-nums text-[11px] font-normal text-cyan-300">
                  ({projectCount})
                </span>
              )}
            </span>
            <span className="hidden xl:inline text-slate-600 shrink-0" aria-hidden="true">
              ·
            </span>
            <span className="hidden xl:inline truncate max-w-[115px] text-slate-300">
              {activeProjectName}
            </span>
          </button>

          <button
            type="button"
            onClick={onQuickSaveProject}
            disabled={isSavingProject || isExporting}
            title={
              autoSaveProjects
                ? 'Projects auto-save locally (click to save immediately & record version snapshot)'
                : activeProjectId
                ? 'Save changes & record version snapshot'
                : 'Save project locally'
            }
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 ${
              activeProjectId && !isProjectDirty
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                : 'bg-white/[0.05] hover:bg-white/[0.09] border-white/[0.08] text-slate-200'
            }`}
          >
            {isSavingProject ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
            ) : activeProjectId && !isProjectDirty ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Save className="w-3.5 h-3.5 text-cyan-400" />
            )}
            <span className="hidden sm:inline">
              {isSavingProject
                ? 'Saving...'
                : activeProjectId && !isProjectDirty
                ? autoSaveProjects
                  ? 'Auto-saved'
                  : 'Saved'
                : 'Save'}
            </span>
          </button>
        </div>

        {audioFileName && (
          <div className="hidden 2xl:flex items-center gap-2 text-xs text-slate-400 min-w-0 pl-2 border-l border-white/[0.08]">
            <span className="truncate max-w-[160px] text-slate-300 font-medium">
              {audioFileName}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums whitespace-nowrap">
              {ratioInfo.width}×{ratioInfo.height}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums whitespace-nowrap">
              {clipDuration.toFixed(1)}s
            </span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* History Group */}
        <div
          ref={historyMenuRef}
          className="relative flex items-center gap-0.5 sm:gap-1 pr-1.5 sm:pr-2 border-r border-white/[0.08]"
          role="group"
          aria-label="History controls"
        >
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo || isExporting}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.07] border border-transparent hover:border-white/[0.08] transition-colors disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo || isExporting}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/[0.07] border border-transparent hover:border-white/[0.08] transition-colors disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsToolsOpen(false);
              setIsHistoryOpen((o) => !o);
            }}
            disabled={isExporting}
            aria-expanded={isHistoryOpen}
            title="Project State Snapshots & Undo/Redo Timeline"
            className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap ${
              isHistoryOpen
                ? 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200'
                : 'bg-[#090b10] hover:bg-white/[0.07] border-white/[0.08] text-slate-300'
            }`}
          >
            <History className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden xl:inline">Snapshots</span>
            <span className="font-mono tabular-nums text-[10px] text-slate-400">
              {historyEntries.length}
            </span>
          </button>

          {isHistoryOpen && (
            <div className="absolute right-0 top-full mt-2 w-[360px] max-w-[92vw] rounded-xl bg-[#121620] border border-white/[0.12] shadow-2xl z-50 overflow-hidden flex flex-col">
              <div className="px-3.5 py-2.5 border-b border-white/[0.08] bg-[#0b0e16] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-100">
                      Project State &amp; History
                    </p>
                    <p className="text-[10.5px] text-slate-400">
                      Restore settings, lyrics &amp; media assignments
                    </p>
                  </div>
                  <span className="text-[10px] font-mono tabular-nums text-slate-400">
                    {historyEntries.length} states
                  </span>
                </div>

                <form onSubmit={handleCaptureSubmit} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={snapshotLabel}
                    onChange={(e) => setSnapshotLabel(e.target.value)}
                    placeholder="Snapshot name (optional)..."
                    className="flex-1 min-w-0 rounded-lg bg-[#090b10] border border-white/[0.09] px-2.5 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/50"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-cyan-400 hover:bg-cyan-300 text-[#090b10] transition-colors flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
                  >
                    <BookmarkPlus className="w-3 h-3" />
                    <span>Capture</span>
                  </button>
                </form>
              </div>

              <div className="max-h-72 overflow-y-auto studio-scroll p-2 space-y-1.5">
                {orderedEntries.map((entry) => {
                  const isCurrent = entry.id === currentHistoryEntryId;
                  const badge = KIND_BADGE_MAP[entry.kind];
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() => {
                        if (!isCurrent) {
                          onJumpToHistory(entry.id);
                        }
                      }}
                      className={`w-full text-left p-2 rounded-lg border transition-colors flex flex-col gap-1 cursor-pointer ${
                        isCurrent
                          ? 'bg-cyan-500/12 border-cyan-400/40'
                          : entry.position === 'future'
                          ? 'bg-[#090b10]/50 border-white/[0.06] opacity-70 hover:opacity-100 hover:border-white/[0.14]'
                          : 'bg-[#090b10] border-white/[0.08] hover:border-white/[0.18]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium border shrink-0 ${badge.className}`}
                          >
                            {badge.text}
                          </span>
                          <span className="text-[11px] font-medium text-slate-100 truncate">
                            {entry.label}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0 flex items-center gap-1">
                          {isCurrent ? (
                            <span className="text-cyan-300 font-semibold">Current</span>
                          ) : (
                            <>
                              <RotateCcw className="w-2.5 h-2.5 text-cyan-400" />
                              <span>{formatHistoryTime(entry.timestamp)}</span>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-slate-400">
                        <span className="text-slate-300 truncate max-w-[130px]">
                          {entry.projectName}
                        </span>
                        <span className="inline-flex items-center gap-1 truncate max-w-[130px]">
                          <Music className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                          <span>{entry.audioFileName || 'No audio'}</span>
                        </span>
                        {(entry.bgImageName || entry.albumImageName) && (
                          <span className="inline-flex items-center gap-1">
                            <ImageIcon className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                            <span>
                              {[
                                entry.bgImageName ? 'BG' : null,
                                entry.albumImageName ? 'Cover' : null,
                              ]
                                .filter(Boolean)
                                .join('+')}
                            </span>
                          </span>
                        )}
                        <span className="font-mono tabular-nums">
                          {entry.lyricsCount}L · {entry.visualizerMode}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="px-3 py-1.5 border-t border-white/[0.08] bg-[#0b0e16] flex items-center justify-between text-[10px] text-slate-500">
                <span className="flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  Ctrl+Z Undo · Ctrl+Y Redo
                </span>
                <span>Click any state to restore</span>
              </div>
            </div>
          )}
        </div>

        {/* Inline Studio Tools on wide screens (2xl+) */}
        <div className="hidden 2xl:flex items-center gap-2">
          <button
            type="button"
            onClick={onLoadDemo}
            disabled={isGeneratingDemo || isExporting}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 border border-white/[0.08] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            <span>{isGeneratingDemo ? 'Synthesizing...' : 'Load Demo Beat'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenLinkDownloader}
            disabled={isExporting}
            title="Paste a link to download video/audio or load into Studio"
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 border border-white/[0.08] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5 text-cyan-400" />
            <span>Paste Link</span>
          </button>

          <button
            type="button"
            onClick={onOpenMixStudio}
            disabled={isExporting}
            title="Mix multiple audio and video files into one combined MP4"
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer ${
              mixClipCount > 0
                ? 'bg-cyan-500/12 hover:bg-cyan-500/20 text-cyan-200 border-cyan-400/35'
                : 'bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 border-white/[0.08]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
            <span>{mixClipCount > 0 ? `Mix (${mixClipCount})` : 'Mix Audio/Video'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenMidi}
            disabled={isExporting}
            title={
              midiConnectedCount > 0
                ? `MIDI Mapping (${midiConnectedCount} controller connected · ${midiActiveCount} active bindings)`
                : 'Configure physical MIDI controller fader & knob mappings'
            }
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
              midiEnabled && midiActiveCount > 0
                ? 'bg-cyan-500/12 hover:bg-cyan-500/20 text-cyan-200 border-cyan-400/35'
                : 'bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 border-white/[0.08]'
            }`}
          >
            <Cable className="w-3.5 h-3.5 text-cyan-400" />
            <span>{midiActiveCount > 0 ? `MIDI (${midiActiveCount})` : 'MIDI'}</span>
          </button>
        </div>

        {/* Compact Studio Tools Dropdown below 2xl so nothing clips on 1024-1440px screens */}
        <div ref={toolsMenuRef} className="relative 2xl:hidden">
          <button
            type="button"
            onClick={() => {
              setIsHistoryOpen(false);
              setIsToolsOpen((o) => !o);
            }}
            disabled={isExporting}
            aria-expanded={isToolsOpen}
            title="Demo Beat, Link Downloader, Audio/Video Mixer & MIDI Mapping"
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer ${
              isToolsOpen || hasActiveToolsState
                ? 'bg-cyan-500/12 hover:bg-cyan-500/20 text-cyan-200 border-cyan-400/35'
                : 'bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 border-white/[0.08]'
            }`}
          >
            <Wrench className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden md:inline">Tools</span>
            <ChevronDown
              className={`w-3 h-3 text-slate-400 transition-transform ${
                isToolsOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {isToolsOpen && (
            <div className="absolute right-0 top-full mt-2 w-64 rounded-xl bg-[#121620] border border-white/[0.12] shadow-2xl z-50 p-1.5 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setIsToolsOpen(false);
                  onLoadDemo();
                }}
                disabled={isGeneratingDemo || isExporting}
                className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.07] transition-colors flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-100">
                    {isGeneratingDemo ? 'Synthesizing Demo...' : 'Load Demo Beat'}
                  </div>
                  <div className="text-[10.5px] text-slate-400">
                    32s synthesized track with synced lyrics
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsToolsOpen(false);
                  onOpenLinkDownloader();
                }}
                disabled={isExporting}
                className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.07] transition-colors flex items-center gap-2.5 cursor-pointer disabled:opacity-40"
              >
                <Link2 className="w-4 h-4 text-cyan-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-100">Paste Media Link</div>
                  <div className="text-[10.5px] text-slate-400">
                    Import video or audio from URL
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsToolsOpen(false);
                  onOpenMixStudio();
                }}
                disabled={isExporting}
                className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.07] transition-colors flex items-center justify-between gap-2 cursor-pointer disabled:opacity-40"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <SlidersHorizontal className="w-4 h-4 text-cyan-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100">Mix Audio / Video</div>
                    <div className="text-[10.5px] text-slate-400">
                      Multi-track timeline &amp; blend layers
                    </div>
                  </div>
                </div>
                {mixClipCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-cyan-300 shrink-0">
                    ({mixClipCount})
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsToolsOpen(false);
                  onOpenMidi();
                }}
                disabled={isExporting}
                className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.07] transition-colors flex items-center justify-between gap-2 cursor-pointer disabled:opacity-40"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Cable className="w-4 h-4 text-cyan-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-100">MIDI Mapping</div>
                    <div className="text-[10.5px] text-slate-400">
                      {midiConnectedCount > 0
                        ? `${midiConnectedCount} controller connected`
                        : 'Hardware faders & knobs'}
                    </div>
                  </div>
                </div>
                {midiActiveCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-cyan-300 shrink-0">
                    ({midiActiveCount})
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenDjStudio}
          disabled={isExporting}
          title="Open DJ Beat & Lyric Mix Studio"
          className="px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-gradient-to-r from-cyan-500/12 to-fuchsia-500/12 hover:from-cyan-500/20 hover:to-fuchsia-500/20 text-slate-100 border border-cyan-400/30 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 cursor-pointer"
        >
          <Disc3 className="w-3.5 h-3.5 text-fuchsia-400" />
          <span className="hidden sm:inline">DJ Studio</span>
        </button>

        <button
          type="button"
          onClick={onOpenBatchExport}
          disabled={!hasAudio || isExporting}
          title="Open Batch Export Queue"
          className="px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 border border-white/[0.08] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <Layers className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden md:inline">
            {batchQueueCount > 0 ? `Batch (${batchQueueCount})` : 'Batch'}
          </span>
          <span className="hidden xl:inline">
            {batchQueueCount > 0 ? '' : ' Export'}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenShare}
          disabled={(!hasAudio && shareableCount === 0) || isExporting}
          title="Share finished MP4 to YouTube, TikTok, Facebook, Instagram, X, and LinkedIn"
          className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
            shareableCount > 0
              ? 'bg-cyan-500/12 hover:bg-cyan-500/20 text-cyan-200 border-cyan-400/35'
              : 'bg-white/[0.05] hover:bg-white/[0.09] text-slate-200 border-white/[0.08]'
          }`}
        >
          <Share2 className="w-3.5 h-3.5 text-cyan-400" />
          <span className="hidden sm:inline">
            {shareableCount > 0 ? `Share (${shareableCount})` : 'Share'}
          </span>
        </button>

        <button
          type="button"
          onClick={onExport}
          disabled={!hasAudio || isExporting}
          className="px-3 sm:px-4 py-1.5 rounded-lg text-xs font-semibold bg-cyan-400 hover:bg-cyan-300 text-[#090b10] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export MP4</span>
        </button>
      </div>
    </header>
  );
}
