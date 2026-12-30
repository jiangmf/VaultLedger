import { parseStatementDate } from './csvStatementParser';

export interface StatementPeriodInfo {
  periodStart?: string; // YYYY-MM-DD
  periodEnd?: string; // YYYY-MM-DD
  statementYear?: number;
  matchedText?: string;
}

const MONTH_TOKEN =
  '(?:jan(?:uary|\\.)?|feb(?:ruary|\\.)?|mar(?:ch|\\.)?|apr(?:il|\\.)?|may\\.?|jun(?:e|\\.)?|jul(?:y|\\.)?|aug(?:ust|\\.)?|sep(?:t(?:ember)?|\\.)?|oct(?:ober|\\.)?|nov(?:ember|\\.)?|dec(?:ember|\\.)?)';

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function toIsoUtc(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isoToMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

function shiftIsoDays(iso: string, deltaDays: number): string {
  const dt = new Date(isoToMs(iso) + deltaDays * 24 * 60 * 60 * 1000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function parseMonthWord(word: string): number | null {
  const key = word.toLowerCase().replace(/\./g, '').slice(0, 3);
  return MONTH_MAP[key] ?? null;
}

/**
 * Deterministically extracts the statement billing period (periodStart, periodEnd, statementYear)
 * from PDF extracted text across all pages, prioritizing Page 1 (Summary page).
 *
 * Handles Canadian bank patterns:
 * - "November 12, 2025 to December 11, 2025"
 * - "November 12 to December 11, 2025" (year only on end date — common on CIBC & TD!)
 * - "Dec. 12, 2025 - Jan. 11, 2026" (year-crossing statement!)
 * - "2025-11-12 to 2025-12-11"
 * - "Statement Date: December 11, 2025" / "Prepared on Dec 11, 2025"
 */
export function extractStatementPeriodFromPages(pagesText: string[]): StatementPeriodInfo {
  const orderedTexts = pagesText.filter((t) => Boolean(t && t.trim()));
  if (orderedTexts.length === 0) return {};

  // Pattern 1: Full Month Day, Year (to|-|–) Month Day, Year
  const fullRangeRe = new RegExp(
    `(${MONTH_TOKEN})\\s+(\\d{1,2}),?\\s+(20\\d{2})\\s*(?:to|-|–|—|through|au)\\s*(${MONTH_TOKEN})\\s+(\\d{1,2}),?\\s+(20\\d{2})`,
    'i',
  );

  // Pattern 2: Month Day (to|-|–) Month Day, Year  (e.g., "November 12 to December 11, 2025" or "December 12 to January 11, 2026")
  const shortStartRangeRe = new RegExp(
    `(${MONTH_TOKEN})\\s+(\\d{1,2})\\s*(?:to|-|–|—|through|au)\\s*(${MONTH_TOKEN})\\s+(\\d{1,2}),?\\s+(20\\d{2})`,
    'i',
  );

  // Pattern 3: ISO or numeric range (e.g., "2025-11-12 to 2025-12-11")
  const isoRangeRe =
    /(20\d{2}[-/]\d{1,2}[-/]\d{1,2})\s*(?:to|-|–|—|au)\s*(20\d{2}[-/]\d{1,2}[-/]\d{1,2})/i;

  // Pattern 4: Statement Date / Prepared on / Closing Date with explicit year
  const singleDateKeywordRe = new RegExp(
    `(?:statement\\s+date|prepared\\s+on|closing\\s+date|statement\\s+ending|billing\\s+date|date\\s+du\\s+relev[eé])[:\\s]+(?:(${MONTH_TOKEN})\\s+(\\d{1,2}),?\\s+(20\\d{2})|(20\\d{2}[-/]\\d{1,2}[-/]\\d{1,2}))`,
    'i',
  );

  // Pattern 5: Standalone "Month Day, Year" near top of Page 1 (e.g., CIBC header "December 11, 2025")
  const anyFullDateRe = new RegExp(`(${MONTH_TOKEN})\\s+(\\d{1,2}),\\s*(20\\d{2})`, 'i');

  for (const text of orderedTexts) {
    const m1 = text.match(fullRangeRe);
    if (m1) {
      const sm = parseMonthWord(m1[1]);
      const sd = Number(m1[2]);
      const sy = Number(m1[3]);
      const em = parseMonthWord(m1[4]);
      const ed = Number(m1[5]);
      const ey = Number(m1[6]);
      if (sm && em) {
        const periodStart = toIsoUtc(sy, sm, sd);
        const periodEnd = toIsoUtc(ey, em, ed);
        if (periodStart && periodEnd) {
          return { periodStart, periodEnd, statementYear: ey, matchedText: m1[0] };
        }
      }
    }

    const m2 = text.match(shortStartRangeRe);
    if (m2) {
      const sm = parseMonthWord(m2[1]);
      const sd = Number(m2[2]);
      const em = parseMonthWord(m2[3]);
      const ed = Number(m2[4]);
      const ey = Number(m2[5]);
      if (sm && em) {
        // If start month > end month (e.g., Dec 12 to Jan 11, 2026), start year is endYear - 1!
        const sy = sm > em ? ey - 1 : ey;
        const periodStart = toIsoUtc(sy, sm, sd);
        const periodEnd = toIsoUtc(ey, em, ed);
        if (periodStart && periodEnd) {
          return { periodStart, periodEnd, statementYear: ey, matchedText: m2[0] };
        }
      }
    }

    const m3 = text.match(isoRangeRe);
    if (m3) {
      const periodStart = parseStatementDate(m3[1]);
      const periodEnd = parseStatementDate(m3[2]);
      if (periodStart && periodEnd) {
        return {
          periodStart,
          periodEnd,
          statementYear: Number(periodEnd.slice(0, 4)),
          matchedText: m3[0],
        };
      }
    }
  }

  // Fallback to explicit Statement Date keyword on Page 1..N (derive ~33-day billing window ending on statementDate)
  for (const text of orderedTexts) {
    const m4 = text.match(singleDateKeywordRe);
    if (m4) {
      let endIso: string | null = null;
      if (m4[4]) {
        endIso = parseStatementDate(m4[4]);
      } else if (m4[1] && m4[2] && m4[3]) {
        const em = parseMonthWord(m4[1]);
        if (em) endIso = toIsoUtc(Number(m4[3]), em, Number(m4[2]));
      }
      if (endIso) {
        return {
          periodStart: shiftIsoDays(endIso, -33),
          periodEnd: endIso,
          statementYear: Number(endIso.slice(0, 4)),
          matchedText: m4[0],
        };
      }
    }
  }

  // Final fallback: first explicit "Month Day, Year" in the header area of Page 1
  const page1Top = orderedTexts[0].slice(0, 1200);
  const m5 = page1Top.match(anyFullDateRe);
  if (m5) {
    const em = parseMonthWord(m5[1]);
    const ed = Number(m5[2]);
    const ey = Number(m5[3]);
    if (em) {
      const endIso = toIsoUtc(ey, em, ed);
      if (endIso) {
        return {
          periodStart: shiftIsoDays(endIso, -33),
          periodEnd: endIso,
          statementYear: ey,
          matchedText: m5[0],
        };
      }
    }
  }

  return {};
}

function extractMonthDay(rawDate: string): { month: number; day: number; explicitYear?: number } | null {
  const s = rawDate.trim();
  if (!s) return null;

  // ISO YYYY-MM-DD
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return {
      explicitYear: Number(iso[1]),
      month: Number(iso[2]),
      day: Number(iso[3]),
    };
  }

  // "Nov. 12" or "Nov 12, 2025"
  const wordMd = s.match(new RegExp(`^(${MONTH_TOKEN})\\s+(\\d{1,2})(?:,?\\s+(20\\d{2}))?$`, 'i'));
  if (wordMd) {
    const m = parseMonthWord(wordMd[1]);
    if (m) {
      return {
        month: m,
        day: Number(wordMd[2]),
        explicitYear: wordMd[3] ? Number(wordMd[3]) : undefined,
      };
    }
  }

  // "12 Nov" or "12 Nov 2025"
  const wordDm = s.match(new RegExp(`^(\\d{1,2})[-\\s](${MONTH_TOKEN})(?:[-\\s]+(20\\d{2}))?$`, 'i'));
  if (wordDm) {
    const m = parseMonthWord(wordDm[2]);
    if (m) {
      return {
        month: m,
        day: Number(wordDm[1]),
        explicitYear: wordDm[3] ? Number(wordDm[3]) : undefined,
      };
    }
  }

  const parsed = parseStatementDate(s);
  if (parsed) {
    return {
      explicitYear: Number(parsed.slice(0, 4)),
      month: Number(parsed.slice(5, 7)),
      day: Number(parsed.slice(8, 10)),
    };
  }

  return null;
}

/**
 * Deterministically reconciles an extracted transaction date against the PDF's statement period.
 * Overrides hallucinated years from the VLM (e.g., VLM defaulting to current calendar year)
 * and resolves Dec → Jan year-boundary statements accurately.
 */
export function reconcileDateToPeriod(
  rawOrParsedDate: string,
  period: StatementPeriodInfo,
): string | null {
  const md = extractMonthDay(rawOrParsedDate);
  if (!md) return null;

  if (period.periodStart && period.periodEnd) {
    const startYear = Number(period.periodStart.slice(0, 4));
    const endYear = Number(period.periodEnd.slice(0, 4));
    const startMs = isoToMs(period.periodStart);
    const endMs = isoToMs(period.periodEnd);
    const graceMs = 10 * 24 * 60 * 60 * 1000; // 10-day grace for late-posting items

    const candidateYears = Array.from(new Set([startYear, endYear, startYear - 1, endYear + 1]));

    // 1. Prefer a year that places the date squarely inside [periodStart - grace, periodEnd + grace]
    let bestInside: { iso: string; dist: number } | null = null;
    for (const yr of candidateYears) {
      const iso = toIsoUtc(yr, md.month, md.day);
      if (!iso) continue;
      const ms = isoToMs(iso);
      if (ms >= startMs - graceMs && ms <= endMs + graceMs) {
        const dist = ms < startMs ? startMs - ms : ms > endMs ? ms - endMs : 0;
        if (!bestInside || dist < bestInside.dist) {
          bestInside = { iso, dist };
        }
      }
    }
    if (bestInside) return bestInside.iso;

    // 2. Otherwise pick the candidate year closest to the statement window midpoint
    const midMs = (startMs + endMs) / 2;
    let closest: { iso: string; dist: number } | null = null;
    for (const yr of candidateYears) {
      const iso = toIsoUtc(yr, md.month, md.day);
      if (!iso) continue;
      const dist = Math.abs(isoToMs(iso) - midMs);
      if (!closest || dist < closest.dist) {
        closest = { iso, dist };
      }
    }
    if (closest) return closest.iso;
  }

  if (period.statementYear) {
    return toIsoUtc(period.statementYear, md.month, md.day);
  }

  const fallbackYear = md.explicitYear ?? new Date().getFullYear();
  return toIsoUtc(fallbackYear, md.month, md.day);
}

/**
 * Extracts likely transaction anchor lines from pdfjs-dist text so the VLM can
 * verify exact row counts, descriptions, and dollar amounts instead of pure OCR.
 */
export function extractStructuredTextAnchors(pageText: string): string {
  const lines = pageText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return '';

  const startsWithDateRe = new RegExp(
    `^(?:${MONTH_TOKEN}\\s+\\d{1,2}|\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}(?:[-/]\\d{2,4})?)\\b`,
    'i',
  );
  const hasMoneyRe = /(?:\$|CAD|USD|\b)\d{1,3}(?:,\d{3})*\.\d{2}(?:\s*(?:CR|DR|-))?\b/i;

  const anchors: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (startsWithDateRe.test(line)) {
      let combined = line;
      // Attach immediate continuation line if it doesn't start a new dated row and isn't a subtotal
      const next = lines[i + 1];
      if (
        next &&
        !startsWithDateRe.test(next) &&
        !/^(subtotal|total|page\s+\d|continued|transactions)/i.test(next) &&
        next.length <= 60 &&
        (!hasMoneyRe.test(combined) || !hasMoneyRe.test(next))
      ) {
        combined = `${combined} ${next}`;
        i += 1;
      }
      anchors.push(combined);
    }
  }

  if (anchors.length === 0) return '';
  return anchors.map((a, idx) => `${idx + 1}. ${a}`).join('\n');
}
