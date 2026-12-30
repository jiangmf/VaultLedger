import {
  generateId,
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseCategory,
  type ExpenseClassificationSource,
  type ExpenseTransaction,
  type ExpenseTransactionType,
  type MerchantCategoryRule,
  type StatementImportBatch,
} from '../../../core/types/vault';
import {
  attachIconsToNativeRowsWithAi,
  classifyMerchantsBatchWithAi,
  extractPdfStripRowsWithAi,
  extractPdfSummaryMetadataWithAi,
  identifyIconContactSheetWithAi,
  inferCsvMappingWithAi,
  type AiRawExtractedPdfRow,
  type LocalAiChatFn,
  type PdfIconLegendEntry,
} from './aiStatementExtractor';
import {
  buildIconContactSheetPng,
  clusterDetectedIconPatches,
  type CachedIconTemplate,
} from './pdfIconExtractor';
import { getKnownInstitutionIconLegend } from './pdfTextTableExtractor';
import {
  applyCsvStatementMapping,
  inferCsvMappingHeuristic,
  parseStatementTable,
  type CsvStatementMapping,
  type ParsedStatementRowKind,
} from './csvStatementParser';
import {
  classifyByKeywords,
  flagMultisetDuplicates,
  isLikelyNonSpendingRow,
  matchMerchantRule,
  normalizeMerchantName,
  prettifyMerchantName,
} from './merchantNormalization';
import { renderPdfForAi, type RenderedPdfPage, type RenderedPdfStrip } from './pdfRenderer';
import {
  extractStructuredTextAnchors,
  type StatementPeriodInfo,
} from './pdfStatementPeriod';

export interface StagedExpenseRow {
  tempId: string;
  date: string;
  merchant: string;
  rawDescription: string;
  amount: number;
  type: ExpenseTransactionType;
  rowKind: ParsedStatementRowKind;
  categoryId: string;
  classificationSource: ExpenseClassificationSource;
  confidence?: number;
  observedIcon?: string;
  classificationReason?: string;
  note?: string;
  isDuplicate: boolean;
  included: boolean;
  /** Tracks whether user edited category during staging so we can offer rule learning */
  userEditedCategory?: boolean;
  rememberRule?: boolean;
}

export interface StagedStatementFile {
  fileId: string;
  fileName: string;
  fileType: 'csv' | 'pdf';
  sourceLabel: string;
  parserMode: StatementImportBatch['parserMode'];
  rows: StagedExpenseRow[];
  warnings: string[];
  statementPeriod?: StatementPeriodInfo;
  iconLegend?: PdfIconLegendEntry[];
  /** Stored for CSVs so the user can optionally adjust column/sign mapping in review */
  rawCsvTable?: string[][];
  csvMapping?: CsvStatementMapping;
}

export interface SessionCachedClassification {
  merchant: string;
  rowKind: ParsedStatementRowKind;
  categoryId: string;
  categorySource: 'pdf_icon' | 'ai_name';
  confidence: number;
  reason?: string;
}

export interface ProcessStatementContext {
  categories: ExpenseCategory[];
  merchantRules: MerchantCategoryRule[];
  existingTransactions: ExpenseTransaction[];
  useLocalAi: boolean;
  pdfPassword?: string;
  pdfConcurrency?: number;
  defaultSourceLabel?: string;
  csvMappingOverride?: CsvStatementMapping;
  /** Shared across files in a multi-file upload queue to avoid re-classifying identical merchants */
  sessionClassificationCache?: Map<string, SessionCachedClassification>;
  /** Shared across pages & files in a multi-PDF queue so identical bank icons are identified once */
  sessionIconTemplateCache?: CachedIconTemplate[];
  chatFn?: LocalAiChatFn;
  onProgress?: (message: string, percent?: number) => void;
  signal?: AbortSignal;
}

function guessSourceLabelFromFileName(fileName: string): string {
  const base = fileName.replace(/\.(csv|tsv|pdf)$/i, '').replace(/[_-]+/g, ' ').trim();
  const cleaned = base
    .replace(/\b20\d{2}\b/g, '')
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi, '')
    .replace(/\b(statement|transactions|activity|export|accountactivity)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Statement';
}

