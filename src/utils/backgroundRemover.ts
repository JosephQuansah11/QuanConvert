import type { BgRemovalSettings, CropRect } from '../types/media';

interface LabColor {
  L: number;
  a: number;
  b: number;
}

// Fast sRGB [0..255] -> CIELAB approximation for perceptual deltaE distance
function rgbToLab(r: number, g: number, b: number): LabColor {
  let sr = r / 255;
  let sg = g / 255;
  let sb = b / 255;

  sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
  sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
  sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

  const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
  const y = sr * 0.2126729 + sg * 0.7151522 + sb * 0.072175;
  const z = (sr * 0.0193339 + sg * 0.119192 + sb * 0.9503041) / 1.08883;

  const fx = x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116;
  const fy = y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116;
  const fz = z > 0.008856 ? Math.cbrt(z) : 7.787 * z + 16 / 116;

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

function deltaE(c1: LabColor, c2: LabColor): number {
  const dL = c1.L - c2.L;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

/**
 * Sample dominant background colors from the outer border strip + user-picked swatches
 */
function sampleBackgroundClusters(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  extraColors: Array<[number, number, number]>
): LabColor[] {
  const samples: Array<[number, number, number]> = [];
  const stepX = Math.max(1, Math.floor(width / 48));
  const stepY = Math.max(1, Math.floor(height / 48));

  const pushPx = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    if (data[idx + 3] > 128) {
      samples.push([data[idx], data[idx + 1], data[idx + 2]]);
    }
  };

  const margin = Math.max(1, Math.min(6, Math.floor(Math.min(width, height) * 0.02)));
  for (let x = 0; x < width; x += stepX) {
    pushPx(x, 0);
    pushPx(x, Math.min(height - 1, margin));
    pushPx(x, height - 1);
    pushPx(x, Math.max(0, height - 1 - margin));
  }
  for (let y = 0; y < height; y += stepY) {
    pushPx(0, y);
    pushPx(Math.min(width - 1, margin), y);
    pushPx(width - 1, y);
    pushPx(Math.max(0, width - 1 - margin), y);
  }

  // Quantize samples into coarse buckets to find top 4 representative backdrop colors
  const buckets = new Map<string, { r: number; g: number; b: number; count: number }>();
  for (const [r, g, b] of samples) {
    const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.r += r;
      existing.g += g;
      existing.b += b;
      existing.count += 1;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
  }

  const sorted = Array.from(buckets.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((b) => rgbToLab(b.r / b.count, b.g / b.count, b.b / b.count));

  for (const [r, g, b] of extraColors) {
    sorted.push(rgbToLab(r, g, b));
  }

  return sorted;
}

/**
 * Run perceptual edge-aware background removal on an ImageData buffer.
 * Optionally applies manual brush overrides (0 = keep default, 1 = force erase, 2 = force restore).
 */
export function removeBackgroundFromImageData(
  sourceData: ImageData,
  settings: BgRemovalSettings,
  brushMask?: Uint8Array
): ImageData {
  const { width, height, data } = sourceData;
  const total = width * height;
  const out = new Uint8ClampedArray(data);

  if (!settings.enabled && !brushMask) {
    return new ImageData(out, width, height);
  }

  const alphaMap = new Float32Array(total);
  alphaMap.fill(1);

  if (settings.enabled) {
    const bgClusters = sampleBackgroundClusters(data, width, height, settings.sampledColors);

    if (bgClusters.length > 0) {
      // Precompute Lab values and minimum deltaE to background clusters
      const minDist = new Float32Array(total);
      const gradMag = new Float32Array(total);
      const luma = new Float32Array(total);

      for (let i = 0; i < total; i++) {
        const idx = i * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;

        if (data[idx + 3] < 20) {
          minDist[i] = 0;
          continue;
        }
        const lab = rgbToLab(r, g, b);
        let best = Infinity;
        for (let c = 0; c < bgClusters.length; c++) {
          const d = deltaE(lab, bgClusters[c]);
          if (d < best) best = d;
        }
        minDist[i] = best;
      }

      // Compute Sobel gradient magnitude for edge barriers
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          const gx =
            -luma[i - width - 1] +
            luma[i - width + 1] -
            2 * luma[i - 1] +
            2 * luma[i + 1] -
            luma[i + width - 1] +
            luma[i + width + 1];
          const gy =
            -luma[i - width - 1] -
            2 * luma[i - width] -
            luma[i - width + 1] +
            luma[i + width - 1] +
            2 * luma[i + width] +
            luma[i + width + 1];
          gradMag[i] = Math.sqrt(gx * gx + gy * gy) * 0.25;
        }
      }

      const tol = settings.tolerance;
      const visited = new Uint8Array(total);
      const isBg = new Uint8Array(total);

      if (settings.mode === 'perimeter') {
        // BFS flood-fill starting from outer image edges, stopping at high-gradient subject edges
        const queue = new Int32Array(total);
        let head = 0;
        let tail = 0;

        const seed = (i: number) => {
          if (visited[i]) return;
          if (minDist[i] <= tol * 1.15) {
            visited[i] = 1;
            isBg[i] = 1;
            queue[tail++] = i;
          }
        };

        for (let x = 0; x < width; x++) {
          seed(x);
          seed((height - 1) * width + x);
        }
        for (let y = 0; y < height; y++) {
          seed(y * width);
          seed(y * width + (width - 1));
        }

        const dx = [-1, 1, 0, 0];
        const dy = [0, 0, -1, 1];

        while (head < tail) {
          const curr = queue[head++];
          const cx = curr % width;
          const cy = (curr - cx) / width;

          for (let dir = 0; dir < 4; dir++) {
            const nx = cx + dx[dir];
            const ny = cy + dy[dir];
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            const ni = ny * width + nx;
            if (visited[ni]) continue;

            // Adaptive barrier: strong edges tighten the tolerance
            const edgePenalty = gradMag[ni] * 0.35;
            if (minDist[ni] + edgePenalty <= tol) {
              visited[ni] = 1;
              isBg[ni] = 1;
              queue[tail++] = ni;
            }
          }
        }
      } else {
        // Global color-key mode (removes interior matching gaps as well)
        for (let i = 0; i < total; i++) {
          if (minDist[i] <= tol) {
            isBg[i] = 1;
          }
        }
      }

      // Convert binary mask to soft alpha with perceptual ramp + edge feathering
      const softBand = Math.max(4, settings.feather * 2.2);
      for (let i = 0; i < total; i++) {
        if (isBg[i]) {
          alphaMap[i] = 0;
        } else if (minDist[i] < tol + softBand) {
          // Check if adjacent to a background pixel to create smooth anti-aliased fringe
          const x = i % width;
          const y = (i - x) / width;
          let nearBg = false;
          for (let oy = -2; oy <= 2 && !nearBg; oy++) {
            const ny = y + oy;
            if (ny < 0 || ny >= height) continue;
            for (let ox = -2; ox <= 2; ox++) {
              const nx = x + ox;
              if (nx >= 0 && nx < width && isBg[ny * width + nx]) {
                nearBg = true;
                break;
              }
            }
          }
          if (nearBg) {
            const t = Math.max(0, Math.min(1, (minDist[i] - tol * 0.75) / softBand));
            alphaMap[i] = t * t * (3 - 2 * t); // smoothstep
          }
        }
      }

      // Optional box feather pass on alpha boundary
      if (settings.feather > 0) {
        const radius = Math.min(5, Math.max(1, Math.round(settings.feather / 2.5)));
        const blurred = new Float32Array(alphaMap);
        for (let y = radius; y < height - radius; y++) {
          for (let x = radius; x < width - radius; x++) {
            const i = y * width + x;
            // Only blur near transition pixels to keep interior crisp
            if (alphaMap[i] > 0.02 && alphaMap[i] < 0.98) {
              let sum = 0;
              let count = 0;
              for (let oy = -radius; oy <= radius; oy++) {
                for (let ox = -radius; ox <= radius; ox++) {
                  sum += alphaMap[(y + oy) * width + (x + ox)];
                  count++;
                }
              }
              blurred[i] = sum / count;
            }
          }
        }
        for (let i = 0; i < total; i++) {
          alphaMap[i] = blurred[i];
        }
      }
    }
  }

  // Apply manual brush overrides if present
  if (brushMask && brushMask.length === total) {
    for (let i = 0; i < total; i++) {
      if (brushMask[i] === 1) alphaMap[i] = 0;
      else if (brushMask[i] === 2) alphaMap[i] = 1;
    }
  }

  // Apply final alpha + optional background fill + edge color decontamination
  const fillRgb =
    settings.fillMode === 'white'
      ? [255, 255, 255]
      : settings.fillMode === 'custom'
        ? hexToRgb(settings.fillColor)
        : null;

  const decontam = settings.decontaminate / 100;

  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const origA = data[idx + 3] / 255;
    const finalA = origA * alphaMap[i];

    let r = out[idx];
    let g = out[idx + 1];
    let b = out[idx + 2];

    // Subtle edge decontamination on semi-transparent fringe pixels
    if (decontam > 0 && finalA > 0.04 && finalA < 0.92) {
      const boost = 1 + (1 - finalA) * decontam * 0.45;
      r = Math.min(255, Math.max(0, Math.round(r * boost - (boost - 1) * 20)));
      g = Math.min(255, Math.max(0, Math.round(g * boost - (boost - 1) * 20)));
      b = Math.min(255, Math.max(0, Math.round(b * boost - (boost - 1) * 20)));
    }

    if (fillRgb) {
      out[idx] = Math.round(r * finalA + fillRgb[0] * (1 - finalA));
      out[idx + 1] = Math.round(g * finalA + fillRgb[1] * (1 - finalA));
      out[idx + 2] = Math.round(b * finalA + fillRgb[2] * (1 - finalA));
      out[idx + 3] = 255;
    } else {
      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
      out[idx + 3] = Math.round(finalA * 255);
    }
  }

  return new ImageData(out, width, height);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [255, 255, 255];
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Renders full-resolution cropped + background-removed PNG Blob ready for server WebP/AVIF encoding
 */
