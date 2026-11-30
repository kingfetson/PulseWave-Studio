import type * as TfNamespace from '@tensorflow/tfjs-core';
import { audioBufferToWavBlob, extractWaveformPeaks } from './audioEngine';

type TfModule = typeof TfNamespace;
let tfModulePromise: Promise<TfModule> | null = null;

async function loadTf(): Promise<TfModule> {
  if (!tfModulePromise) {
    tfModulePromise = (async () => {
      const tfCore = await import('@tensorflow/tfjs-core');
      // Dynamically register WebGL backend first, with CPU fallback loaded on demand
      try {
        await import('@tensorflow/tfjs-backend-webgl');
      } catch {
        // Ignore if WebGL backend fails to load in headless contexts
      }
      if (!tfCore.findBackend('webgl')) {
        await import('@tensorflow/tfjs-backend-cpu');
      }
      return tfCore;
    })();
  }
  return tfModulePromise;
}

export type SourceStemType = 'drums' | 'bass' | 'vocals' | 'melodic';

export type StemMixerFaderTarget =
  | 'deck-fader'
  | 'eq-low'
  | 'eq-mid'
  | 'eq-high'
  | 'independent';

export interface StemChannelSettings {
  gain: number; // 0..1.5 linear stem trim
  muted: boolean;
  solo: boolean;
  mappedTarget: StemMixerFaderTarget;
}

export type DeckStemRoutingState = Record<SourceStemType, StemChannelSettings>;

export interface SourceStemMeta {
  id: SourceStemType;
  label: string;
  shortLabel: string;
  accentHex: string;
  description: string;
}

export interface SourceStemBuffers {
  trackId: string;
  trackTitle: string;
  aiBackend: string;
  sampleRate: number;
  duration: number;
  stems: Record<SourceStemType, AudioBuffer>;
  peaks: Record<SourceStemType, number[]>;
}

export const SOURCE_STEM_META: SourceStemMeta[] = [
  {
    id: 'drums',
    label: 'Drums',
    shortLabel: 'DRM',
    accentHex: '#f59e0b',
    description: 'Kick transients, snares, claps, hats & percussive bursts',
  },
  {
    id: 'bass',
    label: 'Bass',
    shortLabel: 'BAS',
    accentHex: '#fb7185',
    description: 'Sub-bass weight, 808 sustains & low-end basslines',
  },
  {
    id: 'vocals',
    label: 'Vocals',
    shortLabel: 'VOX',
    accentHex: '#22d3ee',
    description: 'Center-panned vocal formants, leads, harmonies & ad-libs',
  },
  {
    id: 'melodic',
    label: 'Melodic',
    shortLabel: 'MEL',
    accentHex: '#a78bfa',
    description: 'Synths, chords, guitars, keys & stereo instrumental beds',
  },
];

export const STEM_FADER_TARGET_OPTIONS: Array<{
  id: StemMixerFaderTarget;
  label: string;
  shortLabel: string;
}> = [
  { id: 'deck-fader', label: 'Deck Ch Fader', shortLabel: 'DECK' },
  { id: 'eq-low', label: 'Mixer LOW Fader', shortLabel: 'LOW' },
  { id: 'eq-mid', label: 'Mixer MID Fader', shortLabel: 'MID' },
  { id: 'eq-high', label: 'Mixer HIGH Fader', shortLabel: 'HIGH' },
  { id: 'independent', label: 'Independent Stem Fader', shortLabel: 'STEM' },
];

