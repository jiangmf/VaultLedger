export interface PdfMetadataHints {
  detectedSourceLabel?: string;
  statementYear?: number;
}

export interface PdfPageTriageResult {
  shouldExtractWithAi: boolean;
  reason:
    | 'image-only-page'
    | 'has-transaction-cues'
    | 'has-currency-amounts'
    | 'boilerplate-page'
    | 'no-amounts-page';
  currencyCount: number;
  metadataHints: PdfMetadataHints;
}

const KNOWN_CANADIAN_SOURCES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bamex\s+cobalt\b|\bamerican\s+express.*cobalt\b/i, label: 'Amex Cobalt' },
  { pattern: /\bamerican\s+express.*platinum\b/i, label: 'Amex Platinum' },
  { pattern: /\bamerican\s+express.*aeroplan\b/i, label: 'Amex Aeroplan' },
  { pattern: /\bamerican\s+express\b/i, label: 'American Express' },
  { pattern: /\btd\s+cash\s*back\s+visa/i, label: 'TD Cash Back Visa' },
  { pattern: /\btd\s+aeroplan\s+visa/i, label: 'TD Aeroplan Visa' },
  { pattern: /\btd\s+first\s+class\s+travel/i, label: 'TD First Class Travel Visa' },
  { pattern: /\btd\s+canada\s+trust\b/i, label: 'TD Bank' },
  { pattern: /\brbc\s+avion\b/i, label: 'RBC Avion' },
  { pattern: /\brbc\s+ion\+?\b/i, label: 'RBC ION+' },
  { pattern: /\brbc\s+cash\s*back\b/i, label: 'RBC Cash Back' },
  { pattern: /\broyal\s+bank\s+of\s+canada\b/i, label: 'RBC' },
  { pattern: /\bscotia\s+momentum\b/i, label: 'Scotia Momentum Visa' },
  { pattern: /\bscotia\s+passport\b/i, label: 'Scotia Passport Visa' },
  { pattern: /\bscotiabank\b.*\bscene\+?\b/i, label: 'Scotiabank Scene+' },
  { pattern: /\bscotiabank\b/i, label: 'Scotiabank' },
  { pattern: /\bbmo\s+cash\s*back\b/i, label: 'BMO CashBack' },
  { pattern: /\bbmo\s+eclipse\b/i, label: 'BMO Eclipse' },
  { pattern: /\bbank\s+of\s+montreal\b|\bbmo\b/i, label: 'BMO' },
  { pattern: /\bcibc\s+costco\b/i, label: 'CIBC Costco Mastercard' },
  { pattern: /\bcibc\s+dividend\b/i, label: 'CIBC Dividend Visa' },
  { pattern: /\bcibc\s+aventura\b/i, label: 'CIBC Aventura' },
  { pattern: /\bcibc\b/i, label: 'CIBC' },
  { pattern: /\brogers\s+(?:red\s+)?world\s+elite\b/i, label: 'Rogers World Elite' },
  { pattern: /\brogers\s+bank\b/i, label: 'Rogers Bank' },
  { pattern: /\bwealthsimple\s+cash\b/i, label: 'Wealthsimple Cash' },
  { pattern: /\bwealthsimple\b/i, label: 'Wealthsimple' },
  { pattern: /\btangerine\b/i, label: 'Tangerine' },
  { pattern: /\bsimplii\s+financial\b/i, label: 'Simplii Financial' },
  { pattern: /\beq\s+bank\b/i, label: 'EQ Bank' },
  { pattern: /\bneo\s+financial\b|\bneo\s+mastercard\b/i, label: 'Neo Financial' },
  { pattern: /\bpc\s+(?:financial|money)\b/i, label: 'PC Financial' },
  { pattern: /\btriangle\s+(?:world\s+elite\s+)?mastercard\b/i, label: 'Triangle Mastercard' },
];

// Matches any currency-like decimal amount NOT followed by "%" (handles $, trailing -, CR/DR, parentheses, etc.)
const NON_PERCENT_DECIMAL_RE = /\b\d{1,3}(?:,\d{3})*\.\d{2}(?!\s*%)/g;

const TRANSACTION_SECTION_CUE_RE =
  /\b(transaction\s+date|posting\s+date|posted\s+date|activity\s+details|account\s+activity|new\s+transactions|transactions\s+continued|purchases\s+and\s+adjustments|card\s+activity|withdrawals\s+and\s+deposits|date\s+description|description\s+amount)\b/i;

