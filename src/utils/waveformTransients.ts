import { LyricLine } from '../types/studio';

export type WaveformTransientKind = 'beat' | 'vocal' | 'percussion';

export interface WaveformTransient {
  timeSec: number;
  strength: number; // 0..1 normalized onset prominence
  confidence: number; // 0..1 AI rhythmic + spectral onset confidence
  kind: WaveformTransientKind;
}

export interface WaveformTransientAnalysis {
  transients: WaveformTransient[];
  estimatedBpm: number | null;
  durationSec: number;
  beatCount: number;
  vocalCount: number;
  percussionCount: number;
}

export interface SnapToTransientResult {
  snapped: boolean;
  originalTime: number;
  snappedTime: number;
  deltaMs: number;
  transient: WaveformTransient | null;
}

export interface SnapAllLyricsResult {
  lyrics: LyricLine[];
  snappedCount: number;
  totalCount: number;
  averageAbsDeltaMs: number;
}

const analysisCache = new WeakMap<AudioBuffer, Map<string, WaveformTransientAnalysis>>();

export function describeTransientKind(kind: WaveformTransientKind): string {
  switch (kind) {
    case 'beat':
      return 'beat';
    case 'vocal':
      return 'vocal onset';
    case 'percussion':
      return 'percussion hit';
  }
}

/**
 * Multi-band causal spectral-flux & crest-factor transient detector.
 * Identifies kick/beat attacks, vocal phrase onsets, and sharp percussive transients
 * along an AudioBuffer at 10ms precision and scores them against the inferred beat grid.
 */
