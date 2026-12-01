import pulsewaveLogoUrl from '../assets/images/pulsewave_logo_1796152805484.jpg';

export const PULSEWAVE_LOGO_URL: string = pulsewaveLogoUrl;

export type WatermarkRenderSource =
  | HTMLImageElement
  | ImageBitmap
  | HTMLCanvasElement
  | OffscreenCanvas;

export interface ResolvedWatermarkAsset {
  source: WatermarkRenderSource;
  width: number;
  height: number;
  isTransparent: boolean;
}

let cachedWatermarkAsset: ResolvedWatermarkAsset | null = null;
let loadPromise: Promise<ResolvedWatermarkAsset | null> | null = null;

function createScratchCanvas(
  width: number,
  height: number
): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  return null;
}

function stripBlackBackgroundAndCrop(
  rawSource: HTMLImageElement | ImageBitmap,
  srcWidth: number,
  srcHeight: number
): ResolvedWatermarkAsset {
  const fallback: ResolvedWatermarkAsset = {
    source: rawSource,
    width: srcWidth,
    height: srcHeight,
    isTransparent: false,
  };

  if (srcWidth <= 0 || srcHeight <= 0) return fallback;

  const workCanvas = createScratchCanvas(srcWidth, srcHeight);
  if (!workCanvas) return fallback;

  const workCtx = workCanvas.getContext('2d', {
    willReadFrequently: true,
  }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!workCtx) return fallback;

  try {
    workCtx.clearRect(0, 0, srcWidth, srcHeight);
    workCtx.drawImage(rawSource, 0, 0, srcWidth, srcHeight);
    const imgData = workCtx.getImageData(0, 0, srcWidth, srcHeight);
    const data = imgData.data;

    let minX = srcWidth;
    let minY = srcHeight;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < srcHeight; y++) {
      const rowOffset = y * srcWidth;
      for (let x = 0; x < srcWidth; x++) {
        const idx = (rowOffset + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];

        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const chroma = maxC - minC;

        // Strip deep black studio backdrop while preserving luminous cyan/magenta neon glow
        const signal = Math.max(0, maxC - 22, chroma * 1.35 - 12);
        const alphaNorm = signal <= 0 ? 0 : Math.pow(Math.min(1, signal / 78), 0.85);

        if (alphaNorm <= 0.03) {
          data[idx + 3] = 0;
          continue;
        }

        const unblack = 1 / Math.max(0.28, alphaNorm);
        data[idx] = Math.min(255, Math.round(r * unblack));
        data[idx + 1] = Math.min(255, Math.round(g * unblack));
        data[idx + 2] = Math.min(255, Math.round(b * unblack));
        data[idx + 3] = Math.min(255, Math.round(alphaNorm * 255));

        if (alphaNorm >= 0.08) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    workCtx.putImageData(imgData, 0, 0);

    if (maxX <= minX || maxY <= minY) {
      return {
        source: workCanvas,
        width: srcWidth,
        height: srcHeight,
        isTransparent: true,
      };
    }

    const pad = 10;
    const cropX = Math.max(0, minX - pad);
    const cropY = Math.max(0, minY - pad);
    const cropRight = Math.min(srcWidth, maxX + 1 + pad);
    const cropBottom = Math.min(srcHeight, maxY + 1 + pad);
    const cropW = Math.max(1, cropRight - cropX);
    const cropH = Math.max(1, cropBottom - cropY);

    const croppedCanvas = createScratchCanvas(cropW, cropH);
    if (!croppedCanvas) {
      return {
        source: workCanvas,
        width: srcWidth,
        height: srcHeight,
        isTransparent: true,
      };
    }

    const croppedCtx = croppedCanvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!croppedCtx) {
      return {
        source: workCanvas,
        width: srcWidth,
        height: srcHeight,
        isTransparent: true,
      };
    }

    croppedCtx.clearRect(0, 0, cropW, cropH);
    croppedCtx.drawImage(workCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

    return {
      source: croppedCanvas,
      width: cropW,
      height: cropH,
      isTransparent: true,
    };
  } catch {
    return fallback;
  }
}

async function loadLogoAssetInternal(): Promise<ResolvedWatermarkAsset | null> {
  if (typeof Image !== 'undefined' && typeof document !== 'undefined') {
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.referrerPolicy = 'no-referrer';
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = PULSEWAVE_LOGO_URL;
    });
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return null;
    }
    const processed = stripBlackBackgroundAndCrop(img, img.naturalWidth, img.naturalHeight);
    cachedWatermarkAsset = processed;
    return processed;
  }

  if (typeof fetch !== 'undefined' && typeof createImageBitmap !== 'undefined') {
    try {
      const response = await fetch(PULSEWAVE_LOGO_URL);
      if (!response.ok) return null;
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob);
      const processed = stripBlackBackgroundAndCrop(bitmap, bitmap.width, bitmap.height);
      if (processed.source !== bitmap) {
        bitmap.close();
      }
      cachedWatermarkAsset = processed;
      return processed;
    } catch {
      return null;
    }
  }

  return null;
}

export function ensurePulseWaveLogoLoaded(): Promise<ResolvedWatermarkAsset | null> {
  if (cachedWatermarkAsset) {
    return Promise.resolve(cachedWatermarkAsset);
  }
  if (!loadPromise) {
    loadPromise = loadLogoAssetInternal().finally(() => {
      if (!cachedWatermarkAsset) {
        loadPromise = null;
      }
    });
  }
  return loadPromise;
}

export function getPulseWaveLogoRenderAsset(): ResolvedWatermarkAsset | null {
  if (!cachedWatermarkAsset && !loadPromise) {
    void ensurePulseWaveLogoLoaded();
  }
  return cachedWatermarkAsset;
}
