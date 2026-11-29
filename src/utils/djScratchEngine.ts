export interface DjVinylScratchOptions {
  ctx: AudioContext;
  buffer: AudioBuffer;
  destination: AudioNode;
  initialTimeSec: number;
  normalPlaybackRate: number;
  wasPlaying: boolean;
  slipMode: boolean;
  pitchLock?: boolean;
  loopStartSec?: number | null;
  loopEndSec?: number | null;
  onPositionUpdate?: (timeSec: number, velocityRate: number) => void;
  onCoastComplete?: (finalTimeSec: number, resumeNormalPlay: boolean) => void;
}

export interface DjVinylScratchSession {
  setScratchVelocity: (rate: number) => void;
  nudgePositionAndVelocity: (deltaSec: number, velocityRate: number) => void;
  holdPlatter: () => void;
  triggerBackspin: (spinRate?: number) => void;
  release: () => void;
  updateLiveParams: (normalRate: number, slipMode: boolean, pitchLock?: boolean) => void;
  getTimeSec: () => number;
  getVelocityRate: () => number;
  dispose: () => void;
}

export interface DjPitchLockPlaybackOptions {
  ctx: AudioContext;
  buffer: AudioBuffer;
  destination: AudioNode;
  initialTimeSec: number;
  playbackRate: number;
  pitchLock: boolean;
  loopStartSec?: number | null;
  loopEndSec?: number | null;
  onPositionUpdate?: (timeSec: number) => void;
  onEnded?: () => void;
}

export interface DjPitchLockPlaybackSession {
  updateLiveParams: (
    playbackRate: number,
    pitchLock: boolean,
    loopStartSec?: number | null,
    loopEndSec?: number | null
  ) => void;
  nudgeSec: (
    deltaSec: number,
    loopStartSec?: number | null,
    loopEndSec?: number | null
  ) => void;
  triggerBrake: (durationSec?: number) => void;
  getTimeSec: () => number;
  getPlaybackRate: () => number;
  dispose: () => void;
}

function cubicInterpolate(y0: number, y1: number, y2: number, y3: number, mu: number): number {
  const mu2 = mu * mu;
  const a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
  const a1 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const a2 = -0.5 * y0 + 0.5 * y2;
  const a3 = y1;
  return a0 * mu * mu2 + a1 * mu2 + a2 * mu + a3;
}

function readStereoCubic(
  ch0: Float32Array,
  ch1: Float32Array,
  totalSamples: number,
  samplePos: number
): [number, number] {
  const clamped = Math.max(0, Math.min(totalSamples - 2.001, samplePos));
  const idx1 = Math.floor(clamped);
  const mu = clamped - idx1;
  const idx0 = Math.max(0, idx1 - 1);
  const idx2 = Math.min(totalSamples - 1, idx1 + 1);
  const idx3 = Math.min(totalSamples - 1, idx1 + 2);
  return [
    cubicInterpolate(ch0[idx0], ch0[idx1], ch0[idx2], ch0[idx3], mu),
    cubicInterpolate(ch1[idx0], ch1[idx1], ch1[idx2], ch1[idx3], mu),
  ];
}

function wrapSampleInBounds(
  pos: number,
  totalSamples: number,
  loopStart: number | null,
  loopEnd: number | null
): number {
  if (loopStart !== null && loopEnd !== null && loopEnd > loopStart + 32) {
    const span = loopEnd - loopStart;
    if (pos >= loopEnd) {
      return loopStart + ((pos - loopStart) % span);
    }
    if (pos < loopStart) {
      return loopStart + (((pos - loopStart) % span) + span) % span;
    }
    return pos;
  }
  return Math.max(1, Math.min(totalSamples - 3, pos));
}

/**
 * 50%-overlap Hann-windowed WSOLA time-domain pitch locker.
 * Plays each grain forward at original pitch (`1.0 * srRatio`) while anchoring
 * grain starts to the moving `targetSamplePos` with local waveform correlation.
 */
interface WsolaStereoReader {
  resetHeads: (targetSamplePos: number) => void;
  step: (
    targetSamplePos: number,
    wantPitchLock: boolean,
    loopStart: number | null,
    loopEnd: number | null
  ) => [number, number];
}

