import { type ExpenseCategory } from '../../../core/types/vault';
import {
  isLikelyNonSpendingRow,
  mapExternalCategoryName,
  prettifyMerchantName,
} from './merchantNormalization';

export type CsvAmountMode = 'single' | 'split';
export type CsvSignConvention = 'negative-is-expense' | 'positive-is-expense';
export type ParsedStatementRowKind = 'expense' | 'refund' | 'non_spending';

export interface CsvStatementMapping {
  hasHeader: boolean;
  dateColumn: number;
  descriptionColumn: number;
  categoryColumn: number | null;
  amountMode: CsvAmountMode;
  amountColumn: number | null;
  signConvention: CsvSignConvention;
  debitColumn: number | null;
  creditColumn: number | null;
  typeColumn: number | null;
  confidence: number;
  detectedSourceLabel?: string;
}

export interface ParsedCsvStatementRow {
  rowNumber: number;
  date: string;
  merchant: string;
  rawDescription: string;
  amount: number;
  rowKind: ParsedStatementRowKind;
  csvCategoryRaw?: string;
  mappedCategoryId: string | null;
}

/**
 * RFC-4180 compliant delimiter-aware CSV/TSV/semicolon table parser.
 */
export function parseStatementTable(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) return [];

  const firstLineEnd = text.search(/\r?\n/);
  const firstLine = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const semiCount = (firstLine.match(/;/g) ?? []).length;

  let delimiter = ',';
  if (tabCount > commaCount && tabCount >= semiCount) {
    delimiter = '\t';
  } else if (semiCount > commaCount && semiCount > tabCount) {
    delimiter = ';';
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function toIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Parses heterogeneous bank statement date strings into YYYY-MM-DD.
 */
export function parseStatementDate(
  raw: string,
  options?: { preferDayFirst?: boolean; fallbackYear?: number },
): string | null {
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD (with optional trailing timestamp)
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (iso) {
    return toIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  // YYYYMMDD
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    return toIsoDate(Number(compact[1]), Number(compact[2]), Number(compact[3]));
  }

  // MM/DD/YYYY or DD/MM/YYYY (also supports 2-digit year)
  const slash = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    let year = Number(slash[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;

    if (a > 12 && b <= 12) return toIsoDate(year, b, a);
    if (b > 12 && a <= 12) return toIsoDate(year, a, b);
    return options?.preferDayFirst ? toIsoDate(year, b, a) : toIsoDate(year, a, b);
  }

  // Year-less numeric MM/DD or MM-DD (common on credit card PDFs)
  const shortSlash = s.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (shortSlash) {
    const a = Number(shortSlash[1]);
    const b = Number(shortSlash[2]);
    const year = options?.fallbackYear ?? new Date().getFullYear();
    if (a > 12 && b <= 12) return toIsoDate(year, b, a);
    if (b > 12 && a <= 12) return toIsoDate(year, a, b);
    return options?.preferDayFirst ? toIsoDate(year, b, a) : toIsoDate(year, a, b);
  }

  // "Nov 15, 2026", "Nov 15 2026", "Nov 15", "NOV15", "Nov-15"
  const mdyText = s.match(/^([A-Za-z]{3,9})\.?[\s-]*(\d{1,2})(?:,?\s+(\d{2,4}))?$/);
  if (mdyText) {
    const month = MONTH_NAMES[mdyText[1].toLowerCase()];
    const day = Number(mdyText[2]);
    let year = mdyText[3] ? Number(mdyText[3]) : options?.fallbackYear ?? new Date().getFullYear();
    if (year < 100) year += 2000;
    if (month) return toIsoDate(year, month, day);
  }

  // "15 Nov 2026", "15-Nov-2026", "15 Nov", "15NOV"
  const dmyText = s.match(/^(\d{1,2})[-\s]*([A-Za-z]{3,9})\.?(?:[-\s]+(\d{2,4}))?$/);
  if (dmyText) {
    const day = Number(dmyText[1]);
    const month = MONTH_NAMES[dmyText[2].toLowerCase()];
    let year = dmyText[3] ? Number(dmyText[3]) : options?.fallbackYear ?? new Date().getFullYear();
    if (year < 100) year += 2000;
    if (month) return toIsoDate(year, month, day);
  }

  return null;
}

/**
 * Parses currency strings including negative signs, accounting parentheses ($45.00),
 * and trailing CR/DR markers.
 */
export function parseSignedCurrency(raw: string): { value: number; marker?: 'cr' | 'dr' } | null {
  let s = raw.trim();
  if (!s || s === '-' || s === '--') return null;

  let marker: 'cr' | 'dr' | undefined;
  if (/\bcr\.?$/i.test(s)) {
    marker = 'cr';
    s = s.replace(/\bcr\.?$/i, '').trim();
  } else if (/\bdr\.?$/i.test(s)) {
    marker = 'dr';
    s = s.replace(/\bdr\.?$/i, '').trim();
  }

  let isNegative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    isNegative = true;
    s = s.slice(1, -1).trim();
  }

  s = s.replace(/CAD|USD|CA\$|\$|,/gi, '').replace(/\s+/g, '');
  if (!s) return null;

  if (s.startsWith('-')) {
    isNegative = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }

  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  const num = Number(s);
  if (!Number.isFinite(num)) return null;

  const rounded = Math.round(num * 100) / 100;
  return {
    value: isNegative ? -rounded : rounded,
    marker,
  };
}

function detectPreferDayFirst(rows: string[][], dateCol: number, startRow: number): boolean {
  let dmyEvidence = 0;
  let mdyEvidence = 0;
  const sampleEnd = Math.min(rows.length, startRow + 60);

  for (let i = startRow; i < sampleEnd; i += 1) {
    const cell = (rows[i]?.[dateCol] ?? '').trim();
    const m = cell.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b <= 12) dmyEvidence += 1;
    if (b > 12 && a <= 12) mdyEvidence += 1;
  }

  return dmyEvidence > mdyEvidence;
}

