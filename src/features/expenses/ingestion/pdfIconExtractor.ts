export const ICON_TEMPLATE_SIZE = 20;

export interface DetectedRowIconPatch {
  rowIndex: number;
  /** Normalized 20x20 ink-intensity vector (values 0..1) */
  template: number[];
  /** Upscaled crisp 96x96 lossless PNG of this icon glyph for contact-sheet VLM labeling */
  tileDataUrl: string;
}

export interface CachedIconTemplate {
  template: number[];
  label: string;
}

export interface IconClusterResult {
  /** rowIndex -> already-resolved cached icon label */
  resolvedLabels: Map<number, string>;
  /** Brand-new unseen icon clusters needing a single VLM contact-sheet identification */
  newClusters: Array<{
    clusterIndex: number;
    template: number[];
    tileDataUrl: string;
    rowIndices: number[];
  }>;
}

/**
 * Inspects a raw RGBA patch cropped from the exact icon-column gap of one PDF row.
 * Returns null when the gap is blank, contains only stray noise, or is a divider line.
 * Otherwise returns a centered 20x20 normalized ink template + tight bounding box.
 */
export function extractIconGlyphTemplateFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): {
  template: number[];
  bbox: { minX: number; minY: number; maxX: number; maxY: number; darkPixels: number };
} | null {
  if (width < 6 || height < 6 || rgba.length < width * height * 4) return null;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let darkPixels = 0;

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOff + x * 4;
      // Weighted perceptual luminance; ignore transparent or near-white background
      const alpha = rgba[idx + 3] / 255;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      const effectiveLum = 255 - (255 - lum) * alpha;
      if (effectiveLum < 215) {
        darkPixels += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Blank icon gap or tiny anti-alias dust -> definitely NO icon on this row!
  if (darkPixels < 12 || maxX < minX || maxY < minY) return null;

  const bboxW = maxX - minX + 1;
  const bboxH = maxY - minY + 1;

  // Reject tiny dots (< 6px) or flat horizontal/vertical border rules
  if (bboxW < 6 || bboxH < 6) return null;
  if (bboxW > bboxH * 2.6 && bboxH < 6) return null;
  if (bboxH > bboxW * 2.6 && bboxW < 6) return null;

  // Reject solid filled blocks or accidental clipped text spanning >90% of a wide gap
  const fillRatio = darkPixels / (bboxW * bboxH);
  if (fillRatio > 0.88) return null;

  // Resample tight glyph bounding box into a centered aspect-preserved 20x20 ink template
  const side = Math.max(bboxW, bboxH);
  const padX = (side - bboxW) / 2;
  const padY = (side - bboxH) / 2;
  const template = new Array<number>(ICON_TEMPLATE_SIZE * ICON_TEMPLATE_SIZE).fill(0);

  for (let ty = 0; ty < ICON_TEMPLATE_SIZE; ty += 1) {
    const sy = Math.floor(minY + ((ty + 0.5) / ICON_TEMPLATE_SIZE) * side - padY);
    for (let tx = 0; tx < ICON_TEMPLATE_SIZE; tx += 1) {
      const sx = Math.floor(minX + ((tx + 0.5) / ICON_TEMPLATE_SIZE) * side - padX);
      if (sx < minX || sx > maxX || sy < minY || sy > maxY) continue;
      const idx = (sy * width + sx) * 4;
      const alpha = rgba[idx + 3] / 255;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      const darkness = Math.max(0, Math.min(1, ((255 - lum) * alpha) / 255));
      template[ty * ICON_TEMPLATE_SIZE + tx] = darkness > 0.15 ? darkness : 0;
    }
  }

  return {
    template,
    bbox: { minX, minY, maxX, maxY, darkPixels },
  };
}

/**
 * Cosine similarity between two normalized 20x20 icon templates (0..1).
 * Identical vector PDF icons rendered at the same scale typically score 0.90-0.99.
 */
export function computeIconTemplateSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

/**
 * Matches detected row icon patches against existing session-cached templates first,
 * then clusters remaining unseen patches by visual similarity so each unique bank icon
 * is only sent to the VLM ONCE across an entire multi-PDF import session.
 */
export function clusterDetectedIconPatches(
  patches: DetectedRowIconPatch[],
  cachedTemplates: CachedIconTemplate[] = [],
  similarityThreshold = 0.8,
): IconClusterResult {
  const resolvedLabels = new Map<number, string>();
  const newClusters: IconClusterResult['newClusters'] = [];

  for (const patch of patches) {
    // 1. Check session cache first (0ms, zero VLM calls!)
    let bestCached: CachedIconTemplate | null = null;
    let bestCachedSim = 0;
    for (const cached of cachedTemplates) {
      const sim = computeIconTemplateSimilarity(patch.template, cached.template);
      if (sim > bestCachedSim) {
        bestCachedSim = sim;
        bestCached = cached;
      }
    }
    if (bestCached && bestCachedSim >= similarityThreshold) {
      if (bestCached.label && bestCached.label !== 'none') {
        resolvedLabels.set(patch.rowIndex, bestCached.label);
      }
      continue;
    }

    // 2. Check newly formed clusters on this page
    let bestClusterIdx = -1;
    let bestClusterSim = 0;
    for (let i = 0; i < newClusters.length; i += 1) {
      const sim = computeIconTemplateSimilarity(patch.template, newClusters[i].template);
      if (sim > bestClusterSim) {
        bestClusterSim = sim;
        bestClusterIdx = i;
      }
    }

    if (bestClusterIdx >= 0 && bestClusterSim >= similarityThreshold) {
      newClusters[bestClusterIdx].rowIndices.push(patch.rowIndex);
    } else {
      newClusters.push({
        clusterIndex: newClusters.length,
        template: patch.template,
        tileDataUrl: patch.tileDataUrl,
        rowIndices: [patch.rowIndex],
      });
    }
  }

  return { resolvedLabels, newClusters };
}

/**
 * Crops the tight icon bounding box from a canvas and renders it upscaled cleanly
 * into a 96x96 lossless PNG tile with generous white padding for crystal-clear VLM vision.
 */
export function renderUpscaledIconTile(
  sourceCanvas: HTMLCanvasElement,
  absX: number,
  absY: number,
  bboxW: number,
  bboxH: number,
  tileSize = 96,
): string {
  const tile = document.createElement('canvas');
  tile.width = tileSize;
  tile.height = tileSize;
  const ctx = tile.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, tileSize, tileSize);

  const innerSize = tileSize - 24;
  const scale = innerSize / Math.max(bboxW, bboxH, 1);
  const drawW = Math.max(1, Math.round(bboxW * scale));
  const drawH = Math.max(1, Math.round(bboxH * scale));
  const dx = Math.round((tileSize - drawW) / 2);
  const dy = Math.round((tileSize - drawH) / 2);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, absX, absY, bboxW, bboxH, dx, dy, drawW, drawH);

  const url = tile.toDataURL('image/png');
  tile.width = 0;
  tile.height = 0;
  return url;
}

