import {
  runLocalAiChat,
  type LocalAiChatRequest,
  type LocalAiChatResponse,
} from '../../../core/ai/localAiClient';
import {
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseCategory,
  type MerchantCategoryRule,
} from '../../../core/types/vault';
import {
  parseStatementDate,
  type CsvStatementMapping,
  type ParsedStatementRowKind,
} from './csvStatementParser';
import { isLikelyNonSpendingRow, prettifyMerchantName } from './merchantNormalization';
import type { RenderedPdfPage, RenderedPdfStrip } from './pdfRenderer';
import type { NativeTextExtractedRow } from './pdfTextTableExtractor';
import {
  extractStructuredTextAnchors,
  reconcileDateToPeriod,
  type StatementPeriodInfo,
} from './pdfStatementPeriod';

export type LocalAiChatFn = (req: LocalAiChatRequest) => Promise<LocalAiChatResponse>;

export interface PdfIconLegendEntry {
  iconDescription: string;
  meaning: string;
}

export interface AiPdfSummaryMetadata {
  detectedSourceLabel?: string;
  periodStart?: string;
  periodEnd?: string;
  statementYear?: number;
  iconLegend: PdfIconLegendEntry[];
}

export interface AiRawExtractedPdfRow {
  date: string;
  rawDate: string;
  rawDescription: string;
  amount: number;
  rowKind: ParsedStatementRowKind;
  observedIcon?: string;
  note?: string;
}

export interface AiExtractedPdfRow {
  date: string;
  merchant: string;
  rawDescription: string;
  amount: number;
  rowKind: ParsedStatementRowKind;
  categoryId: string;
  categorySource: 'pdf_icon' | 'ai_name';
  confidence: number;
  observedIcon?: string;
  note?: string;
}

export interface AiPdfPageExtractionResult {
  detectedSourceLabel?: string;
  statementYear?: number;
  rows: AiExtractedPdfRow[];
}

export interface AiMerchantClassificationItem {
  index: number;
  merchant: string;
  rowKind: ParsedStatementRowKind;
  categoryId: string;
  categorySource: 'pdf_icon' | 'ai_name';
  confidence: number;
  reason?: string;
}

/**
 * Safely parses JSON returned by a local LLM, handling optional markdown fences
 * and salvaging complete row objects if a long response was truncated mid-array.
 */
export function parseJsonLenient<T>(rawContent: string): T {
  const trimmed = rawContent.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // Fall through to truncated-array salvage
      }
    }

    // Salvage complete objects inside a truncated `"rows":[{...},{...` or `"items":[{...` payload
    const arrayKeyMatch = candidate.match(/"(rows|items)"\s*:\s*\[/);
    if (arrayKeyMatch && arrayKeyMatch.index !== undefined) {
      const arrayKey = arrayKeyMatch[1];
      const arrStart = arrayKeyMatch.index + arrayKeyMatch[0].length;
      const salvaged: unknown[] = [];
      let depth = 0;
      let inStr = false;
      let escaped = false;
      let objStart = -1;

      for (let i = arrStart; i < candidate.length; i += 1) {
        const ch = candidate[i];
        if (inStr) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inStr = false;
          }
          continue;
        }
        if (ch === '"') {
          inStr = true;
        } else if (ch === '{') {
          if (depth === 0) objStart = i;
          depth += 1;
        } else if (ch === '}') {
          depth -= 1;
          if (depth === 0 && objStart >= 0) {
            try {
              salvaged.push(JSON.parse(candidate.slice(objStart, i + 1)));
            } catch {
              // Skip malformed item
            }
            objStart = -1;
          }
        }
      }

      if (salvaged.length > 0) {
        return { [arrayKey]: salvaged } as T;
      }
    }

    throw new Error('Local AI returned malformed JSON.');
  }
}

function buildCategoryPromptList(categories: ExpenseCategory[]): string {
  return categories
    .filter((c) => !c.isArchived)
    .map((c) => `- "${c.id}": ${c.name}`)
    .join('\n');
}

