import { audioBufferToWavBlob, extractWaveformPeaks } from './audioEngine';
import { getCamelotEntry } from './djKeyDetection';

export type UniqueBeatKitId =
  | 'afro-log'
  | 'cyber-glitch'
  | 'drill-808'
  | 'synthwave-80s'
  | 'break-jungle'
  | 'lofi-dusty';

export type UniqueBeatLaneId = 'kick' | 'snare' | 'hat' | 'accent';

export type UniqueBeatPattern = Record<UniqueBeatLaneId, number[]>;

export type UniqueBeatPresetId =
  | 'afro-bounce'
  | 'cyber-idm'
  | 'drill-glide'
  | 'synthwave-drive'
  | 'jungle-chop'
  | 'poly-3over4';

export interface UniqueBeatKitMeta {
  id: UniqueBeatKitId;
  name: string;
  tagline: string;
  accentHex: string;
  laneLabels: Record<UniqueBeatLaneId, string>;
}

export interface UniqueBeatPresetMeta {
  id: UniqueBeatPresetId;
  name: string;
  recommendedKit: UniqueBeatKitId;
  swing: number;
  pattern: UniqueBeatPattern;
}

export interface SeparatedAudioStems {
  trackId: string;
  trackTitle: string;
  sampleRate: number;
  duration: number;
  melodicBuffer: AudioBuffer;
  beatsBuffer: AudioBuffer;
  melodicPeaks: number[];
  beatsPeaks: number[];
  separationTightness: number;
}

export const UNIQUE_BEAT_KITS: UniqueBeatKitMeta[] = [
  {
    id: 'afro-log',
    name: 'Afro-Amapiano Log',
    tagline: 'Resonant woody log-drum bass hits, organic shakers & warm bounce',
    accentHex: '#f59e0b',
    laneLabels: {
      kick: 'Warm Kick',
      snare: 'Clave Rim',
      hat: 'Shaker',
      accent: 'Log Drum',
    },
  },
  {
    id: 'cyber-glitch',
    name: 'Cyber Glitch',
    tagline: 'FM metallic zaps, laser rims, micro-hats & sub-drop kick',
    accentHex: '#22d3ee',
    laneLabels: {
      kick: 'Cyber Kick',
      snare: 'FM Zap',
      hat: 'Micro Hat',
      accent: 'Glitch Perc',
    },
  },
  {
    id: 'drill-808',
    name: 'UK Drill 808',
    tagline: 'Heavy saturated 808 glide kicks, counter-snare & crisp hats',
    accentHex: '#fb7185',
    laneLabels: {
      kick: '808 Glide',
      snare: 'Drill Snare',
      hat: 'Crisp Hat',
      accent: 'Bell / Rim',
    },
  },
  {
    id: 'synthwave-80s',
    name: 'Synthwave Retro',
    tagline: 'Gated-noise 80s snare, punchy analog kick & resonant tom fills',
    accentHex: '#e879f9',
    laneLabels: {
      kick: 'Analog Kick',
      snare: 'Gated Snare',
      hat: 'Bright Hat',
      accent: 'Retro Tom',
    },
  },
  {
    id: 'break-jungle',
    name: 'Jungle Break',
    tagline: 'Snappy chopped breakbeat snares, sub kick & metallic ride shimmer',
    accentHex: '#34d399',
    laneLabels: {
      kick: 'Break Kick',
      snare: 'Ghost Snare',
      hat: 'Ride / Hat',
      accent: 'Amen Perc',
    },
  },
  {
    id: 'lofi-dusty',
    name: 'Lo-Fi Vinyl',
    tagline: 'Warm tape-saturated kick, soft brushed snare & swung woodblock',
    accentHex: '#a78bfa',
    laneLabels: {
      kick: 'Tape Kick',
      snare: 'Brush Snare',
      hat: 'Dusty Hat',
      accent: 'Woodblock',
    },
  },
];