/**
 * Infers CSV column mapping & sign convention deterministically across heterogeneous
 * bank & credit card CSV layouts (including headerless Canadian bank exports like TD).
 */
export function inferCsvMappingHeuristic(rows: string[][]): CsvStatementMapping {
  if (rows.length === 0) {
    return {
      hasHeader: true,
      dateColumn: 0,
      descriptionColumn: 1,
      categoryColumn: null,
      amountMode: 'single',
      amountColumn: 2,
      signConvention: 'negative-is-expense',
      debitColumn: null,
      creditColumn: null,
      typeColumn: null,
      confidence: 0,
    };
  }

  const firstRow = rows[0];
  const colCount = Math.max(...rows.slice(0, 15).map((r) => r.length));

  // Detect whether row 0 is a header or data (e.g., headerless TD CSV starts with a date)
  const firstRowHasDate = firstRow.some((cell) => parseStatementDate(cell) !== null);
  const firstRowHasCurrency = firstRow.some((cell) => parseSignedCurrency(cell) !== null);
  const hasHeader = !(firstRowHasDate && firstRowHasCurrency);

  const headers = hasHeader
    ? firstRow.map((h) => h.trim().toLowerCase())
    : Array.from({ length: colCount }, (_, idx) => `column_${idx}`);
  const dataStart = hasHeader ? 1 : 0;
  const sampleRows = rows.slice(dataStart, dataStart + 40);

  let dateColumn = -1;
  let descriptionColumn = -1;
  let categoryColumn: number | null = null;
  let debitColumn: number | null = null;
  let creditColumn: number | null = null;
  let amountColumn: number | null = null;
  let typeColumn: number | null = null;
  let confidence = 0.5;

  if (hasHeader) {
    headers.forEach((h, idx) => {
      if (dateColumn === -1 && /\b(transaction\s*date|trans\s*date|date|posted\s*date|posting\s*date)\b/i.test(h)) {
        dateColumn = idx;
      }
      if (
        descriptionColumn === -1 &&
        /\b(description|merchant|payee|details|memo|name|transaction\s*details|vendor)\b/i.test(h)
      ) {
        descriptionColumn = idx;
      }
      if (categoryColumn === null && /\b(category|cat|spending\s*category|merchant\s*category)\b/i.test(h)) {
        categoryColumn = idx;
      }
      if (debitColumn === null && /\b(debit|withdrawal|outflow|charge|spent|money\s*out)\b/i.test(h)) {
        debitColumn = idx;
      }
      if (creditColumn === null && /\b(credit|deposit|inflow|payment|money\s*in)\b/i.test(h)) {
        creditColumn = idx;
      }
      if (
        amountColumn === null &&
        /\b(amount|cad|total|value|transaction\s*amount)\b/i.test(h) &&
        !/balance/i.test(h)
      ) {
        amountColumn = idx;
      }
      if (typeColumn === null && /\b(type|dr\/cr|transaction\s*type|debit\/credit)\b/i.test(h)) {
        typeColumn = idx;
      }
    });
  }

  // Fallback column inference from sample row content (critical for headerless CSVs!)
  if (dateColumn === -1) {
    let bestCol = 0;
    let bestHits = -1;
    for (let c = 0; c < colCount; c += 1) {
      const hits = sampleRows.filter((r) => parseStatementDate(r[c] ?? '') !== null).length;
      if (hits > bestHits) {
        bestHits = hits;
        bestCol = c;
      }
    }
    dateColumn = bestCol;
  }

  const numericCols: number[] = [];
  for (let c = 0; c < colCount; c += 1) {
    if (c === dateColumn) continue;
    const nonEmpty = sampleRows.filter((r) => (r[c] ?? '').trim() !== '');
    if (nonEmpty.length === 0) continue;
    const parsedCount = nonEmpty.filter((r) => parseSignedCurrency(r[c] ?? '') !== null).length;
    if (parsedCount / nonEmpty.length >= 0.7) {
      numericCols.push(c);
    }
  }

  if (descriptionColumn === -1) {
    // Pick the non-date, non-numeric column with longest average text length
    let bestCol = dateColumn === 0 ? 1 : 0;
    let bestLen = -1;
    for (let c = 0; c < colCount; c += 1) {
      if (c === dateColumn || numericCols.includes(c) || c === categoryColumn) continue;
      const avgLen =
        sampleRows.reduce((sum, r) => sum + (r[c] ?? '').trim().length, 0) /
        Math.max(1, sampleRows.length);
      if (avgLen > bestLen) {
        bestLen = avgLen;
        bestCol = c;
      }
    }
    descriptionColumn = bestCol;
  }

  let amountMode: CsvAmountMode = 'single';
  if (debitColumn !== null && creditColumn !== null) {
    amountMode = 'split';
    confidence = 0.92;
  } else if (amountColumn !== null) {
    amountMode = 'single';
    confidence = hasHeader ? 0.88 : 0.72;
  } else if (!hasHeader && colCount >= 4 && numericCols.length >= 2) {
    // Classic Canadian headerless format (e.g. TD: Date, Description, Debit, Credit, [Balance])
    // Check if the first two numeric columns are mutually exclusive per row
    const c1 = numericCols[0];
    const c2 = numericCols[1];
    let exclusiveRows = 0;
    for (const r of sampleRows) {
      const a = (r[c1] ?? '').trim() !== '';
      const b = (r[c2] ?? '').trim() !== '';
      if ((a && !b) || (!a && b)) exclusiveRows += 1;
    }
    if (exclusiveRows >= Math.max(2, Math.floor(sampleRows.length * 0.6))) {
      amountMode = 'split';
      debitColumn = c1;
      creditColumn = c2;
      confidence = 0.82;
    } else {
      amountMode = 'single';
      amountColumn = numericCols[0];
      confidence = 0.65;
    }
  } else if (numericCols.length > 0) {
    amountMode = 'single';
    amountColumn = numericCols[0];
    confidence = 0.68;
  }

  // Infer sign convention for single-amount mode
  let signConvention: CsvSignConvention = 'negative-is-expense';
  if (amountMode === 'single' && amountColumn !== null) {
    let posCount = 0;
    let negCount = 0;
    let paymentSignSum = 0;

    for (const r of sampleRows) {
      const parsed = parseSignedCurrency(r[amountColumn] ?? '');
      if (!parsed || parsed.value === 0) continue;
      if (parsed.value > 0) posCount += 1;
      if (parsed.value < 0) negCount += 1;

      const desc = r[descriptionColumn] ?? '';
      if (/\b(payment\s*[-–]?\s*thank\s*you|payment\s+received|autopay)\b/i.test(desc)) {
        paymentSignSum += parsed.value < 0 ? -1 : 1;
      }
    }

    if (paymentSignSum < 0) {
      // Credit card CSV where payments are negative -> purchases are positive!
      signConvention = 'positive-is-expense';
    } else if (paymentSignSum > 0) {
      signConvention = 'negative-is-expense';
    } else if (posCount > 0 && negCount === 0) {
      // All positive amounts -> typical credit card purchase export
      signConvention = 'positive-is-expense';
    } else if (posCount > negCount * 1.6) {
      // Majority positive (e.g. Amex / RBC Visa: charges positive, occasional refund/payment negative)
      signConvention = 'positive-is-expense';
    } else {
      // Majority negative -> typical chequing/Scotiabank/Wealthsimple export
      signConvention = 'negative-is-expense';
    }
  }

  return {
    hasHeader,
    dateColumn,
    descriptionColumn,
    categoryColumn,
    amountMode,
    amountColumn,
    signConvention,
    debitColumn,
    creditColumn,
    typeColumn,
    confidence,
  };
}