/**
 * Merges rows from overlapping top/bottom horizontal strips of the SAME page.
 * Preserves legitimate identical same-day charges within a single strip (e.g., two Costco
 * trips on Dec 5), while removing rows duplicated solely across the strip overlap boundary.
 */
export function mergeOverlappingStripRows(
  stripRowLists: AiRawExtractedPdfRow[][],
): AiRawExtractedPdfRow[] {
  if (stripRowLists.length <= 1) {
    return stripRowLists[0] ?? [];
  }

  const keyFor = (r: AiRawExtractedPdfRow) => {
    const norm = normalizeMerchantName(r.rawDescription) || r.rawDescription.toLowerCase();
    return `${r.date}|${norm}|${Math.round(r.amount * 100)}|${r.rowKind}`;
  };

  const merged: AiRawExtractedPdfRow[] = [...stripRowLists[0]];
  let prevStripCounts = new Map<string, number>();
  for (const r of stripRowLists[0]) {
    const k = keyFor(r);
    prevStripCounts.set(k, (prevStripCounts.get(k) ?? 0) + 1);
  }

  for (let s = 1; s < stripRowLists.length; s += 1) {
    const currentStrip = stripRowLists[s];
    const remainingOverlap = new Map(prevStripCounts);

    for (const row of currentStrip) {
      const k = keyFor(row);
      const overlapCount = remainingOverlap.get(k) ?? 0;
      if (overlapCount > 0) {
        remainingOverlap.set(k, overlapCount - 1);
        // If this overlapping copy observed a visual icon that the earlier copy missed, enrich it!
        if (row.observedIcon) {
          const existing = merged.find((m) => keyFor(m) === k && !m.observedIcon);
          if (existing) existing.observedIcon = row.observedIcon;
        }
        continue;
      }
      merged.push(row);
    }

    prevStripCounts = new Map<string, number>();
    for (const r of currentStrip) {
      const k = keyFor(r);
      prevStripCounts.set(k, (prevStripCounts.get(k) ?? 0) + 1);
    }
  }

  return merged;
}

