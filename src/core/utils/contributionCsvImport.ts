import type { InvestmentSubType, InvestmentTransactionType } from '../types/vault';
import { normalizeDateString, parseDelimitedTable } from './csvImport';
import { evaluateMathExpression } from './mathExpression';

export type ContributionCsvFormat = 'ledger' | 'wide';

export interface ParsedContributionTransaction {
  rowNumber: number;
  date: string;
  taxYear: number;
  accountType: InvestmentSubType;
  type: InvestmentTransactionType;
  amount: number;
  note?: string;
}

export interface LedgerColumnConfig {
  dateColumnIndex: number;
  accountTypeColumnIndex: number;
  amountColumnIndex: number;
  flowTypeColumnIndex: number | null;
  taxYearColumnIndex: number | null;
  noteColumnIndex: number | null;
}

export interface WideContributionColumnMapping {
  columnIndex: number;
  header: string;
  targetType: InvestmentSubType | 'skip';
}

export interface AnalyzedContributionTable {
  headers: string[];
  dataRows: string[][];
  detectedFormat: ContributionCsvFormat;
  defaultLedgerConfig: LedgerColumnConfig;
  defaultWideDateColumnIndex: number;
  defaultWideMappings: WideContributionColumnMapping[];
}

export interface ContributionImportPreview {
  transactions: ParsedContributionTransaction[];
  warnings: string[];
}

export function parseInvestmentSubTypeLabel(raw: string): InvestmentSubType | null {
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;
  if (lower.includes('tfsa') || lower.includes('tsfa')) return 'tfsa';
  if (lower.includes('fhsa')) return 'fhsa';
  if (lower.includes('rrsp') || lower.includes('rsp')) return 'rrsp';
  if (
    lower.includes('margin') ||
    lower.includes('non-reg') ||
    lower.includes('nonreg') ||
    lower.includes('non reg') ||
    lower.includes('taxable') ||
    lower.includes('unregistered') ||
    lower.includes('broker') ||
    lower.includes('cash invest')
  ) {
    return 'margin';
  }
  return null;
}

export function parseFlowTypeLabel(raw: string): InvestmentTransactionType | null {
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;
  if (
    lower === '+' ||
    lower.includes('contrib') ||
    lower.includes('deposit') ||
    lower === 'in' ||
    lower === 'buy' ||
    lower === 'add'
  ) {
    return 'contribution';
  }
  if (
    lower === '-' ||
    lower.includes('withdraw') ||
    lower.includes('redeem') ||
    lower.includes('payout') ||
    lower === 'out' ||
    lower === 'sell' ||
    lower === 'remove'
  ) {
    return 'withdrawal';
  }
  return null;
}

/**
 * Parses a currency/equation cell, also supporting accounting parentheses like "($1,200.50)" -> -1200.50.
 */
function parseSignedAmount(rawCell: string): { ok: true; value: number } | { ok: false } {
  let s = rawCell.trim();
  if (!s) return { ok: false };

  let accountingNegative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    const inner = s.slice(1, -1).trim();
    // Only treat as accounting negative if parentheses wrap the whole cell cleanly without inner arithmetic ops
    if (inner && !/[()]/.test(inner)) {
      accountingNegative = true;
      s = inner;
    }
  }

  const evalRes = evaluateMathExpression(s);
  if (!evalRes.ok) return { ok: false };
  const val = accountingNegative ? -Math.abs(evalRes.value) : evalRes.value;
  return { ok: true, value: Math.round(val * 100) / 100 };
}

function detectDateColumn(headers: string[]): number {
  let idx = headers.findIndex((h) => /^date$/i.test(h.trim()));
  if (idx === -1) idx = headers.findIndex((h) => /date|day|settled/i.test(h.trim()));
  return idx === -1 ? 0 : idx;
}

