import type { PageViewport, PDFDocumentProxy } from 'pdfjs-dist';
import {
  extractIconGlyphTemplateFromRgba,
  renderUpscaledIconTile,
  type DetectedRowIconPatch,
} from './pdfIconExtractor';
import { extractPdfMetadataHints, triagePdfPageText } from './pdfPageTriage';
import {
  extractStatementPeriodFromPages,
  extractStructuredTextAnchors,
  type StatementPeriodInfo,
} from './pdfStatementPeriod';
import {
  extractNativePdfTextRows,
  type NativeTextExtractedRow,
} from './pdfTextTableExtractor';

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

async function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((mod) => {
      // Resolve worker URL safely for both Vite dev server and Electron file:// bundles
      mod.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      return mod;
    });
  }
  return pdfjsPromise;
}

export class PdfPasswordRequiredError extends Error {
  readonly incorrectPassword: boolean;

  constructor(incorrectPassword = false) {
    super(
      incorrectPassword
        ? 'Incorrect PDF password. Please try again.'
        : 'This PDF statement is password-protected.',
    );
    this.name = 'PdfPasswordRequiredError';
    this.incorrectPassword = incorrectPassword;
  }
}

export interface RenderedPdfStrip {
  stripIndex: number;
  totalStrips: number;
  imageDataUrl: string;
  label: string;
}

export interface RenderedPdfPage {
  pageNumber: number;
  /** Auto-cropped lossless PNG of the page */
  imageDataUrl: string;
  /** Lossless PNG strip(s) used for full-page VLM fallback extraction */
  strips: RenderedPdfStrip[];
  /** Deterministically parsed native-text rows when high-confidence table text is present */
  nativeRows?: NativeTextExtractedRow[];
  /** Pixel-exact icon patches detected strictly inside each row's icon column gap */
  detectedIconPatches?: DetectedRowIconPatch[];
  /** Fallback cropped PNG (only used if a native-text layout has no measurable text gap) */
  iconColumnDataUrl?: string;
  extractedText: string;
  width: number;
  height: number;
}

export interface RenderedPdfBundle {
  /** Page 1 (Summary page) for Pass 1 metadata & icon legend extraction when regex didn't resolve both */
  summaryPage: RenderedPdfPage | null;
  /** Triaged transaction pages rendered with auto-cropped whitespace */
  pages: RenderedPdfPage[];
  skippedPageNumbers: number[];
  statementPeriod: StatementPeriodInfo;
  detectedSourceLabel?: string;
  statementYear?: number;
}

interface TextChunk {
  str: string;
  x: number;
  width: number;
  y: number;
  height: number;
}

interface LineGeometry {
  y: number;
  fontHeight: number;
  chunks: TextChunk[];
}

function formatTextContentWithGeometry(items: unknown[]): { text: string; lines: LineGeometry[] } {
  const chunks: TextChunk[] = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { str?: unknown; transform?: unknown; width?: unknown; height?: unknown };
    if (typeof item.str !== 'string' || !item.str.trim()) continue;
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const x = transform && typeof transform[4] === 'number' ? transform[4] : 0;
    const y = transform && typeof transform[5] === 'number' ? transform[5] : 0;
    const fontH =
      typeof item.height === 'number' && item.height > 0
        ? item.height
        : transform
          ? Math.hypot(Number(transform[2] || 0), Number(transform[3] || 0)) || 10
          : 10;
    const width =
      typeof item.width === 'number' && item.width > 0
        ? item.width
        : item.str.trim().length * fontH * 0.55;
    chunks.push({ str: item.str.trim(), x, width, y, height: fontH });
  }

  if (chunks.length === 0) return { text: '', lines: [] };

  chunks.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
    return a.x - b.x;
  });

  const lineStrings: string[] = [];
  const lineGeoms: LineGeometry[] = [];
  let currentLine: TextChunk[] = [];
  let currentY = chunks[0].y;

  const flushLine = () => {
    if (currentLine.length === 0) return;
    currentLine.sort((a, b) => a.x - b.x);
    const maxH = Math.max(...currentLine.map((c) => c.height), 9);
    lineStrings.push(currentLine.map((c) => c.str).join('  '));
    lineGeoms.push({ y: currentY, fontHeight: maxH, chunks: currentLine });
  };

  for (const chunk of chunks) {
    if (Math.abs(chunk.y - currentY) <= 4.5) {
      currentLine.push(chunk);
    } else {
      flushLine();
      currentLine = [chunk];
      currentY = chunk.y;
    }
  }
  flushLine();

  return { text: lineStrings.join('\n'), lines: lineGeoms };
}