function buildRulesPromptExamples(
  rules: MerchantCategoryRule[],
  categories: ExpenseCategory[],
): string {
  if (rules.length === 0) return 'None yet.';
  const catNames = new Map(categories.map((c) => [c.id, c.name]));
  return rules
    .slice(0, 30)
    .map(
      (r) =>
        `- "${r.displayPattern}" -> "${r.categoryId}" (${catNames.get(r.categoryId) ?? r.categoryId})`,
    )
    .join('\n');
}

function buildIconLegendPrompt(legend: PdfIconLegendEntry[] | undefined): string {
  if (!legend || legend.length === 0) {
    return 'No explicit legend extracted; note that on Canadian bank statements (e.g., CIBC Dividend), a shopping bag icon beside supermarkets means Groceries, a car icon means Transit & Gas, and a document/cycle icon means Recurring Bill / Subscription or Telecom.';
  }
  return legend
    .map((entry) => `- Icon "${entry.iconDescription}" => ${entry.meaning}`)
    .join('\n');
}

/**
 * PASS 1 (PDF Summary Page):
 * Extracts the card/institution label, statement billing period (start/end dates with 4-digit years),
 * and any printed category icon legend from Page 1 so subsequent pages never lose year or icon context.
 */
export async function extractPdfSummaryMetadataWithAi(
  page1: RenderedPdfPage,
  options?: {
    regexPeriodHint?: StatementPeriodInfo;
    chatFn?: LocalAiChatFn;
  },
): Promise<AiPdfSummaryMetadata> {
  const chat = options?.chatFn ?? runLocalAiChat;

  const systemPrompt = [
    'You inspect the Summary / Page 1 of a Canadian bank or credit card PDF statement.',
    'Extract ONLY statement-level metadata:',
    '1. detectedSourceLabel: exact card or account product name (e.g., "CIBC Dividend Visa Infinite", "Amex Cobalt", "TD Cash Back Visa", "RBC Chequing").',
    '2. periodStart & periodEnd: exact YYYY-MM-DD billing statement period dates printed on the summary page (with the exact 4-digit year from the page; NEVER guess the current year if another year is printed).',
    '3. statementYear: 4-digit year of the statement closing date.',
    '4. iconLegend: if the statement shows or mentions category/cashback icons (e.g., shopping bag = Groceries, car = Gas/Transit, document with arrows = Recurring Payments, fork/knife = Dining), list each icon description and its exact meaning.',
    'Return strictly valid JSON.',
  ].join('\n');

  const userText = [
    options?.regexPeriodHint?.matchedText
      ? `Regex-detected statement date hint from text layer: "${options.regexPeriodHint.matchedText}" (start=${options.regexPeriodHint.periodStart ?? '?'}, end=${options.regexPeriodHint.periodEnd ?? '?'}). Verify against the page.`
      : '',
    'Page 1 extracted text layer:',
    '---',
    page1.extractedText.slice(0, 7000) || '(No text layer)',
    '---',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await chat({
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: page1.imageDataUrl } },
          { type: 'text', text: userText },
        ],
      },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: {
        name: 'pdf_summary_metadata',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            detectedSourceLabel: { type: ['string', 'null'] },
            periodStart: { type: ['string', 'null'] },
            periodEnd: { type: ['string', 'null'] },
            statementYear: { type: ['integer', 'null'] },
            iconLegend: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  iconDescription: { type: 'string' },
                  meaning: { type: 'string' },
                },
                required: ['iconDescription', 'meaning'],
                additionalProperties: false,
              },
            },
          },
          required: ['iconLegend'],
          additionalProperties: false,
        },
      },
    },
    temperature: 0,
    maxTokens: 700,
    timeoutMs: 90000,
  });

  const parsed = parseJsonLenient<{
    detectedSourceLabel?: string | null;
    periodStart?: string | null;
    periodEnd?: string | null;
    statementYear?: number | null;
    iconLegend?: Array<{ iconDescription?: string; meaning?: string }>;
  }>(response.content);

  const periodStart = parsed.periodStart ? parseStatementDate(parsed.periodStart) ?? undefined : undefined;
  const periodEnd = parsed.periodEnd ? parseStatementDate(parsed.periodEnd) ?? undefined : undefined;
  const statementYear =
    typeof parsed.statementYear === 'number' &&
    parsed.statementYear >= 2000 &&
    parsed.statementYear <= 2100
      ? parsed.statementYear
      : periodEnd
        ? Number(periodEnd.slice(0, 4))
        : undefined;

  const iconLegend: PdfIconLegendEntry[] = (parsed.iconLegend ?? [])
    .filter((i) => i?.iconDescription && i?.meaning)
    .map((i) => ({
      iconDescription: String(i.iconDescription).trim(),
      meaning: String(i.meaning).trim(),
    }));

  return {
    detectedSourceLabel:
      typeof parsed.detectedSourceLabel === 'string' && parsed.detectedSourceLabel.trim()
        ? parsed.detectedSourceLabel.trim()
        : undefined,
    periodStart,
    periodEnd,
    statementYear,
    iconLegend,
  };
}