export function analyzeContributionCsv(rawText: string): AnalyzedContributionTable {
  const table = parseDelimitedTable(rawText);
  if (table.length < 2) {
    throw new Error('CSV must include a header row and at least one data row.');
  }

  const headers = table[0].map((h, i) => h || `Column ${i + 1}`);
  const dataRows = table.slice(1);
  const dateCol = detectDateColumn(headers);

  // Check if headers look like Wide Matrix (e.g. Date, TFSA, FHSA, RRSP, Margin)
  const defaultWideMappings: WideContributionColumnMapping[] = headers
    .map((header, columnIndex) => ({
      columnIndex,
      header,
      targetType: (parseInvestmentSubTypeLabel(header) ?? 'skip') as InvestmentSubType | 'skip',
    }))
    .filter((m) => m.columnIndex !== dateCol);

  const matchedWideCols = defaultWideMappings.filter((m) => m.targetType !== 'skip').length;

  // Detect ledger columns
  const amountCol = headers.findIndex(
    (h, idx) =>
      idx !== dateCol && /amount|value|cad|dollars?|sum|deposit|contribution/i.test(h.trim()),
  );

  // Check for explicit Account Type column vs Flow Type column
  let accountTypeCol = headers.findIndex(
    (h, idx) =>
      idx !== dateCol &&
      idx !== amountCol &&
      /account\s*type|account|bucket|plan|registered/i.test(h.trim()),
  );

  let flowTypeCol = headers.findIndex(
    (h, idx) =>
      idx !== dateCol &&
      idx !== amountCol &&
      idx !== accountTypeCol &&
      /^(type|flow|action|direction|transaction\s*type|kind)$/i.test(h.trim()),
  );

  // If "Type" was found as flowTypeCol but its sample values look like TFSA/RRSP, swap it to accountTypeCol
  if (accountTypeCol === -1 && flowTypeCol !== -1) {
    const sample = dataRows.slice(0, 10).map((r) => r[flowTypeCol] ?? '');
    const subtypeHits = sample.filter((v) => parseInvestmentSubTypeLabel(v) !== null).length;
    const flowHits = sample.filter((v) => parseFlowTypeLabel(v) !== null).length;
    if (subtypeHits > flowHits) {
      accountTypeCol = flowTypeCol;
      flowTypeCol = -1;
    }
  }

  // Fallback: inspect data values if accountTypeCol still unknown
  if (accountTypeCol === -1) {
    for (let c = 0; c < headers.length; c += 1) {
      if (c === dateCol || c === amountCol || c === flowTypeCol) continue;
      const sample = dataRows.slice(0, 10).map((r) => r[c] ?? '');
      if (sample.some((v) => parseInvestmentSubTypeLabel(v) !== null)) {
        accountTypeCol = c;
        break;
      }
    }
  }

  const taxYearCol = headers.findIndex(
    (h, idx) => idx !== dateCol && /tax\s*year|taxyear|^year$/i.test(h.trim()),
  );

  const noteCol = headers.findIndex(
    (h, idx) =>
      idx !== dateCol &&
      idx !== amountCol &&
      idx !== accountTypeCol &&
      idx !== flowTypeCol &&
      idx !== taxYearCol &&
      /note|memo|desc|comment|detail/i.test(h.trim()),
  );

  // Determine detected format:
  // If there is an explicit Amount column AND an Account Type column -> Ledger.
  // Else if >= 1 header directly names TFSA/FHSA/RRSP/Margin -> Wide.
  const looksLikeLedger = amountCol !== -1 && accountTypeCol !== -1;
  const detectedFormat: ContributionCsvFormat = looksLikeLedger
    ? 'ledger'
    : matchedWideCols >= 1
      ? 'wide'
      : 'ledger';

  const fallbackCol = (exclude: number[]) => {
    const idx = headers.findIndex((_, i) => !exclude.includes(i));
    return idx === -1 ? 0 : idx;
  };

  const resolvedAccountTypeCol =
    accountTypeCol !== -1 ? accountTypeCol : fallbackCol([dateCol, amountCol]);
  const resolvedAmountCol =
    amountCol !== -1 ? amountCol : fallbackCol([dateCol, resolvedAccountTypeCol]);

  return {
    headers,
    dataRows,
    detectedFormat,
    defaultLedgerConfig: {
      dateColumnIndex: dateCol,
      accountTypeColumnIndex: resolvedAccountTypeCol,
      amountColumnIndex: resolvedAmountCol,
      flowTypeColumnIndex: flowTypeCol === -1 ? null : flowTypeCol,
      taxYearColumnIndex: taxYearCol === -1 ? null : taxYearCol,
      noteColumnIndex: noteCol === -1 ? null : noteCol,
    },
    defaultWideDateColumnIndex: dateCol,
    defaultWideMappings,
  };
}