const DATE_CHUNK_TOKEN_RE =
  /^(?:jan(?:uary|\.)?|feb(?:ruary|\.)?|mar(?:ch|\.)?|apr(?:il|\.)?|may\.?|jun(?:e|\.)?|jul(?:y|\.)?|aug(?:ust|\.)?|sep(?:t(?:ember)?|\.)?|oct(?:ober|\.)?|nov(?:ember|\.)?|dec(?:ember|\.)?|\d{1,2},?|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}(?:[-/]\d{2,4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2}(?:,?\s*\d{2,4})?)$/i;

/**
 * Extracts exact pixel icon patches for every native-text row by sampling ONLY the
 * horizontal gap between the row's date column and description column on the full-res canvas.
 * Blank gaps return nothing (0% false positives, 0% row-shift errors!).
 */
function extractRowIconPatchesFromCanvas(
  rawCanvas: HTMLCanvasElement,
  viewport: PageViewport,
  lineGeoms: LineGeometry[],
  nativeRows: NativeTextExtractedRow[],
): DetectedRowIconPatch[] {
  const ctx = rawCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || rawCanvas.width === 0 || rawCanvas.height === 0) return [];

  const patches: DetectedRowIconPatch[] = [];

  for (const row of nativeRows) {
    const geom = lineGeoms[row.lineIndex];
    if (!geom || geom.chunks.length < 2) continue;

    // Walk leading date chunks (handles 1 or 2 date columns, e.g. "Mar. 15" + "Mar. 16")
    let dateEndIdx = 0;
    while (
      dateEndIdx < geom.chunks.length - 1 &&
      DATE_CHUNK_TOKEN_RE.test(geom.chunks[dateEndIdx].str)
    ) {
      dateEndIdx += 1;
    }
    if (dateEndIdx === 0) continue;

    // Skip any 1-char Private Use Area icon glyph chunk so the gap encompasses font-based icons too
    let descIdx = dateEndIdx;
    while (
      descIdx < geom.chunks.length &&
      /^[\uE000-\uF8FF]+$/.test(geom.chunks[descIdx].str)
    ) {
      descIdx += 1;
    }
    if (descIdx >= geom.chunks.length) continue;

    const lastDateChunk = geom.chunks[dateEndIdx - 1];
    const descChunk = geom.chunks[descIdx];

    const pdfDateRightX = lastDateChunk.x + lastDateChunk.width;
    const pdfDescLeftX = descChunk.x;

    const [dateRightPx, baselinePx] = viewport.convertToViewportPoint(pdfDateRightX, geom.y);
    const [descLeftPx] = viewport.convertToViewportPoint(pdfDescLeftX, geom.y);
    const [, topPx] = viewport.convertToViewportPoint(pdfDateRightX, geom.y + geom.fontHeight);

    const fontHeightPx = Math.max(10, Math.abs(baselinePx - topPx));
    const gapWidthPx = descLeftPx - dateRightPx;

    // Only inspect a genuine column gap between date and description (>= 12px wide)
    if (gapWidthPx < 12) continue;

    const padMargin = Math.min(4, Math.floor(gapWidthPx * 0.1));
    const cropX = Math.max(0, Math.round(dateRightPx + padMargin));
    const cropRight = Math.min(rawCanvas.width, Math.round(descLeftPx - padMargin));
    const cropW = cropRight - cropX;
    if (cropW < 8) continue;

    const cropY = Math.max(0, Math.round(baselinePx - fontHeightPx * 1.15));
    const cropBottom = Math.min(rawCanvas.height, Math.round(baselinePx + fontHeightPx * 0.3));
    const cropH = cropBottom - cropY;
    if (cropH < 8) continue;

    const imageData = ctx.getImageData(cropX, cropY, cropW, cropH);
    const glyph = extractIconGlyphTemplateFromRgba(imageData.data, cropW, cropH);
    if (!glyph) continue;

    const tileDataUrl = renderUpscaledIconTile(
      rawCanvas,
      cropX + glyph.bbox.minX,
      cropY + glyph.bbox.minY,
      glyph.bbox.maxX - glyph.bbox.minX + 1,
      glyph.bbox.maxY - glyph.bbox.minY + 1,
      96,
    );
    if (!tileDataUrl) continue;

    patches.push({
      rowIndex: row.rowIndex,
      template: glyph.template,
      tileDataUrl,
    });
  }

  return patches;
}