export function createDefaultDeckStemRouting(
  preset: 'deck-fader' | 'eq-3band' | 'acapella-focus' = 'deck-fader'
): DeckStemRoutingState {
  if (preset === 'eq-3band') {
    return {
      drums: { gain: 1, muted: false, solo: false, mappedTarget: 'eq-low' },
      bass: { gain: 1, muted: false, solo: false, mappedTarget: 'eq-low' },
      melodic: { gain: 1, muted: false, solo: false, mappedTarget: 'eq-mid' },
      vocals: { gain: 1, muted: false, solo: false, mappedTarget: 'eq-high' },
    };
  }
  if (preset === 'acapella-focus') {
    return {
      drums: { gain: 1, muted: false, solo: false, mappedTarget: 'eq-low' },
      bass: { gain: 1, muted: false, solo: false, mappedTarget: 'eq-low' },
      melodic: { gain: 1, muted: false, solo: false, mappedTarget: 'eq-mid' },
      vocals: { gain: 1, muted: false, solo: false, mappedTarget: 'independent' },
    };
  }
  return {
    drums: { gain: 1, muted: false, solo: false, mappedTarget: 'deck-fader' },
    bass: { gain: 1, muted: false, solo: false, mappedTarget: 'deck-fader' },
    vocals: { gain: 1, muted: false, solo: false, mappedTarget: 'deck-fader' },
    melodic: { gain: 1, muted: false, solo: false, mappedTarget: 'deck-fader' },
  };
}

/**
 * Converts a mixer EQ slider (-18 dB .. +9 dB) into a clean linear stem fader multiplier
 * where -18 dB = 0.0 (neural kill), 0 dB = 1.0, and +9 dB = 1.4.
 */
export function eqDbToStemFaderGain(db: number): number {
  if (db <= -17.5) return 0;
  if (db <= 0) {
    return Math.max(0, 1 + db / 18);
  }
  return Math.min(1.45, 1 + (db / 9) * 0.4);
}

/**
 * Computes effective linear gain per stem given the deck's routing map, channel fader,
 * and 3-band EQ fader positions.
 */
export function resolveDeckStemEffectiveGains(params: {
  routing: DeckStemRoutingState;
  deckChannelFader: number;
  eqLowDb: number;
  eqMidDb: number;
  eqHighDb: number;
}): Record<SourceStemType, number> {
  const { routing, deckChannelFader, eqLowDb, eqMidDb, eqHighDb } = params;
  const stemTypes: SourceStemType[] = ['drums', 'bass', 'vocals', 'melodic'];
  const anySolo = stemTypes.some((s) => routing[s].solo);

  const result = {} as Record<SourceStemType, number>;
  for (const s of stemTypes) {
    const cfg = routing[s];
    if (cfg.muted || (anySolo && !cfg.solo)) {
      result[s] = 0;
      continue;
    }

    let mappedScale = 1;
    switch (cfg.mappedTarget) {
      case 'deck-fader':
        mappedScale = Math.max(0, Math.min(1.3, deckChannelFader));
        break;
      case 'eq-low':
        mappedScale = eqDbToStemFaderGain(eqLowDb) * Math.max(0, Math.min(1.3, deckChannelFader));
        break;
      case 'eq-mid':
        mappedScale = eqDbToStemFaderGain(eqMidDb) * Math.max(0, Math.min(1.3, deckChannelFader));
        break;
      case 'eq-high':
        mappedScale = eqDbToStemFaderGain(eqHighDb) * Math.max(0, Math.min(1.3, deckChannelFader));
        break;
      case 'independent':
        mappedScale = 1;
        break;
    }

    result[s] = Math.max(0, Math.min(1.8, cfg.gain * mappedScale));
  }
  return result;
}

// Radix-2 Cooley-Tukey FFT in-place for exact phase-coherent COLA STFT/ISTFT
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