export async function processCsvStatementText(
  fileName: string,
  rawText: string,
  ctx: ProcessStatementContext,
): Promise<StagedStatementFile> {
  ctx.onProgress?.('Parsing CSV structure...', 10);
  const table = parseStatementTable(rawText);
  if (table.length === 0) {
    throw new Error(`${fileName} appears to be empty.`);
  }

  let mapping = ctx.csvMappingOverride ?? inferCsvMappingHeuristic(table);
  let parserMode: StatementImportBatch['parserMode'] = 'rules-only';
  const warnings: string[] = [];

  if (!ctx.csvMappingOverride && ctx.useLocalAi && mapping.confidence < 0.85) {
    try {
      ctx.onProgress?.('Analyzing CSV columns with local AI...', 22);
      const aiMapping = await inferCsvMappingWithAi(table.slice(0, 6), { chatFn: ctx.chatFn });
      if (aiMapping) {
        mapping = { ...mapping, ...aiMapping };
        parserMode = 'local-ai-csv';
      }
    } catch (err) {
      warnings.push(
        `AI column inference unavailable (${err instanceof Error ? err.message : String(err)}); used heuristic column mapping.`,
      );
    }
  }

  const applied = applyCsvStatementMapping(table, mapping, ctx.categories);
  warnings.push(...applied.warnings);

  const sourceLabel =
    ctx.defaultSourceLabel?.trim() ||
    mapping.detectedSourceLabel ||
    guessSourceLabelFromFileName(fileName);

  const catNameById = new Map(ctx.categories.map((c) => [c.id, c.name]));

  const needsAiByNorm = new Map<
    string,
    {
      index: number;
      rawDescription: string;
      csvCategory?: string;
      keywordHint?: string;
      initialRowKind: ParsedStatementRowKind;
    }
  >();
  let nextIdx = 0;

  const preClassified = applied.rows.map((row) => {
    const rule = matchMerchantRule(row.rawDescription, row.merchant, ctx.merchantRules);
    if (rule) {
      return {
        row,
        merchant: rule.normalizedMerchant || row.merchant,
        categoryId: rule.categoryId,
        source: 'rule' as ExpenseClassificationSource,
        confidence: 1,
        reason: `Matched saved rule "${rule.displayPattern}"`,
        normKey: null as string | null,
      };
    }
    if (row.mappedCategoryId) {
      return {
        row,
        merchant: row.merchant,
        categoryId: row.mappedCategoryId,
        source: 'csv_category' as ExpenseClassificationSource,
        confidence: 0.9,
        reason: row.csvCategoryRaw ? `From CSV category "${row.csvCategoryRaw}"` : undefined,
        normKey: null as string | null,
      };
    }

    const normKey = normalizeMerchantName(row.rawDescription) || row.rawDescription.toLowerCase();
    if (ctx.useLocalAi && !needsAiByNorm.has(normKey)) {
      const kw = classifyByKeywords(row.rawDescription, ctx.categories);
      needsAiByNorm.set(normKey, {
        index: nextIdx++,
        rawDescription: row.rawDescription,
        csvCategory: row.csvCategoryRaw,
        keywordHint: kw.matched ? catNameById.get(kw.categoryId) : undefined,
        initialRowKind: row.rowKind,
      });
    }

    return {
      row,
      merchant: row.merchant,
      categoryId: UNCATEGORIZED_CATEGORY_ID,
      source: 'keyword' as ExpenseClassificationSource,
      confidence: 0.5,
      reason: undefined as string | undefined,
      normKey,
    };
  });

  const aiResultsByNorm = new Map<
    string,
    {
      merchant: string;
      rowKind: ParsedStatementRowKind;
      categoryId: string;
      confidence: number;
      reason?: string;
    }
  >();

  if (ctx.useLocalAi && needsAiByNorm.size > 0) {
    try {
      const items = Array.from(needsAiByNorm.values());
      const indexToNorm = new Map(
        Array.from(needsAiByNorm.entries()).map(([k, v]) => [v.index, k]),
      );
      ctx.onProgress?.(`Classifying ${items.length} unique merchants with local AI...`, 45);
      const batchMap = await classifyMerchantsBatchWithAi(items, {
        categories: ctx.categories,
        merchantRules: ctx.merchantRules,
        detectedSourceLabel: sourceLabel,
        chatFn: ctx.chatFn,
        onBatchProgress: (done, total) => {
          const pct = Math.round(45 + (done / Math.max(1, total)) * 45);
          ctx.onProgress?.(`Classified ${done}/${total} unique merchants...`, pct);
        },
      });
      parserMode = 'local-ai-csv';
      batchMap.forEach((val, idx) => {
        const key = indexToNorm.get(idx);
        if (key) aiResultsByNorm.set(key, val);
      });
    } catch (err) {
      warnings.push(
        `Local AI classification fell back to rules (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
  }

  ctx.onProgress?.('Checking duplicates...', 95);

  const rawStaged = preClassified.map((item) => {
    let merchant = item.merchant;
    let categoryId = item.categoryId;
    let classificationSource = item.source;
    let confidence = item.confidence;
    let rowKind = item.row.rowKind;
    let classificationReason: string | undefined = item.reason;

    if (item.normKey) {
      const ai = aiResultsByNorm.get(item.normKey);
      if (ai) {
        merchant = ai.merchant || merchant;
        categoryId = ai.categoryId;
        classificationSource = 'ai_name';
        confidence = ai.confidence;
        classificationReason = ai.reason;
        if (ai.rowKind === 'non_spending') rowKind = 'non_spending';
      } else {
        const kw = classifyByKeywords(item.row.rawDescription, ctx.categories);
        categoryId = kw.categoryId;
        classificationSource = 'keyword';
        confidence = kw.matched ? 0.72 : 0.3;
        classificationReason = kw.matched ? 'Matched Canadian merchant keyword' : undefined;
      }
    }

    const type: ExpenseTransactionType = rowKind === 'refund' ? 'refund' : 'expense';
    return {
      tempId: generateId('stg'),
      date: item.row.date,
      merchant,
      rawDescription: item.row.rawDescription,
      amount: item.row.amount,
      type,
      rowKind,
      categoryId,
      classificationSource,
      confidence,
      classificationReason,
    };
  });

  const duplicateFlags = flagMultisetDuplicates(
    rawStaged.map((r) => ({
      date: r.date,
      merchant: r.merchant,
      rawDescription: r.rawDescription,
      amount: r.amount,
      type: r.type,
      sourceLabel,
    })),
    ctx.existingTransactions,
  );

  const rows: StagedExpenseRow[] = rawStaged.map((r, idx) => {
    const isDuplicate = duplicateFlags[idx];
    return {
      ...r,
      isDuplicate,
      included: r.rowKind !== 'non_spending' && !isDuplicate,
    };
  });

  ctx.onProgress?.('Done', 100);

  return {
    fileId: generateId('file'),
    fileName,
    fileType: 'csv',
    sourceLabel,
    parserMode,
    rows,
    warnings,
    rawCsvTable: table,
    csvMapping: mapping,
  };
}

/**
 * Two-Pass High-Accuracy PDF Statement Pipeline:
 * 1. Deterministic Statement Period pre-scan across all pages + Pass 1 AI Metadata & Icon Legend on Page 1.
 * 2. Pass 2 Zoomed Lossless PNG Strip Vision Extraction anchored by structured pdfjs-dist text lines,
 *    followed by cross-strip overlap deduplication and deterministic date/year reconciliation.
 * 3. Pass 3 Focused Reason-First Text Classification combining Merchant Rules + Icon Legend +
 *    Observed Icons + Canadian Keyword Hints + Local LLM reasoning.
 */
export async function processPdfStatementBytes(
  fileName: string,
  fileBytes: ArrayBuffer,
  ctx: ProcessStatementContext,
): Promise<StagedStatementFile> {
  if (!ctx.useLocalAi) {
    throw new Error(
      'PDF statement ingestion requires the Local AI Vision runtime so table layouts and category icons are extracted accurately. Set up Local AI in System → Local AI Runtime.',
    );
  }

  ctx.onProgress?.('Scanning PDF pages & rendering lossless PNGs...', 6);
  const rendered = await renderPdfForAi(fileBytes, {
    password: ctx.pdfPassword,
    signal: ctx.signal,
    onPageRendered: (page, total) => {
      ctx.onProgress?.(
        `Prepared page ${page}/${total} (lossless PNG)...`,
        Math.round(6 + (page / Math.max(1, total)) * 16),
      );
    },
  });

  const { summaryPage, pages, skippedPageNumbers } = rendered;
  const warnings: string[] = [];
  if (skippedPageNumbers.length > 0) {
    warnings.push(
      `Skipped ${skippedPageNumbers.length} non-transaction/informational page${skippedPageNumbers.length === 1 ? '' : 's'} (p. ${skippedPageNumbers.join(', ')}).`,
    );
  }

  // Deterministic billing period from ALL pages (including Page 1 Summary!), with filename year fallback
  let statementPeriod: StatementPeriodInfo = { ...rendered.statementPeriod };
  if (!statementPeriod.statementYear) {
    const filenameYearMatch = fileName.match(/\b(20\d{2})\b/);
    if (filenameYearMatch) {
      statementPeriod.statementYear = Number(filenameYearMatch[1]);
    }
  }
  let detectedSourceLabel: string | undefined = rendered.detectedSourceLabel;
  let iconLegend: PdfIconLegendEntry[] = getKnownInstitutionIconLegend(detectedSourceLabel);

  // PASS 1: Skip Page 1 VLM call completely when deterministic regex already resolved BOTH period & institution!
  const canSkipPass1 = Boolean(
    statementPeriod.periodStart && statementPeriod.periodEnd && detectedSourceLabel,
  );

  if (summaryPage && !canSkipPass1) {
    ctx.onProgress?.('Pass 1: Reading summary page period & category icon legend...', 24);
    try {
      const meta = await extractPdfSummaryMetadataWithAi(summaryPage, {
        regexPeriodHint: statementPeriod,
        chatFn: ctx.chatFn,
      });
      if (meta.detectedSourceLabel) {
        detectedSourceLabel = meta.detectedSourceLabel;
        if (iconLegend.length === 0) {
          iconLegend = getKnownInstitutionIconLegend(detectedSourceLabel);
        }
      }
      if (meta.iconLegend.length > 0) iconLegend = meta.iconLegend;

      if (!statementPeriod.periodStart && meta.periodStart) {
        statementPeriod = {
          ...statementPeriod,
          periodStart: meta.periodStart,
          periodEnd: meta.periodEnd ?? statementPeriod.periodEnd,
          statementYear: meta.statementYear ?? statementPeriod.statementYear,
        };
      } else if (!statementPeriod.statementYear && meta.statementYear) {
        statementPeriod = {
          ...statementPeriod,
          statementYear: meta.statementYear,
        };
      }
    } catch (err) {
      warnings.push(
        `Summary metadata pass note: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // PASS 2: Fast Native-Text + Cropped Icon-Column VLM (or Auto-Cropped Full-Page VLM Fallback)
  const pagesToExtract = pages.filter((page) => {
    if (pages.length === 1 && page.pageNumber === 1) return true;
    if (page.pageNumber === 1) {
      if (page.nativeRows && page.nativeRows.length >= 2) return true;
      const anchors = extractStructuredTextAnchors(page.extractedText);
      const anchorCount = anchors ? anchors.split('\n').length : 0;
      return anchorCount >= 3 || !page.extractedText.trim();
    }
    return true;
  });

  const iconTemplateCache: CachedIconTemplate[] = ctx.sessionIconTemplateCache ?? [];

  type Pass2Task =
    | {
        kind: 'native-pixel-icons';
        pageIdx: number;
        page: RenderedPdfPage;
      }
    | {
        kind: 'native-icons';
        pageIdx: number;
        page: RenderedPdfPage;
      }
    | {
        kind: 'vision-strip';
        pageIdx: number;
        stripIdx: number;
        page: RenderedPdfPage;
        strip: RenderedPdfStrip;
      };

  const pass2Tasks: Pass2Task[] = [];
  const stripResultsByPage: AiRawExtractedPdfRow[][][] = pagesToExtract.map((page, pageIdx) => {
    if (page.nativeRows && page.nativeRows.length > 0 && page.detectedIconPatches !== undefined) {
      pass2Tasks.push({ kind: 'native-pixel-icons', pageIdx, page });
      return [[]];
    }
    if (page.nativeRows && page.nativeRows.length > 0 && page.iconColumnDataUrl) {
      pass2Tasks.push({ kind: 'native-icons', pageIdx, page });
      return [[]];
    }
    const strips =
      page.strips.length > 0
        ? page.strips
        : [{ stripIndex: 0, totalStrips: 1, imageDataUrl: page.imageDataUrl, label: 'Full Page' }];
    strips.forEach((strip, stripIdx) => {
      pass2Tasks.push({ kind: 'vision-strip', pageIdx, stripIdx, page, strip });
    });
    return new Array(strips.length).fill(null).map(() => []);
  });

  // For pixel-exact native icon pages, run sequentially so Page 1's newly learned icon templates
  // immediately hit the cache for Pages 2..N with ZERO redundant VLM calls!
  const pixelIconTasks = pass2Tasks.filter((t) => t.kind === 'native-pixel-icons');
  const otherPass2Tasks = pass2Tasks.filter((t) => t.kind !== 'native-pixel-icons');

  const concurrency = Math.max(1, Math.min(4, ctx.pdfConcurrency ?? 1));
  let completedTasks = 0;

  for (const task of pixelIconTasks) {
    if (ctx.signal?.aborted) throw new Error('PDF analysis cancelled.');
    const nativeRows = task.page.nativeRows!;
    const patches = task.page.detectedIconPatches ?? [];
    const iconMap = new Map<number, string>();

    if (patches.length > 0) {
      const clustered = clusterDetectedIconPatches(patches, iconTemplateCache);
      clustered.resolvedLabels.forEach((label, rIdx) => iconMap.set(rIdx, label));

      if (clustered.newClusters.length > 0) {
        try {
          const sheetUrl = await buildIconContactSheetPng(
            clustered.newClusters.map((c) => ({
              clusterIndex: c.clusterIndex,
              tileDataUrl: c.tileDataUrl,
            })),
          );
          const labeled = await identifyIconContactSheetWithAi(
            sheetUrl,
            clustered.newClusters.length,
            {
              detectedSourceLabel,
              iconLegend,
              chatFn: ctx.chatFn,
            },
          );

          for (const cluster of clustered.newClusters) {
            const label = labeled.get(cluster.clusterIndex) ?? 'none';
            iconTemplateCache.push({ template: cluster.template, label });
            if (label && label !== 'none') {
              for (const rIdx of cluster.rowIndices) {
                iconMap.set(rIdx, label);
              }
            }
          }
        } catch (err) {
          warnings.push(
            `Page ${task.page.pageNumber} icon contact-sheet note: ${err instanceof Error ? err.message : String(err)} (kept text rows).`,
          );
        }
      }
    }

    stripResultsByPage[task.pageIdx][0] = nativeRows.map((r) => ({
      date: r.date,
      rawDate: r.rawDate,
      rawDescription: r.rawDescription,
      amount: r.amount,
      rowKind: r.rowKind,
      observedIcon: iconMap.get(r.rowIndex),
      note: r.note,
    }));

    completedTasks += 1;
    const pct = Math.round(28 + (completedTasks / Math.max(1, pass2Tasks.length)) * 44);
    ctx.onProgress?.(
      `Pass 2: Matched pixel icons on ${completedTasks}/${pass2Tasks.length} page${pass2Tasks.length === 1 ? '' : 's'}...`,
      pct,
    );
  }

  let nextTaskCursor = 0;

  const runPass2Worker = async () => {
    while (nextTaskCursor < otherPass2Tasks.length) {
      if (ctx.signal?.aborted) throw new Error('PDF analysis cancelled.');
      const task = otherPass2Tasks[nextTaskCursor++];

      if (task.kind === 'native-icons') {
        const nativeRows = task.page.nativeRows!;
        let iconMap = new Map<number, string>();
        try {
          iconMap = await attachIconsToNativeRowsWithAi(
            task.page.iconColumnDataUrl!,
            nativeRows,
            {
              pageNumber: task.page.pageNumber,
              detectedSourceLabel,
              iconLegend,
              chatFn: ctx.chatFn,
            },
          );
        } catch (err) {
          warnings.push(
            `Page ${task.page.pageNumber} icon scan note: ${err instanceof Error ? err.message : String(err)} (kept text rows).`,
          );
        }

        stripResultsByPage[task.pageIdx][0] = nativeRows.map((r) => ({
          date: r.date,
          rawDate: r.rawDate,
          rawDescription: r.rawDescription,
          amount: r.amount,
          rowKind: r.rowKind,
          observedIcon: iconMap.get(r.rowIndex),
          note: r.note,
        }));
      } else if (task.kind === 'vision-strip') {
        try {
          const rows = await extractPdfStripRowsWithAi(task.page, task.strip, {
            period: statementPeriod,
            detectedSourceLabel,
            iconLegend,
            chatFn: ctx.chatFn,
          });
          stripResultsByPage[task.pageIdx][task.stripIdx] = rows;
        } catch (err) {
          warnings.push(
            `Page ${task.page.pageNumber} (${task.strip.label}): ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      completedTasks += 1;
      const pct = Math.round(28 + (completedTasks / Math.max(1, pass2Tasks.length)) * 44);
      ctx.onProgress?.(
        `Pass 2: Processed ${completedTasks}/${pass2Tasks.length} page${pass2Tasks.length === 1 ? '' : 's'}...`,
        pct,
      );
    }
  };

  if (otherPass2Tasks.length > 0) {
    ctx.onProgress?.(
      `Pass 2: Extracting ${otherPass2Tasks.length} cropped page${otherPass2Tasks.length === 1 ? '' : 's'}...`,
      28,
    );
    await Promise.all(
      Array.from({ length: Math.min(concurrency, otherPass2Tasks.length) }, () => runPass2Worker()),
    );
  }

  const allRawRows: AiRawExtractedPdfRow[] = [];
  for (const pageStripLists of stripResultsByPage) {
    allRawRows.push(...mergeOverlappingStripRows(pageStripLists));
  }

  // Release large base64 PNG strings promptly so GC can reclaim renderer RAM before Pass 3 & next PDF
  for (const p of pages) {
    p.imageDataUrl = '';
    p.iconColumnDataUrl = undefined;
    p.detectedIconPatches = undefined;
    p.strips = [];
  }
  if (summaryPage) {
    summaryPage.imageDataUrl = '';
    summaryPage.strips = [];
  }

  const sourceLabel =
    ctx.defaultSourceLabel?.trim() ||
    detectedSourceLabel ||
    guessSourceLabelFromFileName(fileName);

  // PASS 3: Dedicated Reason-First Text Classification (Learned Rules > Icon Legend + LLM > Keywords)
  const catNameById = new Map(ctx.categories.map((c) => [c.id, c.name]));
  const needsClassificationByKey = new Map<
    string,
    {
      index: number;
      rawDescription: string;
      observedIcon?: string;
      keywordHint?: string;
      initialRowKind: ParsedStatementRowKind;
    }
  >();
  let nextClassifyIdx = 0;

  const preMapped = allRawRows.map((row) => {
    const pretty = prettifyMerchantName(row.rawDescription);
    const rule = matchMerchantRule(row.rawDescription, pretty, ctx.merchantRules);
    if (rule) {
      return {
        row,
        merchant: rule.normalizedMerchant || pretty,
        categoryId: rule.categoryId,
        classificationSource: 'rule' as ExpenseClassificationSource,
        confidence: 1,
        reason: `Matched saved rule "${rule.displayPattern}"`,
        classifyKey: null as string | null,
      };
    }

    const norm = normalizeMerchantName(row.rawDescription) || row.rawDescription.toLowerCase();
    const iconKey = (row.observedIcon ?? '').toLowerCase();
    const classifyKey = `${norm}||${iconKey}`;

    const sessionCached = ctx.sessionClassificationCache?.get(classifyKey);
    if (sessionCached) {
      return {
        row,
        merchant: sessionCached.merchant || pretty,
        categoryId: sessionCached.categoryId,
        classificationSource: sessionCached.categorySource as ExpenseClassificationSource,
        confidence: sessionCached.confidence,
        reason: sessionCached.reason,
        classifyKey: null as string | null,
      };
    }

    if (!needsClassificationByKey.has(classifyKey)) {
      const kw = classifyByKeywords(row.rawDescription, ctx.categories);
      needsClassificationByKey.set(classifyKey, {
        index: nextClassifyIdx++,
        rawDescription: row.rawDescription,
        observedIcon: row.observedIcon,
        keywordHint: kw.matched ? catNameById.get(kw.categoryId) : undefined,
        initialRowKind: row.rowKind,
      });
    }

    return {
      row,
      merchant: pretty,
      categoryId: UNCATEGORIZED_CATEGORY_ID,
      classificationSource: 'ai_name' as ExpenseClassificationSource,
      confidence: 0.7,
      reason: undefined as string | undefined,
      classifyKey,
    };
  });

  const classifiedByKey = new Map<
    string,
    {
      merchant: string;
      rowKind: ParsedStatementRowKind;
      categoryId: string;
      categorySource: 'pdf_icon' | 'ai_name';
      confidence: number;
      reason?: string;
    }
  >();

  if (needsClassificationByKey.size > 0) {
    const items = Array.from(needsClassificationByKey.values());
    const indexToKey = new Map(
      Array.from(needsClassificationByKey.entries()).map(([k, v]) => [v.index, k]),
    );
    ctx.onProgress?.(
      `Pass 3: Classifying ${items.length} unique merchants with icon legend & reasoning...`,
      75,
    );

    try {
      const batchMap = await classifyMerchantsBatchWithAi(items, {
        categories: ctx.categories,
        merchantRules: ctx.merchantRules,
        detectedSourceLabel: sourceLabel,
        iconLegend,
        chatFn: ctx.chatFn,
        onBatchProgress: (done, total) => {
          const pct = Math.round(75 + (done / Math.max(1, total)) * 18);
          ctx.onProgress?.(`Pass 3: Classified ${done}/${total} unique merchants...`, pct);
        },
      });
      batchMap.forEach((val, idx) => {
        const key = indexToKey.get(idx);
        if (key) {
          classifiedByKey.set(key, val);
          ctx.sessionClassificationCache?.set(key, val);
        }
      });
    } catch (err) {
      warnings.push(
        `Pass 3 classification fell back to Canadian keywords (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
  }

  ctx.onProgress?.('Checking duplicates...', 95);

  const combinedRows = preMapped.map((item) => {
    let merchant = item.merchant;
    let categoryId = item.categoryId;
    let classificationSource = item.classificationSource;
    let confidence = item.confidence;
    let rowKind = item.row.rowKind;
    let classificationReason: string | undefined = item.reason;

    if (item.classifyKey) {
      const ai = classifiedByKey.get(item.classifyKey);
      if (ai) {
        merchant = ai.merchant || merchant;
        categoryId = ai.categoryId;
        classificationSource = ai.categorySource;
        confidence = ai.confidence;
        classificationReason = ai.reason;
        if (ai.rowKind === 'non_spending') rowKind = 'non_spending';
      } else {
        const kw = classifyByKeywords(item.row.rawDescription, ctx.categories);
        categoryId = kw.categoryId;
        classificationSource = 'keyword';
        confidence = kw.matched ? 0.75 : 0.3;
        classificationReason = kw.matched ? 'Matched Canadian merchant keyword' : undefined;
      }
    }

    if (isLikelyNonSpendingRow(item.row.rawDescription)) {
      rowKind = 'non_spending';
    }

    return {
      tempId: generateId('stg'),
      date: item.row.date,
      merchant,
      rawDescription: item.row.rawDescription,
      amount: item.row.amount,
      type: (rowKind === 'refund' ? 'refund' : 'expense') as ExpenseTransactionType,
      rowKind,
      categoryId,
      classificationSource,
      confidence,
      observedIcon: item.row.observedIcon,
      classificationReason,
      note: item.row.note,
    };
  });

  const duplicateFlags = flagMultisetDuplicates(
    combinedRows.map((r) => ({
      date: r.date,
      merchant: r.merchant,
      rawDescription: r.rawDescription,
      amount: r.amount,
      type: r.type,
      sourceLabel,
    })),
    ctx.existingTransactions,
  );

  const rows: StagedExpenseRow[] = combinedRows.map((r, idx) => {
    const isDuplicate = duplicateFlags[idx];
    return {
      ...r,
      isDuplicate,
      included: r.rowKind !== 'non_spending' && !isDuplicate,
    };
  });

  if (rows.length === 0 && warnings.length === 0) {
    warnings.push('No transaction rows were detected in this PDF.');
  }

  ctx.onProgress?.('Done', 100);

  return {
    fileId: generateId('file'),
    fileName,
    fileType: 'pdf',
    sourceLabel,
    parserMode: 'local-ai-vision',
    rows,
    warnings,
    statementPeriod,
    iconLegend,
  };
}
