import { parseSignedCurrency, type ParsedStatementRowKind } from './csvStatementParser';
import { isLikelyNonSpendingRow } from './merchantNormalization';
import { reconcileDateToPeriod, type StatementPeriodInfo } from './pdfStatementPeriod';
import type { PdfIconLegendEntry } from './aiStatementExtractor';

export interface NativeTextExtractedRow {
  rowIndex: number;
  /** 0-based reading-order line index in extractedText (for pixel-exact icon cropping) */
  lineIndex: number;
  date: string;
  rawDate: string;
  rawDescription: string;
  amount: number;
  rowKind: ParsedStatementRowKind;
  note?: string;
  /** Approximate vertical position fraction [0..1] from top of page for table-band cropping */
  yTopFraction?: number;
}

export interface NativeTextPageExtraction {
  rows: NativeTextExtractedRow[];
  datedLineCount: number;
  /** True when deterministic text parsing cleanly captured the page's transaction rows */
  highConfidence: boolean;
}

const MONTH_TOKEN =
  '(?:jan(?:uary|\\.)?|feb(?:ruary|\\.)?|mar(?:ch|\\.)?|apr(?:il|\\.)?|may\\.?|jun(?:e|\\.)?|jul(?:y|\\.)?|aug(?:ust|\\.)?|sep(?:t(?:ember)?|\\.)?|oct(?:ober|\\.)?|nov(?:ember|\\.)?|dec(?:ember|\\.)?)';

const LEADING_DATE_RE = new RegExp(
  `^(${MONTH_TOKEN}\\s+\\d{1,2}(?:,?\\s+20\\d{2})?|\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}(?:[-/]\\d{2,4})?)\\b`,
  'i',
);

const SECOND_POSTING_DATE_RE = new RegExp(
  `^\\s+(${MONTH_TOKEN}\\s+\\d{1,2}(?:,?\\s+20\\d{2})?|\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}(?:[-/]\\d{2,4})?)\\b`,
  'i',
);

// Matches trailing CAD amount like "45.20", "$1,234.56", "-29.99", "29.99-", "45.20 CR", "($45.20)"
const TRAILING_AMOUNT_RE =
  /(?:\s|^)(\(?-?\$?\d{1,3}(?:,\d{3})*\.\d{2}\)?(?:\s*(?:CR|DR|-))?)\s*$/i;

const IGNORE_ROW_RE =
  /^(?:subtotal\b|total\s+for\b|total\s+new\b|total\s+payments\b|total\s+purchases\b|previous\s+balance\b|opening\s+balance\b|closing\s+balance\b|new\s+balance\b|minimum\s+payment\b|payment\s+due\b|page\s+\d|continued\b|transactions\s+since\b|trans\s+date\b|card\s+number\b)/i;

const FX_LINE_RE =
  /\b(?:USD|EUR|GBP|JPY|MXN|AUD|CHF|HKD|CNY)\s+[\d,]+\.\d{2}|\bexchange\s+rate\b|\bforeign\s+currency\b|@\s*\d+\.\d{2,}/i;

/**
 * Built-in category icon legends for major Canadian statements so Pass 1 VLM can be skipped
 * when deterministic regex already identified the statement period and institution.
 */