export function detectWaveformTransients(
  audioBuffer: AudioBuffer,
  options?: {
    beatSensitivity?: number;
  }
): WaveformTransientAnalysis {
  const sensitivity = Math.max(0.8, Math.min(2.0, options?.beatSensitivity ?? 1.25));
  const cacheKey = sensitivity.toFixed(2);
  let bufferMap = analysisCache.get(audioBuffer);
  const cached = bufferMap?.get(cacheKey);
  if (cached) {
    return cached;
  }

  const durationSec = audioBuffer.duration;
  const sampleRate = audioBuffer.sampleRate;
  if (!durationSec || durationSec < 0.25 || sampleRate <= 0) {
    const empty: WaveformTransientAnalysis = {
      transients: [],
      estimatedBpm: null,
      durationSec: Math.max(0, durationSec || 0),
      beatCount: 0,
      vocalCount: 0,
      percussionCount: 0,
    };
    return empty;
  }

  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
  const totalSamples = ch0.length;

  const hopSec = 0.01; // 100 Hz -> 10ms centisecond alignment
  const hopSamples = Math.max(32, Math.floor(sampleRate * hopSec));
  const frameCount = Math.max(1, Math.floor(totalSamples / hopSamples));

  // 3-band complementary 1-pole crossover (~165 Hz lowpass, ~3200 Hz highpass)
  const lpCoeff = 1 - Math.exp((-2 * Math.PI * 165) / sampleRate);
  const hpCoeff = Math.exp((-2 * Math.PI * 3200) / sampleRate);

  const logLow = new Float32Array(frameCount);
  const logMid = new Float32Array(frameCount);
  const logHigh = new Float32Array(frameCount);
  const frameRms = new Float32Array(frameCount);
  const framePeak = new Float32Array(frameCount);

  let lpState = 0;
  let hpState = 0;
  let prevSample = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSamples;
    const end = Math.min(totalSamples, start + hopSamples);
    let sumLowSq = 0;
    let sumMidSq = 0;
    let sumHighSq = 0;
    let sumBroadSq = 0;
    let maxAbs = 0;
    let n = 0;

    for (let i = start; i < end; i++) {
      const x = ch1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];
      lpState += lpCoeff * (x - lpState);
      hpState = hpCoeff * (hpState + x - prevSample);
      prevSample = x;
      const mid = x - lpState - hpState;

      sumLowSq += lpState * lpState;
      sumMidSq += mid * mid;
      sumHighSq += hpState * hpState;
      sumBroadSq += x * x;

      const absX = x < 0 ? -x : x;
      if (absX > maxAbs) maxAbs = absX;
      n++;
    }

    if (n > 0) {
      const invN = 1 / n;
      const rmsLow = Math.sqrt(sumLowSq * invN);
      const rmsMid = Math.sqrt(sumMidSq * invN);
      const rmsHigh = Math.sqrt(sumHighSq * invN);
      const rmsBroad = Math.sqrt(sumBroadSq * invN);

      logLow[f] = Math.log1p(rmsLow * 32);
      logMid[f] = Math.log1p(rmsMid * 32);
      logHigh[f] = Math.log1p(rmsHigh * 36);
      frameRms[f] = rmsBroad;
      framePeak[f] = maxAbs;
    }
  }

  // Compute causal half-wave rectified spectral flux per band
  const fluxLow = new Float32Array(frameCount);
  const fluxMid = new Float32Array(frameCount);
  const fluxHigh = new Float32Array(frameCount);
  const combinedOnset = new Float32Array(frameCount);

  let onsetGlobalSum = 0;
  let globalRmsSum = 0;
  for (let f = 0; f < frameCount; f++) {
    globalRmsSum += frameRms[f];
    if (f === 0) continue;

    const baseStart = Math.max(0, f - 5);
    const baseLen = f - baseStart;
    let bLow = 0;
    let bMid = 0;
    let bHigh = 0;
    let bPeak = 0;
    for (let k = baseStart; k < f; k++) {
      bLow += logLow[k];
      bMid += logMid[k];
      bHigh += logHigh[k];
      bPeak += framePeak[k];
    }
    const invBase = 1 / baseLen;
    const dLow = Math.max(0, logLow[f] - bLow * invBase);
    const dMid = Math.max(0, logMid[f] - bMid * invBase);
    const dHigh = Math.max(0, logHigh[f] - bHigh * invBase);
    const dPeak = Math.max(0, framePeak[f] - bPeak * invBase);

    fluxLow[f] = dLow;
    fluxMid[f] = dMid;
    fluxHigh[f] = dHigh;

    const score = dLow * 0.44 + dMid * 0.36 + dHigh * 0.2 + dPeak * 0.14;
    combinedOnset[f] = score;
    onsetGlobalSum += score;
  }

  const globalMeanOnset = onsetGlobalSum / Math.max(1, frameCount);
  const globalMeanRms = globalRmsSum / Math.max(1, frameCount);
  const minRmsFloor = Math.max(0.008, globalMeanRms * 0.16);
  const minOnsetFloor = Math.max(0.032, globalMeanOnset * 1.12);

  // Adaptive local threshold & peak picking with 80ms refractory suppression
  const halfWin = 22; // ±220ms adaptive neighborhood
  const threshMult = 1.95 - sensitivity * 0.62; // ~0.71..1.45 std above local mean
  const refractoryFrames = 8; // 80ms minimum spacing

  interface RawCandidate {
    frame: number;
    score: number;
    kind: WaveformTransientKind;
  }

  const candidates: RawCandidate[] = [];

  for (let f = 2; f < frameCount - 2; f++) {
    const score = combinedOnset[f];
    if (score < minOnsetFloor || frameRms[f] < minRmsFloor) continue;

    // Local peak check over 5-frame neighborhood
    if (
      score < combinedOnset[f - 1] ||
      score < combinedOnset[f + 1] ||
      score < combinedOnset[f - 2] * 0.96 ||
      score < combinedOnset[f + 2] * 0.96
    ) {
      continue;
    }

    const wStart = Math.max(0, f - halfWin);
    const wEnd = Math.min(frameCount - 1, f + halfWin);
    let wSum = 0;
    let wCount = 0;
    for (let k = wStart; k <= wEnd; k++) {
      wSum += combinedOnset[k];
      wCount++;
    }
    const localMean = wSum / Math.max(1, wCount);

    let varSum = 0;
    for (let k = wStart; k <= wEnd; k++) {
      const diff = combinedOnset[k] - localMean;
      varSum += diff * diff;
    }
    const localStd = Math.sqrt(varSum / Math.max(1, wCount));
    const adaptiveThresh = Math.max(minOnsetFloor, localMean + localStd * threshMult);

    if (score < adaptiveThresh) continue;

    // Classify transient character by dominant band flux
    const wLow = fluxLow[f] * 1.05;
    const wMid = fluxMid[f] * 1.0;
    const wHigh = fluxHigh[f] * 0.95;
    let kind: WaveformTransientKind = 'beat';
    if (wMid > wLow * 1.18 && wMid >= wHigh * 0.95) {
      kind = 'vocal';
    } else if (wHigh > wLow * 1.2 && wHigh > wMid * 1.05) {
      kind = 'percussion';
    }

    const last = candidates[candidates.length - 1];
    if (last && f - last.frame < refractoryFrames) {
      if (score > last.score) {
        candidates[candidates.length - 1] = { frame: f, score, kind };
      }
      continue;
    }

    candidates.push({ frame: f, score, kind });
  }

  // Normalize strengths using 95th percentile so outliers don't crush normal transients
  let normRef = 0.25;
  if (candidates.length > 0) {
    const sortedScores = candidates.map((c) => c.score).sort((a, b) => a - b);
    const p95Idx = Math.min(sortedScores.length - 1, Math.floor(sortedScores.length * 0.95));
    normRef = Math.max(0.08, sortedScores[p95Idx]);
  }

  // Estimate dominant BPM from inter-onset intervals of strong beat/percussion transients
  const rhythmicPts = candidates.filter((c) => c.score / normRef >= 0.35);
  const bpmHistogram = new Float32Array(140); // 55..194 BPM
  for (let i = 0; i < rhythmicPts.length; i++) {
    for (let j = i + 1; j < Math.min(rhythmicPts.length, i + 6); j++) {
      const dt = (rhythmicPts[j].frame - rhythmicPts[i].frame) * hopSec;
      if (dt < 0.31 || dt > 1.12) continue;
      let bpm = 60 / dt;
      while (bpm < 65) bpm *= 2;
      while (bpm > 180) bpm /= 2;
      const bin = Math.round(bpm) - 55;
      if (bin >= 0 && bin < bpmHistogram.length) {
        const w = Math.min(1, rhythmicPts[i].score / normRef) * Math.min(1, rhythmicPts[j].score / normRef);
        bpmHistogram[bin] += w;
        if (bin > 0) bpmHistogram[bin - 1] += w * 0.4;
        if (bin < bpmHistogram.length - 1) bpmHistogram[bin + 1] += w * 0.4;
      }
    }
  }

  let bestBpmBin = -1;
  let bestBpmWeight = 0;
  for (let b = 0; b < bpmHistogram.length; b++) {
    if (bpmHistogram[b] > bestBpmWeight) {
      bestBpmWeight = bpmHistogram[b];
      bestBpmBin = b;
    }
  }
  const estimatedBpm = bestBpmBin >= 0 && bestBpmWeight > 0.4 ? bestBpmBin + 55 : null;
  const beatPeriodSec = estimatedBpm ? 60 / estimatedBpm : null;

  // Score phase-locking against estimated beat grid for confidence rating
  let phaseOffsetSec = 0;
  if (beatPeriodSec && rhythmicPts.length > 0) {
    let sinSum = 0;
    let cosSum = 0;
    for (const pt of rhythmicPts) {
      const t = pt.frame * hopSec;
      const angle = ((t % beatPeriodSec) / beatPeriodSec) * Math.PI * 2;
      const w = Math.min(1, pt.score / normRef);
      sinSum += Math.sin(angle) * w;
      cosSum += Math.cos(angle) * w;
    }
    const meanAngle = Math.atan2(sinSum, cosSum);
    phaseOffsetSec = ((meanAngle / (Math.PI * 2)) * beatPeriodSec + beatPeriodSec) % beatPeriodSec;
  }

  let beatCount = 0;
  let vocalCount = 0;
  let percussionCount = 0;

  const transients: WaveformTransient[] = candidates.map((c) => {
    const timeSec = Number((c.frame * hopSec).toFixed(2));
    const strength = Number(Math.max(0.08, Math.min(1, c.score / normRef)).toFixed(3));

    let gridAlignment = 0.5;
    if (beatPeriodSec) {
      const rel = ((timeSec - phaseOffsetSec) % beatPeriodSec + beatPeriodSec) % beatPeriodSec;
      const phaseDist = Math.min(rel, beatPeriodSec - rel) / (beatPeriodSec * 0.5);
      // 8th-note or 16th-note alignment also gets partial credit
      const halfRel = ((timeSec - phaseOffsetSec) % (beatPeriodSec * 0.5) + beatPeriodSec * 0.5) % (beatPeriodSec * 0.5);
      const halfDist = Math.min(halfRel, beatPeriodSec * 0.5 - halfRel) / (beatPeriodSec * 0.25);
      gridAlignment = Math.max(1 - phaseDist * 0.9, (1 - halfDist) * 0.72);
    }

    const confidence = Number(
      Math.max(0.15, Math.min(0.99, strength * 0.68 + gridAlignment * 0.32)).toFixed(2)
    );

    if (c.kind === 'beat') beatCount++;
    else if (c.kind === 'vocal') vocalCount++;
    else percussionCount++;

    return {
      timeSec,
      strength,
      confidence,
      kind: c.kind,
    };
  });

  const result: WaveformTransientAnalysis = {
    transients,
    estimatedBpm,
    durationSec,
    beatCount,
    vocalCount,
    percussionCount,
  };

  if (!bufferMap) {
    bufferMap = new Map();
    analysisCache.set(audioBuffer, bufferMap);
  }
  bufferMap.set(cacheKey, result);

  return result;
}