const BOILERPLATE_HEADING_RE =
  /\b(important\s+information\s+about\s+your\s+account|terms\s+and\s+conditions|cardmember\s+agreement|how\s+we\s+calculate\s+interest|calculating\s+interest|interest\s+rate\s+summary|annual\s+interest\s+rates?\s+table|privacy\s+notice|your\s+rights\s+and\s+responsibilities|ways\s+to\s+pay|payment\s+options|dispute\s+resolution|insurance\s+certificate|glossary\s+of\s+terms|contact\s+us\s+information|protect\s+yourself\s+against\s+fraud)\b/i;

const SUMMARY_LINE_RE =
  /\b(previous\s+balance|opening\s+balance|new\s+balance|closing\s+balance|minimum\s+payment|credit\s+limit|available\s+credit|payment\s+due\s+date|total\s+purchases|total\s+payments|total\s+credits|annual\s+interest\s+rate|daily\s+interest\s+rate|points\s+earned|cash\s*back\s+earned)\b/i;

/**
 * Extracts card/bank name and 4-digit statement year from a page's text layer.
 */
export function extractPdfMetadataHints(extractedText: string): PdfMetadataHints {
  if (!extractedText.trim()) return {};

  let detectedSourceLabel: string | undefined;
  for (const entry of KNOWN_CANADIAN_SOURCES) {
    if (entry.pattern.test(extractedText)) {
      detectedSourceLabel = entry.label;
      break;
    }
  }

  let statementYear: number | undefined;
  const statementDateMatch = extractedText.match(
    /(?:statement\s+date|billing\s+period|statement\s+period|closing\s+date|payment\s+due)[^\n]{0,60}\b(20\d{2})\b/i,
  );
  if (statementDateMatch) {
    const yr = Number(statementDateMatch[1]);
    if (yr >= 2000 && yr <= 2100) statementYear = yr;
  } else {
    const explicitDateYear = extractedText.match(
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+\d{1,2},?\s+(20\d{2})\b|\b(20\d{2})[-/]\d{2}[-/]\d{2}\b/i,
    );
    const yrStr = explicitDateYear?.[1] ?? explicitDateYear?.[2];
    if (yrStr) {
      const yr = Number(yrStr);
      if (yr >= 2000 && yr <= 2100) statementYear = yr;
    }
  }

  return { detectedSourceLabel, statementYear };
}

/**
 * Conservative opt-out PDF page triage:
 * - KEEPS pages by default so real transactions are never dropped due to unusual date/amount formats.
 * - ONLY skips pages that clearly have zero non-summary currency amounts (e.g., legal fine print,
 *   terms & conditions, interest-rate disclosures, privacy notices, blank/promo pages) and no
 *   transaction section header.
 */
export function triagePdfPageText(
  _pageNumber: number,
  extractedText: string,
): PdfPageTriageResult {
  const trimmed = extractedText.trim();
  const metadataHints = extractPdfMetadataHints(trimmed);

  // Scanned / image-only PDFs have no selectable text layer — always send to VLM
  if (trimmed.length < 40) {
    return {
      shouldExtractWithAi: true,
      reason: 'image-only-page',
      currencyCount: 0,
      metadataHints,
    };
  }

  // If the page explicitly contains a transaction table heading, always keep it
  if (TRANSACTION_SECTION_CUE_RE.test(trimmed)) {
    const allMatches = trimmed.match(NON_PERCENT_DECIMAL_RE) ?? [];
    return {
      shouldExtractWithAi: true,
      reason: 'has-transaction-cues',
      currencyCount: allMatches.length,
      metadataHints,
    };
  }

  // Count non-percentage decimal currency amounts outside summary/header lines
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let nonSummaryCurrencyCount = 0;
  for (const line of lines) {
    if (SUMMARY_LINE_RE.test(line)) continue;
    const matches = line.match(NON_PERCENT_DECIMAL_RE);
    if (matches) nonSummaryCurrencyCount += matches.length;
  }

  // No non-summary decimal currency amounts anywhere on the page -> safe to skip
  if (nonSummaryCurrencyCount === 0) {
    const isBoilerplate = BOILERPLATE_HEADING_RE.test(trimmed);
    return {
      shouldExtractWithAi: false,
      reason: isBoilerplate ? 'boilerplate-page' : 'no-amounts-page',
      currencyCount: 0,
      metadataHints,
    };
  }

  // Boilerplate legal/interest-rate page that mentions at most 1 example dollar figure (e.g. "$10.00 fee")
  if (BOILERPLATE_HEADING_RE.test(trimmed) && nonSummaryCurrencyCount <= 1) {
    return {
      shouldExtractWithAi: false,
      reason: 'boilerplate-page',
      currencyCount: nonSummaryCurrencyCount,
      metadataHints,
    };
  }

  return {
    shouldExtractWithAi: true,
    reason: 'has-currency-amounts',
    currencyCount: nonSummaryCurrencyCount,
    metadataHints,
  };
}