/**
 * PASS 2 (Zoomed Lossless PNG Strip Extraction):
 * Focuses strictly on row extraction accuracy + observing visual icons (NO category guessing),
 * anchored by both the zoomed lossless PNG strip AND structured text candidates from pdfjs-dist.
 */
export async function extractPdfStripRowsWithAi(
  page: RenderedPdfPage,
  strip: RenderedPdfStrip,
  options: {
    period: StatementPeriodInfo;
    detectedSourceLabel?: string;
    iconLegend?: PdfIconLegendEntry[];
    chatFn?: LocalAiChatFn;
  },
): Promise<AiRawExtractedPdfRow[]> {
  const chat = options.chatFn ?? runLocalAiChat;
  const structuredAnchors = extractStructuredTextAnchors(page.extractedText);

  const periodDesc =
    options.period.periodStart && options.period.periodEnd
      ? `${options.period.periodStart} to ${options.period.periodEnd}`
      : options.period.statementYear
        ? `Year ${options.period.statementYear}`
        : 'Unknown (use exact printed date)';

  const systemPrompt = [
    'You are a high-precision bank/credit card statement row extractor.',
    'Extract EVERY individual transaction row visible in this zoomed statement image strip.',
    'Do NOT classify into spending categories yet — focus 100% on exact dates, descriptions, amounts, rowKind, and observing any small icon printed next to each row.',
    '',
    'Strict Rules:',
    `1. Statement Period: ${periodDesc}. Use the TRANSACTION DATE (first date column, not posting date). Never invent a different year outside this statement period.`,
    '2. Cross-check every dollar amount and description spelling against the extracted text anchors below so there are ZERO digit typos.',
    '3. Include wrapped 2nd-line merchant text inside rawDescription, and keep duplicate identical same-day purchases as separate rows (e.g., two Costco purchases on the same day = 2 rows).',
    '4. Ignore subtotals ("Subtotal for..."), "Total for card...", opening/closing balances, interest tables, and page headers/footers.',
    '5. For foreign currency purchases, use the billed CAD amount as "amount" and put the foreign amount/FX rate in "note".',
    '6. Look carefully between the Posting Date and Description columns for any small printed icon. Record a short literal description in "observedIcon" (e.g., "shopping bag", "car", "recurring document", "utensils", "plane", or "none" if no icon is printed).',
    '7. Set rowKind:',
    '   - "expense": purchase, subscription, bill, or card fee',
    '   - "refund": merchant return credit or cashback credit',
    '   - "non_spending": credit card payment (e.g., PAYMENT - THANK YOU, TRSF FROM/DE ACCT/CPT, PAIEMENT MERCI), account transfer, or payroll deposit',
    '',
    'Known icon legend for this statement:',
    buildIconLegendPrompt(options.iconLegend),
  ].join('\n');

  const userText = [
    `Page ${page.pageNumber} — ${strip.label} (strip ${strip.stripIndex + 1}/${strip.totalStrips}).`,
    options.detectedSourceLabel ? `Card/Account: ${options.detectedSourceLabel}.` : '',
    structuredAnchors
      ? `Structured text-layer candidate rows on Page ${page.pageNumber} (extract only rows visible in this image strip, using exact numbers/spellings from here):\n---\n${structuredAnchors.slice(0, 7500)}\n---`
      : `Raw text layer on Page ${page.pageNumber}:\n---\n${page.extractedText.slice(0, 7500) || '(No text layer)'}\n---`,
    'Return strictly valid JSON.',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await chat({
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: strip.imageDataUrl } },
          { type: 'text', text: userText },
        ],
      },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: {
        name: 'pdf_strip_row_extraction',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            rows: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  date: { type: 'string' },
                  rawDescription: { type: 'string' },
                  amount: { type: 'number' },
                  rowKind: { type: 'string', enum: ['expense', 'refund', 'non_spending'] },
                  observedIcon: { type: 'string' },
                  note: { type: ['string', 'null'] },
                },
                required: ['date', 'rawDescription', 'amount', 'rowKind', 'observedIcon'],
                additionalProperties: false,
              },
            },
          },
          required: ['rows'],
          additionalProperties: false,
        },
      },
    },
    temperature: 0.02,
    maxTokens: 4096,
    timeoutMs: 180000,
  });

  const parsed = parseJsonLenient<{ rows?: Array<Record<string, unknown>> }>(response.content);
  const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
  const extracted: AiRawExtractedPdfRow[] = [];

  for (const item of rawRows) {
    const rawDate = String(item.date ?? '').trim();
    const date = reconcileDateToPeriod(rawDate, options.period);
    const rawDescription = String(item.rawDescription ?? '').trim();
    const amountNum = Math.abs(Number(item.amount ?? 0));
    if (!date || !rawDescription || !Number.isFinite(amountNum) || amountNum <= 0) {
      continue;
    }

    const rawKind = String(item.rowKind ?? 'expense');
    let rowKind: ParsedStatementRowKind =
      rawKind === 'refund' || rawKind === 'non_spending' ? rawKind : 'expense';
    if (isLikelyNonSpendingRow(rawDescription)) {
      rowKind = 'non_spending';
    }

    const iconRaw = String(item.observedIcon ?? '').trim();
    const observedIcon =
      iconRaw && !/^(none|null|n\/a|-)$/i.test(iconRaw) ? iconRaw : undefined;
    const note =
      typeof item.note === 'string' && item.note.trim() ? item.note.trim() : undefined;

    extracted.push({
      date,
      rawDate,
      rawDescription,
      amount: Math.round(amountNum * 100) / 100,
      rowKind,
      observedIcon,
      note,
    });
  }

  return extracted;
}