/**
 * Finds the nearest waveform transient within `maxWindowSec` of `rawTimeSec`
 * using binary search + prominence-weighted proximity scoring.
 */
export function snapTimestampToNearestTransient(
  rawTimeSec: number,
  analysis: WaveformTransientAnalysis | null | undefined,
  options?: {
    maxWindowSec?: number;
    minTimeSec?: number;
    maxTimeSec?: number;
  }
): SnapToTransientResult {
  const safeRaw = Number(Math.max(0, rawTimeSec).toFixed(2));
  if (!analysis || analysis.transients.length === 0) {
    return {
      snapped: false,
      originalTime: safeRaw,
      snappedTime: safeRaw,
      deltaMs: 0,
      transient: null,
    };
  }

  const maxWindowSec = Math.max(0.05, Math.min(1.2, options?.maxWindowSec ?? 0.3));
  const minTime = options?.minTimeSec ?? 0;
  const maxTime = options?.maxTimeSec ?? Math.max(0, analysis.durationSec - 0.05);
  const list = analysis.transients;

  // Binary search lower bound for (safeRaw - maxWindowSec)
  const loTarget = safeRaw - maxWindowSec;
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].timeSec < loTarget) lo = mid + 1;
    else hi = mid;
  }

  let best: WaveformTransient | null = null;
  let bestCost = Infinity;

  for (let i = lo; i < list.length; i++) {
    const item = list[i];
    if (item.timeSec > safeRaw + maxWindowSec) break;
    if (item.timeSec < minTime || item.timeSec > maxTime) continue;

    const dist = Math.abs(item.timeSec - safeRaw);
    if (dist > maxWindowSec) continue;

    // Strongly favor proximity, letting clearly stronger beat/vocal transients break near-ties (~32ms bias)
    const kindBonus = item.kind === 'beat' ? 0.014 : item.kind === 'vocal' ? 0.01 : 0;
    const cost = dist - item.strength * 0.032 - kindBonus;
    if (cost < bestCost) {
      bestCost = cost;
      best = item;
    }
  }

  if (!best) {
    return {
      snapped: false,
      originalTime: safeRaw,
      snappedTime: safeRaw,
      deltaMs: 0,
      transient: null,
    };
  }

  const snappedTime = Number(Math.max(minTime, Math.min(maxTime, best.timeSec)).toFixed(2));
  const deltaMs = Math.round((snappedTime - safeRaw) * 1000);

  return {
    snapped: true,
    originalTime: safeRaw,
    snappedTime,
    deltaMs,
    transient: best,
  };
}