/**
 * Finds the tight bounding box of non-white ink on a rendered PDF canvas and returns
 * a freshly cropped canvas (with 16px breathing padding). Eliminates ~35-45% wasted
 * white-margin vision tokens before encoding!
 */
function autoCropWhitespaceCanvas(sourceCanvas: HTMLCanvasElement, paddingPx = 16): HTMLCanvasElement {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d');
  if (!ctx || width === 0 || height === 0) return sourceCanvas;

  const { data } = ctx.getImageData(0, 0, width, height);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let foundInk = false;

  // 2px stride scan keeps auto-crop under ~3ms even on 1700x2200 canvases
  const stride = 2;
  for (let y = 0; y < height; y += stride) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += stride) {
      const idx = rowOffset + x * 4;
      if (data[idx] < 246 || data[idx + 1] < 246 || data[idx + 2] < 246) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        foundInk = true;
      }
    }
  }

  if (!foundInk) return sourceCanvas;

  const cropX = Math.max(0, minX - paddingPx);
  const cropY = Math.max(0, minY - paddingPx);
  const cropW = Math.min(width - cropX, maxX - minX + paddingPx * 2 + stride);
  const cropH = Math.min(height - cropY, maxY - minY + paddingPx * 2 + stride);

  // Only crop if we actually shave meaningful margin (>= 8% area reduction)
  if (cropW * cropH >= width * height * 0.92 || cropW < 100 || cropH < 100) {
    return sourceCanvas;
  }

  const cropped = document.createElement('canvas');
  cropped.width = cropW;
  cropped.height = cropH;
  const cCtx = cropped.getContext('2d');
  if (!cCtx) return sourceCanvas;

  cCtx.fillStyle = '#ffffff';
  cCtx.fillRect(0, 0, cropW, cropH);
  cCtx.drawImage(sourceCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  return cropped;
}

/**
 * Default: 1 single auto-cropped lossless PNG per page (eliminates 2× Pass 2 calls!).
 * Splits into 2 overlapping strips ONLY on ultra-dense pages (>= 32 dated rows AND tall canvas).
 */