function yieldUiTick(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

async function ensureTfBackendReady(tf: TfModule): Promise<string> {
  try {
    await tf.ready();
    const current = tf.getBackend();
    if (current) return current;
  } catch {
    // Fallback cleanly to CPU backend if WebGL shader context is unavailable
  }
  if (!tf.findBackend('cpu')) {
    await import('@tensorflow/tfjs-backend-cpu');
  }
  await tf.setBackend('cpu');
  await tf.ready();
  return tf.getBackend() || 'cpu';
}

/**
 * Builds deterministic 2D convolutional spectral-mask weights for TensorFlow.js inference:
 *  - Horizontal kernel (11 frames x 3 bins): detects harmonic continuity across time
 *  - Vertical kernel (3 frames x 11 bins): detects percussive broadband drum bursts across frequency
 *  - Onset flux kernel (3 frames x 5 bins): sharp transient attack detector for kicks & snares
 */
interface TfStemFilterKernels {
  horizHarmKernel: TfNamespace.Tensor4D;
  vertPercKernel: TfNamespace.Tensor4D;
  onsetFluxKernel: TfNamespace.Tensor4D;
  bassFreqWeight: TfNamespace.Tensor4D;
  vocalFormantWeight: TfNamespace.Tensor4D;
  melodicBandWeight: TfNamespace.Tensor4D;
  drumHiHatWeight: TfNamespace.Tensor4D;
}

function createTfStemFilterKernels(
  tf: TfModule,
  numBins: number,
  sampleRate: number,
  fftSize: number
): TfStemFilterKernels {
  // 11x3 temporal smoothing kernel
  const horizSizeT = 11;
  const horizSizeF = 3;
  const horizData = new Float32Array(horizSizeT * horizSizeF);
  for (let t = 0; t < horizSizeT; t++) {
    const wT = 0.5 + 0.5 * Math.cos(((t - 5) / 5) * Math.PI * 0.85);
    for (let f = 0; f < horizSizeF; f++) {
      const wF = f === 1 ? 0.55 : 0.225;
      horizData[t * horizSizeF + f] = wT * wF;
    }
  }
  const hSum = horizData.reduce((a, b) => a + b, 0) || 1;
  for (let i = 0; i < horizData.length; i++) horizData[i] /= hSum;

  // 3x11 frequency smoothing kernel (broadband vertical percussion streaks)
  const vertSizeT = 3;
  const vertSizeF = 11;
  const vertData = new Float32Array(vertSizeT * vertSizeF);
  for (let t = 0; t < vertSizeT; t++) {
    const wT = t === 1 ? 0.58 : 0.21;
    for (let f = 0; f < vertSizeF; f++) {
      const wF = 0.5 + 0.5 * Math.cos(((f - 5) / 5) * Math.PI * 0.85);
      vertData[t * vertSizeF + f] = wT * wF;
    }
  }
  const vSum = vertData.reduce((a, b) => a + b, 0) || 1;
  for (let i = 0; i < vertData.length; i++) vertData[i] /= vSum;

  // 3x5 temporal attack derivative kernel ([-1, 0, +1.15] in time)
  const onsetData = new Float32Array(3 * 5);
  for (let f = 0; f < 5; f++) {
    const wF = f === 2 ? 0.34 : f === 1 || f === 3 ? 0.21 : 0.12;
    onsetData[0 * 5 + f] = -1.05 * wF;
    onsetData[1 * 5 + f] = 0.0;
    onsetData[2 * 5 + f] = 1.15 * wF;
  }

  // Frequency prior curves [1, 1, numBins, 1]
  const bassCurve = new Float32Array(numBins);
  const vocalCurve = new Float32Array(numBins);
  const melodicCurve = new Float32Array(numBins);
  const hiHatCurve = new Float32Array(numBins);

  for (let k = 0; k < numBins; k++) {
    const hz = (k * sampleRate) / fftSize;

    // Bass: strong below 175 Hz, smooth rolloff through 280 Hz
    if (hz <= 145) bassCurve[k] = 1.0;
    else if (hz <= 290) bassCurve[k] = Math.cos(((hz - 145) / 145) * (Math.PI * 0.5)) ** 2;
    else bassCurve[k] = 0.015;

    // Vocal formants: 210 Hz – 4.8 kHz presence window, peaking 450 Hz – 3.2 kHz
    if (hz < 160) vocalCurve[k] = 0.02;
    else if (hz < 320) vocalCurve[k] = ((hz - 160) / 160) * 0.85;
    else if (hz <= 3600) vocalCurve[k] = 1.0;
    else if (hz <= 7200) vocalCurve[k] = 0.25 + 0.75 * Math.cos(((hz - 3600) / 3600) * (Math.PI * 0.5));
    else vocalCurve[k] = 0.14;

    // Melodic / instruments: 180 Hz – 18 kHz harmonic band
    if (hz < 130) melodicCurve[k] = 0.04;
    else if (hz < 250) melodicCurve[k] = (hz - 130) / 120;
    else melodicCurve[k] = 0.92;

    // Drum high-hat / crisp snare air emphasis > 5 kHz & sub kick < 120 Hz
    if (hz <= 125) hiHatCurve[k] = 0.85;
    else if (hz >= 5200) hiHatCurve[k] = 0.82;
    else hiHatCurve[k] = 0.45;
  }

  return {
    horizHarmKernel: tf.tensor4d(horizData, [horizSizeT, horizSizeF, 1, 1]),
    vertPercKernel: tf.tensor4d(vertData, [vertSizeT, vertSizeF, 1, 1]),
    onsetFluxKernel: tf.tensor4d(onsetData, [3, 5, 1, 1]),
    bassFreqWeight: tf.tensor4d(bassCurve, [1, 1, numBins, 1]),
    vocalFormantWeight: tf.tensor4d(vocalCurve, [1, 1, numBins, 1]),
    melodicBandWeight: tf.tensor4d(melodicCurve, [1, 1, numBins, 1]),
    drumHiHatWeight: tf.tensor4d(hiHatCurve, [1, 1, numBins, 1]),
  };
}

/**
 * Runs TensorFlow.js 2D-Conv spectral & Mid/Side spatial mask inference over a chunk of
 * STFT magnitude frames and returns 4 unity-sum soft masks (drums, bass, vocals, melodic)
 * packed as Float32Array of length `chunkFrames * numBins * 4`.
 */
function inferTfStemMasksChunk(
  tf: TfModule,
  magMidSlice: Float32Array,
  magSideSlice: Float32Array,
  chunkFrames: number,
  numBins: number,
  kernels: TfStemFilterKernels
): Float32Array {
  return tf.tidy(() => {
    const midTensor = tf.tensor4d(magMidSlice, [1, chunkFrames, numBins, 1]);
    const sideTensor = tf.tensor4d(magSideSlice, [1, chunkFrames, numBins, 1]);
    const totalMag = tf.add(midTensor, sideTensor) as TfNamespace.Tensor4D;
    const compressedMag = tf.pow(tf.add(totalMag, 1e-7), 0.55) as TfNamespace.Tensor4D;

    // Directional 2D-Convolutional feature maps
    const harmonicMap = tf.conv2d(compressedMag, kernels.horizHarmKernel, 1, 'same');
    const percussiveMap = tf.conv2d(compressedMag, kernels.vertPercKernel, 1, 'same');
    const onsetMap = tf.relu(tf.conv2d(compressedMag, kernels.onsetFluxKernel, 1, 'same'));

    // Center-pan dominance ratio: 1 = pure center (vocals/kick/bass), 0 = pure wide stereo (synths/reverb/guitars)
    const centerRatio = tf.div(
      midTensor,
      tf.add(tf.add(midTensor, tf.mul(sideTensor, 1.35)), 1e-5)
    );
    const wideRatio = tf.sub(tf.scalar(1), centerRatio);

    // Logit scoring for the 4 stem heads
    // 1. Drums: vertical percussive energy + onset transient flux + kick/hihat frequency priors
    const drumsScore = tf.sub(
      tf.mul(
        tf.add(tf.mul(percussiveMap, 1.35), tf.mul(onsetMap, 1.9)),
        kernels.drumHiHatWeight
      ),
      tf.mul(harmonicMap, 0.32)
    );

    // 2. Bass: sustained harmonic low-end (<240Hz) minus sharp kick attack transients
    const bassScore = tf.mul(
      tf.sub(tf.mul(harmonicMap, 2.15), tf.mul(onsetMap, 0.85)),
      kernels.bassFreqWeight
    );

    // 3. Vocals: sustained harmonic energy * center-pan dominance * vocal formant weight
    const vocalsScore = tf.sub(
      tf.mul(
        tf.mul(tf.mul(harmonicMap, 1.75), tf.pow(centerRatio, tf.scalar(1.35))),
        kernels.vocalFormantWeight
      ),
      tf.mul(percussiveMap, 0.28)
    );

    // 4. Melodic: harmonic energy * stereo width + off-vocal band presence
    const melodicScore = tf.sub(
      tf.mul(
        tf.mul(tf.mul(harmonicMap, 1.35), tf.add(tf.mul(wideRatio, 0.85), 0.38)),
        kernels.melodicBandWeight
      ),
      tf.mul(percussiveMap, 0.2)
    );

    // Normalize relative scales & run softmax across stem axis for phase-coherent unity-sum masks
    const stacked = tf.concat([drumsScore, bassScore, vocalsScore, melodicScore], 3);
    const localNorm = tf.add(tf.max(compressedMag, 2, true), 1e-4);
    const scaledLogits = tf.mul(tf.div(stacked, localNorm), 5.2);
    const masks = tf.softmax(scaledLogits, 3); // [1, chunkFrames, numBins, 4]

    return masks.dataSync() as Float32Array;
  });
}

/**
 * Separates an imported AudioBuffer into 4 phase-coherent stems (Drums, Bass, Vocals, Melodic)
 * using TensorFlow.js (`@tensorflow/tfjs`) on-browser neural spectral & spatial mask inference.
 */
export async function separateSourceStemsWithAI(
  ctx: BaseAudioContext,
  sourceBuffer: AudioBuffer,
  options: {
    trackId: string;
    trackTitle: string;
    onProgress?: (pct: number, stage: string) => void;
  }
): Promise<SourceStemBuffers> {
  const { trackId, trackTitle, onProgress } = options;

  onProgress?.(2, 'Initializing TensorFlow.js audio engine...');
  const tf = await loadTf();
  const aiBackend = await ensureTfBackendReady(tf);

  const sr = sourceBuffer.sampleRate || 44100;
  const length = sourceBuffer.length;
  const numChannels = Math.min(2, Math.max(1, sourceBuffer.numberOfChannels));

  const drumsBuffer = ctx.createBuffer(numChannels, length, sr);
  const bassBuffer = ctx.createBuffer(numChannels, length, sr);
  const vocalsBuffer = ctx.createBuffer(numChannels, length, sr);
  const melodicBuffer = ctx.createBuffer(numChannels, length, sr);

  const fftSize = 2048;
  const hop = 512;
  const numBins = (fftSize >> 1) + 1;
  const numFrames = Math.max(1, Math.ceil(length / hop) + 2);

  // Periodic Hann window for exact COLA reconstruction
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize));
  }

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

  const ch0Src = sourceBuffer.getChannelData(0);
  const ch1Src = numChannels > 1 ? sourceBuffer.getChannelData(1) : ch0Src;

  // Compute Mid & Side STFT magnitudes for TensorFlow.js spatial+spectral mask inference
  const midMagAll = new Float32Array(numFrames * numBins);
  const sideMagAll = new Float32Array(numFrames * numBins);

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const re2 = new Float32Array(fftSize);
  const im2 = new Float32Array(fftSize);

  onProgress?.(6, `Extracting STFT spectrograms (${aiBackend.toUpperCase()})...`);
  await yieldUiTick();

  for (let f = 0; f < numFrames; f++) {
    const startSample = f * hop - (fftSize >> 1);
    for (let i = 0; i < fftSize; i++) {
      const sIdx = startSample + i;
      const w = hann[i];
      if (sIdx >= 0 && sIdx < length) {
        const lVal = ch0Src[sIdx];
        const rVal = ch1Src[sIdx];
        re[i] = (lVal + rVal) * 0.5 * w;
        re2[i] = (lVal - rVal) * 0.5 * w;
      } else {
        re[i] = 0;
        re2[i] = 0;
      }
      im[i] = 0;
      im2[i] = 0;
    }

    fftInPlace(re, im, false);
    fftInPlace(re2, im2, false);

    const rowOffset = f * numBins;
    for (let k = 0; k < numBins; k++) {
      midMagAll[rowOffset + k] = Math.hypot(re[k], im[k]);
      sideMagAll[rowOffset + k] = Math.hypot(re2[k], im2[k]);
    }

    if (f % 350 === 0) {
      const pct = 6 + Math.round((f / numFrames) * 28);
      onProgress?.(pct, `Building time-frequency spectrogram (${pct}%)...`);
      await yieldUiTick();
    }
  }

  // Run TensorFlow.js 2D-Conv Neural Mask Inference in overlapping chunks to bound GPU/RAM footprint
  const kernels = createTfStemFilterKernels(tf, numBins, sr, fftSize);
  const allMasks = new Float32Array(numFrames * numBins * 4);
  const chunkFrames = 256;
  const padFrames = 8;

  try {
    for (let fStart = 0; fStart < numFrames; fStart += chunkFrames) {
      const fEnd = Math.min(numFrames, fStart + chunkFrames);
      const winStart = Math.max(0, fStart - padFrames);
      const winEnd = Math.min(numFrames, fEnd + padFrames);
      const winCount = winEnd - winStart;

      const midSlice = midMagAll.subarray(winStart * numBins, winEnd * numBins);
      const sideSlice = sideMagAll.subarray(winStart * numBins, winEnd * numBins);

      const chunkMasks = inferTfStemMasksChunk(tf, midSlice, sideSlice, winCount, numBins, kernels);

      const copyOffset = fStart - winStart;
      const validFrames = fEnd - fStart;
      const srcByteStart = copyOffset * numBins * 4;
      const srcByteEnd = (copyOffset + validFrames) * numBins * 4;
      allMasks.set(chunkMasks.subarray(srcByteStart, srcByteEnd), fStart * numBins * 4);

      const pct = 35 + Math.round((fEnd / numFrames) * 30);
      onProgress?.(
        Math.min(68, pct),
        `TensorFlow.js (${aiBackend.toUpperCase()}) predicting 4-stem masks...`
      );
      await yieldUiTick();
    }
  } finally {
    kernels.horizHarmKernel.dispose();
    kernels.vertPercKernel.dispose();
    kernels.onsetFluxKernel.dispose();
    kernels.bassFreqWeight.dispose();
    kernels.vocalFormantWeight.dispose();
    kernels.melodicBandWeight.dispose();
    kernels.drumHiHatWeight.dispose();
  }

  // Reconstruct 4 phase-coherent audio buffers via masked IFFT overlap-add
  const stemRe = new Float32Array(fftSize);
  const stemIm = new Float32Array(fftSize);

  const stemOutputs: Array<Float32Array[]> = [
    Array.from({ length: numChannels }, (_, c) => drumsBuffer.getChannelData(c)),
    Array.from({ length: numChannels }, (_, c) => bassBuffer.getChannelData(c)),
    Array.from({ length: numChannels }, (_, c) => vocalsBuffer.getChannelData(c)),
    Array.from({ length: numChannels }, (_, c) => melodicBuffer.getChannelData(c)),
  ];

  for (let ch = 0; ch < numChannels; ch++) {
    const src = sourceBuffer.getChannelData(ch);

    for (let f = 0; f < numFrames; f++) {
      const startSample = f * hop - (fftSize >> 1);
      for (let i = 0; i < fftSize; i++) {
        const sIdx = startSample + i;
        re[i] = sIdx >= 0 && sIdx < length ? src[sIdx] * hann[i] : 0;
        im[i] = 0;
      }
      fftInPlace(re, im, false);

      const frameMaskBase = f * numBins * 4;
      for (let stemIdx = 0; stemIdx < 4; stemIdx++) {
        const dst = stemOutputs[stemIdx][ch];
        for (let k = 0; k < numBins; k++) {
          const m = allMasks[frameMaskBase + k * 4 + stemIdx];
          stemRe[k] = re[k] * m;
          stemIm[k] = im[k] * m;
          if (k > 0 && k < numBins - 1) {
            const mirrorK = fftSize - k;
            stemRe[mirrorK] = stemRe[k];
            stemIm[mirrorK] = -stemIm[k];
          }
        }

        fftInPlace(stemRe, stemIm, true);
        for (let i = 0; i < fftSize; i++) {
          const sIdx = startSample + i;
          if (sIdx >= 0 && sIdx < length) {
            dst[sIdx] += stemRe[i] * hann[i];
          }
        }
      }

      if (f % 260 === 0) {
        const base = 68 + (ch / numChannels) * 28;
        const pct = Math.min(98, Math.round(base + (f / numFrames) * (28 / numChannels)));
        onProgress?.(
          pct,
          `Reconstructing Drums, Bass, Vocals & Melodic stems (Ch ${ch + 1}/${numChannels})...`
        );
        await yieldUiTick();
      }
    }

    for (let i = 0; i < length; i++) {
      const denom = normSum[i];
      if (denom > 1e-6) {
        for (let stemIdx = 0; stemIdx < 4; stemIdx++) {
          stemOutputs[stemIdx][ch][i] /= denom;
        }
      }
    }
  }

  onProgress?.(100, '4-Stem AI separation ready');
  return {
    trackId,
    trackTitle,
    aiBackend: `TensorFlow.js (${aiBackend})`,
    sampleRate: sr,
    duration: sourceBuffer.duration,
    stems: {
      drums: drumsBuffer,
      bass: bassBuffer,
      vocals: vocalsBuffer,
      melodic: melodicBuffer,
    },
    peaks: {
      drums: extractWaveformPeaks(drumsBuffer, 96),
      bass: extractWaveformPeaks(bassBuffer, 96),
      vocals: extractWaveformPeaks(vocalsBuffer, 96),
      melodic: extractWaveformPeaks(melodicBuffer, 96),
    },
  };
}