export function getKnownInstitutionIconLegend(sourceLabel?: string): PdfIconLegendEntry[] {
  if (!sourceLabel) return [];
  const lower = sourceLabel.toLowerCase();

  if (lower.includes('cibc dividend')) {
    return [
      { iconDescription: 'shopping bag', meaning: 'Groceries (4% cash back)' },
      { iconDescription: 'car', meaning: 'Gas, EV Charging & Transit (2% cash back)' },
      { iconDescription: 'gas pump', meaning: 'Gas & Transit (2% cash back)' },
      {
        iconDescription: 'document with circular arrows',
        meaning: 'Recurring Payments (Subscriptions or Utilities & Telecom)',
      },
      { iconDescription: 'fork and knife', meaning: 'Restaurants & Dining (2% cash back)' },
    ];
  }

  if (lower.includes('cibc')) {
    return [
      { iconDescription: 'shopping bag', meaning: 'Groceries' },
      { iconDescription: 'car', meaning: 'Transit & Gas' },
      { iconDescription: 'document with circular arrows', meaning: 'Recurring Payments' },
      { iconDescription: 'fork and knife', meaning: 'Restaurants' },
    ];
  }

  if (lower.includes('scotia') || lower.includes('momentum')) {
    return [
      { iconDescription: 'shopping cart', meaning: 'Groceries' },
      { iconDescription: 'shopping bag', meaning: 'Groceries' },
      { iconDescription: 'recurring arrows', meaning: 'Recurring Bill Payments' },
      { iconDescription: 'gas pump', meaning: 'Gas & Daily Transit' },
      { iconDescription: 'fork and knife', meaning: 'Restaurants & Dining' },
    ];
  }

  return [];
}

function parseTrailingMoneyToken(rawToken: string): { amount: number; isCredit: boolean } | null {
  let token = rawToken.trim();
  if (!token) return null;

  // Handle trailing minus sign like "29.99-" (common on Canadian credit card statements for refunds/payments)
  let trailingMinus = false;
  if (token.endsWith('-') && !token.startsWith('-')) {
    trailingMinus = true;
    token = token.slice(0, -1).trim();
  }

  const parsed = parseSignedCurrency(token);
  if (!parsed || parsed.value === 0) return null;

  const isCredit = parsed.marker === 'cr' || parsed.value < 0 || trailingMinus;
  return {
    amount: Math.round(Math.abs(parsed.value) * 100) / 100,
    isCredit,
  };
}

/**
 * Deterministically parses transaction rows from a native-text PDF page's reading-order lines.
 * Handles Canadian statement patterns such as:
 * - Two date columns: "Nov. 12  Nov. 13  SAMPLE NO FRILLS #100  TORONTO  ON  45.20"
 * - Single date column: "Dec 14  TIM HORTONS #4421  $5.25"
 * - Wrapped 2nd-line descriptions ("COSTCO WHOLESALE W100\nON  115.00")
 * - Foreign-currency detail sublines ("USD 45.00 @ 1.38") attached as `note`
 * - Refund/credit markers ("-29.99", "29.99-", "29.99 CR", "($29.99)")
 * - Split running-balance lines (ignores trailing balance column when 2 amounts exist at line end)
 */