/**
 * ULTRA-FAST & EXACT ICON IDENTIFICATION (Contact Sheet of Unique 96x96px Glyphs):
 * Receives ONLY the 1..N unique upscaled icon glyphs extracted via pixel coordinates,
 * with ZERO merchant names — eliminating hallucinations, off-by-one shifts, and downscale blur!
 */
export async function identifyIconContactSheetWithAi(
  contactSheetDataUrl: string,
  iconCount: number,
  options: {
    detectedSourceLabel?: string;
    iconLegend?: PdfIconLegendEntry[];
    chatFn?: LocalAiChatFn;
  },
): Promise<Map<number, string>> {
  const chat = options.chatFn ?? runLocalAiChat;
  const resultMap = new Map<number, string>();
  if (iconCount <= 0 || !contactSheetDataUrl) return resultMap;

  const systemPrompt = [
    'You identify zoomed-in category icons cropped from a Canadian bank/credit card statement.',
    'The image shows numbered tiles labeled "Icon #0", "Icon #1", etc. Each tile contains ONE single icon.',
    'Identify ONLY what each icon visually depicts, matching the statement legend below when applicable.',
    'If a tile is blank, garbled text, or not a recognizable icon, return "none".',
    '',
    'Known icon legend for this statement:',
    buildIconLegendPrompt(options.iconLegend),
  ].join('\n');

  const userText = [
    options.detectedSourceLabel ? `Card/Account: ${options.detectedSourceLabel}.` : '',
    `Identify Icon #0 through Icon #${iconCount - 1}.`,
    'Return strictly valid JSON: {"icons": [{"index": number, "icon": string}]}.',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await chat({
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: contactSheetDataUrl } },
          { type: 'text', text: userText },
        ],
      },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: {
        name: 'icon_contact_sheet_labels',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            icons: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  index: { type: 'integer' },
                  icon: { type: 'string' },
                },
                required: ['index', 'icon'],
                additionalProperties: false,
              },
            },
          },
          required: ['icons'],
          additionalProperties: false,
        },
      },
    },
    temperature: 0,
    maxTokens: 300,
    timeoutMs: 60000,
  });

  const parsed = parseJsonLenient<{ icons?: Array<{ index?: unknown; icon?: unknown }> }>(
    response.content,
  );

  for (const entry of parsed.icons ?? []) {
    const idx = Number(entry.index);
    const icon = String(entry.icon ?? '').trim();
    if (
      Number.isInteger(idx) &&
      idx >= 0 &&
      idx < iconCount &&
      icon &&
      !/^(none|null|n\/a|-)$/i.test(icon)
    ) {
      resultMap.set(idx, icon);
    }
  }

  return resultMap;
}