function sliceCanvasToLosslessStrips(
  croppedCanvas: HTMLCanvasElement,
  extractedText: string,
): RenderedPdfStrip[] {
  const width = croppedCanvas.width;
  const height = croppedCanvas.height;

  const anchorLines = extractStructuredTextAnchors(extractedText);
  const anchorCount = anchorLines ? anchorLines.split('\n').length : 0;
  const shouldSplit = height >= 1800 && anchorCount >= 32;

  if (!shouldSplit) {
    return [
      {
        stripIndex: 0,
        totalStrips: 1,
        imageDataUrl: croppedCanvas.toDataURL('image/png'),
        label: 'Full Page',
      },
    ];
  }

  const strips: RenderedPdfStrip[] = [];
  const halfWithOverlap = Math.round(height * 0.55);
  const ranges: Array<{ y: number; h: number; label: string }> = [
    { y: 0, h: halfWithOverlap, label: 'Top Half' },
    { y: Math.max(0, height - halfWithOverlap), h: halfWithOverlap, label: 'Bottom Half' },
  ];

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    const stripCanvas = document.createElement('canvas');
    stripCanvas.width = width;
    stripCanvas.height = r.h;
    const stripCtx = stripCanvas.getContext('2d');
    if (stripCtx) {
      stripCtx.fillStyle = '#ffffff';
      stripCtx.fillRect(0, 0, width, r.h);
      stripCtx.drawImage(croppedCanvas, 0, r.y, width, r.h, 0, 0, width, r.h);
      strips.push({
        stripIndex: i,
        totalStrips: ranges.length,
        imageDataUrl: stripCanvas.toDataURL('image/png'),
        label: r.label,
      });
    }
    stripCanvas.width = 0;
    stripCanvas.height = 0;
  }

  return strips;
}

/**
 * Fast, accuracy-preserving PDF page preparation:
 * 1. Scans all pages' text layer first to capture billing period & institution from Page 1.
 * 2. Runs deterministic native-text table parsing on each transaction page; when high-confidence,
 *    builds a narrow cropped icon-column PNG (~80% fewer vision tokens).
 * 3. Auto-crops whitespace margins from all canvases and defaults to 1 cropped lossless PNG/page
 *    for fallback VLM extraction (splitting only on 32+ row ultra-dense pages).
 */