/**
 * Snaps an entire list of lyric cues chronologically to the nearest waveform transients.
 */
export function snapLyricLinesToTransients(
  lyrics: LyricLine[],
  analysis: WaveformTransientAnalysis | null | undefined,
  options?: {
    maxWindowSec?: number;
    minGapSec?: number;
  }
): SnapAllLyricsResult {
  const ordered = [...lyrics].sort((a, b) => a.time - b.time);
  if (!analysis || analysis.transients.length === 0 || ordered.length === 0) {
    return {
      lyrics: ordered,
      snappedCount: 0,
      totalCount: ordered.length,
      averageAbsDeltaMs: 0,
    };
  }

  const maxWindowSec = Math.max(0.05, Math.min(1.2, options?.maxWindowSec ?? 0.35));
  const minGapSec = Math.max(0.05, options?.minGapSec ?? 0.12);
  const maxTrackTime = Math.max(0, analysis.durationSec - 0.05);

  let minNextTime = 0;
  let snappedCount = 0;
  let absDeltaSum = 0;

  const nextLyrics: LyricLine[] = ordered.map((cue) => {
    const res = snapTimestampToNearestTransient(cue.time, analysis, {
      maxWindowSec,
      minTimeSec: minNextTime,
      maxTimeSec: maxTrackTime,
    });

    const nextTime = res.snapped
      ? res.snappedTime
      : Number(Math.max(minNextTime, Math.min(maxTrackTime, cue.time)).toFixed(2));

    const actualDeltaMs = Math.abs(Math.round((nextTime - cue.time) * 1000));
    if (actualDeltaMs >= 10) {
      snappedCount++;
      absDeltaSum += actualDeltaMs;
    }

    minNextTime = nextTime + minGapSec;
    return {
      ...cue,
      time: nextTime,
    };
  });

  nextLyrics.sort((a, b) => a.time - b.time);

  return {
    lyrics: nextLyrics,
    snappedCount,
    totalCount: ordered.length,
    averageAbsDeltaMs: snappedCount > 0 ? Math.round(absDeltaSum / snappedCount) : 0,
  };
}