export const UNIQUE_BEAT_PRESETS: UniqueBeatPresetMeta[] = [
  {
    id: 'afro-bounce',
    name: 'Afro Bounce',
    recommendedKit: 'afro-log',
    swing: 0.24,
    pattern: {
      kick:   [2, 0, 0, 1, 0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 0, 0],
      snare:  [0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1],
      hat:    [1, 1, 2, 1, 1, 1, 2, 1, 1, 1, 2, 1, 1, 2, 1, 1],
      accent: [0, 0, 1, 0, 0, 2, 0, 0, 1, 0, 2, 0, 0, 1, 2, 0],
    },
  },
  {
    id: 'cyber-idm',
    name: 'Cyber Polyrhythm',
    recommendedKit: 'cyber-glitch',
    swing: 0.08,
    pattern: {
      kick:   [2, 0, 0, 1, 0, 0, 2, 0, 0, 1, 0, 0, 2, 0, 1, 0],
      snare:  [0, 0, 0, 0, 2, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 1],
      hat:    [2, 1, 1, 2, 0, 1, 2, 1, 1, 2, 1, 0, 2, 1, 2, 1],
      accent: [0, 1, 0, 0, 1, 0, 2, 0, 0, 0, 2, 1, 0, 2, 0, 2],
    },
  },
  {
    id: 'drill-glide',
    name: 'Half-Time 808',
    recommendedKit: 'drill-808',
    swing: 0.14,
    pattern: {
      kick:   [2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 1, 0, 0],
      snare:  [0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0],
      hat:    [1, 0, 1, 1, 2, 0, 1, 1, 1, 0, 2, 1, 1, 1, 2, 1],
      accent: [0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 0, 1, 0, 0, 2, 0],
    },
  },
  {
    id: 'synthwave-drive',
    name: 'Retro Drive',
    recommendedKit: 'synthwave-80s',
    swing: 0.0,
    pattern: {
      kick:   [2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0, 1, 0],
      snare:  [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1],
      hat:    [1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 1],
      accent: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 2, 1, 2],
    },
  },
  {
    id: 'jungle-chop',
    name: 'Jungle Breakbeat',
    recommendedKit: 'break-jungle',
    swing: 0.06,
    pattern: {
      kick:   [2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2, 1, 0, 0, 0, 0],
      snare:  [0, 0, 0, 0, 2, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 1],
      hat:    [2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 2],
      accent: [0, 0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 2, 0, 1, 1, 0],
    },
  },
  {
    id: 'poly-3over4',
    name: 'Euclidean 3v4',
    recommendedKit: 'lofi-dusty',
    swing: 0.3,
    pattern: {
      kick:   [2, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 0, 1, 0, 0, 0],
      snare:  [0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0],
      hat:    [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 2, 0],
      accent: [0, 1, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 1],
    },
  },
];

export function cloneBeatPattern(pattern: UniqueBeatPattern): UniqueBeatPattern {
  return {
    kick: [...pattern.kick],
    snare: [...pattern.snare],
    hat: [...pattern.hat],
    accent: [...pattern.accent],
  };
}

function buildEuclideanSteps(pulses: number, steps: number, rotation = 0, accentEvery = 2): number[] {
  const arr = new Array<number>(steps).fill(0);
  if (pulses <= 0) return arr;
  let bucket = 0;
  let hitCount = 0;
  for (let i = 0; i < steps; i++) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      const idx = ((i + rotation) % steps + steps) % steps;
      arr[idx] = hitCount % accentEvery === 0 ? 2 : 1;
      hitCount++;
    }
  }
  return arr;
}

export function generateUniqueEuclideanPattern(): {
  pattern: UniqueBeatPattern;
  swing: number;
  label: string;
} {
  const kickPulses = [3, 4, 5][Math.floor(Math.random() * 3)];
  const snarePulses = [2, 3, 4][Math.floor(Math.random() * 3)];
  const hatPulses = [7, 9, 11, 13][Math.floor(Math.random() * 4)];
  const accentPulses = [3, 5, 6][Math.floor(Math.random() * 3)];

  const kick = buildEuclideanSteps(kickPulses, 16, 0, 2);
  kick[0] = 2; // Anchor bar downbeat for immediate groove cohesion
  const snareRot = [2, 4, 6][Math.floor(Math.random() * 3)];
  const snare = buildEuclideanSteps(snarePulses, 16, snareRot, 2);
  const hat = buildEuclideanSteps(hatPulses, 16, Math.floor(Math.random() * 4), 3);
  const accent = buildEuclideanSteps(accentPulses, 16, 1 + Math.floor(Math.random() * 5), 2);
  const swing = Number((0.06 + Math.random() * 0.26).toFixed(2));

  return {
    pattern: { kick, snare, hat, accent },
    swing,
    label: `Euclidean E(${kickPulses}/${snarePulses}/${accentPulses})`,
  };
}