export function extractNativePdfTextRows(
  pageText: string,
  period: StatementPeriodInfo,
): NativeTextPageExtraction {
  const lines = pageText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { rows: [], datedLineCount: 0, highConfidence: false };
  }

  const rows: NativeTextExtractedRow[] = [];
  let datedLineCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const startLineIndex = i;
    const line = lines[i];
    if (IGNORE_ROW_RE.test(line)) continue;

    const dateMatch = line.match(LEADING_DATE_RE);
    if (!dateMatch) continue;

    // Skip lines that look like statement period headers ("Nov. 12, 2025 to Dec. 11, 2025")
    const afterFirstDate = line.slice(dateMatch[0].length);
    if (/^\s*(?:to|-|–|—|au)\s+/i.test(afterFirstDate)) continue;

    datedLineCount += 1;

    const rawDate = dateMatch[1].trim();
    const reconciledDate = reconcileDateToPeriod(rawDate, period);
    if (!reconciledDate) continue;

    // Strip optional second posting date column (e.g. "Nov. 12  Nov. 13  DESCRIPTION ...")
    let remainder = afterFirstDate;
    const secondDateMatch = remainder.match(SECOND_POSTING_DATE_RE);
    if (secondDateMatch) {
      remainder = remainder.slice(secondDateMatch[0].length);
    }
    remainder = remainder.trim();

    // Check if amount is on this line or wrapped onto the immediately following continuation line
    let amountInfo: { amount: number; isCredit: boolean } | null = null;
    let descParts: string[] = [];
    let noteParts: string[] = [];

    const extractAmountFromLine = (text: string): { desc: string; money: { amount: number; isCredit: boolean } } | null => {
      const m = text.match(TRAILING_AMOUNT_RE);
      if (!m || m.index === undefined) return null;
      const firstMoney = parseTrailingMoneyToken(m[1]);
      if (!firstMoney) return null;

      let beforeFirst = text.slice(0, m.index).trim();
      // If there's a SECOND amount right before it (e.g. "Transaction Amount  Running Balance" on chequing statements),
      // the first-from-left (inner) amount is the transaction amount and the rightmost is the running balance!
      const prevMoneyMatch = beforeFirst.match(TRAILING_AMOUNT_RE);
      if (prevMoneyMatch && prevMoneyMatch.index !== undefined) {
        const innerMoney = parseTrailingMoneyToken(prevMoneyMatch[1]);
        if (innerMoney && beforeFirst.slice(0, prevMoneyMatch.index).trim().length >= 3) {
          return {
            desc: beforeFirst.slice(0, prevMoneyMatch.index).trim(),
            money: innerMoney,
          };
        }
      }

      return { desc: beforeFirst, money: firstMoney };
    };

    const primaryExtract = extractAmountFromLine(remainder);
    if (primaryExtract) {
      if (primaryExtract.desc) descParts.push(primaryExtract.desc);
      amountInfo = primaryExtract.money;
    } else if (remainder) {
      descParts.push(remainder);
    }

    // Consume up to 2 continuation lines (wrapped city/province like "ON", wrapped amount, or FX line)
    let consumed = 0;
    while (consumed < 2 && i + 1 < lines.length) {
      const nextLine = lines[i + 1];
      if (IGNORE_ROW_RE.test(nextLine) || LEADING_DATE_RE.test(nextLine)) break;

      if (FX_LINE_RE.test(nextLine)) {
        noteParts.push(nextLine);
        i += 1;
        consumed += 1;
        continue;
      }

      if (!amountInfo) {
        const nextExtract = extractAmountFromLine(nextLine);
        if (nextExtract) {
          if (nextExtract.desc) descParts.push(nextExtract.desc);
          amountInfo = nextExtract.money;
          i += 1;
          consumed += 1;
          continue;
        }
      }

      // Short wrapped description tail (like "ON" or "TORONTO ON" after "COSTCO WHOLESALE W100")
      if (nextLine.length <= 42 && !TRAILING_AMOUNT_RE.test(nextLine)) {
        descParts.push(nextLine);
        i += 1;
        consumed += 1;
        continue;
      }

      break;
    }

    if (!amountInfo || amountInfo.amount <= 0) continue;

    // Clean stray single-char icon glyphs that pdfjs sometimes extracts as PUA Unicode chars
    const rawDescription = descParts
      .join(' ')
      .replace(/[\uE000-\uF8FF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (rawDescription.length < 2) continue;

    const rowKind: ParsedStatementRowKind = isLikelyNonSpendingRow(rawDescription)
      ? 'non_spending'
      : amountInfo.isCredit
        ? 'refund'
        : 'expense';

    rows.push({
      rowIndex: rows.length,
      lineIndex: startLineIndex,
      date: reconciledDate,
      rawDate,
      rawDescription,
      amount: amountInfo.amount,
      rowKind,
      note: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
    });
  }

  // Require >= 2 parsed rows AND >= 75% capture of all dated lines on the page so non-standard layouts
  // safely fall back to full-page VLM extraction instead of dropping rows.
  const highConfidence =
    rows.length >= 2 && datedLineCount > 0 && rows.length / datedLineCount >= 0.75;

  return {
    rows,
    datedLineCount,
    highConfidence,
  };
}