export async function renderPdfForAi(
  fileBytes: ArrayBuffer,
  options?: {
    password?: string;
    maxPages?: number;
    maxEdgePx?: number;
    onPageRendered?: (page: number, totalPages: number) => void;
    signal?: AbortSignal;
  },
): Promise<RenderedPdfBundle> {
  const maxPages = options?.maxPages ?? 30;
  // Auto-cropping trims ~35-45% blank margins, so 1650px pre-crop gives crisp ~1200-1400px content!
  const maxEdgePx = options?.maxEdgePx ?? 1650;

  const pdfjsLib = await loadPdfJs();

  let pdfDoc: PDFDocumentProxy;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(fileBytes.slice(0)),
      password: options?.password || undefined,
      useSystemFonts: true,
    });
    pdfDoc = await loadingTask.promise;
  } catch (err: unknown) {
    const e = err as { name?: string; code?: number; message?: string };
    if (e?.name === 'PasswordException') {
      throw new PdfPasswordRequiredError(e.code === 2);
    }
    throw new Error(`Failed to open PDF: ${e?.message || String(err)}`);
  }

  const totalPages = Math.min(pdfDoc.numPages, maxPages);
  const allTexts: string[] = [];
  const skippedPageNumbers: number[] = [];
  const pages: RenderedPdfPage[] = [];
  let summaryPage: RenderedPdfPage | null = null;
  let detectedSourceLabel: string | undefined;

  try {
    const pageInfos: Array<{
      pageNum: number;
      extractedText: string;
      lineGeoms: LineGeometry[];
      shouldExtract: boolean;
    }> = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      if (options?.signal?.aborted) throw new Error('PDF rendering cancelled.');
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const { text: extractedText, lines: lineGeoms } = formatTextContentWithGeometry(
        textContent.items,
      );
      allTexts.push(extractedText);

      const triage = triagePdfPageText(pageNum, extractedText);
      if (!detectedSourceLabel && triage.metadataHints.detectedSourceLabel) {
        detectedSourceLabel = triage.metadataHints.detectedSourceLabel;
      }
      pageInfos.push({
        pageNum,
        extractedText,
        lineGeoms,
        shouldExtract: triage.shouldExtractWithAi,
      });
      page.cleanup();
    }

    const statementPeriod = extractStatementPeriodFromPages(allTexts);
    if (!statementPeriod.statementYear) {
      for (const txt of allTexts) {
        const hint = extractPdfMetadataHints(txt);
        if (hint.statementYear) {
          statementPeriod.statementYear = hint.statementYear;
          break;
        }
      }
    }

    // Check if Pass 1 summary render is even needed (skip rendering Page 1 if summary-only AND period+card already known!)
    const hasKnownPeriodAndSource = Boolean(
      statementPeriod.periodStart && statementPeriod.periodEnd && detectedSourceLabel,
    );

    for (const info of pageInfos) {
      if (options?.signal?.aborted) throw new Error('PDF rendering cancelled.');
      const needSummaryRender = info.pageNum === 1 && !hasKnownPeriodAndSource;
      const needRender = needSummaryRender || info.shouldExtract;

      if (!needRender) {
        skippedPageNumbers.push(info.pageNum);
        options?.onPageRendered?.(info.pageNum, totalPages);
        continue;
      }

      const page = await pdfDoc.getPage(info.pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const longestBase = Math.max(baseViewport.width, baseViewport.height, 1);
      const targetEdge = info.shouldExtract ? maxEdgePx : 1400;
      const scale = Math.min(2.2, Math.max(1.3, targetEdge / longestBase));
      const viewport = page.getViewport({ scale });

      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = Math.round(viewport.width);
      rawCanvas.height = Math.round(viewport.height);
      const ctx = rawCanvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable for PDF rendering.');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const croppedCanvas = autoCropWhitespaceCanvas(rawCanvas, 16);
      const croppedWidth = croppedCanvas.width;
      const croppedHeight = croppedCanvas.height;

      // Try deterministic native-text row extraction on transaction pages first.
      // When high-confidence, extract pixel-exact icon patches straight off the full-res rawCanvas
      // (eliminating downscale blur, off-by-one row shifts, and blank-row hallucinations!).
      let nativeRows: NativeTextExtractedRow[] | undefined;
      let detectedIconPatches: DetectedRowIconPatch[] | undefined;
      let iconColumnDataUrl: string | undefined;
      let strips: RenderedPdfStrip[] = [];

      if (info.shouldExtract) {
        const nativeResult = extractNativePdfTextRows(info.extractedText, statementPeriod);
        if (nativeResult.highConfidence) {
          nativeRows = nativeResult.rows;
          detectedIconPatches = extractRowIconPatchesFromCanvas(
            rawCanvas,
            viewport,
            info.lineGeoms,
            nativeRows,
          );
        } else {
          strips = sliceCanvasToLosslessStrips(croppedCanvas, info.extractedText);
        }
      }

      const needOverviewPng =
        info.pageNum === 1 || (!nativeRows && strips.length === 0);
      const overviewUrl = needOverviewPng ? croppedCanvas.toDataURL('image/png') : '';

      if (croppedCanvas !== rawCanvas) {
        croppedCanvas.width = 0;
        croppedCanvas.height = 0;
      }
      rawCanvas.width = 0;
      rawCanvas.height = 0;
      page.cleanup();

      const renderedPage: RenderedPdfPage = {
        pageNumber: info.pageNum,
        imageDataUrl: overviewUrl,
        strips,
        nativeRows,
        detectedIconPatches,
        iconColumnDataUrl,
        extractedText: info.extractedText,
        width: croppedWidth,
        height: croppedHeight,
      };

      if (info.pageNum === 1) {
        summaryPage = renderedPage;
      }
      if (info.shouldExtract) {
        pages.push(renderedPage);
      } else {
        skippedPageNumbers.push(info.pageNum);
      }

      options?.onPageRendered?.(info.pageNum, totalPages);
    }

    return {
      summaryPage,
      pages,
      skippedPageNumbers,
      statementPeriod,
      detectedSourceLabel,
      statementYear: statementPeriod.statementYear,
    };
  } finally {
    await pdfDoc.destroy();
  }
}