// Radix-2 iterative Cooley-Tukey FFT over length-N Float32Arrays (N must be power of 2)
function fftInPlace(re: Float32Array, im: Float32Array, inverse: boolean): void {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const stepAngle = (sign * 2 * Math.PI) / size;
    const wStepRe = Math.cos(stepAngle);
    const wStepIm = Math.sin(stepAngle);
    for (let start = 0; start < n; start += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const idxEven = start + k;
        const idxOdd = idxEven + half;
        const tRe = wRe * re[idxOdd] - wIm * im[idxOdd];
        const tIm = wRe * im[idxOdd] + wIm * re[idxOdd];
        re[idxOdd] = re[idxEven] - tRe;
        im[idxOdd] = im[idxEven] - tIm;
        re[idxEven] += tRe;
        im[idxEven] += tIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

function fastMedianSmall(scratch: Float32Array, len: number): number {
  for (let i = 1; i < len; i++) {
    const key = scratch[i];
    let j = i - 1;
    while (j >= 0 && scratch[j] > key) {
      scratch[j + 1] = scratch[j];
      j--;
    }
    scratch[j + 1] = key;
  }
  return scratch[len >> 1];
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

/**
 * Separates a loaded AudioBuffer into two phase-coherent stems using two-pass STFT
 * Harmonic-Percussive Source Separation (HPSS) with sub-band kick transient weighting:
 *  - `melodicBuffer`: vocals, synths, guitars, sustained bass & chords
 *  - `beatsBuffer`: isolated drums, kicks, snares, claps & hi-hat percussion
 */
export async function separateAudioAndBeats(
  ctx: BaseAudioContext,
  sourceBuffer: AudioBuffer,
  options: {
    trackId: string;
    trackTitle: string;
    separationTightness?: number;
    onProgress?: (pct: number, stage: string) => void;
  }
): Promise<SeparatedAudioStems> {
  const {
    trackId,
    trackTitle,
    separationTightness = 2.2,
    onProgress,
  } = options;

  const sr = sourceBuffer.sampleRate || 44100;
  const length = sourceBuffer.length;
  const numChannels = Math.min(2, Math.max(1, sourceBuffer.numberOfChannels));

  const melodicBuffer = ctx.createBuffer(numChannels, length, sr);
  const beatsBuffer = ctx.createBuffer(numChannels, length, sr);

  const fftSize = 2048;
  const hop = 512;
  const numBins = (fftSize >> 1) + 1;
  const numFrames = Math.max(1, Math.ceil(length / hop) + 2);

  // Periodic Hann window for exact OLA reconstruction
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize));
  }

  const timeRadius = 5; // 11-frame window (~125 ms) captures sustained vocals & melodies
  const freqRadius = 5; // 11-bin window (~235 Hz) captures broadband drum & beat transients
  const subBassBinLimit = Math.min(numBins - 1, Math.round((135 * fftSize) / sr));
  const wienerExp = Math.max(1.2, Math.min(3.5, separationTightness));

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const reHarm = new Float32Array(fftSize);
  const imHarm = new Float32Array(fftSize);
  const rePerc = new Float32Array(fftSize);
  const imPerc = new Float32Array(fftSize);
  const medianScratch = new Float32Array(Math.max(timeRadius, freqRadius) * 2 + 1);

  const magFrames = new Float32Array(numFrames * numBins);
  const normSum = new Float32Array(length);
  for (let f = 0; f < numFrames; f++) {
    const startSample = f * hop - (fftSize >> 1);
    for (let i = 0; i < fftSize; i++) {
      const idx = startSample + i;
      if (idx >= 0 && idx < length) {
        normSum[idx] += hann[i] * hann[i];
      }
    }
  }

  onProgress?.(4, 'Preparing spectral windows...');
  await yieldFrame();

  for (let ch = 0; ch < numChannels; ch++) {
    const src = sourceBuffer.getChannelData(ch);
    const dstMelodic = melodicBuffer.getChannelData(ch);
    const dstBeats = beatsBuffer.getChannelData(ch);

    // Pass 1: Analyze magnitude spectrogram across all frames
    for (let f = 0; f < numFrames; f++) {
      const startSample = f * hop - (fftSize >> 1);
      for (let i = 0; i < fftSize; i++) {
        const sIdx = startSample + i;
        re[i] = sIdx >= 0 && sIdx < length ? src[sIdx] * hann[i] : 0;
        im[i] = 0;
      }
      fftInPlace(re, im, false);
      const rowOffset = f * numBins;
      for (let k = 0; k < numBins; k++) {
        magFrames[rowOffset + k] = Math.hypot(re[k], im[k]);
      }

      if (f % 320 === 0) {
        const chBase = (ch / numChannels) * 100;
        const pct = Math.min(98, Math.round(chBase + (f / numFrames) * (45 / numChannels)));
        onProgress?.(pct, `Analyzing audio & beat transients (Ch ${ch + 1}/${numChannels})...`);
        await yieldFrame();
      }
    }

    // Pass 2: Compute temporal/frequency medians -> soft Wiener masks -> IFFT overlap-add stems
    for (let f = 0; f < numFrames; f++) {
      const startSample = f * hop - (fftSize >> 1);
      for (let i = 0; i < fftSize; i++) {
        const sIdx = startSample + i;
        re[i] = sIdx >= 0 && sIdx < length ? src[sIdx] * hann[i] : 0;
        im[i] = 0;
      }
      fftInPlace(re, im, false);

      const rowOffset = f * numBins;
      const tStart = Math.max(0, f - timeRadius);
      const tEnd = Math.min(numFrames - 1, f + timeRadius);

      for (let k = 0; k < numBins; k++) {
        let tCount = 0;
        for (let t = tStart; t <= tEnd; t++) {
          medianScratch[tCount++] = magFrames[t * numBins + k];
        }
        const hMag = fastMedianSmall(medianScratch, tCount);

        const kStart = Math.max(0, k - freqRadius);
        const kEnd = Math.min(numBins - 1, k + freqRadius);
        let fCount = 0;
        for (let kk = kStart; kk <= kEnd; kk++) {
          medianScratch[fCount++] = magFrames[rowOffset + kk];
        }
        let pMag = fastMedianSmall(medianScratch, fCount);

        // Reinforce kick drum transient separation in sub-135 Hz range while keeping sustained basslines melodic
        if (k <= subBassBinLimit && f >= 2) {
          const curMag = magFrames[rowOffset + k];
          const prevMag = magFrames[(f - 2) * numBins + k];
          const attackDelta = Math.max(0, curMag - prevMag * 1.15);
          pMag = Math.max(pMag, curMag * 0.35 + attackDelta * 1.35);
        }

        const pPow = Math.pow(pMag, wienerExp);
        const hPow = Math.pow(hMag, wienerExp);
        const denom = pPow + hPow + 1e-12;
        const percMask = pPow / denom;
        const harmMask = 1 - percMask;

        const rVal = re[k];
        const iVal = im[k];
        reHarm[k] = rVal * harmMask;
        imHarm[k] = iVal * harmMask;
        rePerc[k] = rVal * percMask;
        imPerc[k] = iVal * percMask;

        if (k > 0 && k < numBins - 1) {
          const mirrorK = fftSize - k;
          reHarm[mirrorK] = reHarm[k];
          imHarm[mirrorK] = -imHarm[k];
          rePerc[mirrorK] = rePerc[k];
          imPerc[mirrorK] = -imPerc[k];
        }
      }

      fftInPlace(reHarm, imHarm, true);
      fftInPlace(rePerc, imPerc, true);

      for (let i = 0; i < fftSize; i++) {
        const sIdx = startSample + i;
        if (sIdx >= 0 && sIdx < length) {
          const win = hann[i];
          dstMelodic[sIdx] += reHarm[i] * win;
          dstBeats[sIdx] += rePerc[i] * win;
        }
      }

      if (f % 260 === 0) {
        const chBase = (ch / numChannels) * 100 + 45 / numChannels;
        const pct = Math.min(98, Math.round(chBase + (f / numFrames) * (50 / numChannels)));
        onProgress?.(pct, `Isolating beats & melodic stems (Ch ${ch + 1}/${numChannels})...`);
        await yieldFrame();
      }
    }

    for (let i = 0; i < length; i++) {
      const denom = normSum[i];
      if (denom > 1e-6) {
        dstMelodic[i] /= denom;
        dstBeats[i] /= denom;
      }
    }
  }

  onProgress?.(100, 'Stems separated');
  return {
    trackId,
    trackTitle,
    sampleRate: sr,
    duration: sourceBuffer.duration,
    melodicBuffer,
    beatsBuffer,
    melodicPeaks: extractWaveformPeaks(melodicBuffer, 120),
    beatsPeaks: extractWaveformPeaks(beatsBuffer, 120),
    separationTightness,
  };
}