/**
 * Applies a confirmed CsvStatementMapping to parse rows into normalized spending items.
 */
export function applyCsvStatementMapping(
  rows: string[][],
  mapping: CsvStatementMapping,
  categories: ExpenseCategory[],
): { rows: ParsedCsvStatementRow[]; warnings: string[] } {
  const warnings: string[] = [];
  const parsed: ParsedCsvStatementRow[] = [];
  const startRow = mapping.hasHeader ? 1 : 0;
  const preferDayFirst = detectPreferDayFirst(rows, mapping.dateColumn, startRow);

  for (let i = startRow; i < rows.length; i += 1) {
    const r = rows[i];
    const dateRaw = (r[mapping.dateColumn] ?? '').trim();
    const date = parseStatementDate(dateRaw, { preferDayFirst });
    if (!date) {
      if (dateRaw) {
        warnings.push(`Row ${i + 1}: skipped unrecognized date "${dateRaw}".`);
      }
      continue;
    }

    const rawDescription = (r[mapping.descriptionColumn] ?? '').trim();
    if (!rawDescription) {
      warnings.push(`Row ${i + 1}: skipped empty description.`);
      continue;
    }

    let amount = 0;
    let isRefundOrCredit = false;

    if (mapping.amountMode === 'split') {
      const debitParsed =
        mapping.debitColumn !== null ? parseSignedCurrency(r[mapping.debitColumn] ?? '') : null;
      const creditParsed =
        mapping.creditColumn !== null ? parseSignedCurrency(r[mapping.creditColumn] ?? '') : null;

      if (debitParsed && Math.abs(debitParsed.value) > 0) {
        amount = Math.abs(debitParsed.value);
        isRefundOrCredit = false;
      } else if (creditParsed && Math.abs(creditParsed.value) > 0) {
        amount = Math.abs(creditParsed.value);
        isRefundOrCredit = true;
      } else {
        continue;
      }
    } else if (mapping.amountColumn !== null) {
      const amtParsed = parseSignedCurrency(r[mapping.amountColumn] ?? '');
      if (!amtParsed || amtParsed.value === 0) continue;

      amount = Math.abs(amtParsed.value);
      const typeCell =
        mapping.typeColumn !== null ? (r[mapping.typeColumn] ?? '').trim().toLowerCase() : '';

      if (amtParsed.marker === 'cr' || /\b(credit|cr|refund|deposit)\b/i.test(typeCell)) {
        isRefundOrCredit = true;
      } else if (amtParsed.marker === 'dr' || /\b(debit|dr|purchase|charge)\b/i.test(typeCell)) {
        isRefundOrCredit = false;
      } else if (mapping.signConvention === 'positive-is-expense') {
        isRefundOrCredit = amtParsed.value < 0;
      } else {
        isRefundOrCredit = amtParsed.value > 0;
      }
    } else {
      continue;
    }

    const nonSpending = isLikelyNonSpendingRow(rawDescription);
    const rowKind: ParsedStatementRowKind = nonSpending
      ? 'non_spending'
      : isRefundOrCredit
        ? 'refund'
        : 'expense';

    const csvCategoryRaw =
      mapping.categoryColumn !== null ? (r[mapping.categoryColumn] ?? '').trim() || undefined : undefined;
    const mappedCategoryId = mapExternalCategoryName(csvCategoryRaw, categories);

    parsed.push({
      rowNumber: i + 1,
      date,
      merchant: prettifyMerchantName(rawDescription),
      rawDescription,
      amount: Math.round(amount * 100) / 100,
      rowKind,
      csvCategoryRaw,
      mappedCategoryId,
    });
  }

  return { rows: parsed, warnings };
}