function createWsolaStereoReader(
  ch0: Float32Array,
  ch1: Float32Array,
  totalSamples: number,
  bufSr: number,
  ctxSr: number,
  initialPos: number
): WsolaStereoReader {
  const srRatio = bufSr / ctxSr;
  // ~44ms grain (even sample count so 50% overlap phase stays symmetric)
  const rawGrain = Math.max(512, Math.round(0.044 * ctxSr));
  const grainSize = rawGrain % 2 === 0 ? rawGrain : rawGrain + 1;
  const invGrain = 1 / grainSize;
  const searchRadius = Math.max(16, Math.round(0.0048 * bufSr));
  const corrStride = Math.max(1, Math.floor((0.012 * bufSr) / 16));
  const mixStep = 1 / Math.max(64, Math.round(0.014 * ctxSr));

  let uA = 0;
  let uB = 0.5;
  let posA = initialPos;
  let posB = initialPos;
  let wsolaMix = 0;

  const findBestAlignedStart = (
    targetPos: number,
    otherPos: number,
    loopStart: number | null,
    loopEnd: number | null
  ): number => {
    if (totalSamples < searchRadius * 2 + 128) {
      return wrapSampleInBounds(targetPos, totalSamples, loopStart, loopEnd);
    }
    const baseTarget = Math.floor(targetPos);
    const baseOther = Math.floor(otherPos);
    const minStart = loopStart !== null ? Math.max(1, Math.floor(loopStart)) : 1;
    const maxStart =
      loopEnd !== null
        ? Math.min(totalSamples - 3 - corrStride * 16, Math.floor(loopEnd - 32))
        : totalSamples - 3 - corrStride * 16;

    if (maxStart <= minStart || baseOther < 0 || baseOther + corrStride * 16 >= totalSamples) {
      return wrapSampleInBounds(targetPos, totalSamples, loopStart, loopEnd);
    }

    let bestOffset = 0;
    let bestScore = -1e18;

    const evalOffset = (d: number) => {
      const cand = baseTarget + d;
      if (cand < minStart || cand > maxStart) return;
      let dot = 0;
      let energyCand = 1e-6;
      for (let k = 0; k < 16; k++) {
        const refS = ch0[baseOther + k * corrStride];
        const candS = ch0[cand + k * corrStride];
        dot += refS * candS;
        energyCand += candS * candS;
      }
      const score = dot / Math.sqrt(energyCand);
      if (score > bestScore) {
        bestScore = score;
        bestOffset = d;
      }
    };

    // Coarse search (step 2) across ±searchRadius (~±4.8ms)
    for (let d = -searchRadius; d <= searchRadius; d += 2) {
      evalOffset(d);
    }
    // Fine ±1 refinement around best coarse match
    evalOffset(bestOffset - 1);
    evalOffset(bestOffset + 1);

    const frac = targetPos - baseTarget;
    return wrapSampleInBounds(baseTarget + bestOffset + frac, totalSamples, loopStart, loopEnd);
  };

  return {
    resetHeads(targetSamplePos: number) {
      posA = targetSamplePos;
      posB = targetSamplePos;
      uA = 0;
      uB = 0.5;
    },
    step(
      targetSamplePos: number,
      wantPitchLock: boolean,
      loopStart: number | null,
      loopEnd: number | null
    ): [number, number] {
      const prevMix = wsolaMix;
      if (wantPitchLock) {
        wsolaMix = Math.min(1, wsolaMix + mixStep);
      } else {
        wsolaMix = Math.max(0, wsolaMix - mixStep);
      }

      if (prevMix === 0 && wsolaMix > 0) {
        posA = targetSamplePos;
        posB = targetSamplePos;
        uA = 0;
        uB = 0.5;
      }

      if (wsolaMix <= 0.0001) {
        return readStereoCubic(ch0, ch1, totalSamples, targetSamplePos);
      }

      // Advance grain phases
      uA += invGrain;
      uB += invGrain;

      if (uA >= 1) {
        uA -= 1;
        posA = findBestAlignedStart(targetSamplePos, posB, loopStart, loopEnd);
      }
      if (uB >= 1) {
        uB -= 1;
        posB = findBestAlignedStart(targetSamplePos, posA, loopStart, loopEnd);
      }

      // Advance both active grains strictly at original 1.0x speed (`srRatio`)
      posA = wrapSampleInBounds(posA + srRatio, totalSamples, loopStart, loopEnd);
      posB = wrapSampleInBounds(posB + srRatio, totalSamples, loopStart, loopEnd);

      const sA = Math.sin(Math.PI * uA);
      const wA = sA * sA;
      const wB = 1 - wA; // Exact sin²(πu) + cos²(πu) = 1.0 complementary Hann window

      const [aL, aR] = readStereoCubic(ch0, ch1, totalSamples, posA);
      const [bL, bR] = readStereoCubic(ch0, ch1, totalSamples, posB);
      const wsolaL = aL * wA + bL * wB;
      const wsolaR = aR * wA + bR * wB;

      if (wsolaMix >= 0.9999) {
        return [wsolaL, wsolaR];
      }

      const [rawL, rawR] = readStereoCubic(ch0, ch1, totalSamples, targetSamplePos);
      const dryGain = 1 - wsolaMix;
      return [rawL * dryGain + wsolaL * wsolaMix, rawR * dryGain + wsolaR * wsolaMix];
    },
  };
}