const NOISE_BUFFER_CACHE = new WeakMap<BaseAudioContext, AudioBuffer>();
const SATURATOR_CURVE_CACHE = new Map<number, Float32Array<ArrayBuffer>>();

function getSharedNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const existing = NOISE_BUFFER_CACHE.get(ctx);
  if (existing) return existing;
  const sr = ctx.sampleRate || 44100;
  const len = Math.floor(sr * 1.0);
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  let seed = 0x13579bdf;
  for (let i = 0; i < len; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  NOISE_BUFFER_CACHE.set(ctx, buf);
  return buf;
}

function getSoftDriveCurve(driveAmount: number): Float32Array<ArrayBuffer> {
  const key = Math.round(driveAmount * 10);
  const cached = SATURATOR_CURVE_CACHE.get(key);
  if (cached) return cached;
  const n = 512;
  const buf = new ArrayBuffer(n * 4);
  const curve = new Float32Array(buf);
  const k = Math.max(0.5, driveAmount);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * k) / Math.tanh(k);
  }
  SATURATOR_CURVE_CACHE.set(key, curve);
  return curve;
}

function getKeyRootHz(camelotKey?: string | null): number {
  const entry = getCamelotEntry(camelotKey);
  if (!entry) return 98; // G2 fallback
  const pitchMap: Record<string, number> = {
    C: 130.81,
    'C#': 138.59,
    Db: 138.59,
    D: 146.83,
    'D#': 155.56,
    Eb: 155.56,
    E: 164.81,
    F: 174.61,
    'F#': 185.0,
    Gb: 185.0,
    G: 98.0,
    'G#': 103.83,
    Ab: 103.83,
    A: 110.0,
    'A#': 116.54,
    Bb: 116.54,
    B: 123.47,
  };
  const rootToken = entry.musicalKey.replace(/m$/, '');
  return pitchMap[rootToken] ?? 98;
}

