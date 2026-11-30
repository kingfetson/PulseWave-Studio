import {
  DjTrackAsset,
  DjTransitionStyle,
  DjTriBandPeaks,
} from '../types/studio';
import { audioBufferToWavBlob } from './audioEngine';
import {
  createBrickWallClipperCurve,
  extractTriBandPeaks,
  findNearestBeat,
  getEffectiveBpm,
  scanAudioBufferPeakLinear,
} from './djEngine';
import { analyzeBeatsFromAudioBuffer } from './lyricBeatAutoSync';

export interface TrackBeatIntervalProfile {
  trackId: string;
  trackTitle: string;
  detectedBpm: number;
  beatIntervalMs: number;
  barIntervalMs: number;
  medianRawIntervalMs: number;
  intervalJitterMs: number;
  intervalConsistencyPct: number;
  detectedBeatCount: number;
  rawIntervalSampleMs: number[];
  downbeatAnchorSec: number;
  dropTimeSec: number;
  recommendedOutSec: number;
}

export type SmartTempoSyncMode = 'match-a' | 'midpoint';
export type SmartCrossfadeBarsChoice = 'auto' | 2 | 4 | 8;

export interface SmartAutoMixOptions {
  crossfadeBars?: SmartCrossfadeBarsChoice;
  tempoSyncMode?: SmartTempoSyncMode;
  transitionStyle?: DjTransitionStyle | 'auto';
  leadTailBeats?: number;
  limiterEnabled?: boolean;
  limiterCeilingDb?: number;
  normalize?: boolean;
  beatSensitivity?: number;
}