export function createDjVinylScratchSession(
  options: DjVinylScratchOptions
): DjVinylScratchSession {
  const { ctx, buffer, destination } = options;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const totalSamples = Math.max(0, ch0.length);
  const bufSr = Math.max(8000, buffer.sampleRate || 44100);
  const ctxSr = Math.max(8000, ctx.sampleRate || 44100);
  const srRatio = bufSr / ctxSr;

  let normalRate = Math.max(0.5, Math.min(2.0, options.normalPlaybackRate || 1));
  let slipMode = options.slipMode;
  let pitchLock = Boolean(options.pitchLock);
  let wasPlaying = options.wasPlaying;
  let disposed = false;
  let completed = false;

  const loopStart =
    options.loopStartSec !== undefined &&
    options.loopStartSec !== null &&
    options.loopEndSec !== undefined &&
    options.loopEndSec !== null &&
    options.loopEndSec > options.loopStartSec + 0.05
      ? Math.max(0, options.loopStartSec) * bufSr
      : null;
  const loopEnd =
    loopStart !== null && options.loopEndSec !== undefined && options.loopEndSec !== null
      ? Math.min(totalSamples - 2, options.loopEndSec * bufSr)
      : null;

  let samplePos = Math.max(
    0,
    Math.min(Math.max(0, totalSamples - 2), options.initialTimeSec * bufSr)
  );
  let currentRate = wasPlaying ? normalRate : 0;
  let targetRate = 0;
  let phase: 'holding' | 'scratching' | 'coasting' = 'holding';
  let lastMovePerfMs = performance.now();
  const startedAtPerfMs = performance.now();
  const initialTimeSec = options.initialTimeSec;
  let coastTicks = 0;
  let fadeInGain = 0;

  // Low-pass / vinyl warmth filter state so rapid high-speed scrubs stay analog-smooth
  let lpL = 0;
  let lpR = 0;

  const wsola = createWsolaStereoReader(ch0, ch1, totalSamples, bufSr, ctxSr, samplePos);

  const bufferSize = 512;
  const processor = ctx.createScriptProcessor(bufferSize, 0, 2);
  const gainNode = ctx.createGain();
  gainNode.gain.value = 1;

  processor.onaudioprocess = (ev) => {
    const outL = ev.outputBuffer.getChannelData(0);
    const outR = ev.outputBuffer.getChannelData(1);

    if (disposed || totalSamples < 4) {
      outL.fill(0);
      outR.fill(0);
      return;
    }

    const nowMs = performance.now();

    // If user paused pointer motion while holding the waveform, friction stops the vinyl cleanly
    if (phase === 'scratching' && nowMs - lastMovePerfMs > 48) {
      targetRate *= 0.58;
      if (Math.abs(targetRate) < 0.03) {
        targetRate = 0;
        phase = 'holding';
      }
    } else if (phase === 'holding') {
      targetRate = 0;
    } else if (phase === 'coasting') {
      coastTicks += 1;
      targetRate = wasPlaying ? normalRate : 0;
    }

    // Per-sample smoothing rate: snappy while hand is on vinyl, motor torque / friction while coasting
    const smoothCoeff =
      phase === 'coasting'
        ? wasPlaying
          ? 0.00052
          : 0.00042
        : 0.016;

    for (let i = 0; i < outL.length; i++) {
      currentRate += (targetRate - currentRate) * smoothCoeff;

      if (fadeInGain < 1) {
        fadeInGain = Math.min(1, fadeInGain + 1 / 256);
      }

      const absRate = Math.abs(currentRate);
      // Soft needle friction mute when platter is essentially stopped
      const velocityEnv = absRate < 0.055 ? Math.pow(absRate / 0.055, 0.75) : 1;

      if (absRate < 0.003) {
        outL[i] = 0;
        outR[i] = 0;
        continue;
      }

      samplePos += currentRate * srRatio;

      // Wrap inside deck beat-loop if enabled & playing forward, otherwise clamp smoothly
      if (loopStart !== null && loopEnd !== null && loopEnd > loopStart + 32) {
        if (samplePos >= loopEnd) {
          const span = loopEnd - loopStart;
          samplePos = loopStart + ((samplePos - loopStart) % span);
        } else if (samplePos < loopStart && currentRate < 0 && phase === 'coasting' && wasPlaying) {
          samplePos = loopStart;
        }
      }

      if (samplePos < 1) {
        samplePos = 1;
        if (currentRate < 0) currentRate *= 0.7;
      } else if (samplePos > totalSamples - 3) {
        samplePos = totalSamples - 3;
        if (currentRate > 0) currentRate *= 0.7;
      }

      // When Pitch Lock (Master Tempo) is enabled & platter velocity deviates from 1.0x (including reverse/fast scratch),
      // synthesize via WSOLA at original 1.0x pitch while following samplePos
      const engagePitchLock = pitchLock && (currentRate < 0.998 || currentRate > 1.002);
      const [rawL, rawR] = wsola.step(
        samplePos,
        engagePitchLock,
        loopStart,
        loopEnd
      );

      // Gentle analog vinyl warmth filter at fast unlocked scrubs; keep pristine air when Pitch Lock holds original key
      const cutoffAlpha =
        !engagePitchLock && absRate > 1.5
          ? Math.max(0.32, 1 - (absRate - 1.5) * 0.16)
          : 0.96;
      lpL += cutoffAlpha * (rawL - lpL);
      lpR += cutoffAlpha * (rawR - lpR);

      const env = fadeInGain * velocityEnv;
      outL[i] = lpL * env;
      outR[i] = lpR * env;
    }

    const currentTimeSec = samplePos / bufSr;
    options.onPositionUpdate?.(currentTimeSec, currentRate);

    if (phase === 'coasting' && !completed) {
      const donePlayingSpinUp =
        wasPlaying && Math.abs(currentRate - normalRate) < 0.03 && coastTicks >= 3;
      const donePausedFriction =
        !wasPlaying && Math.abs(currentRate) < 0.03 && coastTicks >= 3;
      const hitBoundaryWhileCoasting =
        !wasPlaying && (samplePos <= 2 || samplePos >= totalSamples - 4) && Math.abs(currentRate) < 0.15;

      if (donePlayingSpinUp || donePausedFriction || hitBoundaryWhileCoasting || coastTicks > 110) {
        completed = true;
        let finalTime = currentTimeSec;
        if (slipMode && wasPlaying) {
          const slipSec =
            initialTimeSec + ((performance.now() - startedAtPerfMs) / 1000) * normalRate;
          if (
            options.loopStartSec !== undefined &&
            options.loopStartSec !== null &&
            options.loopEndSec !== undefined &&
            options.loopEndSec !== null &&
            options.loopEndSec > options.loopStartSec + 0.05
          ) {
            const loopSpan = options.loopEndSec - options.loopStartSec;
            finalTime =
              options.loopStartSec +
              ((((slipSec - options.loopStartSec) % loopSpan) + loopSpan) % loopSpan);
          } else {
            finalTime = Math.max(0, Math.min(buffer.duration - 0.05, slipSec));
          }
        }
        options.onCoastComplete?.(finalTime, wasPlaying);
      }
    }
  };

  processor.connect(gainNode);
  gainNode.connect(destination);

  return {
    setScratchVelocity(rate: number) {
      if (disposed || completed) return;
      phase = 'scratching';
      lastMovePerfMs = performance.now();
      const clamped = Math.max(-4.2, Math.min(4.2, rate));
      targetRate = targetRate * 0.25 + clamped * 0.75;
    },
    nudgePositionAndVelocity(deltaSec: number, velocityRate: number) {
      if (disposed || completed) return;
      phase = 'scratching';
      lastMovePerfMs = performance.now();
      const clamped = Math.max(-4.2, Math.min(4.2, velocityRate));
      targetRate = targetRate * 0.28 + clamped * 0.72;
      // Nudge samplePos slightly toward pointer displacement so visual cursor & groove stay locked
      const maxPull = 0.045 * bufSr;
      const pull = Math.max(-maxPull, Math.min(maxPull, deltaSec * bufSr * 0.35));
      samplePos = Math.max(1, Math.min(totalSamples - 3, samplePos + pull));
    },
    holdPlatter() {
      if (disposed || completed) return;
      phase = 'holding';
      targetRate = 0;
      lastMovePerfMs = performance.now();
    },
    triggerBackspin(spinRate = -3.8) {
      if (disposed || completed) return;
      wasPlaying = false;
      phase = 'coasting';
      coastTicks = 0;
      currentRate = Math.max(-4.5, Math.min(-0.8, spinRate));
      targetRate = 0;
    },
    release() {
      if (disposed || completed) return;
      phase = 'coasting';
      coastTicks = 0;
      targetRate = wasPlaying ? normalRate : 0;
    },
    updateLiveParams(nextRate: number, nextSlip: boolean, nextPitchLock?: boolean) {
      normalRate = Math.max(0.5, Math.min(2.0, nextRate || 1));
      slipMode = nextSlip;
      if (nextPitchLock !== undefined) {
        pitchLock = nextPitchLock;
      }
    },
    getTimeSec() {
      return samplePos / bufSr;
    },
    getVelocityRate() {
      return currentRate;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      completed = true;
      try {
        processor.onaudioprocess = null;
        processor.disconnect();
        gainNode.disconnect();
      } catch {
        // ignore disconnected nodes
      }
    },
  };
}