/**
 * Composes 1..N unique upscaled icon tiles onto a compact labeled horizontal contact sheet
 * (`#0`, `#1`, `#2`...) with NO merchant text so the VLM identifies purely what it sees.
 */
export async function buildIconContactSheetPng(
  tiles: Array<{ clusterIndex: number; tileDataUrl: string }>,
): Promise<string> {
  if (tiles.length === 0) return '';

  const cellW = 128;
  const headerH = 28;
  const tileAreaH = 104;
  const totalW = tiles.length * cellW;
  const totalH = headerH + tileAreaH;

  const canvas = document.createElement('canvas');
  canvas.width = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return tiles[0].tileDataUrl;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, totalW, totalH);

  const loadImage = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  for (let i = 0; i < tiles.length; i += 1) {
    const x0 = i * cellW;
    // Light divider border between tiles
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, 0.5, cellW - 1, totalH - 1);

    // Clear numeric label header (#0, #1, ...)
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(x0 + 1, 1, cellW - 2, headerH - 1);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`Icon #${tiles[i].clusterIndex}`, x0 + cellW / 2, headerH / 2);

    try {
      const img = await loadImage(tiles[i].tileDataUrl);
      const drawSize = 96;
      const dx = x0 + Math.round((cellW - drawSize) / 2);
      const dy = headerH + Math.round((tileAreaH - drawSize) / 2);
      ctx.drawImage(img, dx, dy, drawSize, drawSize);
    } catch {
      // Ignore individual tile decode failures
    }
  }

  const dataUrl = canvas.toDataURL('image/png');
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl;
}