export function buildLedgerContributionPreview(
  table: AnalyzedContributionTable,
  config: LedgerColumnConfig,
): ContributionImportPreview {
  const transactions: ParsedContributionTransaction[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < table.dataRows.length; i += 1) {
    const row = table.dataRows[i];
    const rowNumber = i + 2;

    const rawDate = row[config.dateColumnIndex] ?? '';
    const date = normalizeDateString(rawDate);
    if (!date) {
      warnings.push(`Row ${rowNumber}: skipped because "${rawDate}" is not a valid date.`);
      continue;
    }

    const rawType = row[config.accountTypeColumnIndex] ?? '';
    const accountType = parseInvestmentSubTypeLabel(rawType);
    if (!accountType) {
      warnings.push(
        `Row ${rowNumber} (${date}): skipped unrecognized account type "${rawType}" (expected TFSA, FHSA, RRSP, or Margin).`,
      );
      continue;
    }

    const rawAmount = row[config.amountColumnIndex] ?? '';
    const parsedAmount = parseSignedAmount(rawAmount);
    if (!parsedAmount.ok || Math.abs(parsedAmount.value) < 0.005) {
      warnings.push(`Row ${rowNumber} (${date}): skipped invalid or zero amount "${rawAmount}".`);
      continue;
    }

    let flowType: InvestmentTransactionType;
    if (config.flowTypeColumnIndex !== null) {
      const rawFlow = (row[config.flowTypeColumnIndex] ?? '').trim();
      const parsedFlow = parseFlowTypeLabel(rawFlow);
      if (parsedFlow) {
        flowType = parsedFlow;
      } else if (!rawFlow) {
        flowType = parsedAmount.value < 0 ? 'withdrawal' : 'contribution';
      } else {
        warnings.push(
          `Row ${rowNumber} (${date}): unrecognized flow "${rawFlow}", defaulted from amount sign.`,
        );
        flowType = parsedAmount.value < 0 ? 'withdrawal' : 'contribution';
      }
    } else {
      flowType = parsedAmount.value < 0 ? 'withdrawal' : 'contribution';
    }

    let taxYear = Number(date.slice(0, 4));
    if (config.taxYearColumnIndex !== null) {
      const rawTaxYear = (row[config.taxYearColumnIndex] ?? '').trim();
      if (rawTaxYear) {
        const parsedYear = Number(rawTaxYear);
        if (Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100) {
          taxYear = parsedYear;
        } else {
          warnings.push(
            `Row ${rowNumber} (${date}): ignored invalid tax year "${rawTaxYear}", used ${taxYear}.`,
          );
        }
      }
    }

    const note =
      config.noteColumnIndex !== null ? (row[config.noteColumnIndex] ?? '').trim() || undefined : undefined;

    transactions.push({
      rowNumber,
      date,
      taxYear,
      accountType,
      type: flowType,
      amount: Math.abs(parsedAmount.value),
      note,
    });
  }

  return { transactions, warnings };
}

export function buildWideContributionPreview(
  table: AnalyzedContributionTable,
  dateColumnIndex: number,
  mappings: WideContributionColumnMapping[],
): ContributionImportPreview {
  const transactions: ParsedContributionTransaction[] = [];
  const warnings: string[] = [];

  const activeMappings = mappings.filter((m) => m.targetType !== 'skip' && m.columnIndex !== dateColumnIndex);

  for (let i = 0; i < table.dataRows.length; i += 1) {
    const row = table.dataRows[i];
    const rowNumber = i + 2;

    const rawDate = row[dateColumnIndex] ?? '';
    const date = normalizeDateString(rawDate);
    if (!date) {
      warnings.push(`Row ${rowNumber}: skipped because "${rawDate}" is not a valid date.`);
      continue;
    }

    const taxYear = Number(date.slice(0, 4));

    for (const m of activeMappings) {
      const cell = (row[m.columnIndex] ?? '').trim();
      if (!cell || cell === '-' || cell === '—' || cell.toLowerCase() === 'n/a') continue;

      const parsedAmount = parseSignedAmount(cell);
      if (!parsedAmount.ok) {
        warnings.push(`Row ${rowNumber} (${date}), "${m.header}": ignored invalid value "${cell}".`);
        continue;
      }
      if (Math.abs(parsedAmount.value) < 0.005) continue;

      transactions.push({
        rowNumber,
        date,
        taxYear,
        accountType: m.targetType as InvestmentSubType,
        type: parsedAmount.value < 0 ? 'withdrawal' : 'contribution',
        amount: Math.abs(parsedAmount.value),
      });
    }
  }

  return { transactions, warnings };
}