/**
 * FAST PASS 2 (Legacy fallback for native-text pages without measurable text gaps):
 * Rows (date, description, amount, rowKind) were already parsed deterministically from pdfjs-dist text.
 * Sends ONLY the narrow cropped icon-column PNG + compact numbered row list so the VLM only inspects
 * tiny printed icons (~80% fewer vision tokens, ~90% fewer output tokens!).
 */
export async function attachIconsToNativeRowsWithAi(
  iconColumnDataUrl: string,
  nativeRows: NativeTextExtractedRow[],
  options: {
    pageNumber: number;
    detectedSourceLabel?: string;
    iconLegend?: PdfIconLegendEntry[];
    chatFn?: LocalAiChatFn;
  },
): Promise<Map<number, string>> {
  const chat = options.chatFn ?? runLocalAiChat;
  const iconMap = new Map<number, string>();
  if (nativeRows.length === 0) return iconMap;

  const compactRowList = nativeRows
    .map((r) => `${r.rowIndex}: ${r.rawDate} | ${r.rawDescription.slice(0, 42)}`)
    .join('\n');

  const systemPrompt = [
    'You inspect a cropped bank/credit card statement image showing ONLY the date, category icon, and merchant name columns.',
    'For each numbered transaction row below, check whether a small printed CATEGORY ICON appears beside it in the image.',
    'Return ONLY rows that visibly have an icon (omit rows with no icon). If no icons appear on this page, return {"icons":[]}.',
    'Use short literal icon names matching the legend when applicable (e.g., "shopping bag", "car", "gas pump", "document with circular arrows", "fork and knife", "plane").',
    '',
    'Known icon legend for this statement:',
    buildIconLegendPrompt(options.iconLegend),
  ].join('\n');

  const userText = [
    `Page ${options.pageNumber}${options.detectedSourceLabel ? ` (${options.detectedSourceLabel})` : ''}.`,
    'Rows extracted from text layer (match by integer index):',
    compactRowList,
    'Return strictly valid JSON: {"icons": [{"index": number, "icon": string}]}.',
  ].join('\n');

  const response = await chat({
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: iconColumnDataUrl } },
          { type: 'text', text: userText },
        ],
      },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: {
        name: 'native_row_icons',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            icons: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  index: { type: 'integer' },
                  icon: { type: 'string' },
                },
                required: ['index', 'icon'],
                additionalProperties: false,
              },
            },
          },
          required: ['icons'],
          additionalProperties: false,
        },
      },
    },
    temperature: 0,
    maxTokens: 700,
    timeoutMs: 90000,
  });

  const parsed = parseJsonLenient<{ icons?: Array<{ index?: unknown; icon?: unknown }> }>(
    response.content,
  );

  for (const entry of parsed.icons ?? []) {
    const idx = Number(entry.index);
    const icon = String(entry.icon ?? '').trim();
    if (
      Number.isInteger(idx) &&
      idx >= 0 &&
      idx < nativeRows.length &&
      icon &&
      !/^(none|null|n\/a|-)$/i.test(icon)
    ) {
      iconMap.set(idx, icon);
    }
  }

  return iconMap;
}

/**
 * Legacy single-page convenience helper kept for direct unit testing & backwards compatibility.
 */