/**
 * Schedules a synthesized drum/percussion voice for a single sequencer step.
 * Works identically on real-time AudioContext and OfflineAudioContext.
 */
export function scheduleUniqueBeatStepVoice(
  ctx: BaseAudioContext,
  destination: AudioNode,
  whenSec: number,
  lane: UniqueBeatLaneId,
  velocity: number, // 1 = normal, 2 = accented
  kitId: UniqueBeatKitId,
  camelotKey?: string | null
): void {
  const velGain = velocity >= 2 ? 1.0 : 0.68;
  const t = Math.max(0, whenSec);
  const rootHz = getKeyRootHz(camelotKey);

  if (lane === 'kick') {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const is808 = kitId === 'drill-808';
    const isLofi = kitId === 'lofi-dusty';
    const isCyber = kitId === 'cyber-glitch';

    osc.type = isCyber ? 'triangle' : 'sine';
    const startFreq = isCyber ? 220 : is808 ? 145 : isLofi ? 125 : 165;
    const endFreq = is808 ? Math.max(38, rootHz * 0.5) : isLofi ? 48 : isCyber ? 42 : 46;
    const pitchTime = is808 ? 0.08 : isCyber ? 0.055 : 0.068;
    const tailTime = is808 ? 0.42 : isLofi ? 0.2 : 0.27;

    osc.frequency.setValueAtTime(startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(endFreq, t + pitchTime);

    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.92 * velGain, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + tailTime);

    if (is808 || isLofi) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = getSoftDriveCurve(is808 ? 2.4 : 1.7);
      osc.connect(shaper);
      shaper.connect(env);
    } else {
      osc.connect(env);
    }

    // Sub-click transient punch
    const clickOsc = ctx.createOscillator();
    const clickEnv = ctx.createGain();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(isLofi ? 850 : 1600, t);
    clickOsc.frequency.exponentialRampToValueAtTime(180, t + 0.016);
    clickEnv.gain.setValueAtTime(0.0001, t);
    clickEnv.gain.linearRampToValueAtTime((isLofi ? 0.16 : 0.34) * velGain, t + 0.0015);
    clickEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
    clickOsc.connect(clickEnv);
    clickEnv.connect(destination);
    clickOsc.start(t);
    clickOsc.stop(t + 0.025);

    env.connect(destination);
    osc.start(t);
    osc.stop(t + tailTime + 0.02);
    return;
  }

  if (lane === 'snare') {
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = getSharedNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    const noiseEnv = ctx.createGain();

    const isGated = kitId === 'synthwave-80s';
    const isCyber = kitId === 'cyber-glitch';
    const isAfro = kitId === 'afro-log';
    const isLofi = kitId === 'lofi-dusty';

    bp.type = isAfro ? 'bandpass' : 'highpass';
    bp.frequency.setValueAtTime(isAfro ? 1750 : isLofi ? 950 : isCyber ? 2400 : 1250, t);
    bp.Q.value = isAfro ? 2.8 : isCyber ? 2.1 : 0.9;

    const decay = isGated ? 0.24 : isAfro ? 0.085 : isLofi ? 0.11 : 0.145;
    noiseEnv.gain.setValueAtTime(0.0001, t);
    noiseEnv.gain.linearRampToValueAtTime((isAfro ? 0.34 : 0.56) * velGain, t + 0.002);
    if (isGated) {
      noiseEnv.gain.setValueAtTime(0.45 * velGain, t + 0.13);
      noiseEnv.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    } else {
      noiseEnv.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    }

    noiseSrc.connect(bp);
    bp.connect(noiseEnv);
    noiseEnv.connect(destination);
    noiseSrc.start(t);
    noiseSrc.stop(t + decay + 0.02);

    // Tonal body / FM zap / woody rim
    const bodyOsc = ctx.createOscillator();
    const bodyEnv = ctx.createGain();
    bodyOsc.type = isCyber ? 'sawtooth' : isAfro ? 'triangle' : 'sine';
    const f0 = isCyber ? 920 : isAfro ? 780 : isLofi ? 210 : 320;
    const f1 = isCyber ? 240 : isAfro ? 480 : 155;
    bodyOsc.frequency.setValueAtTime(f0, t);
    bodyOsc.frequency.exponentialRampToValueAtTime(f1, t + (isCyber ? 0.075 : 0.045));
    bodyEnv.gain.setValueAtTime(0.0001, t);
    bodyEnv.gain.linearRampToValueAtTime(0.42 * velGain, t + 0.002);
    bodyEnv.gain.exponentialRampToValueAtTime(0.0001, t + (isCyber ? 0.1 : 0.075));
    bodyOsc.connect(bodyEnv);
    bodyEnv.connect(destination);
    bodyOsc.start(t);
    bodyOsc.stop(t + 0.12);
    return;
  }

  if (lane === 'hat') {
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = getSharedNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    const env = ctx.createGain();

    const isShaker = kitId === 'afro-log';
    const isLofi = kitId === 'lofi-dusty';
    const isBreak = kitId === 'break-jungle';
    const isCyber = kitId === 'cyber-glitch';

    hp.type = isShaker ? 'bandpass' : 'highpass';
    hp.frequency.setValueAtTime(isShaker ? 5200 : isLofi ? 4800 : isCyber ? 8200 : 6600, t);
    hp.Q.value = isShaker ? 1.8 : 0.8;

    const dur = velocity >= 2 && isBreak ? 0.14 : isShaker ? 0.065 : 0.048;
    const attack = isShaker ? 0.011 : 0.0015;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime((isShaker ? 0.28 : 0.34) * velGain, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    noiseSrc.connect(hp);
    hp.connect(env);
    env.connect(destination);
    noiseSrc.start(t);
    noiseSrc.stop(t + dur + 0.015);
    return;
  }

  // 'accent' lane: Unique signature voice per kit (Log Drum / FM Glitch / Bell / Tom / Amen Perc / Woodblock)
  if (kitId === 'afro-log') {
    // Signature Amapiano woody resonant log drum tuned to track root harmonic key
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const env = ctx.createGain();
    const noteHz = rootHz * (velocity >= 2 ? 1.5 : 1.0);

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(noteHz * 1.9, t);
    carrier.frequency.exponentialRampToValueAtTime(noteHz, t + 0.036);

    mod.type = 'triangle';
    mod.frequency.setValueAtTime(noteHz * 2.0, t);
    modGain.gain.setValueAtTime(noteHz * 2.1, t);
    modGain.gain.exponentialRampToValueAtTime(8, t + 0.075);

    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.68 * velGain, t + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);
    env.connect(destination);
    mod.start(t);
    carrier.start(t);
    mod.stop(t + 0.28);
    carrier.stop(t + 0.28);
  } else if (kitId === 'cyber-glitch') {
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const env = ctx.createGain();

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(velocity >= 2 ? 1140 : 760, t);
    carrier.frequency.exponentialRampToValueAtTime(320, t + 0.09);

    mod.type = 'square';
    mod.frequency.setValueAtTime(velocity >= 2 ? 415 : 290, t);
    modGain.gain.setValueAtTime(620, t);
    modGain.gain.exponentialRampToValueAtTime(15, t + 0.08);

    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.36 * velGain, t + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);
    env.connect(destination);
    mod.start(t);
    carrier.start(t);
    mod.stop(t + 0.13);
    carrier.stop(t + 0.13);
  } else if (kitId === 'synthwave-80s') {
    // Punchy Simmons-style analog tom fill
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'triangle';
    const base = velocity >= 2 ? 235 : 175;
    osc.frequency.setValueAtTime(base * 1.65, t);
    osc.frequency.exponentialRampToValueAtTime(base * 0.72, t + 0.14);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.55 * velGain, t + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.21);
    osc.connect(env);
    env.connect(destination);
    osc.start(t);
    osc.stop(t + 0.23);
  } else {
    // Crisp melodic bell / woodblock / metallic perc tuned harmonically
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const env = ctx.createGain();
    const baseHz = kitId === 'lofi-dusty' ? 680 : kitId === 'drill-808' ? rootHz * 4 : 920;
    oscA.type = 'sine';
    oscB.type = 'triangle';
    oscA.frequency.setValueAtTime(baseHz, t);
    oscB.frequency.setValueAtTime(baseHz * (kitId === 'drill-808' ? 1.498 : 1.41), t);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.38 * velGain, t + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t + (kitId === 'drill-808' ? 0.19 : 0.085));
    oscA.connect(env);
    oscB.connect(env);
    env.connect(destination);
    oscA.start(t);
    oscB.start(t);
    oscA.stop(t + 0.21);
    oscB.stop(t + 0.21);
  }
}

