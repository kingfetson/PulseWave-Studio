import type { BatchExportJob } from '../types/studio';

export interface JobEtaEstimate {
  jobId: string;
  index: number;
  label: string;
  status: BatchExportJob['status'];
  completedFrames: number;
  totalFrames: number;
  remainingFrames: number;
  avgMsPerFrame: number | null;
  avgFps: number | null;
  speedSource: 'live-job' | 'batch-avg' | 'completed-job' | 'pending';
  /** Estimated time left specifically to render this job's remaining frames (ms). */
  estimatedRemainingMs: number | null;
  /** Cumulative time from now until this job finishes (includes earlier active/queued jobs). */
  cumulativeEtaMs: number | null;
}

export interface BatchEtaSnapshot {
  batchAvgMsPerFrame: number | null;
  batchAvgFps: number | null;
  measuredFrames: number;
  totalRemainingMs: number | null;
  jobs: JobEtaEstimate[];
  jobsById: Record<string, JobEtaEstimate>;
}

export function formatEtaDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  if (ms < 1000) return '<1s';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) {
    return secs > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${mins}m`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

export function formatFrameSpeed(avgMsPerFrame: number | null): string {
  if (avgMsPerFrame === null || !Number.isFinite(avgMsPerFrame) || avgMsPerFrame <= 0) {
    return 'Measuring…';
  }
  const fps = 1000 / avgMsPerFrame;
  const fpsLabel = fps >= 100 ? fps.toFixed(0) : fps.toFixed(1);
  const msLabel = avgMsPerFrame >= 100 ? avgMsPerFrame.toFixed(0) : avgMsPerFrame.toFixed(1);
  return `${fpsLabel} fps · ${msLabel} ms/f`;
}

export function computeJobTargetFrames(job: BatchExportJob): number {
  if (job.totalFrames > 0) return job.totalFrames;
  const clipDurationSec = Math.max(0.5, job.trimEnd - job.trimStart);
  const fps = job.settings.exportFps || 30;
  return Math.max(1, Math.round(clipDurationSec * fps));
}

export function computeBatchEtaSnapshot(batchJobs: BatchExportJob[]): BatchEtaSnapshot {
  let measuredFrames = 0;
  let measuredElapsedMs = 0;

  for (const job of batchJobs) {
    if (
      job.status === 'rendering' &&
      job.currentFrame > 0 &&
      typeof job.elapsedMs === 'number' &&
      job.elapsedMs > 0
    ) {
      measuredFrames += job.currentFrame;
      measuredElapsedMs += job.elapsedMs;
    } else if (
      job.status === 'completed' &&
      job.totalFrames > 0 &&
      typeof job.elapsedMs === 'number' &&
      job.elapsedMs > 0
    ) {
      measuredFrames += job.totalFrames;
      measuredElapsedMs += job.elapsedMs;
    }
  }

  const batchAvgMsPerFrame =
    measuredFrames > 0 && measuredElapsedMs > 0
      ? measuredElapsedMs / measuredFrames
      : null;
  const batchAvgFps =
    batchAvgMsPerFrame !== null && batchAvgMsPerFrame > 0
      ? 1000 / batchAvgMsPerFrame
      : null;

  let runningQueueOffsetMs = 0;
  let hasKnownQueueEta = batchAvgMsPerFrame !== null;
  const jobs: JobEtaEstimate[] = [];
  const jobsById: Record<string, JobEtaEstimate> = {};

  batchJobs.forEach((job, index) => {
    const totalFrames = computeJobTargetFrames(job);
    const completedFrames =
      job.status === 'completed'
        ? totalFrames
        : job.status === 'rendering'
          ? Math.min(totalFrames, Math.max(0, job.currentFrame))
          : 0;
    const remainingFrames =
      job.status === 'completed' || job.status === 'error' || job.status === 'cancelled'
        ? 0
        : Math.max(0, totalFrames - completedFrames);

    let avgMsPerFrame: number | null = null;
    let speedSource: JobEtaEstimate['speedSource'] = 'pending';

    if (
      job.status === 'rendering' &&
      job.currentFrame > 0 &&
      typeof job.elapsedMs === 'number' &&
      job.elapsedMs > 0
    ) {
      avgMsPerFrame = job.elapsedMs / job.currentFrame;
      speedSource = 'live-job';
    } else if (
      job.status === 'completed' &&
      job.totalFrames > 0 &&
      typeof job.elapsedMs === 'number' &&
      job.elapsedMs > 0
    ) {
      avgMsPerFrame = job.elapsedMs / job.totalFrames;
      speedSource = 'completed-job';
    } else if (batchAvgMsPerFrame !== null) {
      avgMsPerFrame = batchAvgMsPerFrame;
      speedSource = 'batch-avg';
    }

    const avgFps =
      avgMsPerFrame !== null && avgMsPerFrame > 0 ? 1000 / avgMsPerFrame : null;

    let estimatedRemainingMs: number | null = null;
    let cumulativeEtaMs: number | null = null;

    if (job.status === 'completed') {
      estimatedRemainingMs = 0;
      cumulativeEtaMs = 0;
    } else if (job.status === 'rendering') {
      if (avgMsPerFrame !== null) {
        estimatedRemainingMs = Math.max(0, remainingFrames * avgMsPerFrame);
        runningQueueOffsetMs += estimatedRemainingMs;
        cumulativeEtaMs = runningQueueOffsetMs;
      } else {
        hasKnownQueueEta = false;
      }
    } else if (job.status === 'queued') {
      if (avgMsPerFrame !== null) {
        estimatedRemainingMs = Math.max(0, totalFrames * avgMsPerFrame);
        runningQueueOffsetMs += estimatedRemainingMs;
        cumulativeEtaMs = hasKnownQueueEta ? runningQueueOffsetMs : null;
      } else {
        hasKnownQueueEta = false;
      }
    }

    const entry: JobEtaEstimate = {
      jobId: job.id,
      index,
      label: job.label || job.settings.trackTitle || `Clip ${index + 1}`,
      status: job.status,
      completedFrames,
      totalFrames,
      remainingFrames,
      avgMsPerFrame,
      avgFps,
      speedSource,
      estimatedRemainingMs,
      cumulativeEtaMs,
    };

    jobs.push(entry);
    jobsById[job.id] = entry;
  });

  const hasPendingWork = batchJobs.some(
    (j) => j.status === 'rendering' || j.status === 'queued'
  );
  const totalRemainingMs = !hasPendingWork
    ? 0
    : hasKnownQueueEta
      ? runningQueueOffsetMs
      : null;

  return {
    batchAvgMsPerFrame,
    batchAvgFps,
    measuredFrames,
    totalRemainingMs,
    jobs,
    jobsById,
  };
}