export async function extractPdfPageWithAi(
  page: RenderedPdfPage,
  options: {
    categories: ExpenseCategory[];
    merchantRules: MerchantCategoryRule[];
    statementYearHint?: number;
    previousSourceLabel?: string;
    chatFn?: LocalAiChatFn;
  },
): Promise<AiPdfPageExtractionResult> {
  const chat = options.chatFn ?? runLocalAiChat;
  const activeCategories = options.categories.filter((c) => !c.isArchived);
  const validCategoryIds = new Set(activeCategories.map((c) => c.id));
  validCategoryIds.add(UNCATEGORIZED_CATEGORY_ID);

  const response = await chat({
    messages: [
      {
        role: 'system',
        content: [
          'Extract transaction rows from this statement page and return strictly valid JSON.',
          'Allowed category IDs:',
          buildCategoryPromptList(activeCategories),
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: page.imageDataUrl } },
          { type: 'text', text: page.extractedText.slice(0, 8000) },
        ],
      },
    ],
    temperature: 0.05,
    maxTokens: 4096,
    timeoutMs: 180000,
  });

  const parsed = parseJsonLenient<{
    detectedSourceLabel?: string | null;
    src?: string | null;
    statementYear?: number | null;
    yr?: number | null;
    rows?: Array<Record<string, unknown>>;
  }>(response.content);

  const rawYear = parsed.statementYear ?? parsed.yr;
  const statementYear =
    typeof rawYear === 'number' && rawYear >= 2000 && rawYear <= 2100
      ? rawYear
      : options.statementYearHint;

  const rawSource = parsed.detectedSourceLabel ?? parsed.src;
  const detectedSourceLabel =
    typeof rawSource === 'string' && rawSource.trim() ? rawSource.trim() : undefined;

  const period: StatementPeriodInfo = { statementYear };
  const rows: AiExtractedPdfRow[] = [];

  for (const item of parsed.rows ?? []) {
    const rawDate = String(item.date ?? item.d ?? '').trim();
    const date = reconcileDateToPeriod(rawDate, period);
    const rawDescription = String(
      item.rawDescription ?? item.raw ?? item.merchant ?? item.m ?? '',
    ).trim();
    const amountNum = Math.abs(Number(item.amount ?? item.a ?? 0));
    if (!date || !rawDescription || !Number.isFinite(amountNum) || amountNum <= 0) continue;

    const rawKind = String(item.rowKind ?? item.kind ?? item.k ?? 'expense').toLowerCase();
    let rowKind: ParsedStatementRowKind =
      rawKind === 'refund' || rawKind === 'r'
        ? 'refund'
        : rawKind === 'non_spending' || rawKind === 'n'
          ? 'non_spending'
          : 'expense';
    if (isLikelyNonSpendingRow(rawDescription)) rowKind = 'non_spending';

    const rawCatId = String(item.categoryId ?? item.category ?? item.c ?? UNCATEGORIZED_CATEGORY_ID);
    const categoryId = validCategoryIds.has(rawCatId) ? rawCatId : UNCATEGORIZED_CATEGORY_ID;
    const rawSourceFlag = item.categorySource ?? item.s;
    const categorySource =
      rawSourceFlag === 'pdf_icon' || rawSourceFlag === 'i' || item.fromIcon === true
        ? 'pdf_icon'
        : 'ai_name';
    const confidence = Math.max(0, Math.min(1, Number(item.confidence ?? 0.85) || 0.85));
    const merchantRaw = item.merchant ?? item.m;
    const merchant =
      typeof merchantRaw === 'string' && merchantRaw.trim()
        ? merchantRaw.trim()
        : prettifyMerchantName(rawDescription);
    const noteRaw = item.note ?? item.nt;
    const note = typeof noteRaw === 'string' && noteRaw.trim() ? noteRaw.trim() : undefined;

    rows.push({
      date,
      merchant,
      rawDescription,
      amount: Math.round(amountNum * 100) / 100,
      rowKind,
      categoryId,
      categorySource,
      confidence,
      note,
    });
  }

  return { detectedSourceLabel, statementYear, rows };
}

/**
 * Uses local AI to infer CSV column layout & sign convention from up to 6 sample rows
 * when the deterministic heuristic has low confidence.
 */