export interface BeatGridStepTiming {
  timeSec: number;
  stepIdx: number; // 0..15
}

/**
 * Computes exact 16th-note step timestamps across a track duration anchored to its beat grid,
 * applying optional swing to odd 16th-note subdivisions.
 */
export function buildTrackSequencerSteps(params: {
  durationSec: number;
  bpm: number;
  beatTimes: number[];
  swing: number;
}): BeatGridStepTiming[] {
  const { durationSec, bpm, beatTimes, swing } = params;
  const safeDuration = Math.max(0.2, durationSec);
  const safeBeatSec = 60 / Math.max(40, Math.min(240, bpm || 120));
  const safeSwing = Math.max(0, Math.min(0.6, swing));

  const anchorBeats =
    beatTimes.length >= 2
      ? [...beatTimes].sort((a, b) => a - b)
      : (() => {
          const arr: number[] = [];
          for (let t = 0; t < safeDuration; t += safeBeatSec) arr.push(t);
          return arr;
        })();

  // Prepend beats backward before first marker so intro before beat 0 also stays grooved
  const fullBeats: number[] = [];
  let backT = anchorBeats[0] - safeBeatSec;
  while (backT >= -safeBeatSec * 0.5) {
    fullBeats.unshift(backT);
    backT -= safeBeatSec;
  }
  fullBeats.push(...anchorBeats);
  let fwdT = anchorBeats[anchorBeats.length - 1] + safeBeatSec;
  while (fwdT < safeDuration) {
    fullBeats.push(fwdT);
    fwdT += safeBeatSec;
  }

  const out: BeatGridStepTiming[] = [];
  for (let b = 0; b < fullBeats.length; b++) {
    const bStart = fullBeats[b];
    const bNext = fullBeats[b + 1] ?? bStart + safeBeatSec;
    const span = Math.max(0.15, Math.min(safeBeatSec * 1.5, bNext - bStart));
    const beatInBar = ((b % 4) + 4) % 4;
    for (let sub = 0; sub < 4; sub++) {
      const swingShift = sub % 2 === 1 ? (safeSwing * 0.35) * (span / 4) : 0;
      const t = bStart + (sub / 4) * span + swingShift;
      if (t >= 0 && t < safeDuration - 0.02) {
        out.push({
          timeSec: t,
          stepIdx: beatInBar * 4 + sub,
        });
      }
    }
  }
  return out;
}