export interface SmartAutoMixTransitionSegment {
  id: string;
  createdAtMs: number;
  trackAId: string;
  trackBId: string;
  trackATitle: string;
  trackBTitle: string;
  profileA: TrackBeatIntervalProfile;
  profileB: TrackBeatIntervalProfile;
  targetBpm: number;
  syncBeatIntervalMs: number;
  rateA: number;
  rateB: number;
  halfDoubleNote: string | null;
  bpmDeltaPct: number;
  phaseOffsetMs: number;
  crossfadeBeats: 4 | 8 | 16 | 32;
  crossfadeBars: number;
  transitionStyle: DjTransitionStyle;
  deckAOutSec: number;
  deckBInSec: number;
  leadInDurationSec: number;
  crossfadeDurationSec: number;
  tailOutDurationSec: number;
  totalDurationSec: number;
  crossfadeStartInSegmentSec: number;
  crossfadeEndInSegmentSec: number;
  beatMarkersInSegmentSec: number[];
  downbeatMarkersInSegmentSec: number[];
  audioBuffer: AudioBuffer;
  wavBlob: Blob;
  triBandPeaks: DjTriBandPeaks;
  trackAPeaks: number[];
  trackBPeaks: number[];
  summary: string;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

/**
 * Analyzes raw beat onset intervals of a track using low-pass kick transient detection
 * and merges them with its effective beat grid to produce beat-interval & stability telemetry.
 */
export function analyzeTrackBeatIntervals(
  track: DjTrackAsset,
  beatSensitivity = 1.25
): TrackBeatIntervalProfile {
  const analysis = analyzeBeatsFromAudioBuffer(track.audioBuffer, {
    startSec: 0,
    endSec: track.duration,
    beatSensitivity,
  });

  const effectiveBpm = getEffectiveBpm(track);
  const rawIntervalsMs: number[] = [];
  for (let i = 1; i < analysis.beats.length; i++) {
    const dtMs = (analysis.beats[i].timeSec - analysis.beats[i - 1].timeSec) * 1000;
    if (dtMs >= 260 && dtMs <= 1600) {
      rawIntervalsMs.push(Math.round(dtMs * 10) / 10);
    }
  }

  const gridBeatIntervalMs = 60000 / Math.max(40, effectiveBpm);
  const medianRawIntervalMs =
    rawIntervalsMs.length > 0 ? medianOf(rawIntervalsMs) : gridBeatIntervalMs;

  // Fold double/half outliers smoothly onto the track's beat period when measuring consistency
  const normalizedDeviationsMs: number[] = [];
  for (const iv of rawIntervalsMs) {
    const candidates = [iv, iv * 0.5, iv * 2];
    let bestErr = Infinity;
    for (const c of candidates) {
      const err = Math.abs(c - gridBeatIntervalMs);
      if (err < bestErr) bestErr = err;
    }
    normalizedDeviationsMs.push(bestErr);
  }

  const jitterMs =
    normalizedDeviationsMs.length > 0 ? medianOf(normalizedDeviationsMs) : 8.5;
  const relErr = jitterMs / Math.max(200, gridBeatIntervalMs);
  const consistencyPct = Math.round(
    Math.max(45, Math.min(99, (1 - relErr * 3.1) * 100))
  );

  // Sample up to 24 evenly spaced raw beat intervals for compact visualization
  const rawIntervalSampleMs: number[] = [];
  if (rawIntervalsMs.length > 0) {
    const maxBars = 24;
    const step = Math.max(1, Math.floor(rawIntervalsMs.length / maxBars));
    for (let i = 0; i < rawIntervalsMs.length && rawIntervalSampleMs.length < maxBars; i += step) {
      rawIntervalSampleMs.push(rawIntervalsMs[i]);
    }
  } else {
    for (let i = 0; i < 16; i++) {
      rawIntervalSampleMs.push(Number(gridBeatIntervalMs.toFixed(1)));
    }
  }

  return {
    trackId: track.id,
    trackTitle: track.title,
    detectedBpm: effectiveBpm,
    beatIntervalMs: Number(gridBeatIntervalMs.toFixed(1)),
    barIntervalMs: Number((gridBeatIntervalMs * 4).toFixed(0)),
    medianRawIntervalMs: Number(medianRawIntervalMs.toFixed(1)),
    intervalJitterMs: Number(jitterMs.toFixed(1)),
    intervalConsistencyPct: consistencyPct,
    detectedBeatCount: Math.max(analysis.beats.length, track.beatTimes.length),
    rawIntervalSampleMs,
    downbeatAnchorSec: Number(
      (track.downbeatTimes[0] ?? track.beatTimes[0] ?? 0).toFixed(3)
    ),
    dropTimeSec: Number(track.dropTime.toFixed(2)),
    recommendedOutSec: Number(track.recommendedOutTime.toFixed(2)),
  };
}

function extractTimelineSliceEnvelope(
  buffer: AudioBuffer,
  sourceStartSec: number,
  sourceDurSec: number,
  totalSegmentDurSec: number,
  segInsertStartSec: number,
  segInsertEndSec: number,
  barCount = 140
): number[] {
  const out = new Array<number>(barCount).fill(0);
  const sr = buffer.sampleRate || 44100;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;

  let maxVal = 0.001;
  const insertSpan = Math.max(0.05, segInsertEndSec - segInsertStartSec);

  for (let b = 0; b < barCount; b++) {
    const tSeg = ((b + 0.5) / barCount) * totalSegmentDurSec;
    if (tSeg < segInsertStartSec || tSeg > segInsertEndSec) {
      out[b] = 0;
      continue;
    }
    const frac = Math.max(0, Math.min(1, (tSeg - segInsertStartSec) / insertSpan));
    const srcCenter = sourceStartSec + frac * sourceDurSec;
    const halfWin = Math.max(0.01, (totalSegmentDurSec / barCount) * 0.5);
    const s0 = Math.max(0, Math.floor((srcCenter - halfWin) * sr));
    const s1 = Math.min(ch0.length, Math.ceil((srcCenter + halfWin) * sr));
    let peak = 0;
    const stride = Math.max(1, Math.floor((s1 - s0) / 16));
    for (let i = s0; i < s1; i += stride) {
      const a = Math.abs((ch0[i] + ch1[i]) * 0.5);
      if (a > peak) peak = a;
    }
    out[b] = peak;
    if (peak > maxVal) maxVal = peak;
  }

  return out.map((v) => (v > 0 ? Math.max(0.05, Math.min(1, v / maxVal)) : 0));
}

/**
 * Automatically detects the beat intervals of two uploaded tracks, locks their BPMs and
 * downbeat phases, and renders a standalone synchronized crossfade transition segment.
 */
export async function generateSmartAutoMixSegment(
  trackA: DjTrackAsset,
  trackB: DjTrackAsset,
  options: SmartAutoMixOptions = {}
): Promise<SmartAutoMixTransitionSegment> {
  const beatSensitivity = options.beatSensitivity ?? 1.25;
  const profileA = analyzeTrackBeatIntervals(trackA, beatSensitivity);
  const profileB = analyzeTrackBeatIntervals(trackB, beatSensitivity);

  const bpmA = profileA.detectedBpm;
  const rawBpmB = profileB.detectedBpm;

  // Choose natural or half/double-time harmonic match for Track B if much closer to Track A
  const candidatesB = [
    { bpm: rawBpmB, note: null as string | null },
    {
      bpm: rawBpmB * 2,
      note: `Double-time lock (${rawBpmB.toFixed(1)} → ${(rawBpmB * 2).toFixed(1)} BPM)`,
    },
    {
      bpm: rawBpmB * 0.5,
      note: `Half-time lock (${rawBpmB.toFixed(1)} → ${(rawBpmB * 0.5).toFixed(1)} BPM)`,
    },
  ];
  let matchedB = candidatesB[0];
  let smallestRatioDiff = Math.abs(1 - bpmA / Math.max(30, rawBpmB));
  for (let i = 1; i < candidatesB.length; i++) {
    const c = candidatesB[i];
    if (c.bpm < 60 || c.bpm > 185) continue;
    const ratioDiff = Math.abs(1 - bpmA / c.bpm);
    if (ratioDiff + 0.14 < smallestRatioDiff) {
      smallestRatioDiff = ratioDiff;
      matchedB = c;
    }
  }

  const effBpmB = matchedB.bpm;
  const tempoSyncMode: SmartTempoSyncMode = options.tempoSyncMode ?? 'match-a';
  const rawTargetBpm =
    tempoSyncMode === 'midpoint' && Math.abs(bpmA - effBpmB) / Math.max(40, bpmA) <= 0.16
      ? Number(((bpmA + effBpmB) * 0.5).toFixed(2))
      : bpmA;

  const rateA = Number(Math.max(0.75, Math.min(1.35, rawTargetBpm / Math.max(40, bpmA))).toFixed(4));
  const rateB = Number(Math.max(0.75, Math.min(1.35, rawTargetBpm / Math.max(40, effBpmB))).toFixed(4));
  const targetBpm = Number((bpmA * rateA).toFixed(2));
  const syncBeatSec = 60 / Math.max(40, targetBpm);
  const syncBeatIntervalMs = Number((syncBeatSec * 1000).toFixed(1));
  const bpmDeltaPct = Number((((effBpmB - bpmA) / Math.max(40, bpmA)) * 100).toFixed(1));

  // Decide crossfade bar length (Auto picks 2, 4, or 8 bars depending on BPM and available audio length)
  let requestedBars: 2 | 4 | 8;
  if (options.crossfadeBars && options.crossfadeBars !== 'auto') {
    requestedBars = options.crossfadeBars;
  } else {
    const maxSafeTimelineDur = Math.min(trackA.duration / rateA, trackB.duration / rateB);
    if (maxSafeTimelineDur < 14 || targetBpm >= 134) {
      requestedBars = 2;
    } else if (maxSafeTimelineDur >= 34 && targetBpm <= 128) {
      requestedBars = 4;
    } else {
      requestedBars = 2;
    }
  }

  // Clamp beats so overlap always fits cleanly inside both tracks
  let crossfadeBeats = (requestedBars * 4) as 4 | 8 | 16 | 32;
  const maxOverlapSec = Math.min(
    (trackA.duration / rateA) * 0.52,
    (trackB.duration / rateB) * 0.52
  );
  while (crossfadeBeats > 4 && crossfadeBeats * syncBeatSec > maxOverlapSec) {
    crossfadeBeats = (crossfadeBeats / 2) as 4 | 8 | 16 | 32;
  }
  const crossfadeDurationSec = Number(
    Math.max(0.8, Math.min(maxOverlapSec, crossfadeBeats * syncBeatSec)).toFixed(3)
  );
  const actualBars = Number((crossfadeDurationSec / (syncBeatSec * 4)).toFixed(1));

  // Choose transition style automatically or honor user selection
  let transitionStyle: DjTransitionStyle;
  if (options.transitionStyle && options.transitionStyle !== 'auto') {
    transitionStyle = options.transitionStyle;
  } else if (Math.abs(bpmDeltaPct) > 7.5) {
    transitionStyle = 'filter-sweep';
  } else if (crossfadeBeats <= 4) {
    transitionStyle = 'beat-drop';
  } else {
    transitionStyle = 'bass-swap';
  }

  // Snap Deck A Mix-Out and Deck B Mix-In onto downbeats so beat grids stay phase-locked
  const poolA = trackA.downbeatTimes.length > 0 ? trackA.downbeatTimes : trackA.beatTimes;
  const poolB = trackB.downbeatTimes.length > 0 ? trackB.downbeatTimes : trackB.beatTimes;

  const idealOutA = Math.min(
    trackA.recommendedOutTime,
    Math.max(1.0, trackA.duration - crossfadeDurationSec * rateA - syncBeatSec * 2 * rateA)
  );
  let deckAOutSec = findNearestBeat(poolA, idealOutA);
  deckAOutSec = Math.max(
    Math.min(trackA.duration * 0.25, 1.0),
    Math.min(trackA.duration - crossfadeDurationSec * rateA * 0.85, deckAOutSec)
  );
  deckAOutSec = Number(deckAOutSec.toFixed(3));

  const introTargetB = Math.min(2.0, trackB.duration * 0.12);
  let deckBInSec = findNearestBeat(poolB, introTargetB);
  // If Track B has a strong early drop and we have room, align phrase so drop hits right after crossfade
  const dropAlignedInB = trackB.dropTime - crossfadeDurationSec * rateB;
  if (
    dropAlignedInB >= 0 &&
    dropAlignedInB <= trackB.duration * 0.35 &&
    trackB.duration - dropAlignedInB >= crossfadeDurationSec * rateB + 1.2
  ) {
    deckBInSec = findNearestBeat(poolB, dropAlignedInB);
  }
  deckBInSec = Number(
    Math.max(0, Math.min(trackB.duration - crossfadeDurationSec * rateB - 0.5, deckBInSec)).toFixed(
      3
    )
  );

  // Measure residual beat phase alignment error between outCueA and inCueB
  const nearestBeatA = findNearestBeat(trackA.beatTimes, deckAOutSec);
  const nearestBeatB = findNearestBeat(trackB.beatTimes, deckBInSec);
  const phaseOffsetMs = Number(
    (((deckBInSec - nearestBeatB) / rateB - (deckAOutSec - nearestBeatA) / rateA) * 1000).toFixed(1)
  );

  // Include musical context before and after the crossfade (lead-in + tail-out beats)
  const leadTailBeats = Math.max(2, Math.min(8, options.leadTailBeats ?? 4));
  const desiredContextSec = leadTailBeats * syncBeatSec;

  const availableLeadA = Math.max(0, deckAOutSec / rateA);
  const leadInDurationSec = Number(Math.min(desiredContextSec, availableLeadA).toFixed(3));
  const sourceStartA = Math.max(0, deckAOutSec - leadInDurationSec * rateA);
  const maxPlayableTimelineA = (trackA.duration - sourceStartA) / rateA;
  const effectiveCrossfadeDur = Math.min(
    crossfadeDurationSec,
    Math.max(0.6, maxPlayableTimelineA - leadInDurationSec)
  );

  const remainingTimelineB = Math.max(
    effectiveCrossfadeDur,
    (trackB.duration - deckBInSec) / rateB
  );
  const tailOutDurationSec = Number(
    Math.max(0.4, Math.min(desiredContextSec, remainingTimelineB - effectiveCrossfadeDur)).toFixed(3)
  );

  const crossfadeStartInSegmentSec = Number(leadInDurationSec.toFixed(3));
  const crossfadeEndInSegmentSec = Number(
    (leadInDurationSec + effectiveCrossfadeDur).toFixed(3)
  );
  const totalDurationSec = Number(
    Math.max(1.2, crossfadeEndInSegmentSec + tailOutDurationSec).toFixed(3)
  );

  // Render the synchronized crossfade transition segment offline
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (!OfflineCtx) {
    throw new Error('OfflineAudioContext is not supported in this browser.');
  }

  const sampleRate = trackA.audioBuffer.sampleRate || 44100;
  const totalSamples = Math.max(1, Math.ceil(totalDurationSec * sampleRate));
  const limiterEnabled = options.limiterEnabled !== false;
  const ceilingDb = Math.max(-6, Math.min(-0.1, options.limiterCeilingDb ?? -0.3));
  const ceilingLinear = Math.pow(10, ceilingDb / 20);
  const normalize = options.normalize !== false;

  const offlineCtx = new OfflineCtx(2, totalSamples, sampleRate);
  const masterGain = offlineCtx.createGain();
  masterGain.gain.setValueAtTime(0.001, 0);
  masterGain.gain.linearRampToValueAtTime(1.0, Math.min(0.025, totalDurationSec * 0.05));
  masterGain.gain.setValueAtTime(1.0, Math.max(0.025, totalDurationSec - 0.03));
  masterGain.gain.linearRampToValueAtTime(0.001, totalDurationSec);

  if (limiterEnabled) {
    const offlineLimiter = offlineCtx.createDynamicsCompressor();
    offlineLimiter.threshold.setValueAtTime(Math.max(-24, ceilingDb - 0.6), 0);
    offlineLimiter.knee.setValueAtTime(0, 0);
    offlineLimiter.ratio.setValueAtTime(20, 0);
    offlineLimiter.attack.setValueAtTime(0.001, 0);
    offlineLimiter.release.setValueAtTime(0.08, 0);

    const offlineClipper = offlineCtx.createWaveShaper();
    offlineClipper.oversample = '4x';
    offlineClipper.curve = createBrickWallClipperCurve(ceilingLinear);

    masterGain.connect(offlineLimiter);
    offlineLimiter.connect(offlineClipper);
    offlineClipper.connect(offlineCtx.destination);
  } else {
    masterGain.connect(offlineCtx.destination);
  }

  // Schedule Track A (Lead-in -> Crossfade Out)
  const srcA = offlineCtx.createBufferSource();
  srcA.buffer = trackA.audioBuffer;
  srcA.playbackRate.setValueAtTime(rateA, 0);

  const lowEqA = offlineCtx.createBiquadFilter();
  lowEqA.type = 'lowshelf';
  lowEqA.frequency.value = 230;
  lowEqA.gain.setValueAtTime(0, 0);

  const sweepA = offlineCtx.createBiquadFilter();
  sweepA.type = 'allpass';
  sweepA.frequency.value = 1000;
  sweepA.Q.value = 1.5;

  const gainA = offlineCtx.createGain();
  const midFade = crossfadeStartInSegmentSec + effectiveCrossfadeDur * 0.5;

  gainA.gain.setValueAtTime(1.0, 0);
  gainA.gain.setValueAtTime(1.0, crossfadeStartInSegmentSec);
  gainA.gain.linearRampToValueAtTime(0.7, midFade);
  gainA.gain.linearRampToValueAtTime(0.0001, crossfadeEndInSegmentSec);

  if (transitionStyle === 'filter-sweep') {
    sweepA.type = 'highpass';
    sweepA.frequency.setValueAtTime(30, 0);
    sweepA.frequency.setValueAtTime(30, crossfadeStartInSegmentSec);
    sweepA.frequency.exponentialRampToValueAtTime(3200, crossfadeEndInSegmentSec);
  } else if (transitionStyle === 'bass-swap') {
    lowEqA.gain.setValueAtTime(0, crossfadeStartInSegmentSec);
    lowEqA.gain.linearRampToValueAtTime(-16, midFade);
  }

  srcA.connect(lowEqA);
  lowEqA.connect(sweepA);
  sweepA.connect(gainA);
  gainA.connect(masterGain);

  if (transitionStyle === 'echo-out') {
    const echoDelay = offlineCtx.createDelay(2.0);
    echoDelay.delayTime.setValueAtTime(Math.min(1.5, syncBeatSec * 0.75), 0);
    const echoFb = offlineCtx.createGain();
    echoFb.gain.setValueAtTime(0.42, 0);
    const echoSend = offlineCtx.createGain();
    echoSend.gain.setValueAtTime(0.0001, 0);
    echoSend.gain.setValueAtTime(0.0001, Math.max(0, crossfadeStartInSegmentSec));
    echoSend.gain.linearRampToValueAtTime(0.48, midFade);
    echoSend.gain.linearRampToValueAtTime(0.0001, Math.min(totalDurationSec, crossfadeEndInSegmentSec + syncBeatSec * 2));

    sweepA.connect(echoSend);
    echoSend.connect(echoDelay);
    echoDelay.connect(echoFb);
    echoFb.connect(echoDelay);
    echoDelay.connect(masterGain);
  }

  const durSourceA = Math.min(
    trackA.duration - sourceStartA,
    crossfadeEndInSegmentSec * rateA
  );
  srcA.start(0, sourceStartA, Math.max(0.05, durSourceA));

  // Schedule Track B (Crossfade In -> Tail-out)
  const srcB = offlineCtx.createBufferSource();
  srcB.buffer = trackB.audioBuffer;
  srcB.playbackRate.setValueAtTime(rateB, 0);

  const lowEqB = offlineCtx.createBiquadFilter();
  lowEqB.type = 'lowshelf';
  lowEqB.frequency.value = 230;
  lowEqB.gain.setValueAtTime(0, crossfadeStartInSegmentSec);

  const sweepB = offlineCtx.createBiquadFilter();
  sweepB.type = 'allpass';
  sweepB.frequency.value = 1000;
  sweepB.Q.value = 1.5;

  const gainB = offlineCtx.createGain();
  gainB.gain.setValueAtTime(0.0001, 0);

  if (transitionStyle === 'beat-drop') {
    gainB.gain.setValueAtTime(0.001, crossfadeStartInSegmentSec);
    gainB.gain.linearRampToValueAtTime(0.32, midFade - 0.04);
    gainB.gain.linearRampToValueAtTime(1.0, midFade + 0.04);
    lowEqB.gain.setValueAtTime(-16, crossfadeStartInSegmentSec);
    lowEqB.gain.setValueAtTime(-16, midFade - 0.03);
    lowEqB.gain.linearRampToValueAtTime(0, midFade + 0.05);
  } else if (transitionStyle === 'filter-sweep') {
    sweepB.type = 'lowpass';
    sweepB.frequency.setValueAtTime(260, crossfadeStartInSegmentSec);
    sweepB.frequency.exponentialRampToValueAtTime(18000, crossfadeEndInSegmentSec);
    gainB.gain.setValueAtTime(0.001, crossfadeStartInSegmentSec);
    gainB.gain.linearRampToValueAtTime(1.0, crossfadeEndInSegmentSec);
  } else if (transitionStyle === 'stutter-cut') {
    const steps = Math.max(4, Math.min(16, crossfadeBeats));
    const stepDur = effectiveCrossfadeDur / steps;
    gainB.gain.setValueAtTime(0.001, crossfadeStartInSegmentSec);
    for (let s = 0; s < steps; s++) {
      gainB.gain.setValueAtTime(
        s % 2 === 0 ? 0.92 : 0.16,
        crossfadeStartInSegmentSec + s * stepDur
      );
    }
    gainB.gain.setValueAtTime(1.0, crossfadeEndInSegmentSec);
  } else {
    gainB.gain.setValueAtTime(0.001, crossfadeStartInSegmentSec);
    gainB.gain.linearRampToValueAtTime(0.76, midFade);
    gainB.gain.linearRampToValueAtTime(1.0, crossfadeEndInSegmentSec);
    if (transitionStyle === 'bass-swap') {
      lowEqB.gain.setValueAtTime(-15, crossfadeStartInSegmentSec);
      lowEqB.gain.setValueAtTime(-12, midFade - 0.04);
      lowEqB.gain.linearRampToValueAtTime(0, midFade + 0.16);
    }
  }
  gainB.gain.setValueAtTime(1.0, totalDurationSec);

  srcB.connect(lowEqB);
  lowEqB.connect(sweepB);
  sweepB.connect(gainB);
  gainB.connect(masterGain);

  const playRealB = Math.max(0.05, totalDurationSec - crossfadeStartInSegmentSec);
  const durSourceB = Math.min(trackB.duration - deckBInSec, playRealB * rateB);
  srcB.start(crossfadeStartInSegmentSec, deckBInSec, Math.max(0.05, durSourceB));

  const rendered = await offlineCtx.startRendering();

  // Auto-gain normalization & soft-knee peak protection
  const rawPeak = scanAudioBufferPeakLinear(rendered);
  let appliedScale = 1;
  if (rawPeak > 0.0001) {
    if (normalize) {
      if (rawPeak > ceilingLinear) {
        appliedScale = ceilingLinear / rawPeak;
      } else if (rawPeak < ceilingLinear * 0.8) {
        appliedScale = Math.min(1.65, ceilingLinear / rawPeak);
      }
    } else if (limiterEnabled && rawPeak > ceilingLinear) {
      appliedScale = ceilingLinear / rawPeak;
    }
  }

  if (Math.abs(appliedScale - 1) > 0.002 || (limiterEnabled && rawPeak > ceilingLinear)) {
    const kneeStart = ceilingLinear * 0.92;
    const kneeSpan = Math.max(0.005, ceilingLinear - kneeStart);
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const data = rendered.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        let s = data[i] * appliedScale;
        if (limiterEnabled) {
          const ax = Math.abs(s);
          if (ax > kneeStart) {
            const shaped = kneeStart + kneeSpan * Math.tanh((ax - kneeStart) / kneeSpan);
            s = Math.sign(s) * Math.min(ceilingLinear, shaped);
          }
        }
        data[i] = s;
      }
    }
  }

  // Compute aligned beat & downbeat markers inside the segment timeline
  const beatMarkersInSegmentSec: number[] = [];
  const downbeatMarkersInSegmentSec: number[] = [];
  const startBeatOffset = Math.round(
    (crossfadeStartInSegmentSec - Math.floor(crossfadeStartInSegmentSec / syncBeatSec) * syncBeatSec) *
      1000
  ) / 1000;
  for (let idx = 0; ; idx++) {
    const t = startBeatOffset + idx * syncBeatSec;
    if (t > totalDurationSec - 0.02) break;
    if (t >= 0) {
      const rounded = Number(t.toFixed(3));
      beatMarkersInSegmentSec.push(rounded);
      const beatsFromCrossover = Math.round((t - crossfadeStartInSegmentSec) / syncBeatSec);
      if (((beatsFromCrossover % 4) + 4) % 4 === 0) {
        downbeatMarkersInSegmentSec.push(rounded);
      }
    }
  }

  const triBandPeaks = extractTriBandPeaks(rendered, 140);
  const trackAPeaks = extractTimelineSliceEnvelope(
    trackA.audioBuffer,
    sourceStartA,
    durSourceA,
    totalDurationSec,
    0,
    crossfadeEndInSegmentSec,
    140
  );
  const trackBPeaks = extractTimelineSliceEnvelope(
    trackB.audioBuffer,
    deckBInSec,
    durSourceB,
    totalDurationSec,
    crossfadeStartInSegmentSec,
    totalDurationSec,
    140
  );

  const wavBlob = audioBufferToWavBlob(rendered);

  return {
    id: `smart-automix-${Date.now().toString(36)}`,
    createdAtMs: Date.now(),
    trackAId: trackA.id,
    trackBId: trackB.id,
    trackATitle: trackA.title,
    trackBTitle: trackB.title,
    profileA,
    profileB,
    targetBpm,
    syncBeatIntervalMs,
    rateA,
    rateB,
    halfDoubleNote: matchedB.note,
    bpmDeltaPct,
    phaseOffsetMs,
    crossfadeBeats,
    crossfadeBars: actualBars,
    transitionStyle,
    deckAOutSec,
    deckBInSec,
    leadInDurationSec,
    crossfadeDurationSec: Number(effectiveCrossfadeDur.toFixed(2)),
    tailOutDurationSec,
    totalDurationSec: Number(rendered.duration.toFixed(2)),
    crossfadeStartInSegmentSec,
    crossfadeEndInSegmentSec: Number(
      (crossfadeStartInSegmentSec + effectiveCrossfadeDur).toFixed(3)
    ),
    beatMarkersInSegmentSec,
    downbeatMarkersInSegmentSec,
    audioBuffer: rendered,
    wavBlob,
    triBandPeaks,
    trackAPeaks,
    trackBPeaks,
    summary: `${crossfadeBeats} beats (${effectiveCrossfadeDur.toFixed(2)}s) @ ${targetBpm.toFixed(1)} BPM · ${syncBeatIntervalMs}ms beat grid`,
  };
}