export async function inferCsvMappingWithAi(
  sampleRows: string[][],
  options?: { chatFn?: LocalAiChatFn },
): Promise<Partial<CsvStatementMapping> | null> {
  const chat = options?.chatFn ?? runLocalAiChat;
  const preview = sampleRows
    .slice(0, 6)
    .map((r, i) => `Row ${i}: ${JSON.stringify(r)}`)
    .join('\n');

  const response = await chat({
    messages: [
      {
        role: 'system',
        content:
          'Analyze these sample CSV rows from a Canadian bank or credit card statement and identify 0-based column indices, whether Row 0 is a header, whether amounts use a single column or split debit/credit columns, and the sign convention.',
      },
      { role: 'user', content: preview },
    ],
    responseFormat: {
      type: 'json_schema',
      json_schema: {
        name: 'csv_schema_inference',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            hasHeader: { type: 'boolean' },
            dateColumn: { type: 'integer' },
            descriptionColumn: { type: 'integer' },
            categoryColumn: { type: ['integer', 'null'] },
            amountMode: { type: 'string', enum: ['single', 'split'] },
            amountColumn: { type: ['integer', 'null'] },
            signConvention: {
              type: 'string',
              enum: ['negative-is-expense', 'positive-is-expense'],
            },
            debitColumn: { type: ['integer', 'null'] },
            creditColumn: { type: ['integer', 'null'] },
            detectedSourceLabel: { type: ['string', 'null'] },
          },
          required: [
            'hasHeader',
            'dateColumn',
            'descriptionColumn',
            'amountMode',
            'signConvention',
          ],
          additionalProperties: false,
        },
      },
    },
    temperature: 0,
    maxTokens: 400,
    timeoutMs: 60000,
  });

  const parsed = parseJsonLenient<Record<string, unknown>>(response.content);
  const colCount = Math.max(...sampleRows.slice(0, 6).map((r) => r.length));
  const validCol = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < colCount ? v : null;

  const dateColumn = validCol(parsed.dateColumn);
  const descriptionColumn = validCol(parsed.descriptionColumn);
  if (dateColumn === null || descriptionColumn === null) return null;

  return {
    hasHeader: Boolean(parsed.hasHeader),
    dateColumn,
    descriptionColumn,
    categoryColumn: validCol(parsed.categoryColumn),
    amountMode: parsed.amountMode === 'split' ? 'split' : 'single',
    amountColumn: validCol(parsed.amountColumn),
    signConvention:
      parsed.signConvention === 'positive-is-expense'
        ? 'positive-is-expense'
        : 'negative-is-expense',
    debitColumn: validCol(parsed.debitColumn),
    creditColumn: validCol(parsed.creditColumn),
    detectedSourceLabel:
      typeof parsed.detectedSourceLabel === 'string' && parsed.detectedSourceLabel.trim()
        ? parsed.detectedSourceLabel.trim()
        : undefined,
    confidence: 0.9,
  };
}

/**
 * PASS 3 (Dedicated Reason-First Text Classification):
 * Classifies unique statement descriptions in focused batches (up to 25 per call),
 * combining merchant text + observed PDF icon + Page 1 Icon Legend + Canadian keyword hints
 * + user learned merchant rules, requiring a brief `reason` BEFORE emitting `categoryId`.
 */