export async function renderBeatSwappedAudioBuffer(params: {
  stems: SeparatedAudioStems;
  bpm: number;
  beatTimes: number[];
  camelotKey?: string | null;
  melodicGain: number;
  origBeatsGain: number;
  newBeatsGain: number;
  kitId: UniqueBeatKitId;
  pattern: UniqueBeatPattern;
  swing: number;
}): Promise<{
  audioBuffer: AudioBuffer;
  wavBlob: Blob;
  waveformPeaks: number[];
}> {
  const {
    stems,
    bpm,
    beatTimes,
    camelotKey,
    melodicGain,
    origBeatsGain,
    newBeatsGain,
    kitId,
    pattern,
    swing,
  } = params;

  const sr = stems.sampleRate || 44100;
  const length = stems.melodicBuffer.length;
  const numChannels = Math.max(1, stems.melodicBuffer.numberOfChannels);
  const offline = new OfflineAudioContext(numChannels, length, sr);

  const melSrc = offline.createBufferSource();
  melSrc.buffer = stems.melodicBuffer;
  const melGainNode = offline.createGain();
  melGainNode.gain.value = Math.max(0, Math.min(1.8, melodicGain));
  melSrc.connect(melGainNode);

  const beatsSrc = offline.createBufferSource();
  beatsSrc.buffer = stems.beatsBuffer;
  const origBeatsGainNode = offline.createGain();
  origBeatsGainNode.gain.value = Math.max(0, Math.min(1.8, origBeatsGain));
  beatsSrc.connect(origBeatsGainNode);

  const newBeatBus = offline.createGain();
  newBeatBus.gain.value = Math.max(0, Math.min(1.8, newBeatsGain));

  const masterBus = offline.createGain();
  masterBus.gain.value = 0.96;

  // Soft dynamics compressor protects peaks when layering custom kits onto melodic stems
  const glueComp = offline.createDynamicsCompressor();
  glueComp.threshold.value = -4.5;
  glueComp.knee.value = 6;
  glueComp.ratio.value = 4;
  glueComp.attack.value = 0.003;
  glueComp.release.value = 0.08;

  melGainNode.connect(masterBus);
  origBeatsGainNode.connect(masterBus);
  newBeatBus.connect(masterBus);
  masterBus.connect(glueComp);
  glueComp.connect(offline.destination);

  melSrc.start(0);
  beatsSrc.start(0);

  if (newBeatsGain > 0.01) {
    const steps = buildTrackSequencerSteps({
      durationSec: stems.duration,
      bpm,
      beatTimes,
      swing,
    });
    const lanes: UniqueBeatLaneId[] = ['kick', 'snare', 'hat', 'accent'];
    for (const s of steps) {
      for (const lane of lanes) {
        const vel = pattern[lane][s.stepIdx] ?? 0;
        if (vel > 0) {
          scheduleUniqueBeatStepVoice(
            offline,
            newBeatBus,
            s.timeSec,
            lane,
            vel,
            kitId,
            camelotKey
          );
        }
      }
    }
  }

  const rendered = await offline.startRendering();
  const wavBlob = audioBufferToWavBlob(rendered);
  const waveformPeaks = extractWaveformPeaks(rendered, 200);
  return {
    audioBuffer: rendered,
    wavBlob,
    waveformPeaks,
  };
}
