import { useRef } from 'react';
import {
  Activity,
  AudioWaveform,
  Check,
  Download,
  Loader2,
  Pause,
  Play,
  Repeat,
  Upload,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { DjTrackAsset, DjTransitionStyle } from '../types/studio';
import {
  SmartCrossfadeBarsChoice,
  SmartAutoMixTransitionSegment,
  SmartTempoSyncMode,
  TrackBeatIntervalProfile,
} from '../utils/djSmartAutoMix';

interface SmartAutoMixPanelProps {
  deckATrack: DjTrackAsset | null;
  deckBTrack: DjTrackAsset | null;
  profileA: TrackBeatIntervalProfile | null;
  profileB: TrackBeatIntervalProfile | null;
  isAnalyzingTracks: boolean;
  onUploadTrackForDeck: (deck: 'A' | 'B', files: FileList) => void;
  crossfadeBars: SmartCrossfadeBarsChoice;
  onCrossfadeBarsChange: (val: SmartCrossfadeBarsChoice) => void;
  tempoSyncMode: SmartTempoSyncMode;
  onTempoSyncModeChange: (val: SmartTempoSyncMode) => void;
  transitionStyle: DjTransitionStyle | 'auto';
  onTransitionStyleChange: (val: DjTransitionStyle | 'auto') => void;
  isGenerating: boolean;
  error: string | null;
  onDismissError: () => void;
  segment: SmartAutoMixTransitionSegment | null;
  isPlaying: boolean;
  playheadSec: number;
  loopEnabled: boolean;
  onToggleLoop: () => void;
  onGenerate: () => void;
  onPlayPause: () => void;
  onSeek: (sec: number) => void;
  onApplyToSmartCrossfade: (seg: SmartAutoMixTransitionSegment) => void;
  onRenderFullMix: (seg: SmartAutoMixTransitionSegment) => void;
  onDownloadSegmentWav: (seg: SmartAutoMixTransitionSegment) => void;
  onDismissSegment: () => void;
  isRenderingFullMix: boolean;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs.toFixed(1)}`;
}

const STYLE_OPTIONS: Array<{ id: DjTransitionStyle | 'auto'; label: string }> = [
  { id: 'auto', label: 'Auto Style' },
  { id: 'bass-swap', label: 'Bass Swap' },
  { id: 'filter-sweep', label: 'Filter Sweep' },
  { id: 'beat-drop', label: 'Beat Drop' },
  { id: 'echo-out', label: 'Echo Out' },
  { id: 'stutter-cut', label: 'Stutter Cut' },
];

export function SmartAutoMixPanel({
  deckATrack,
  deckBTrack,
  profileA,
  profileB,
  isAnalyzingTracks,
  onUploadTrackForDeck,
  crossfadeBars,
  onCrossfadeBarsChange,
  tempoSyncMode,
  onTempoSyncModeChange,
  transitionStyle,
  onTransitionStyleChange,
  isGenerating,
  error,
  onDismissError,
  segment,
  isPlaying,
  playheadSec,
  loopEnabled,
  onToggleLoop,
  onGenerate,
  onPlayPause,
  onSeek,
  onApplyToSmartCrossfade,
  onRenderFullMix,
  onDownloadSegmentWav,
  onDismissSegment,
  isRenderingFullMix,
}: SmartAutoMixPanelProps) {
  const trackAInputRef = useRef<HTMLInputElement | null>(null);
  const trackBInputRef = useRef<HTMLInputElement | null>(null);

  const canGenerate = Boolean(deckATrack && deckBTrack) && !isGenerating && !isAnalyzingTracks;

  const liveTargetSummary = (() => {
    if (!profileA || !profileB) return null;
    const bpmA = profileA.detectedBpm;
    const rawB = profileB.detectedBpm;
    let effB = rawB;
    const halfRatio = Math.abs(1 - bpmA / Math.max(30, rawB * 0.5));
    const dblRatio = Math.abs(1 - bpmA / Math.max(30, rawB * 2));
    const directRatio = Math.abs(1 - bpmA / Math.max(30, rawB));
    if (rawB * 0.5 >= 60 && halfRatio + 0.14 < directRatio) {
      effB = rawB * 0.5;
    } else if (rawB * 2 <= 185 && dblRatio + 0.14 < directRatio) {
      effB = rawB * 2;
    }
    const targetBpm =
      tempoSyncMode === 'midpoint' && Math.abs(bpmA - effB) / Math.max(40, bpmA) <= 0.16
        ? (bpmA + effB) * 0.5
        : bpmA;
    const beatMs = 60000 / Math.max(40, targetBpm);
    const deltaPct = ((effB - bpmA) / Math.max(40, bpmA)) * 100;
    return {
      targetBpm: Number(targetBpm.toFixed(1)),
      beatMs: Number(beatMs.toFixed(1)),
      deltaPct: Number(deltaPct.toFixed(1)),
    };
  })();

  return (
    <section
      aria-label="Smart Auto-Mix Beat Interval Synchronizer"
      className="bg-[#121620] border border-cyan-400/25 rounded-xl p-3 space-y-2.5"
    >
      <input
        ref={trackAInputRef}
        type="file"
        accept="audio/*,video/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onUploadTrackForDeck('A', e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={trackBInputRef}
        type="file"
        accept="audio/*,video/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onUploadTrackForDeck('B', e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
            <AudioWaveform className="w-4 h-4 text-cyan-300" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-semibold text-slate-100 whitespace-nowrap">
                Smart Auto-Mix
              </h3>
              {liveTargetSummary && (
                <span className="text-[10.5px] font-mono tabular-nums text-cyan-300 whitespace-nowrap">
                  Lock {liveTargetSummary.targetBpm.toFixed(1)} BPM ·{' '}
                  {liveTargetSummary.beatMs.toFixed(1)} ms/beat · Δ{' '}
                  {liveTargetSummary.deltaPct >= 0 ? '+' : ''}
                  {liveTargetSummary.deltaPct.toFixed(1)}%
                </span>
              )}
            </div>
            <p className="text-[10px] text-slate-400 truncate">
              Detects beat intervals on two uploaded tracks and generates a BPM-locked crossfade transition segment
            </p>
          </div>
        </div>

        {/* Crossfade Options + Primary Generate CTA */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Bar Length Selector */}
          <div
            className="flex items-center p-0.5 rounded-lg bg-[#090b10] border border-white/[0.08]"
            role="group"
            aria-label="Crossfade bar length"
          >
            {(
              [
                { id: 'auto', label: 'Auto' },
                { id: 2, label: '2B' },
                { id: 4, label: '4B' },
                { id: 8, label: '8B' },
              ] as const
            ).map((opt) => (
              <button
                key={String(opt.id)}
                type="button"
                onClick={() => onCrossfadeBarsChange(opt.id)}
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  crossfadeBars === opt.id
                    ? 'bg-cyan-500/25 text-cyan-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Tempo Sync Mode */}
          <div
            className="flex items-center p-0.5 rounded-lg bg-[#090b10] border border-white/[0.08]"
            role="group"
            aria-label="Tempo synchronization mode"
          >
            {(
              [
                { id: 'match-a', label: 'Lock A' },
                { id: 'midpoint', label: 'Mid BPM' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => onTempoSyncModeChange(mode.id)}
                className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  tempoSyncMode === mode.id
                    ? 'bg-emerald-500/25 text-emerald-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {/* Transition Style */}
          <select
            aria-label="Crossfade transition style"
            value={transitionStyle}
            onChange={(e) =>
              onTransitionStyleChange(e.target.value as DjTransitionStyle | 'auto')
            }
            className="px-2 py-1 rounded-lg bg-[#090b10] border border-white/[0.09] text-[10.5px] text-slate-200 focus:outline-none focus:border-cyan-400"
          >
            {STYLE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!canGenerate}
            onClick={onGenerate}
            className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-cyan-400 hover:bg-cyan-300 text-[#090b10] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 transition-colors"
          >
            {isGenerating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>
              {isGenerating
                ? 'Generating Segment…'
                : segment
                  ? 'Regenerate Segment'
                  : 'Generate Crossfade Segment'}
            </span>
          </button>
        </div>
      </div>

      {error && (
        <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/12 border border-rose-400/35 text-[11px] text-rose-200 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss Smart Auto-Mix error"
            className="text-rose-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Dual Uploaded Tracks Beat-Interval Analysis Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        {(
          [
            {
              deck: 'A' as const,
              roleLabel: 'Track 1 · Outgoing (Deck A)',
              track: deckATrack,
              profile: profileA,
              accentText: 'text-cyan-300',
              barFill: 'bg-cyan-400/75',
              btnBorder: 'border-cyan-400/30 hover:border-cyan-400/60',
              inputRef: trackAInputRef,
            },
            {
              deck: 'B' as const,
              roleLabel: 'Track 2 · Incoming (Deck B)',
              track: deckBTrack,
              profile: profileB,
              accentText: 'text-amber-300',
              barFill: 'bg-amber-400/75',
              btnBorder: 'border-amber-400/30 hover:border-amber-400/60',
              inputRef: trackBInputRef,
            },
          ] as const
        ).map((slot) => {
          const maxIv = slot.profile
            ? Math.max(...slot.profile.rawIntervalSampleMs, slot.profile.beatIntervalMs * 1.25)
            : 1000;
          const minIv = slot.profile
            ? Math.min(...slot.profile.rawIntervalSampleMs, slot.profile.beatIntervalMs * 0.75)
            : 250;
          const spanIv = Math.max(40, maxIv - minIv);

          return (
            <div
              key={slot.deck}
              className="bg-[#090b10] border border-white/[0.08] rounded-lg p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[10.5px]">
                    <span className={`font-semibold ${slot.accentText}`}>
                      {slot.roleLabel}
                    </span>
                    {slot.track && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-slate-200 font-medium truncate">
                          {slot.track.title}
                        </span>
                      </>
                    )}
                  </div>
                  {slot.profile ? (
                    <div className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5 truncate">
                      {slot.profile.detectedBpm.toFixed(1)} BPM ·{' '}
                      <span className="text-slate-200">
                        {slot.profile.beatIntervalMs.toFixed(1)} ms
                      </span>{' '}
                      beat · {slot.profile.barIntervalMs} ms bar ·{' '}
                      {slot.profile.intervalConsistencyPct}% lock ·{' '}
                      {slot.profile.detectedBeatCount} beats
                    </div>
                  ) : (
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      Upload an audio or video file to measure beat intervals
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isAnalyzingTracks}
                  onClick={() => slot.inputRef.current?.click()}
                  className={`px-2 py-1 rounded-md text-[10px] font-medium bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border ${slot.btnBorder} flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 transition-colors`}
                >
                  <Upload className="w-3 h-3" />
                  <span>{slot.track ? 'Replace' : `Upload Track ${slot.deck === 'A' ? '1' : '2'}`}</span>
                </button>
              </div>

              {/* Beat Interval Stability Bars */}
              {slot.profile ? (
                <div className="space-y-1">
                  <div
                    className="h-5 rounded bg-white/[0.02] border border-white/[0.05] px-1 flex items-end gap-[2px] overflow-hidden"
                    title={`Detected beat intervals (median ${slot.profile.medianRawIntervalMs.toFixed(1)} ms, ±${slot.profile.intervalJitterMs.toFixed(1)} ms jitter)`}
                  >
                    {slot.profile.rawIntervalSampleMs.map((iv, idx) => {
                      const norm = Math.max(
                        0.18,
                        Math.min(1, 0.25 + ((iv - minIv) / spanIv) * 0.72)
                      );
                      return (
                        <div
                          key={idx}
                          style={{ height: `${Math.round(norm * 100)}%` }}
                          className={`flex-1 rounded-t-[1px] ${slot.barFill}`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between text-[9.5px] font-mono tabular-nums text-slate-500">
                    <span>
                      Median {slot.profile.medianRawIntervalMs.toFixed(1)} ms · ±
                      {slot.profile.intervalJitterMs.toFixed(1)} ms jitter
                    </span>
                    <span>
                      {slot.deck === 'A'
                        ? `Out cue ${formatClock(slot.profile.recommendedOutSec)}`
                        : `Drop ${formatClock(slot.profile.dropTimeSec)}`}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="h-7 rounded border border-dashed border-white/[0.08] flex items-center justify-center text-[10px] text-slate-500">
                  Waiting for Track {slot.deck === 'A' ? '1' : '2'} audio
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Generated Synchronized Crossfade Segment Preview & Export Bar */}
      {segment && (
        <div className="bg-[#090b10] border border-cyan-400/35 rounded-lg p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-semibold text-cyan-300 flex items-center gap-1 whitespace-nowrap">
                  <Activity className="w-3.5 h-3.5" />
                  <span>Synchronized Crossfade Segment</span>
                </span>
                <span className="font-mono tabular-nums text-slate-300">
                  {segment.crossfadeBeats} Beats ({segment.crossfadeDurationSec.toFixed(2)}s) ·{' '}
                  {segment.targetBpm.toFixed(1)} BPM · {segment.syncBeatIntervalMs.toFixed(1)} ms
                  interval · Phase{' '}
                  {segment.phaseOffsetMs >= 0 ? '+' : ''}
                  {segment.phaseOffsetMs.toFixed(1)} ms
                </span>
              </div>
              <div className="text-[10px] font-mono tabular-nums text-slate-400 truncate">
                A Out {formatClock(segment.deckAOutSec)} ({(segment.rateA * 100).toFixed(1)}% rate)
                → B In {formatClock(segment.deckBInSec)} ({(segment.rateB * 100).toFixed(1)}% rate)
                · Style: {segment.transitionStyle}
                {segment.halfDoubleNote ? ` · ${segment.halfDoubleNote}` : ''}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onPlayPause}
                className="px-2.5 py-1 rounded text-[10.5px] font-semibold bg-cyan-400 hover:bg-cyan-300 text-[#090b10] flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="w-3 h-3 fill-current" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
                <span>{isPlaying ? 'Pause' : 'Play Segment'}</span>
              </button>

              <button
                type="button"
                aria-pressed={loopEnabled}
                onClick={onToggleLoop}
                className={`px-2 py-1 rounded text-[10px] font-medium border flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                  loopEnabled
                    ? 'bg-cyan-500/20 border-cyan-400/45 text-cyan-200'
                    : 'bg-white/[0.04] border-white/[0.08] text-slate-400 hover:text-slate-200'
                }`}
              >
                <Repeat className="w-3 h-3" />
                <span>Loop</span>
              </button>

              <button
                type="button"
                onClick={() => onApplyToSmartCrossfade(segment)}
                title="Sync Deck A/B cue points, BPM lock, and crossfade length into Smart Crossfade"
                className="px-2 py-1 rounded text-[10px] font-medium bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/[0.08] flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Check className="w-3 h-3 text-emerald-300" />
                <span>Apply Cues</span>
              </button>

              <button
                type="button"
                disabled={isRenderingFullMix}
                onClick={() => onRenderFullMix(segment)}
                className="px-2.5 py-1 rounded text-[10px] font-semibold bg-emerald-400/20 hover:bg-emerald-400/30 text-emerald-200 border border-emerald-400/40 flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-40"
              >
                {isRenderingFullMix ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Zap className="w-3 h-3 fill-current" />
                )}
                <span>Render Full Mix</span>
              </button>

              <button
                type="button"
                onClick={() => onDownloadSegmentWav(segment)}
                title="Download generated crossfade transition segment as WAV"
                className="px-2 py-1 rounded text-[10px] font-medium bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/[0.08] flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3 h-3 text-cyan-300" />
                <span>WAV</span>
              </button>

              <button
                type="button"
                onClick={onDismissSegment}
                aria-label="Clear generated crossfade segment"
                className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-white/[0.08] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Synchronized Crossfade Envelope & Beat-Grid Scrubber */}
          <div className="space-y-1">
            <div
              role="slider"
              tabIndex={0}
              aria-label="Smart Auto-Mix crossfade transition segment scrubber"
              aria-valuemin={0}
              aria-valuemax={Number(segment.totalDurationSec.toFixed(2))}
              aria-valuenow={Number(playheadSec.toFixed(2))}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const frac = Math.max(
                  0,
                  Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))
                );
                onSeek(frac * segment.totalDurationSec);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  onSeek(Math.min(segment.totalDurationSec - 0.1, playheadSec + 0.5));
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  onSeek(Math.max(0, playheadSec - 0.5));
                } else if (e.key === ' ') {
                  e.preventDefault();
                  onPlayPause();
                }
              }}
              className="relative h-14 rounded bg-[#07090e] border border-white/[0.08] overflow-hidden cursor-pointer select-none flex items-center px-0.5 gap-[1px]"
            >
              {/* Shaded Crossfade Overlap Zone */}
              {(() => {
                const span = Math.max(0.1, segment.totalDurationSec);
                const startPct = (segment.crossfadeStartInSegmentSec / span) * 100;
                const endPct = (segment.crossfadeEndInSegmentSec / span) * 100;
                return (
                  <>
                    <div
                      style={{
                        left: `${startPct.toFixed(2)}%`,
                        width: `${Math.max(1, endPct - startPct).toFixed(2)}%`,
                      }}
                      className="absolute inset-y-0 bg-gradient-to-r from-cyan-500/12 via-emerald-400/15 to-amber-500/12 border-x border-cyan-300/40 pointer-events-none"
                    />
                    {segment.beatMarkersInSegmentSec.map((bt, idx) => {
                      const leftPct = (bt / span) * 100;
                      const isDownbeat = segment.downbeatMarkersInSegmentSec.includes(bt);
                      return (
                        <div
                          key={idx}
                          style={{ left: `${leftPct.toFixed(2)}%` }}
                          className={`absolute inset-y-0 pointer-events-none ${
                            isDownbeat
                              ? 'w-[1.5px] bg-white/30'
                              : 'w-px bg-white/10'
                          }`}
                        />
                      );
                    })}
                  </>
                );
              })()}

              {/* Dual-Track Overlay Bars */}
              {segment.triBandPeaks.overall.map((amp, barIdx) => {
                const count = Math.max(1, segment.triBandPeaks.overall.length - 1);
                const frac = barIdx / count;
                const tAbs = frac * segment.totalDurationSec;
                const inCrossfade =
                  tAbs >= segment.crossfadeStartInSegmentSec &&
                  tAbs <= segment.crossfadeEndInSegmentSec;
                const isPassed = frac <= playheadSec / Math.max(0.1, segment.totalDurationSec);
                const aPeak = segment.trackAPeaks[barIdx] ?? 0;
                const bPeak = segment.trackBPeaks[barIdx] ?? 0;

                const barHeightPct = Math.max(10, Math.min(96, amp * 96));
                const barColor = inCrossfade
                  ? 'bg-emerald-300'
                  : bPeak > aPeak
                    ? 'bg-amber-400'
                    : 'bg-cyan-400';

                return (
                  <div
                    key={barIdx}
                    style={{ height: `${barHeightPct.toFixed(0)}%` }}
                    className={`relative z-10 flex-1 rounded-[1px] transition-opacity ${barColor} ${
                      isPassed ? 'opacity-95' : 'opacity-45'
                    }`}
                  />
                );
              })}

              {/* Playhead */}
              <div
                style={{
                  left: `${Math.max(
                    0,
                    Math.min(
                      100,
                      (playheadSec / Math.max(0.1, segment.totalDurationSec)) * 100
                    )
                  ).toFixed(2)}%`,
                }}
                className="absolute inset-y-0 z-20 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)] pointer-events-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[9.5px] font-mono tabular-nums text-slate-400">
              <span>
                Lead-in {segment.leadInDurationSec.toFixed(1)}s · Crossfade{' '}
                {segment.crossfadeStartInSegmentSec.toFixed(1)}s–
                {segment.crossfadeEndInSegmentSec.toFixed(1)}s · Tail{' '}
                {segment.tailOutDurationSec.toFixed(1)}s
              </span>
              <span className="text-cyan-300 font-semibold">
                {playheadSec.toFixed(1)}s / {segment.totalDurationSec.toFixed(1)}s
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