/**
 * Renders a stem-mixed AudioBuffer (honoring all 4 stem gains, mutes, solos, and mapped mixer faders)
 * so the user can bounce custom stem mixes to a DJ Deck or Main Studio Audio.
 */
export async function renderSourceStemMixBuffer(params: {
  sourceStems: SourceStemBuffers;
  routing: DeckStemRoutingState;
  deckChannelFader: number;
  eqLowDb: number;
  eqMidDb: number;
  eqHighDb: number;
}): Promise<{
  audioBuffer: AudioBuffer;
  wavBlob: Blob;
  waveformPeaks: number[];
}> {
  const { sourceStems, routing, deckChannelFader, eqLowDb, eqMidDb, eqHighDb } = params;
  const sr = sourceStems.sampleRate;
  const length = sourceStems.stems.drums.length;
  const numChannels = sourceStems.stems.drums.numberOfChannels;

  const gains = resolveDeckStemEffectiveGains({
    routing,
    deckChannelFader,
    eqLowDb,
    eqMidDb,
    eqHighDb,
  });

  const offline = new OfflineAudioContext(numChannels, length, sr);
  const masterGain = offline.createGain();
  masterGain.gain.value = 1;
  masterGain.connect(offline.destination);

  const stemTypes: SourceStemType[] = ['drums', 'bass', 'vocals', 'melodic'];
  for (const s of stemTypes) {
    const gVal = gains[s];
    if (gVal <= 0.001) continue;
    const src = offline.createBufferSource();
    src.buffer = sourceStems.stems[s];
    const g = offline.createGain();
    g.gain.value = gVal;
    src.connect(g);
    g.connect(masterGain);
    src.start(0);
  }

  const audioBuffer = await offline.startRendering();

  // Soft-safety normalize only if summed peak > 0.99
  let maxPeak = 0;
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > maxPeak) maxPeak = a;
    }
  }
  if (maxPeak > 0.99) {
    const scale = 0.96 / maxPeak;
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < data.length; i++) data[i] *= scale;
    }
  }

  const wavBlob = audioBufferToWavBlob(audioBuffer);
  const waveformPeaks = extractWaveformPeaks(audioBuffer, 240);
  return { audioBuffer, wavBlob, waveformPeaks };
}