export async function classifyMerchantsBatchWithAi(
  items: Array<{
    index: number;
    rawDescription: string;
    csvCategory?: string;
    observedIcon?: string;
    keywordHint?: string;
    initialRowKind: ParsedStatementRowKind;
  }>,
  options: {
    categories: ExpenseCategory[];
    merchantRules: MerchantCategoryRule[];
    detectedSourceLabel?: string;
    iconLegend?: PdfIconLegendEntry[];
    chatFn?: LocalAiChatFn;
    batchSize?: number;
    onBatchProgress?: (done: number, total: number) => void;
  },
): Promise<Map<number, AiMerchantClassificationItem>> {
  const chat = options.chatFn ?? runLocalAiChat;
  const batchSize = options.batchSize ?? 25;
  const activeCategories = options.categories.filter((c) => !c.isArchived);
  const validCategoryIds = new Set(activeCategories.map((c) => c.id));
  validCategoryIds.add(UNCATEGORIZED_CATEGORY_ID);

  const results = new Map<number, AiMerchantClassificationItem>();
  if (items.length === 0) return results;

  const systemPrompt = [
    'You are an expert Canadian personal finance transaction classifier.',
    options.detectedSourceLabel ? `Statement card/account: ${options.detectedSourceLabel}.` : '',
    'For each item (matched by integer "index"), FIRST write a concise 5-12 word "reason" explaining what the merchant/icon is, THEN choose the best categoryId.',
    '',
    'Classification guidelines:',
    '- Respect observedIcon + the statement icon legend below (e.g., on CIBC Dividend cards, a shopping bag icon specifically indicates Groceries, NOT general Shopping!).',
    '- IMPORTANT for recurring-bill icons ("document with circular arrows" / "recurring payments"): this icon ONLY indicates the bill is charged automatically/regularly. ALWAYS classify by what the merchant actually provides (e.g., mobile/internet/hydro -> Utilities & Telecom, streaming/cloud/software memberships -> Subscriptions, gyms -> Health & Fitness).',
    '- NEVER let an ambiguous or conflicting icon override an unmistakable merchant name (e.g., a known supermarket chain is always Groceries).',
    '- Strip franchise/city/store noise when creating clean "merchant" names (e.g., "SAMPLE NO FRILLS #100 TORONTO ON" -> "No Frills", "FRESCHO #1000" -> "FreshCo", "PRESTO AUTO/..." -> "Presto Transit").',
    '- Use rowKind="non_spending" for credit card payments, transfers (TRSF FROM/DE ACCT/CPT, PAIEMENT MERCI, PAYMENT - THANK YOU), or payroll.',
    '- Set categorySource="pdf_icon" when observedIcon strongly confirmed the category; otherwise "ai_name".',
    '- Use "cat_uncategorized" ONLY when truly unidentifiable.',
    '',
    'Statement Icon Legend:',
    buildIconLegendPrompt(options.iconLegend),
    '',
    'Allowed category IDs:',
    buildCategoryPromptList(activeCategories),
    '',
    'User learned merchant preferences:',
    buildRulesPromptExamples(options.merchantRules, activeCategories),
  ]
    .filter(Boolean)
    .join('\n');

  for (let start = 0; start < items.length; start += batchSize) {
    const chunk = items.slice(start, start + batchSize);
    const response = await chat({
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: JSON.stringify(
            chunk.map((c) => ({
              index: c.index,
              description: c.rawDescription,
              observedIcon: c.observedIcon ?? null,
              csvCategory: c.csvCategory ?? null,
              canadianHint: c.keywordHint ?? null,
              initialKind: c.initialRowKind,
            })),
          ),
        },
      ],
      responseFormat: {
        type: 'json_schema',
        json_schema: {
          name: 'merchant_batch_classification',
          strict: true,
          schema: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    index: { type: 'integer' },
                    reason: { type: 'string' },
                    merchant: { type: 'string' },
                    rowKind: { type: 'string', enum: ['expense', 'refund', 'non_spending'] },
                    categoryId: { type: 'string' },
                    categorySource: { type: 'string', enum: ['pdf_icon', 'ai_name'] },
                    confidence: { type: 'number' },
                  },
                  required: [
                    'index',
                    'reason',
                    'merchant',
                    'rowKind',
                    'categoryId',
                    'categorySource',
                    'confidence',
                  ],
                  additionalProperties: false,
                },
              },
            },
            required: ['items'],
            additionalProperties: false,
          },
        },
      },
      temperature: 0.05,
      maxTokens: 3200,
      timeoutMs: 120000,
    });

    const parsed = parseJsonLenient<{ items?: Array<Record<string, unknown>> }>(response.content);
    for (const entry of parsed.items ?? []) {
      const idx = Number(entry.index);
      if (!Number.isInteger(idx)) continue;
      const rawCat = String(entry.categoryId ?? UNCATEGORIZED_CATEGORY_ID);
      const rawKind = String(entry.rowKind ?? 'expense');
      results.set(idx, {
        index: idx,
        reason: typeof entry.reason === 'string' ? entry.reason.trim() : undefined,
        merchant: String(entry.merchant ?? '').trim(),
        rowKind:
          rawKind === 'refund' || rawKind === 'non_spending' ? rawKind : 'expense',
        categoryId: validCategoryIds.has(rawCat) ? rawCat : UNCATEGORIZED_CATEGORY_ID,
        categorySource: entry.categorySource === 'pdf_icon' ? 'pdf_icon' : 'ai_name',
        confidence: Math.max(0, Math.min(1, Number(entry.confidence ?? 0.85) || 0.85)),
      });
    }

    options.onBatchProgress?.(Math.min(items.length, start + chunk.length), items.length);
  }

  return results;
}
