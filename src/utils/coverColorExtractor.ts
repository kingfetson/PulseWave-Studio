import type { CoverCardSource } from '../types/studio';

export interface CoverArtPalette {
  dominantColor: string;
  rawDominantColor: string;
  swatches: string[];
  sourceWidth: number;
  sourceHeight: number;
}

export interface ActiveCoverArtPalette extends CoverArtPalette {
  source: 'album' | 'bg';
  imageName: string | null;
}

interface ColorBucket {
  count: number;
  sumR: number;
  sumG: number;
  sumB: number;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l: l * 100 };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return { h: (h / 6) * 360, s: s * 100, l: l * 100 };
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;

  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) {
    r = c;
    g = x;
  } else if (hue < 120) {
    r = x;
    g = c;
  } else if (hue < 180) {
    g = c;
    b = x;
  } else if (hue < 240) {
    g = x;
    b = c;
  } else if (hue < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }

  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

function colorDistanceRgb(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number }
): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Ensures the extracted dominant color remains legible and vibrant as a
 * visualizer `primaryColor` on dark stage backgrounds without distorting its hue.
 */
function normalizeDominantForVisualizer(r: number, g: number, b: number): string {
  const { h, s, l } = rgbToHsl(r, g, b);
  if (s < 8) {
    // Purely monochrome cover: keep clean light neutral so dark bars stay visible
    const safeL = l < 55 ? 72 : Math.min(92, l);
    return hslToHex(h, s, safeL);
  }
  const safeL = l < 28 ? 38 : l > 86 ? 80 : l;
  return hslToHex(h, s, safeL);
}

export function extractCoverArtColors(
  img: HTMLImageElement | null | undefined
): CoverArtPalette | null {
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;

  try {
    const maxSampleDim = 64;
    const scale = Math.min(1, maxSampleDim / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);

    const buckets = new Map<number, ColorBucket>();
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3];
      if (alpha < 128) continue;

      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      // 4-bit per channel quantization (4096 buckets) smooths compression noise
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const existing = buckets.get(key);
      if (existing) {
        existing.count += 1;
        existing.sumR += r;
        existing.sumG += g;
        existing.sumB += b;
      } else {
        buckets.set(key, { count: 1, sumR: r, sumG: g, sumB: b });
      }
    }

    if (buckets.size === 0) return null;

    const scored = Array.from(buckets.values())
      .map((bucket) => {
        const r = clampByte(bucket.sumR / bucket.count);
        const g = clampByte(bucket.sumG / bucket.count);
        const b = clampByte(bucket.sumB / bucket.count);
        const { s, l } = rgbToHsl(r, g, b);

        // Favor rich saturated subject hues over large near-black/near-white margins
        const satFactor = 0.25 + Math.pow(s / 100, 0.85) * 1.65;
        const lightFactor =
          l < 12 || l > 94
            ? 0.14
            : l < 22 || l > 86
              ? 0.55
              : 1.0;

        return {
          r,
          g,
          b,
          hex: rgbToHex(r, g, b),
          count: bucket.count,
          score: bucket.count * satFactor * lightFactor,
        };
      })
      .sort((a, b) => b.score - a.score);

    const winner = scored[0];
    const dominantColor = normalizeDominantForVisualizer(winner.r, winner.g, winner.b);

    const selectedRgb: Array<{ r: number; g: number; b: number; hex: string }> = [
      { r: winner.r, g: winner.g, b: winner.b, hex: dominantColor },
    ];

    for (const candidate of scored) {
      if (selectedRgb.length >= 4) break;
      const farEnough = selectedRgb.every(
        (chosen) => colorDistanceRgb(chosen, candidate) >= 52
      );
      if (farEnough) {
        selectedRgb.push({
          r: candidate.r,
          g: candidate.g,
          b: candidate.b,
          hex: candidate.hex,
        });
      }
    }

    if (selectedRgb.length < 4) {
      for (const candidate of scored) {
        if (selectedRgb.length >= 4) break;
        const distinctEnough = selectedRgb.every(
          (chosen) => colorDistanceRgb(chosen, candidate) >= 26
        );
        if (distinctEnough && !selectedRgb.some((c) => c.hex === candidate.hex)) {
          selectedRgb.push({
            r: candidate.r,
            g: candidate.g,
            b: candidate.b,
            hex: candidate.hex,
          });
        }
      }
    }

    return {
      dominantColor,
      rawDominantColor: winner.hex,
      swatches: selectedRgb.map((c) => c.hex),
      sourceWidth: img.naturalWidth,
      sourceHeight: img.naturalHeight,
    };
  } catch {
    return null;
  }
}

export function resolveCoverArtPalette(params: {
  albumImage: HTMLImageElement | null;
  bgImage: HTMLImageElement | null;
  albumImageName: string | null;
  bgImageName: string | null;
  coverCardSource?: CoverCardSource;
}): ActiveCoverArtPalette | null {
  const preferBg = params.coverCardSource === 'bg';
  const candidates: Array<{
    img: HTMLImageElement | null;
    source: 'album' | 'bg';
    imageName: string | null;
  }> = preferBg
    ? [
        { img: params.bgImage, source: 'bg', imageName: params.bgImageName },
        { img: params.albumImage, source: 'album', imageName: params.albumImageName },
      ]
    : [
        { img: params.albumImage, source: 'album', imageName: params.albumImageName },
        { img: params.bgImage, source: 'bg', imageName: params.bgImageName },
      ];

  for (const candidate of candidates) {
    if (!candidate.img || !candidate.img.naturalWidth) continue;
    const extracted = extractCoverArtColors(candidate.img);
    if (extracted) {
      return {
        ...extracted,
        source: candidate.source,
        imageName: candidate.imageName,
      };
    }
  }

  return null;
}
