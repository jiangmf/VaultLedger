import {
  generateId,
  type Account,
  type AccountCategory,
  type AccountSubType,
} from '../types/vault';
import { evaluateMathExpression } from './mathExpression';

export interface ParsedWideCsv {
  headers: string[];
  dateColumnIndex: number;
  accountColumns: Array<{
    columnIndex: number;
    header: string;
    nonEmptyCount: number;
    sampleValue?: string;
  }>;
  rows: Array<{
    rowNumber: number;
    date: string;
    values: Record<number, number>; // columnIndex -> parsed positive CAD balance
  }>;
  warnings: string[];
}

export interface CsvColumnMapping {
  columnIndex: number;
  header: string;
  action: 'map-existing' | 'create-new' | 'skip';
  existingAccountId?: string;
  newAccountName: string;
  newAccountInstitution: string;
  newAccountCategory: AccountCategory;
  newAccountSubType: AccountSubType;
  newAccountIsActive: boolean;
}

/**
 * RFC-4180 compliant delimiter-aware CSV/TSV parser.
 * Automatically detects comma vs tab delimiter from the header line.
 */
export function parseDelimitedTable(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) return [];

  const firstLineEnd = text.search(/\r?\n/);
  const firstLine = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const delimiter = tabCount > commaCount ? '\t' : ',';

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
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) {
    rows.push(row);
  }

  return rows;
}

/**
 * Normalizes common spreadsheet date formats into strict YYYY-MM-DD:
 * - 2018-07-26 / 2018/7/26
 * - 07/26/2018 / 7/26/2018
 * - Jul 26, 2018 / 26 Jul 2018
 */
export function normalizeDateString(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/M/D
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    return validateAndFormatDate(year, month, day);
  }

  // MM/DD/YYYY or M-D-YYYY
  const usMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (usMatch) {
    const first = Number(usMatch[1]);
    const second = Number(usMatch[2]);
    const year = Number(usMatch[3]);
    // If first > 12, assume DD/MM/YYYY; otherwise MM/DD/YYYY
    const month = first > 12 ? second : first;
    const day = first > 12 ? first : second;
    return validateAndFormatDate(year, month, day);
  }

  // Fallback natural date parsing (e.g., "Jul 26, 2018")
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 1970 && parsed.getFullYear() <= 2100) {
    return validateAndFormatDate(
      parsed.getFullYear(),
      parsed.getMonth() + 1,
      parsed.getDate(),
    );
  }

  return null;
}