/**
 * Real-time steady-state deck playback session with toggleable Pitch Lock (Master Tempo).
 * When `pitchLock` is true, tempo follows `playbackRate` smoothly while preserving original musical key.
 */
export function createDjPitchLockPlaybackSession(
  options: DjPitchLockPlaybackOptions
): DjPitchLockPlaybackSession {
  const { ctx, buffer, destination } = options;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;
  const totalSamples = Math.max(0, ch0.length);
  const bufSr = Math.max(8000, buffer.sampleRate || 44100);
  const ctxSr = Math.max(8000, ctx.sampleRate || 44100);
  const srRatio = bufSr / ctxSr;

  let targetRate = Math.max(0.5, Math.min(2.0, options.playbackRate || 1));
  let currentRate = targetRate;
  let pitchLock = options.pitchLock;
  let braking = false;
  let brakeDecayPerSample = 1;
  let disposed = false;
  let endedNotified = false;
  let fadeInGain = 0;

  const normalizeLoop = (
    startSec?: number | null,
    endSec?: number | null
  ): [number | null, number | null] => {
    if (
      startSec !== undefined &&
      startSec !== null &&
      endSec !== undefined &&
      endSec !== null &&
      endSec > startSec + 0.05
    ) {
      const ls = Math.max(0, startSec * bufSr);
      const le = Math.min(totalSamples - 2, endSec * bufSr);
      if (le > ls + 32) return [ls, le];
    }
    return [null, null];
  };

  let [loopStart, loopEnd] = normalizeLoop(options.loopStartSec, options.loopEndSec);
  let samplePos = Math.max(
    1,
    Math.min(Math.max(1, totalSamples - 3), options.initialTimeSec * bufSr)
  );

  const wsola = createWsolaStereoReader(ch0, ch1, totalSamples, bufSr, ctxSr, samplePos);

  const bufferSize = 512;
  const processor = ctx.createScriptProcessor(bufferSize, 0, 2);
  const gainNode = ctx.createGain();
  gainNode.gain.value = 1;

  processor.onaudioprocess = (ev) => {
    const outL = ev.outputBuffer.getChannelData(0);
    const outR = ev.outputBuffer.getChannelData(1);

    if (disposed || totalSamples < 4 || endedNotified) {
      outL.fill(0);
      outR.fill(0);
      return;
    }

    for (let i = 0; i < outL.length; i++) {
      if (braking) {
        currentRate *= brakeDecayPerSample;
        if (currentRate < 0.04) {
          currentRate = 0;
          outL[i] = 0;
          outR[i] = 0;
          continue;
        }
      } else {
        currentRate += (targetRate - currentRate) * 0.008;
      }

      if (fadeInGain < 1) {
        fadeInGain = Math.min(1, fadeInGain + 1 / Math.max(64, Math.round(0.008 * ctxSr)));
      }

      samplePos += currentRate * srRatio;

      if (loopStart !== null && loopEnd !== null && loopEnd > loopStart + 32) {
        if (samplePos >= loopEnd) {
          const span = loopEnd - loopStart;
          samplePos = loopStart + ((samplePos - loopStart) % span);
        }
      } else if (samplePos >= totalSamples - 3) {
        samplePos = totalSamples - 3;
        outL[i] = 0;
        outR[i] = 0;
        if (!endedNotified) {
          endedNotified = true;
          window.setTimeout(() => {
            if (!disposed) options.onEnded?.();
          }, 0);
        }
        continue;
      }

      const engagePitchLock = pitchLock && Math.abs(currentRate - 1) > 0.002;
      const [sL, sR] = wsola.step(samplePos, engagePitchLock, loopStart, loopEnd);
      const brakeEnv = braking && currentRate < 0.09 ? currentRate / 0.09 : 1;
      const env = fadeInGain * brakeEnv;
      outL[i] = sL * env;
      outR[i] = sR * env;
    }

    options.onPositionUpdate?.(samplePos / bufSr);
  };

  processor.connect(gainNode);
  gainNode.connect(destination);

  return {
    updateLiveParams(nextRate, nextPitchLock, nextLoopStartSec, nextLoopEndSec) {
      if (disposed) return;
      if (!braking) {
        targetRate = Math.max(0.5, Math.min(2.0, nextRate || 1));
      }
      pitchLock = nextPitchLock;
      if (nextLoopStartSec !== undefined || nextLoopEndSec !== undefined) {
        [loopStart, loopEnd] = normalizeLoop(nextLoopStartSec, nextLoopEndSec);
      }
    },
    nudgeSec(deltaSec, nextLoopStartSec, nextLoopEndSec) {
      if (disposed) return;
      if (nextLoopStartSec !== undefined || nextLoopEndSec !== undefined) {
        [loopStart, loopEnd] = normalizeLoop(nextLoopStartSec, nextLoopEndSec);
      }
      const nextPos = samplePos + deltaSec * bufSr;
      samplePos = wrapSampleInBounds(nextPos, totalSamples, loopStart, loopEnd);
      fadeInGain = 0.05;
      wsola.resetHeads(samplePos);
    },
    triggerBrake(durationSec = 0.85) {
      if (disposed) return;
      braking = true;
      const totalSteps = Math.max(1000, durationSec * ctxSr);
      brakeDecayPerSample = Math.pow(0.06 / Math.max(0.1, currentRate), 1 / totalSteps);
    },
    getTimeSec() {
      return samplePos / bufSr;
    },
    getPlaybackRate() {
      return currentRate;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      endedNotified = true;
      try {
        processor.onaudioprocess = null;
        processor.disconnect();
        gainNode.disconnect();
      } catch {
        // ignore
      }
    },
  };
}

