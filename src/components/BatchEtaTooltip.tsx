import { ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock } from 'lucide-react';
import {
  BatchEtaSnapshot,
  formatEtaDuration,
  formatFrameSpeed,
  JobEtaEstimate,
} from '../utils/batchEta';

interface BatchEtaTooltipProps {
  mode: 'batch' | 'job';
  batchEta: BatchEtaSnapshot;
  jobEstimate?: JobEtaEstimate;
  children: ReactNode;
  className?: string;
}

interface TooltipCoords {
  left: number;
  top: number;
  placement: 'top' | 'bottom';
}

const TOOLTIP_WIDTH = 304;
const VIEWPORT_MARGIN = 12;

export function BatchEtaTooltip({
  mode,
  batchEta,
  jobEstimate,
  children,
  className = '',
}: BatchEtaTooltipProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipId = useId();

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const estimatedHeight = mode === 'batch' ? Math.min(340, 120 + batchEta.jobs.length * 26) : 170;
    const spaceAbove = rect.top;
    const spaceBelow = vh - rect.bottom;
    const placement: 'top' | 'bottom' =
      spaceAbove >= estimatedHeight || spaceAbove >= spaceBelow ? 'top' : 'bottom';

    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(
      VIEWPORT_MARGIN,
      Math.min(vw - TOOLTIP_WIDTH - VIEWPORT_MARGIN, centerX - TOOLTIP_WIDTH / 2)
    );
    const top = placement === 'top' ? rect.top - 8 : rect.bottom + 8;

    setCoords({ left: clampedLeft, top, placement });
  }, [batchEta.jobs.length, mode]);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, updatePosition]);

  const statusText = (status: JobEtaEstimate['status']) => {
    switch (status) {
      case 'rendering':
        return 'Rendering';
      case 'completed':
        return 'Completed';
      case 'error':
        return 'Failed';
      case 'cancelled':
        return 'Cancelled';
      default:
        return 'Queued';
    }
  };

  const renderJobRowEta = (entry: JobEtaEstimate) => {
    if (entry.status === 'completed') {
      return <span className="text-emerald-300">0s left · Done</span>;
    }
    if (entry.status === 'error' || entry.status === 'cancelled') {
      return <span className="text-slate-500">{statusText(entry.status)}</span>;
    }
    if (entry.estimatedRemainingMs === null) {
      return <span className="text-slate-400">Measuring…</span>;
    }
    if (entry.status === 'rendering') {
      return (
        <span className="text-cyan-300">
          ~{formatEtaDuration(entry.estimatedRemainingMs)} left
        </span>
      );
    }
    return (
      <span className="text-slate-200">
        ~{formatEtaDuration(entry.estimatedRemainingMs)}
        {entry.cumulativeEtaMs !== null &&
          entry.cumulativeEtaMs > entry.estimatedRemainingMs && (
            <span className="text-slate-500">
              {' '}
              (in {formatEtaDuration(entry.cumulativeEtaMs)})
            </span>
          )}
      </span>
    );
  };

  const visibleBatchJobs = batchEta.jobs.slice(0, 10);
  const hiddenCount = Math.max(0, batchEta.jobs.length - visibleBatchJobs.length);

  const tooltipContent =
    isOpen && coords ? (
      <div
        id={tooltipId}
        role="tooltip"
        style={{
          position: 'fixed',
          left: `${coords.left}px`,
          top: `${coords.top}px`,
          width: `${TOOLTIP_WIDTH}px`,
          transform: coords.placement === 'top' ? 'translateY(-100%)' : 'translateY(0)',
          zIndex: 9999,
        }}
        className="pointer-events-none rounded-lg border border-white/[0.14] bg-[#0b0f17] shadow-2xl p-3 text-left"
      >
        {mode === 'job' && jobEstimate ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <Clock className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="text-[11px] font-semibold text-slate-100 truncate">
                  #{jobEstimate.index + 1} · {jobEstimate.label}
                </span>
              </div>
              <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                {statusText(jobEstimate.status)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
              <div className="text-slate-400">Est. Remaining</div>
              <div className="text-right font-mono tabular-nums font-semibold text-cyan-300">
                {jobEstimate.status === 'completed'
                  ? '0s (Done)'
                  : jobEstimate.status === 'error' || jobEstimate.status === 'cancelled'
                    ? '—'
                    : jobEstimate.estimatedRemainingMs !== null
                      ? `~${formatEtaDuration(jobEstimate.estimatedRemainingMs)}`
                      : 'Measuring…'}
              </div>

              {jobEstimate.status === 'queued' &&
                jobEstimate.cumulativeEtaMs !== null &&
                jobEstimate.estimatedRemainingMs !== null &&
                jobEstimate.cumulativeEtaMs > jobEstimate.estimatedRemainingMs && (
                  <>
                    <div className="text-slate-400">Queue Finish ETA</div>
                    <div className="text-right font-mono tabular-nums text-slate-200">
                      in ~{formatEtaDuration(jobEstimate.cumulativeEtaMs)}
                    </div>
                  </>
                )}

              <div className="text-slate-400">Avg Frame Speed</div>
              <div className="text-right font-mono tabular-nums text-slate-200">
                {formatFrameSpeed(jobEstimate.avgMsPerFrame)}
              </div>

              <div className="text-slate-400">Frames</div>
              <div className="text-right font-mono tabular-nums text-slate-300">
                {jobEstimate.completedFrames}/{jobEstimate.totalFrames}f
                {jobEstimate.remainingFrames > 0
                  ? ` (${jobEstimate.remainingFrames} left)`
                  : ''}
              </div>
            </div>

            <p className="text-[10px] text-slate-500 pt-1 border-t border-white/[0.06]">
              {jobEstimate.speedSource === 'live-job'
                ? 'Calculated from this job’s live average frame processing speed.'
                : jobEstimate.speedSource === 'batch-avg'
                  ? 'Projected from average frame processing speed across the batch.'
                  : jobEstimate.speedSource === 'completed-job'
                    ? 'Measured from completed frame encoding duration.'
                    : 'Waiting for initial frames to measure processing speed.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-1.5">
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="text-[11px] font-semibold text-slate-100">
                  Batch Time Estimates
                </span>
              </div>
              <span className="text-[10.5px] font-mono tabular-nums text-cyan-300 font-semibold">
                {batchEta.totalRemainingMs !== null
                  ? batchEta.totalRemainingMs === 0
                    ? 'Complete'
                    : `~${formatEtaDuration(batchEta.totalRemainingMs)} total`
                  : 'Measuring…'}
              </span>
            </div>

            <div className="flex items-center justify-between text-[10.5px] text-slate-400">
              <span>Avg Frame Speed</span>
              <span className="font-mono tabular-nums text-slate-200">
                {formatFrameSpeed(batchEta.batchAvgMsPerFrame)}
              </span>
            </div>

            {visibleBatchJobs.length > 0 && (
              <div className="space-y-1 pt-1 border-t border-white/[0.06] max-h-[220px] overflow-hidden">
                {visibleBatchJobs.map((entry) => (
                  <div
                    key={entry.jobId}
                    className="flex items-center justify-between gap-2 text-[10.5px]"
                  >
                    <span className="text-slate-300 truncate min-w-0">
                      <span className="font-mono tabular-nums text-slate-500 mr-1">
                        {entry.index + 1}.
                      </span>
                      {entry.label}
                    </span>
                    <span className="font-mono tabular-nums shrink-0">
                      {renderJobRowEta(entry)}
                    </span>
                  </div>
                ))}
                {hiddenCount > 0 && (
                  <div className="text-[10px] text-slate-500 pt-0.5">
                    +{hiddenCount} more queued {hiddenCount === 1 ? 'job' : 'jobs'}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    ) : null;

  return (
    <>
      <span
        ref={triggerRef}
        tabIndex={0}
        aria-describedby={isOpen ? tooltipId : undefined}
        onMouseEnter={() => {
          setIsOpen(true);
          updatePosition();
        }}
        onMouseLeave={() => setIsOpen(false)}
        onFocus={() => {
          setIsOpen(true);
          updatePosition();
        }}
        onBlur={() => setIsOpen(false)}
        className={`inline-flex items-center focus:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400/70 rounded ${className}`}
      >
        {children}
      </span>
      {typeof document !== 'undefined' && tooltipContent
        ? createPortal(tooltipContent, document.body)
        : null}
    </>
  );
}