export async function renderProcessedImageBlob(
  imageUrl: string,
  crop: CropRect | null,
  bgSettings: BgRemovalSettings,
  brushMask?: Uint8Array,
  brushSize?: { width: number; height: number }
): Promise<Blob> {
  const img = await loadImageElement(imageUrl);

  // Step 1: Apply rotation & flip onto an intermediate canvas
  const rot = crop ? ((crop.rotate % 360) + 360) % 360 : 0;
  const swapDims = rot === 90 || rot === 270;
  const fullW = swapDims ? img.naturalHeight : img.naturalWidth;
  const fullH = swapDims ? img.naturalWidth : img.naturalHeight;

  const transformCanvas = document.createElement('canvas');
  transformCanvas.width = fullW;
  transformCanvas.height = fullH;
  const tCtx = transformCanvas.getContext('2d')!;
  tCtx.save();
  tCtx.translate(fullW / 2, fullH / 2);
  if (crop?.flipH || crop?.flipV) {
    tCtx.scale(crop.flipH ? -1 : 1, crop.flipV ? -1 : 1);
  }
  if (rot) tCtx.rotate((rot * Math.PI) / 180);
  tCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  tCtx.restore();

  // Step 2: Apply background removal on full or transformed image if enabled or brushMask present
  if (bgSettings.enabled || (brushMask && brushMask.some((v) => v !== 0))) {
    // If brushMask was painted at preview resolution, scale it cleanly if dimensions differ
    let scaledMask: Uint8Array | undefined = brushMask;
    if (brushMask && brushSize && (brushSize.width !== fullW || brushSize.height !== fullH)) {
      scaledMask = new Uint8Array(fullW * fullH);
      for (let y = 0; y < fullH; y++) {
        const sy = Math.min(brushSize.height - 1, Math.floor((y / fullH) * brushSize.height));
        for (let x = 0; x < fullW; x++) {
          const sx = Math.min(brushSize.width - 1, Math.floor((x / fullW) * brushSize.width));
          scaledMask[y * fullW + x] = brushMask[sy * brushSize.width + sx];
        }
      }
    }
    const imgData = tCtx.getImageData(0, 0, fullW, fullH);
    const matted = removeBackgroundFromImageData(imgData, bgSettings, scaledMask);
    tCtx.putImageData(matted, 0, 0);
  }

  // Step 3: Apply crop rectangle if active
  const outCanvas = document.createElement('canvas');
  if (crop) {
    const cx = Math.max(0, Math.min(fullW - 1, Math.round(crop.x)));
    const cy = Math.max(0, Math.min(fullH - 1, Math.round(crop.y)));
    const cw = Math.max(1, Math.min(fullW - cx, Math.round(crop.width)));
    const ch = Math.max(1, Math.min(fullH - cy, Math.round(crop.height)));
    outCanvas.width = cw;
    outCanvas.height = ch;
    outCanvas.getContext('2d')!.drawImage(transformCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
  } else {
    outCanvas.width = fullW;
    outCanvas.height = fullH;
    outCanvas.getContext('2d')!.drawImage(transformCanvas, 0, 0);
  }

  return new Promise((resolve, reject) => {
    outCanvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to render processed image.'));
    }, 'image/png');
  });
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image.'));
    img.src = src;
  });
}