function validateAndFormatDate(year: number, month: number, day: number): string | null {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseWideBalanceCsv(
  rawText: string,
  options?: { treatBlankAsZero?: boolean },
): ParsedWideCsv {
  const table = parseDelimitedTable(rawText);
  if (table.length < 2) {
    throw new Error('CSV must include a header row and at least one data row.');
  }

  const headers = table[0].map((h, idx) => h || `Column ${idx + 1}`);
  const warnings: string[] = [];

  // Detect Date column (prefer header named "date", else column 0)
  let dateColumnIndex = headers.findIndex((h) => /^date$/i.test(h.trim()));
  if (dateColumnIndex === -1) {
    dateColumnIndex = headers.findIndex((h) => /date|day|month/i.test(h.trim()));
  }
  if (dateColumnIndex === -1) {
    dateColumnIndex = 0;
  }

  const nonEmptyCounts = new Map<number, number>();
  const sampleValues = new Map<number, string>();
  const rows: ParsedWideCsv['rows'] = [];

  for (let r = 1; r < table.length; r += 1) {
    const rawRow = table[r];
    const rowNumber = r + 1;
    const rawDate = rawRow[dateColumnIndex] ?? '';
    const date = normalizeDateString(rawDate);
    if (!date) {
      warnings.push(`Row ${rowNumber}: skipped because "${rawDate}" is not a valid date.`);
      continue;
    }

    const values: Record<number, number> = {};

    for (let c = 0; c < headers.length; c += 1) {
      if (c === dateColumnIndex) continue;
      const cell = (rawRow[c] ?? '').trim();

      if (cell === '' || cell === '-' || cell === '—' || cell.toLowerCase() === 'n/a') {
        if (options?.treatBlankAsZero) {
          values[c] = 0;
          nonEmptyCounts.set(c, (nonEmptyCounts.get(c) ?? 0) + 1);
        }
        continue;
      }

      const evalRes = evaluateMathExpression(cell);
      if (!evalRes.ok) {
        warnings.push(`Row ${rowNumber} (${date}), "${headers[c]}": ignored invalid value "${cell}".`);
        continue;
      }

      values[c] = Math.abs(evalRes.value);
      nonEmptyCounts.set(c, (nonEmptyCounts.get(c) ?? 0) + 1);
      if (!sampleValues.has(c)) {
        sampleValues.set(c, cell);
      }
    }

    if (Object.keys(values).length === 0) {
      warnings.push(`Row ${rowNumber} (${date}): skipped because no valid account balances were found.`);
      continue;
    }

    rows.push({ rowNumber, date, values });
  }

  const accountColumns = headers
    .map((header, columnIndex) => ({
      columnIndex,
      header,
      nonEmptyCount: nonEmptyCounts.get(columnIndex) ?? 0,
      sampleValue: sampleValues.get(columnIndex),
    }))
    .filter((col) => col.columnIndex !== dateColumnIndex);

  return {
    headers,
    dateColumnIndex,
    accountColumns,
    rows,
    warnings,
  };
}

export function inferAccountClassification(header: string): {
  category: AccountCategory;
  subType: AccountSubType;
} {
  const lower = header.toLowerCase();
  if (lower.includes('tfsa') || lower.includes('tsfa')) {
    return { category: 'investment', subType: 'tfsa' };
  }
  if (lower.includes('fhsa')) {
    return { category: 'investment', subType: 'fhsa' };
  }
  if (lower.includes('rrsp') || lower.includes('rsp')) {
    return { category: 'investment', subType: 'rrsp' };
  }
  if (
    lower.includes('margin') ||
    lower.includes('non-reg') ||
    lower.includes('nonreg') ||
    lower.includes('taxable') ||
    lower.includes('broker') ||
    lower.includes('invest') ||
    lower.includes('ibkr') ||
    lower.includes('questrade') ||
    lower.includes('wealthsimple')
  ) {
    return { category: 'investment', subType: 'margin' };
  }
  if (
    lower.includes('insurance') ||
    lower.includes('cash value') ||
    lower.includes('whole life') ||
    lower.includes('universal life') ||
    lower.includes('cash surrender') ||
    lower.includes('life policy')
  ) {
    return { category: 'other_asset', subType: 'insurance_cash_value' };
  }
  if (
    lower.includes('lent') ||
    lower.includes('loaned') ||
    lower.includes('loan out') ||
    lower.includes('receivable') ||
    lower.includes('iou') ||
    lower.includes('owed to me')
  ) {
    return { category: 'other_asset', subType: 'loan_receivable' };
  }
  if (
    lower.includes('visa') ||
    lower.includes('mastercard') ||
    lower.includes('amex') ||
    lower.includes('credit')
  ) {
    return { category: 'liability', subType: 'credit_card' };
  }
  if (lower.includes('mortgage')) {
    return { category: 'liability', subType: 'mortgage' };
  }
  if (lower.includes('loan') || lower.includes('debt') || lower.includes('loc')) {
    return { category: 'liability', subType: 'loan' };
  }
  if (lower.includes('saving') || lower.includes('hisa') || lower.includes('eq bank')) {
    return { category: 'banking', subType: 'savings' };
  }
  return { category: 'banking', subType: 'checking' };
}

export function buildDefaultColumnMappings(
  parsed: ParsedWideCsv,
  existingAccounts: Account[],
): CsvColumnMapping[] {
  const byNormalizedName = new Map<string, Account>();
  for (const acc of existingAccounts) {
    byNormalizedName.set(acc.name.trim().toLowerCase(), acc);
  }

  return parsed.accountColumns.map((col) => {
    const matched = byNormalizedName.get(col.header.trim().toLowerCase());
    const inferred = inferAccountClassification(col.header);
    const isLikelySummaryColumn = /^(total|net\s*worth|sum|notes?)$/i.test(col.header.trim());

    if (matched) {
      return {
        columnIndex: col.columnIndex,
        header: col.header,
        action: 'map-existing',
        existingAccountId: matched.id,
        newAccountName: col.header,
        newAccountInstitution: '',
        newAccountCategory: matched.category,
        newAccountSubType: matched.subType,
        newAccountIsActive: matched.isActive,
      };
    }

    return {
      columnIndex: col.columnIndex,
      header: col.header,
      action: isLikelySummaryColumn ? 'skip' : 'create-new',
      newAccountName: col.header,
      newAccountInstitution: '',
      newAccountCategory: inferred.category,
      newAccountSubType: inferred.subType,
      newAccountIsActive: true,
    };
  });
}

export function buildImportPayload(
  parsed: ParsedWideCsv,
  mappings: CsvColumnMapping[],
): {
  newAccounts: Account[];
  importedSnapshots: Array<{ date: string; balances: Record<string, number> }>;
} {
  const now = new Date().toISOString();
  const newAccounts: Account[] = [];
  const columnToAccountId = new Map<number, string>();

  for (const mapping of mappings) {
    if (mapping.action === 'skip') continue;
    if (mapping.action === 'map-existing' && mapping.existingAccountId) {
      columnToAccountId.set(mapping.columnIndex, mapping.existingAccountId);
    } else if (mapping.action === 'create-new') {
      const id = generateId('acc');
      newAccounts.push({
        id,
        name: mapping.newAccountName.trim() || mapping.header,
        institution: mapping.newAccountInstitution.trim() || undefined,
        category: mapping.newAccountCategory,
        subType: mapping.newAccountSubType,
        tags: ['imported'],
        isActive: mapping.newAccountIsActive,
        createdAt: now,
        deactivatedAt: mapping.newAccountIsActive ? undefined : now,
      });
      columnToAccountId.set(mapping.columnIndex, id);
    }
  }

  // Deduplicate rows by date (later row in file wins for same date)
  const byDate = new Map<string, Record<string, number>>();
  for (const row of parsed.rows) {
    const existing = byDate.get(row.date) ?? {};
    for (const [colIdxStr, val] of Object.entries(row.values)) {
      const accId = columnToAccountId.get(Number(colIdxStr));
      if (accId) {
        existing[accId] = val;
      }
    }
    if (Object.keys(existing).length > 0) {
      byDate.set(row.date, existing);
    }
  }

  const importedSnapshots = Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, balances]) => ({ date, balances }));

  return { newAccounts, importedSnapshots };
}
