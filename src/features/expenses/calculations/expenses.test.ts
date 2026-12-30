import { describe, expect, it } from 'vitest';
import { useVaultStore } from '../../../core/store/useVaultStore';
import {
  createEmptyVaultDocument,
  DEFAULT_EXPENSE_CATEGORIES,
  getExpenseModuleData,
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseTransaction,
  type MerchantCategoryRule,
} from '../../../core/types/vault';
import {
  attachIconsToNativeRowsWithAi,
  classifyMerchantsBatchWithAi,
  extractPdfPageWithAi,
  extractPdfStripRowsWithAi,
  identifyIconContactSheetWithAi,
  parseJsonLenient,
  type LocalAiChatFn,
} from '../ingestion/aiStatementExtractor';
import {
  clusterDetectedIconPatches,
  computeIconTemplateSimilarity,
  extractIconGlyphTemplateFromRgba,
} from '../ingestion/pdfIconExtractor';
import {
  extractStatementPeriodFromPages,
  extractStructuredTextAnchors,
  reconcileDateToPeriod,
} from '../ingestion/pdfStatementPeriod';
import {
  extractNativePdfTextRows,
  getKnownInstitutionIconLegend,
} from '../ingestion/pdfTextTableExtractor';
import {
  extractPdfMetadataHints,
  triagePdfPageText,
} from '../ingestion/pdfPageTriage';
import {
  applyCsvStatementMapping,
  inferCsvMappingHeuristic,
  parseSignedCurrency,
  parseStatementDate,
  parseStatementTable,
} from '../ingestion/csvStatementParser';
import {
  classifyByKeywords,
  flagMultisetDuplicates,
  isLikelyNonSpendingRow,
  matchMerchantRule,
  normalizeMerchantName,
} from '../ingestion/merchantNormalization';
import {
  mergeOverlappingStripRows,
  processCsvStatementText,
} from '../ingestion/statementPipeline';
import {
  computeCategoryBreakdown,
  computeMonthlySpendingTrend,
  computeSpendingKpis,
  computeTopMerchants,
  computeYearOverYearComparison,
  filterTransactionsByWindow,
  resolvePeriodWindows,
} from './analytics';
import { generateExpenseInsights } from './insights';
import { detectRecurringCharges } from './recurring';

const CATEGORIES = DEFAULT_EXPENSE_CATEGORIES;

describe('Expense Tracker — Merchant Normalization, Rules & Dedup', () => {
  it('normalizes noisy bank descriptors by stripping processors, store numbers, and cities', () => {
    expect(normalizeMerchantName('SQ *KINKA IZAKAYA TORONTO ON')).toBe('kinka izakaya');
    expect(normalizeMerchantName('LOBLAWS #1024 TORONTO ON')).toBe('loblaws');
    expect(normalizeMerchantName('TST*PAI NORTHERN THAI #042')).toBe('pai northern thai');
    expect(normalizeMerchantName('AMZN MKTP CA*8X21K9')).toBe('8x21k9');
  });

  it('applies exact rules before contains rules and picks longest contains match', () => {
    const rules: MerchantCategoryRule[] = [
      {
        id: 'r1',
        pattern: 'amazon',
        displayPattern: 'Amazon',
        matchType: 'contains',
        categoryId: 'cat_shopping',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      {
        id: 'r2',
        pattern: 'amazon prime',
        displayPattern: 'Amazon Prime',
        matchType: 'contains',
        categoryId: 'cat_subscriptions',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      {
        id: 'r3',
        pattern: 'tim hortons',
        displayPattern: 'Tim Hortons',
        matchType: 'exact',
        categoryId: 'cat_dining',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ];

    expect(matchMerchantRule('AMAZON PRIME MEMBERSHIP', 'Amazon Prime', rules)?.id).toBe('r2');
    expect(matchMerchantRule('TIM HORTONS #1234 TORONTO ON', 'Tim Hortons', rules)?.id).toBe('r3');
  });

  it('detects non-spending payments/transfers and classifies Canadian keywords', () => {
    expect(isLikelyNonSpendingRow('PAYMENT - THANK YOU')).toBe(true);
    expect(isLikelyNonSpendingRow('PRE-AUTHORIZED PAYMENT CREDIT CARD')).toBe(true);
    expect(isLikelyNonSpendingRow('LOBLAWS #1024 TORONTO ON')).toBe(false);

    expect(classifyByKeywords('NO FRILLS #3812', CATEGORIES).categoryId).toBe('cat_groceries');
    expect(classifyByKeywords('PRESTO AUTOLOAD TORONTO ON', CATEGORIES).categoryId).toBe('cat_transit');
  });

  it('performs multiset deduplication (flags 1st identical coffee, keeps 2nd)', () => {
    const existing: ExpenseTransaction[] = [
      {
        id: 'e1',
        date: '2026-12-05',
        merchant: 'Tim Hortons',
        rawDescription: 'TIM HORTONS #1234',
        amount: 4.75,
        type: 'expense',
        categoryId: 'cat_dining',
        sourceLabel: 'Amex Cobalt',
        classificationSource: 'rule',
        createdAt: '2026-12-06',
      },
    ];

    const flags = flagMultisetDuplicates(
      [
        {
          date: '2026-12-05',
          merchant: 'Tim Hortons',
          rawDescription: 'TIM HORTONS #1234',
          amount: 4.75,
          type: 'expense',
          sourceLabel: 'Amex Cobalt',
        },
        {
          date: '2026-12-05',
          merchant: 'Tim Hortons',
          rawDescription: 'TIM HORTONS #1234',
          amount: 4.75,
          type: 'expense',
          sourceLabel: 'Amex Cobalt',
        },
      ],
      existing,
    );

    expect(flags).toEqual([true, false]);
  });
});

describe('Expense Tracker — Heterogeneous CSV Statement Parsing', () => {
  it('parses flexible dates and currency values including accounting parentheses & CR/DR', () => {
    expect(parseStatementDate('2026-12-15')).toBe('2026-12-15');
    expect(parseStatementDate('15/12/2026')).toBe('2026-12-15');
    expect(parseStatementDate('Dec 15, 2026')).toBe('2026-12-15');
    expect(parseStatementDate('02/14', { fallbackYear: 2023 })).toBe('2023-02-14');
    expect(parseStatementDate('02-14', { fallbackYear: 2023 })).toBe('2023-02-14');
    expect(parseStatementDate('14 Feb', { fallbackYear: 2023 })).toBe('2023-02-14');
    expect(parseStatementDate('FEB14', { fallbackYear: 2023 })).toBe('2023-02-14');
    expect(parseSignedCurrency('($45.50)')).toEqual({ value: -45.5, marker: undefined });
    expect(parseSignedCurrency('$1,234.56 CR')).toEqual({ value: 1234.56, marker: 'cr' });
  });

  it('parses credit card CSV with positive charges, negative payment/refund, and supplied Category column', () => {
    const csv = [
      'Transaction Date,Description,Category,Amount',
      '2026-12-02,LOBLAWS #1024 TORONTO ON,Groceries,128.45',
      '2026-12-04,AMAZON.CA REFUND,Shopping,-35.00',
      '2026-12-10,PAYMENT - THANK YOU,, -1500.00',
    ].join('\n');

    const table = parseStatementTable(csv);
    const mapping = inferCsvMappingHeuristic(table);
    expect(mapping.hasHeader).toBe(true);
    expect(mapping.signConvention).toBe('positive-is-expense');
    expect(mapping.categoryColumn).toBe(2);

    const { rows } = applyCsvStatementMapping(table, mapping, CATEGORIES);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      date: '2026-12-02',
      amount: 128.45,
      rowKind: 'expense',
      mappedCategoryId: 'cat_groceries',
    });
    expect(rows[1]).toMatchObject({
      amount: 35,
      rowKind: 'refund',
      mappedCategoryId: 'cat_shopping',
    });
    expect(rows[2].rowKind).toBe('non_spending');
  });

  it('parses headerless Canadian bank CSV (TD style: Date, Description, Debit, Credit, Balance)', () => {
    const csv = [
      '2026-12-01,TIM HORTONS #4421,5.25,,1420.10',
      '2026-12-03,TORONTO HYDRO ELECTRIC,82.40,,1337.70',
      '2026-12-05,PAYROLL DIRECT DEPOSIT,,2800.00,4137.70',
      '2026-12-08,STORE RETURN CREDIT,,24.99,4162.69',
    ].join('\n');

    const table = parseStatementTable(csv);
    const mapping = inferCsvMappingHeuristic(table);
    expect(mapping.hasHeader).toBe(false);
    expect(mapping.amountMode).toBe('split');
    expect(mapping.debitColumn).toBe(2);
    expect(mapping.creditColumn).toBe(3);

    const { rows } = applyCsvStatementMapping(table, mapping, CATEGORIES);
    expect(rows).toHaveLength(4);
    expect(rows[0].rowKind).toBe('expense');
    expect(rows[0].amount).toBe(5.25);
    expect(rows[2].rowKind).toBe('non_spending');
    expect(rows[3].rowKind).toBe('refund');
  });

  it('runs end-to-end CSV ingestion pipeline with rule > csv_category > AI precedence', async () => {
    const csv = [
      'Date;Merchant;Amount',
      '2026-12-02;MYSTERY CAFE TORONTO;-14.50',
      '2026-12-03;ROGERS WIRELESS;-75.00',
      '2026-12-05;PAYMENT - THANK YOU;500.00',
    ].join('\n');

    const rules: MerchantCategoryRule[] = [
      {
        id: 'rule_rogers',
        pattern: 'rogers wireless',
        displayPattern: 'Rogers Wireless',
        matchType: 'contains',
        categoryId: 'cat_utilities',
        normalizedMerchant: 'Rogers Wireless',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ];

    const mockChat: LocalAiChatFn = async () => ({
      content: JSON.stringify({
        items: [
          {
            index: 0,
            merchant: 'Mystery Cafe',
            rowKind: 'expense',
            categoryId: 'cat_dining',
            confidence: 0.93,
          },
          {
            index: 1,
            merchant: 'Payment - Thank You',
            rowKind: 'non_spending',
            categoryId: UNCATEGORIZED_CATEGORY_ID,
            confidence: 0.99,
          },
        ],
      }),
      usage: null,
      model: 'mock-qwen2.5-vl',
    });

    const staged = await processCsvStatementText('amex_dec.csv', csv, {
      categories: CATEGORIES,
      merchantRules: rules,
      existingTransactions: [],
      useLocalAi: true,
      chatFn: mockChat,
    });

    expect(staged.rows).toHaveLength(3);
    expect(staged.rows[0]).toMatchObject({
      merchant: 'Mystery Cafe',
      categoryId: 'cat_dining',
      classificationSource: 'ai_name',
      included: true,
    });
    expect(staged.rows[1]).toMatchObject({
      merchant: 'Rogers Wireless',
      categoryId: 'cat_utilities',
      classificationSource: 'rule',
      included: true,
    });
    expect(staged.rows[2]).toMatchObject({
      rowKind: 'non_spending',
      included: false,
    });
  });
});

describe('Expense Tracker — AI Vision PDF Extraction Parsing', () => {
  it('validates fenced JSON, icon-derived categories, and unknown category fallback', async () => {
    expect(parseJsonLenient<{ a: number }>('```json\n{"a": 42}\n```')).toEqual({ a: 42 });

    const mockVisionChat: LocalAiChatFn = async () => ({
      content: JSON.stringify({
        detectedSourceLabel: 'Amex Cobalt',
        statementYear: 2026,
        rows: [
          {
            date: 'Dec 12',
            merchant: 'Loblaws',
            rawDescription: 'LOBLAWS #1024 TORONTO ON',
            amount: 112.4,
            rowKind: 'expense',
            categoryId: 'cat_groceries',
            categorySource: 'pdf_icon',
            confidence: 0.97,
            note: null,
          },
          {
            date: '2026-12-14',
            merchant: 'Unknown Store',
            rawDescription: 'UNKNOWN STORE 99',
            amount: 25.0,
            rowKind: 'expense',
            categoryId: 'cat_nonexistent',
            categorySource: 'ai_name',
            confidence: 0.6,
            note: 'USD 18.00 @ 1.388',
          },
        ],
      }),
      usage: null,
      model: 'mock-qwen2.5-vl',
    });

    const result = await extractPdfPageWithAi(
      {
        pageNumber: 1,
        imageDataUrl: 'data:image/jpeg;base64,AAAA',
        strips: [],
        extractedText: 'Dec 12 LOBLAWS #1024 TORONTO ON $112.40',
        width: 1200,
        height: 1600,
      },
      {
        categories: CATEGORIES,
        merchantRules: [],
        chatFn: mockVisionChat,
      },
    );

    expect(result.detectedSourceLabel).toBe('Amex Cobalt');
    expect(result.statementYear).toBe(2026);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      date: '2026-12-12',
      categoryId: 'cat_groceries',
      categorySource: 'pdf_icon',
      amount: 112.4,
    });
    expect(result.rows[1].categoryId).toBe(UNCATEGORIZED_CATEGORY_ID);
    expect(result.rows[1].note).toBe('USD 18.00 @ 1.388');
  });

  it('parses compact PDF extraction JSON keys (d, m, a, k, c, s, nt) cleanly', async () => {
    const mockCompactChat: LocalAiChatFn = async () => ({
      content: JSON.stringify({
        src: 'TD Cash Back Visa',
        yr: 2026,
        rows: [
          { d: 'Dec 15', m: 'Loblaws', raw: 'LOBLAWS #1024', a: 94.5, k: 'e', c: 'cat_groceries', s: 'i', nt: null },
          { d: 'Dec 18', m: 'Amazon.ca', a: 32.1, k: 'r', c: 'cat_shopping', s: 't', nt: 'Refund' },
          { d: 'Dec 20', m: 'Payment - Thank You', a: 1200, k: 'n', c: 'cat_uncategorized', s: 't' },
        ],
      }),
      usage: null,
      model: 'mock-qwen3-vl-4b',
    });

    const result = await extractPdfPageWithAi(
      {
        pageNumber: 2,
        imageDataUrl: 'data:image/jpeg;base64,AAAA',
        strips: [],
        extractedText: 'Dec 15 LOBLAWS #1024 $94.50',
        width: 900,
        height: 1200,
      },
      {
        categories: CATEGORIES,
        merchantRules: [],
        chatFn: mockCompactChat,
      },
    );

    expect(result.detectedSourceLabel).toBe('TD Cash Back Visa');
    expect(result.statementYear).toBe(2026);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0]).toMatchObject({
      date: '2026-12-15',
      merchant: 'Loblaws',
      rawDescription: 'LOBLAWS #1024',
      amount: 94.5,
      rowKind: 'expense',
      categoryId: 'cat_groceries',
      categorySource: 'pdf_icon',
    });
    expect(result.rows[1]).toMatchObject({
      rowKind: 'refund',
      rawDescription: 'Amazon.ca',
      note: 'Refund',
    });
    expect(result.rows[2].rowKind).toBe('non_spending');
  });

  it('triages PDF pages to skip boilerplate/disclosures while keeping transaction & scanned pages', () => {
    const coverText = [
      'American Express Cobalt Card',
      'Statement Date: December 26, 2026',
      'Previous Balance $1,420.50',
      'Minimum Payment $10.00',
      'Payment Due Date: January 18, 2027',
      'Important Information About Your Account',
      'Annual Interest Rate 21.99%',
    ].join('\n');

    const coverTriage = triagePdfPageText(1, coverText);
    expect(coverTriage.shouldExtractWithAi).toBe(false);
    expect(coverTriage.metadataHints).toEqual({
      detectedSourceLabel: 'Amex Cobalt',
      statementYear: 2026,
    });

    const legalText = [
      'Terms and Conditions & How We Calculate Interest',
      'Interest is calculated on the average daily balance and charged monthly.',
      'Please visit our website for our Privacy Notice and Dispute Resolution policy.',
    ].join('\n');
    expect(triagePdfPageText(5, legalText).shouldExtractWithAi).toBe(false);

    const txText = [
      'Transactions Continued',
      'Dec 12  LOBLAWS #1024 TORONTO ON  $112.40',
      'Dec 14  TIM HORTONS #4421  $5.25',
    ].join('\n');
    const txTriage = triagePdfPageText(2, txText);
    expect(txTriage.shouldExtractWithAi).toBe(true);
    expect(txTriage.reason).toBe('has-transaction-cues');

    // Keeps pages with non-summary currency amounts even with unusual date formats
    const unusualDatesText = [
      'FEB12  LOBLAWS #1024  112.40-',
      'FEB14  TIM HORTONS  5.25',
    ].join('\n');
    expect(triagePdfPageText(2, unusualDatesText).shouldExtractWithAi).toBe(true);

    // Salvages complete rows if LLM output is truncated mid-JSON
    const truncated = '{"rows":[{"date":"2023-02-10","merchant":"Loblaws","amount":52.10,"kind":"expense","category":"cat_groceries","fromIcon":true},{"date":"2023-02-11","merchant":"Starb';
    const salvaged = parseJsonLenient<{ rows: Array<{ merchant: string }> }>(truncated);
    expect(salvaged.rows).toHaveLength(1);
    expect(salvaged.rows[0].merchant).toBe('Loblaws');

    // Scanned / image-only PDF page with no text layer must NOT be skipped
    const scannedTriage = triagePdfPageText(3, '   ');
    expect(scannedTriage.shouldExtractWithAi).toBe(true);
    expect(scannedTriage.reason).toBe('image-only-page');

    expect(extractPdfMetadataHints('TD Cash Back Visa Infinite\nBilling Period: Nov 2026')).toEqual({
      detectedSourceLabel: 'TD Cash Back Visa',
      statementYear: 2026,
    });
  });

  it('extracts statement period from Page 1 summary and reconciles transaction dates including year-crossing & VLM wrong-year overrides', () => {
    // Bank statement period with year only at end of range
    const bankPeriod = extractStatementPeriodFromPages([
      'CIBC Dividend Visa Infinite\nStatement Period: November 12 to December 11, 2025\nPrevious Balance $900.00',
      "Transactions since your last statement\nNov. 12  Nov. 13  SAMPLE NO FRILLS #100  45.20",
    ]);
    expect(bankPeriod.periodStart).toBe('2025-11-12');
    expect(bankPeriod.periodEnd).toBe('2025-12-11');
    expect(bankPeriod.statementYear).toBe(2025);

    // Overrides hallucinated 2026 year from VLM back to actual 2025 billing year
    expect(reconcileDateToPeriod('2026-11-12', bankPeriod)).toBe('2025-11-12');
    expect(reconcileDateToPeriod('Nov. 29', bankPeriod)).toBe('2025-11-29');
    expect(reconcileDateToPeriod('Dec. 5', bankPeriod)).toBe('2025-12-05');

    // Year-crossing billing period (Dec 2025 -> Jan 2026)
    const crossYear = extractStatementPeriodFromPages([
      'Statement Period: December 12 to January 11, 2026',
    ]);
    expect(crossYear.periodStart).toBe('2025-12-12');
    expect(crossYear.periodEnd).toBe('2026-01-11');
    expect(reconcileDateToPeriod('Dec. 28', crossYear)).toBe('2025-12-28');
    expect(reconcileDateToPeriod('Jan. 4', crossYear)).toBe('2026-01-04');
  });

  it('recognizes bilingual transfers, Canadian merchant typos, and merges overlapping strips without dropping legitimate same-day duplicates', async () => {
    expect(isLikelyNonSpendingRow('TRSF FROM/DE ACCT/CPT 0000-XXXX-000')).toBe(true);
    expect(isLikelyNonSpendingRow('PAIEMENT - MERCI')).toBe(true);
    expect(classifyByKeywords('FRESCHO #1000 TORONTO ON', CATEGORIES).categoryId).toBe('cat_groceries');
    expect(classifyByKeywords('METRO SUPERMARKET TORONTO ON', CATEGORIES).categoryId).toBe('cat_groceries');
    expect(classifyByKeywords('BELL CANADA TORONTO ON', CATEGORIES).categoryId).toBe('cat_utilities');
    expect(classifyByKeywords('SPOTIFY PREMIUM TORONTO ON', CATEGORIES).categoryId).toBe('cat_subscriptions');
    expect(classifyByKeywords('ANNUAL CARD FEE', CATEGORIES).categoryId).toBe('cat_fees');

    const anchors = extractStructuredTextAnchors(
      'Nov. 12  Nov. 13  SAMPLE NO FRILLS #100  42.10\nDec. 5  Dec. 7  COSTCO WHOLESALE W100\nON  115.00',
    );
    expect(anchors).toContain('SAMPLE NO FRILLS #100');
    expect(anchors).toContain('COSTCO WHOLESALE W100 ON  115.00');

    // Cross-strip overlap deduplication preserves two identical Costco rows in bottom strip
    // while removing the single overlapping Metro row shared between strips
    const merged = mergeOverlappingStripRows([
      [
        { date: '2025-11-26', rawDate: 'Nov. 26', rawDescription: 'FRESCHO #1000', amount: 42.1, rowKind: 'expense', observedIcon: 'shopping bag' },
        { date: '2025-11-29', rawDate: 'Nov. 29', rawDescription: 'METRO SUPERMARKET', amount: 61.5, rowKind: 'expense' },
      ],
      [
        { date: '2025-11-29', rawDate: 'Nov. 29', rawDescription: 'METRO SUPERMARKET', amount: 61.5, rowKind: 'expense', observedIcon: 'shopping bag' },
        { date: '2025-12-05', rawDate: 'Dec. 5', rawDescription: 'COSTCO WHOLESALE W100', amount: 80.0, rowKind: 'expense' },
        { date: '2025-12-05', rawDate: 'Dec. 5', rawDescription: 'COSTCO WHOLESALE W100', amount: 80.0, rowKind: 'expense' },
      ],
    ]);
    expect(merged).toHaveLength(4);
    expect(merged[1].observedIcon).toBe('shopping bag');
    expect(merged.filter((r) => r.rawDescription.includes('COSTCO'))).toHaveLength(2);

    // Two-pass strip extraction reconciles year + Pass 3 reason-first classification respects icon legend
    const mockStripChat: LocalAiChatFn = async () => ({
      content: JSON.stringify({
        rows: [
          {
            date: '2026-11-26', // Wrong year guessed by VLM
            rawDescription: 'FRESCHO #1000 TORONTO ON',
            amount: 55.4,
            rowKind: 'expense',
            observedIcon: 'shopping bag',
            note: null,
          },
        ],
      }),
      usage: null,
      model: 'mock-qwen3-vl-8b',
    });

    const stripRows = await extractPdfStripRowsWithAi(
      {
        pageNumber: 2,
        imageDataUrl: 'data:image/png;base64,AAAA',
        strips: [],
        extractedText: 'Nov. 26  Nov. 30  FRESCHO #1000 TORONTO ON  55.40',
        width: 1700,
        height: 2200,
      },
      { stripIndex: 0, totalStrips: 2, imageDataUrl: 'data:image/png;base64,AAAA', label: 'Top Half' },
      {
        period: { periodStart: '2025-11-12', periodEnd: '2025-12-11', statementYear: 2025 },
        iconLegend: [{ iconDescription: 'shopping bag', meaning: 'Groceries (4% cash back)' }],
        chatFn: mockStripChat,
      },
    );
    expect(stripRows).toHaveLength(1);
    expect(stripRows[0].date).toBe('2025-11-26');
    expect(stripRows[0].observedIcon).toBe('shopping bag');

    const mockClassifyChat: LocalAiChatFn = async () => ({
      content: JSON.stringify({
        items: [
          {
            index: 0,
            reason: 'Shopping bag icon + FreshCo supermarket = Groceries',
            merchant: 'FreshCo',
            rowKind: 'expense',
            categoryId: 'cat_groceries',
            categorySource: 'pdf_icon',
            confidence: 0.98,
          },
        ],
      }),
      usage: null,
      model: 'mock-qwen3-vl-8b',
    });
    const classified = await classifyMerchantsBatchWithAi(
      [
        {
          index: 0,
          rawDescription: 'FRESCHO #1000 TORONTO ON',
          observedIcon: 'shopping bag',
          keywordHint: 'Groceries',
          initialRowKind: 'expense',
        },
      ],
      {
        categories: CATEGORIES,
        merchantRules: [],
        iconLegend: [{ iconDescription: 'shopping bag', meaning: 'Groceries (4% cash back)' }],
        chatFn: mockClassifyChat,
      },
    );
    expect(classified.get(0)).toMatchObject({
      merchant: 'FreshCo',
      categoryId: 'cat_groceries',
      categorySource: 'pdf_icon',
    });
  });

  it('deterministically parses native PDF text rows (including wrapped lines, refunds, bilingual payments, and duplicate same-day rows) and attaches icons via compact VLM call', async () => {
    const sampleStatementText = [
      'Transactions since your last statement',
      'TRANS DATE  POSTING DATE  DESCRIPTION  AMOUNT',
      'Card number: XXXX XXXX XXXX 0000  ALEX SAMPLE',
      'Nov. 12  Nov. 13  SAMPLE NO FRILLS #100  TORONTO  ON  50.00',
      'Nov. 27  Nov. 30  TRSF FROM/DE ACCT/CPT  0000-XXXX-000  -1,000.00',
      'Dec. 5  Dec. 7  COSTCO WHOLESALE W100  TORONTO  120.00',
      'ON',
      'Dec. 5  Dec. 7  COSTCO WHOLESALE W100  TORONTO  120.00',
      'ON',
      'Dec. 8  Dec. 9  AMAZON.CA REFUND  29.99 CR',
      'Subtotal for ALEX SAMPLE  1,290.00',
    ].join('\n');

    const period = { periodStart: '2025-11-12', periodEnd: '2025-12-11', statementYear: 2025 };
    const native = extractNativePdfTextRows(sampleStatementText, period);

    expect(native.highConfidence).toBe(true);
    expect(native.rows).toHaveLength(5);
    expect(native.rows[0]).toMatchObject({
      date: '2025-11-12',
      amount: 50.0,
      rowKind: 'expense',
    });
    expect(native.rows[1].rowKind).toBe('non_spending');
    expect(native.rows[2].rawDescription).toContain('COSTCO WHOLESALE W100');
    expect(native.rows[3].rawDescription).toContain('COSTCO WHOLESALE W100');
    expect(native.rows[4]).toMatchObject({
      date: '2025-12-08',
      amount: 29.99,
      rowKind: 'refund',
    });

    const legend = getKnownInstitutionIconLegend('CIBC Dividend Visa');
    expect(legend.some((l) => l.iconDescription === 'shopping bag')).toBe(true);

    const mockIconChat: LocalAiChatFn = async () => ({
      content: JSON.stringify({
        icons: [{ index: 0, icon: 'shopping bag' }],
      }),
      usage: null,
      model: 'mock-qwen3-vl-8b',
    });
    const iconMap = await attachIconsToNativeRowsWithAi('data:image/png;base64,AAAA', native.rows, {
      pageNumber: 2,
      detectedSourceLabel: 'CIBC Dividend Visa',
      iconLegend: legend,
      chatFn: mockIconChat,
    });
    expect(iconMap.get(0)).toBe('shopping bag');
    expect(iconMap.get(1)).toBeUndefined();
  });

  it('extracts pixel-exact icon glyphs, rejects blank gaps, clusters identical icons, and reuses session icon cache', async () => {
    const makeRgba = (w: number, h: number, draw?: (setPx: (x: number, y: number) => void) => void) => {
      const buf = new Uint8ClampedArray(w * h * 4).fill(255);
      draw?.((x, y) => {
        if (x < 0 || x >= w || y < 0 || y >= h) return;
        const idx = (y * w + x) * 4;
        buf[idx] = 20;
        buf[idx + 1] = 20;
        buf[idx + 2] = 20;
        buf[idx + 3] = 255;
      });
      return buf;
    };

    // 1. Blank gap -> guaranteed null (zero false-positive icon hallucinations)
    expect(extractIconGlyphTemplateFromRgba(makeRgba(28, 28), 28, 28)).toBeNull();

    // 2. Hollow square ("bag") vs diagonal cross ("arrows")
    const bagRgba = makeRgba(30, 30, (px) => {
      for (let i = 6; i <= 22; i += 1) {
        px(i, 8);
        px(i, 22);
        px(6, i);
        px(22, i);
      }
      for (let x = 11; x <= 17; x += 1) px(x, 5);
    });
    const crossRgba = makeRgba(30, 30, (px) => {
      for (let i = 6; i <= 22; i += 1) {
        px(i, i);
        px(i, 28 - i);
        px(i + 1, i);
      }
    });

    const bagGlyph = extractIconGlyphTemplateFromRgba(bagRgba, 30, 30);
    const crossGlyph = extractIconGlyphTemplateFromRgba(crossRgba, 30, 30);
    expect(bagGlyph).not.toBeNull();
    expect(crossGlyph).not.toBeNull();

    expect(computeIconTemplateSimilarity(bagGlyph!.template, bagGlyph!.template)).toBeGreaterThan(0.99);
    expect(computeIconTemplateSimilarity(bagGlyph!.template, crossGlyph!.template)).toBeLessThan(0.65);

    // 3. Clustering collapses 2 bag rows into 1 cluster and keeps 1 cross row separate
    const clustered = clusterDetectedIconPatches([
      { rowIndex: 1, template: bagGlyph!.template, tileDataUrl: 'data:image/png;base64,A' },
      { rowIndex: 4, template: bagGlyph!.template, tileDataUrl: 'data:image/png;base64,A' },
      { rowIndex: 7, template: crossGlyph!.template, tileDataUrl: 'data:image/png;base64,B' },
    ]);
    expect(clustered.newClusters).toHaveLength(2);
    expect(clustered.newClusters[0].rowIndices).toEqual([1, 4]);
    expect(clustered.newClusters[1].rowIndices).toEqual([7]);

    // 4. Subsequent page / PDF hits session cache with ZERO new VLM calls
    const cached = [
      { template: bagGlyph!.template, label: 'shopping bag' },
      { template: crossGlyph!.template, label: 'document with circular arrows' },
    ];
    const secondPage = clusterDetectedIconPatches(
      [
        { rowIndex: 0, template: bagGlyph!.template, tileDataUrl: 'data:image/png;base64,A' },
        { rowIndex: 3, template: crossGlyph!.template, tileDataUrl: 'data:image/png;base64,B' },
      ],
      cached,
    );
    expect(secondPage.newClusters).toHaveLength(0);
    expect(secondPage.resolvedLabels.get(0)).toBe('shopping bag');
    expect(secondPage.resolvedLabels.get(3)).toBe('document with circular arrows');

    // 5. Contact-sheet VLM response parsing omits "none" tiles
    const mockSheetChat: LocalAiChatFn = async () => ({
      content: JSON.stringify({
        icons: [
          { index: 0, icon: 'shopping bag' },
          { index: 1, icon: 'none' },
        ],
      }),
      usage: null,
      model: 'mock-qwen3-vl-8b',
    });
    const labels = await identifyIconContactSheetWithAi('data:image/png;base64,SHEET', 2, {
      chatFn: mockSheetChat,
    });
    expect(labels.get(0)).toBe('shopping bag');
    expect(labels.has(1)).toBe(false);
  });
});

describe('Expense Tracker — Analytics, Recurring Detection, Insights & Vault Compat', () => {
  const sampleTxs: ExpenseTransaction[] = [
    // Oct, Nov, Dec recurring Spotify + Rogers + irregular dining spike in Dec
    { id: '1', date: '2026-10-08', merchant: 'Spotify', rawDescription: 'SPOTIFY', amount: 12.69, type: 'expense', categoryId: 'cat_subscriptions', sourceLabel: 'Amex', classificationSource: 'rule', createdAt: '2026-10-09' },
    { id: '2', date: '2026-11-08', merchant: 'Spotify', rawDescription: 'SPOTIFY', amount: 12.69, type: 'expense', categoryId: 'cat_subscriptions', sourceLabel: 'Amex', classificationSource: 'rule', createdAt: '2026-11-09' },
    { id: '3', date: '2026-12-08', merchant: 'Spotify', rawDescription: 'SPOTIFY', amount: 12.69, type: 'expense', categoryId: 'cat_subscriptions', sourceLabel: 'Amex', classificationSource: 'rule', createdAt: '2026-12-09' },
    { id: '4', date: '2026-10-10', merchant: 'Dining Spot', rawDescription: 'DINING SPOT', amount: 100, type: 'expense', categoryId: 'cat_dining', sourceLabel: 'Amex', classificationSource: 'ai_name', createdAt: '2026-10-11' },
    { id: '5', date: '2026-11-10', merchant: 'Dining Spot', rawDescription: 'DINING SPOT', amount: 100, type: 'expense', categoryId: 'cat_dining', sourceLabel: 'Amex', classificationSource: 'ai_name', createdAt: '2026-11-11' },
    { id: '6', date: '2026-12-10', merchant: 'Dining Spot', rawDescription: 'DINING SPOT', amount: 260, type: 'expense', categoryId: 'cat_dining', sourceLabel: 'Amex', classificationSource: 'ai_name', createdAt: '2026-12-11' },
    { id: '7', date: '2026-12-15', merchant: 'Amazon.ca', rawDescription: 'AMAZON', amount: 120, type: 'expense', categoryId: 'cat_shopping', sourceLabel: 'Amex', classificationSource: 'ai_name', createdAt: '2026-12-16' },
    { id: '8', date: '2026-12-18', merchant: 'Amazon.ca', rawDescription: 'AMAZON REFUND', amount: 40, type: 'refund', categoryId: 'cat_shopping', sourceLabel: 'Amex', classificationSource: 'ai_name', createdAt: '2026-12-19' },
    { id: '9', date: '2026-12-20', merchant: 'Excluded Transfer', rawDescription: 'TFR', amount: 500, type: 'expense', categoryId: 'cat_uncategorized', sourceLabel: 'Amex', classificationSource: 'manual', excluded: true, createdAt: '2026-12-21' },
  ];

  it('nets refunds inside their category, ignores excluded items, and computes MoM deltas', () => {
    const { current, previous } = resolvePeriodWindows(sampleTxs, {
      preset: 'month',
      selectedMonth: '2026-12',
    });
    const decTxs = filterTransactionsByWindow(sampleTxs, current);
    const novTxs = previous ? filterTransactionsByWindow(sampleTxs, previous) : null;

    const kpis = computeSpendingKpis(decTxs, novTxs, current.daySpan);
    expect(kpis.grossExpenses).toBe(392.69);
    expect(kpis.totalRefunds).toBe(40);
    expect(kpis.netSpending).toBe(352.69);
    expect(kpis.previousNetSpending).toBe(112.69);
    expect(kpis.deltaAmount).toBe(240);

    const breakdown = computeCategoryBreakdown(decTxs, CATEGORIES);
    const shopping = breakdown.find((b) => b.categoryId === 'cat_shopping');
    expect(shopping?.netSpending).toBe(80); // 120 - 40 refund

    const trend = computeMonthlySpendingTrend(sampleTxs, CATEGORIES);
    expect(trend.points).toHaveLength(3);
    expect(trend.points[2].netSpending).toBe(352.69);

    // YTD trend with 11 months of data should return all 11 months without 6-month truncation
    const ytdTxs: ExpenseTransaction[] = Array.from({ length: 11 }, (_, idx) => ({
      id: `ytd_${idx}`,
      date: `2026-${String(idx + 2).padStart(2, '0')}-15`,
      merchant: 'Loblaws',
      rawDescription: 'LOBLAWS',
      amount: 100 + idx * 10,
      type: 'expense',
      categoryId: 'cat_groceries',
      sourceLabel: 'Amex',
      classificationSource: 'rule',
      createdAt: '2026-12-20',
    }));
    const ytdWindow = resolvePeriodWindows(ytdTxs, { preset: 'ytd' }).current;
    const filteredYtd = filterTransactionsByWindow(ytdTxs, ytdWindow);
    const ytdTrend = computeMonthlySpendingTrend(filteredYtd, CATEGORIES);
    expect(ytdTrend.points).toHaveLength(11);
    expect(ytdTrend.points[0].month).toBe('2026-02');
    expect(ytdTrend.points[10].month).toBe('2026-12');

    const topMerchants = computeTopMerchants(decTxs, CATEGORIES);
    expect(topMerchants[0].merchant).toBe('Dining Spot');
  });

  it('detects monthly recurring subscriptions, prioritizes currently active ones over ended ones, and generates spike + refund insights', () => {
    const txsWithEnded: ExpenseTransaction[] = [
      ...sampleTxs,
      // Expensive old subscription from 2025 that was cancelled
      { id: 'old1', date: '2025-03-05', merchant: 'Old Gym Membership', rawDescription: 'OLD GYM', amount: 89.99, type: 'expense', categoryId: 'cat_health', sourceLabel: 'Amex', classificationSource: 'rule', createdAt: '2025-03-06' },
      { id: 'old2', date: '2025-04-05', merchant: 'Old Gym Membership', rawDescription: 'OLD GYM', amount: 89.99, type: 'expense', categoryId: 'cat_health', sourceLabel: 'Amex', classificationSource: 'rule', createdAt: '2025-04-06' },
      { id: 'old3', date: '2025-05-05', merchant: 'Old Gym Membership', rawDescription: 'OLD GYM', amount: 89.99, type: 'expense', categoryId: 'cat_health', sourceLabel: 'Amex', classificationSource: 'rule', createdAt: '2025-05-06' },
    ];

    const recurring = detectRecurringCharges(txsWithEnded, CATEGORIES);
    const spotify = recurring.find((r) => r.merchant === 'Spotify');
    const oldGym = recurring.find((r) => r.merchant === 'Old Gym Membership');
    expect(spotify).toBeDefined();
    expect(spotify?.isActive).toBe(true);
    expect(spotify?.confidence).toBe('high');
    expect(spotify?.annualizedEstimate).toBeCloseTo(152.28, 2);

    expect(oldGym).toBeDefined();
    expect(oldGym?.isActive).toBe(false);
    // Even though Old Gym ($89.99) is more expensive than Spotify ($12.69), active Spotify MUST rank first
    expect(recurring[0].merchant).toBe('Spotify');

    const { current } = resolvePeriodWindows(txsWithEnded, {
      preset: 'month',
      selectedMonth: '2026-12',
    });
    const decTxs = filterTransactionsByWindow(txsWithEnded, current);
    const insights = generateExpenseInsights({
      periodTxs: decTxs,
      allTransactions: txsWithEnded,
      categories: CATEGORIES,
      recurringCharges: recurring,
      periodLabel: current.label,
    });

    expect(insights.some((i) => i.id === 'spike-cat_dining')).toBe(true);
    expect(insights.some((i) => i.id === 'refunds-netted')).toBe(true);
    const recurringInsight = insights.find((i) => i.id === 'recurring-summary');
    expect(recurringInsight?.title).toContain('1 active recurring charge');
  });

  it('detects recurring subscriptions & telecom bills with occasional add-ons, promo/rate changes, 30-day cycles, and per-card statement lag', () => {
    const complexTxs: ExpenseTransaction[] = [
      // Cloud subscription with base monthly fee ($9.50) + occasional domain renewal spikes
      { id: 'c1', date: '2026-08-02', merchant: 'Cloud Host Co', rawDescription: 'CLOUD HOST', amount: 29.0, type: 'expense', categoryId: 'cat_subscriptions', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-08-03' },
      { id: 'c2', date: '2026-09-01', merchant: 'Cloud Host Co', rawDescription: 'CLOUD HOST', amount: 9.5, type: 'expense', categoryId: 'cat_subscriptions', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-09-02' },
      { id: 'c3', date: '2026-10-01', merchant: 'Cloud Host Co', rawDescription: 'CLOUD HOST', amount: 9.5, type: 'expense', categoryId: 'cat_subscriptions', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-10-02' },
      { id: 'c4', date: '2026-11-01', merchant: 'Cloud Host Co', rawDescription: 'CLOUD HOST', amount: 34.0, type: 'expense', categoryId: 'cat_subscriptions', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-11-02' },
      { id: 'c5', date: '2026-12-01', merchant: 'Cloud Host Co', rawDescription: 'CLOUD HOST', amount: 9.5, type: 'expense', categoryId: 'cat_subscriptions', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-12-02' },

      // 30-day prepaid mobile bill with a reward-points discount month, last billed Nov 13 (before Card A Dec 11 close)
      { id: 'm1', date: '2026-07-16', merchant: 'Prepaid Mobile', rawDescription: 'PREPAID MOBILE', amount: 40.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-07-17' },
      { id: 'm2', date: '2026-08-15', merchant: 'Prepaid Mobile', rawDescription: 'PREPAID MOBILE', amount: 40.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-08-16' },
      { id: 'm3', date: '2026-09-14', merchant: 'Prepaid Mobile', rawDescription: 'PREPAID MOBILE', amount: 25.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-09-15' },
      { id: 'm4', date: '2026-10-14', merchant: 'Prepaid Mobile', rawDescription: 'PREPAID MOBILE', amount: 40.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-10-15' },
      { id: 'm5', date: '2026-11-13', merchant: 'Prepaid Mobile', rawDescription: 'PREPAID MOBILE', amount: 40.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-11-14' },

      // Monthly ISP that had a promo rate earlier and increased to a higher plan later, last billed Nov 20
      { id: 'i1', date: '2026-06-22', merchant: 'Home Fiber ISP', rawDescription: 'HOME FIBER ISP', amount: 35.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-06-23' },
      { id: 'i2', date: '2026-07-20', merchant: 'Home Fiber ISP', rawDescription: 'HOME FIBER ISP', amount: 35.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-07-21' },
      { id: 'i3', date: '2026-08-20', merchant: 'Home Fiber ISP', rawDescription: 'HOME FIBER ISP', amount: 55.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-08-21' },
      { id: 'i4', date: '2026-09-21', merchant: 'Home Fiber ISP', rawDescription: 'HOME FIBER ISP', amount: 55.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-09-22' },
      { id: 'i5', date: '2026-10-20', merchant: 'Home Fiber ISP', rawDescription: 'HOME FIBER ISP', amount: 55.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-10-21' },
      { id: 'i6', date: '2026-11-20', merchant: 'Home Fiber ISP', rawDescription: 'HOME FIBER ISP', amount: 55.0, type: 'expense', categoryId: 'cat_utilities', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-11-21' },

      // Card B has a newer transaction on Dec 29 (46 days after Nov 13 Prepaid Mobile charge)
      { id: 'b1', date: '2026-12-29', merchant: 'Corner Market', rawDescription: 'CORNER MARKET', amount: 22.0, type: 'expense', categoryId: 'cat_groceries', sourceLabel: 'Card B', classificationSource: 'rule', createdAt: '2026-12-29' },
    ];

    const detected = detectRecurringCharges(complexTxs, CATEGORIES);
    const cloud = detected.find((r) => r.merchant === 'Cloud Host Co');
    const mobile = detected.find((r) => r.merchant === 'Prepaid Mobile');
    const isp = detected.find((r) => r.merchant === 'Home Fiber ISP');

    expect(cloud).toBeDefined();
    expect(cloud?.isActive).toBe(true);
    expect(cloud?.averageAmount).toBe(9.5);

    expect(mobile).toBeDefined();
    expect(mobile?.isActive).toBe(true);
    expect(mobile?.averageAmount).toBe(40);

    expect(isp).toBeDefined();
    expect(isp?.isActive).toBe(true);
    expect(isp?.averageAmount).toBe(55);
  });

  it('computes multi-year YoY comparison, matched-month pace, cumulative overlay, category movers, and YoY insights', () => {
    const multiYearTxs: ExpenseTransaction[] = [
      // 2024 baseline (3 months)
      { id: 'y24_1', date: '2024-01-10', merchant: 'Market A', rawDescription: 'MARKET A', amount: 300, type: 'expense', categoryId: 'cat_groceries', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2024-01-11' },
      { id: 'y24_2', date: '2024-02-10', merchant: 'Market A', rawDescription: 'MARKET A', amount: 300, type: 'expense', categoryId: 'cat_groceries', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2024-02-11' },
      { id: 'y24_3', date: '2024-03-10', merchant: 'Market A', rawDescription: 'MARKET A', amount: 300, type: 'expense', categoryId: 'cat_groceries', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2024-03-11' },

      // 2025 (Jan, Feb, Mar + Jul so full-year > matched-months)
      { id: 'y25_1', date: '2025-01-12', merchant: 'Market A', rawDescription: 'MARKET A', amount: 400, type: 'expense', categoryId: 'cat_groceries', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2025-01-13' },
      { id: 'y25_2', date: '2025-01-18', merchant: 'Bistro B', rawDescription: 'BISTRO B', amount: 350, type: 'expense', categoryId: 'cat_dining', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2025-01-19' },
      { id: 'y25_3', date: '2025-02-14', merchant: 'Airline C', rawDescription: 'AIRLINE C', amount: 200, type: 'expense', categoryId: 'cat_travel', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2025-02-15' },
      { id: 'y25_4', date: '2025-07-15', merchant: 'Summer Trip', rawDescription: 'SUMMER TRIP', amount: 1000, type: 'expense', categoryId: 'cat_travel', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2025-07-16' },

      // 2026 partial year (Jan & Feb only)
      { id: 'y26_1', date: '2026-01-12', merchant: 'Market A', rawDescription: 'MARKET A', amount: 420, type: 'expense', categoryId: 'cat_groceries', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-01-13' },
      { id: 'y26_2', date: '2026-01-20', merchant: 'Bistro B', rawDescription: 'BISTRO B', amount: 150, type: 'expense', categoryId: 'cat_dining', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-01-21' },
      { id: 'y26_3', date: '2026-02-11', merchant: 'Airline C', rawDescription: 'AIRLINE C', amount: 650, type: 'expense', categoryId: 'cat_travel', sourceLabel: 'Card A', classificationSource: 'rule', createdAt: '2026-02-12' },
    ];

    const yoy = computeYearOverYearComparison(multiYearTxs, CATEGORIES);
    expect(yoy).not.toBeNull();
    expect(yoy?.availableYears).toEqual([2026, 2025, 2024]);
    expect(yoy?.baseYear).toBe(2026);
    expect(yoy?.compareYear).toBe(2025);

    // Matched months (Jan + Feb): 2026 = 420 + 150 + 650 = 1220; 2025 = 400 + 350 + 200 = 950 (+270)
    expect(yoy?.matchedMonthCount).toBe(2);
    expect(yoy?.matchedBaseTotal).toBe(1220);
    expect(yoy?.matchedCompareTotal).toBe(950);
    expect(yoy?.matchedDeltaAmount).toBe(270);
    expect(yoy?.fullCompareTotal).toBe(1950);

    // Annual summaries include per-category breakdown for stacked All Years YoY chart
    expect(yoy?.annualStackSeries.length).toBeGreaterThanOrEqual(3);
    const yr2025 = yoy?.annualSummaries.find((s) => s.year === 2025);
    expect(yr2025?.byCategory.cat_travel).toBe(1200);
    expect(yr2025?.byCategory.cat_groceries).toBe(400);
    expect(yr2025?.byCategory.cat_dining).toBe(350);

    // Cumulative Jan-Dec overlay stops 2026 curve after Feb (month 2)
    expect(yoy?.monthlyOverlay[0].baseCumulative).toBe(570);
    expect(yoy?.monthlyOverlay[1].baseCumulative).toBe(1220);
    expect(yoy?.monthlyOverlay[2].baseCumulative).toBeNull();
    expect(yoy?.monthlyOverlay[6].compareCumulative).toBe(1950);

    // Category movers sorted by |delta|: Travel (+450), Restaurants (-200), Groceries (+20)
    expect(yoy?.categoryDeltasMatched[0]).toMatchObject({
      categoryId: 'cat_travel',
      deltaAmount: 450,
    });
    expect(yoy?.categoryDeltasMatched[1]).toMatchObject({
      categoryId: 'cat_dining',
      deltaAmount: -200,
    });

    // Insights surface same-month YoY, overall YoY pace, biggest increase, and biggest savings
    const jan26Txs = multiYearTxs.filter((t) => t.date.startsWith('2026-01'));
    const insights = generateExpenseInsights({
      periodTxs: jan26Txs,
      allTransactions: multiYearTxs,
      categories: CATEGORIES,
      recurringCharges: [],
      periodLabel: 'Jan 2026',
      yoyComparison: yoy,
    });
    expect(insights.some((i) => i.id === 'yoy-same-month')).toBe(true);
    expect(insights.some((i) => i.id === 'yoy-overall-pace')).toBe(true);
    expect(insights.some((i) => i.id === 'yoy-increase-cat_travel')).toBe(true);
    expect(insights.some((i) => i.id === 'yoy-savings-cat_dining')).toBe(true);
  });

  it('loads legacy schemaVersion 1 vault documents without modules.expenses cleanly and updates default categories', () => {
    const legacyDoc = createEmptyVaultDocument('legacy_v1');
    expect(legacyDoc.modules.expenses).toBeUndefined();
    const exp = getExpenseModuleData(legacyDoc);
    expect(exp.categories.length).toBe(DEFAULT_EXPENSE_CATEGORIES.length);
    expect(exp.categories.some((c) => c.name === 'Restaurants')).toBe(true);
    expect(exp.categories.some((c) => c.name === 'Entertainment')).toBe(true);
    expect(exp.categories.some((c) => c.name === 'Subscriptions')).toBe(true);
    expect(exp.categories.some((c) => c.name === 'Personal Care')).toBe(false);
    expect(exp.transactions).toEqual([]);
  });

  it('supports bulk updating transaction sourceLabel and renaming/merging existing card/source labels', () => {
    useVaultStore.getState().startDemoMode();
    const store = useVaultStore.getState();

    // Seed two batches with two different source labels
    store.commitStatementImportBatch({
      batch: {
        fileName: 'stmt_a.pdf',
        fileType: 'pdf',
        sourceLabel: 'Visa Old Name',
        parserMode: 'local-ai-vision',
        importedCount: 2,
        skippedCount: 0,
      },
      transactions: [
        {
          date: '2026-11-01',
          merchant: 'Grocery Store',
          rawDescription: 'GROCERY STORE',
          amount: 50,
          type: 'expense',
          categoryId: 'cat_groceries',
          sourceLabel: 'Visa Old Name',
          classificationSource: 'rule',
        },
        {
          date: '2026-11-02',
          merchant: 'Coffee Shop',
          rawDescription: 'COFFEE SHOP',
          amount: 6.5,
          type: 'expense',
          categoryId: 'cat_dining',
          sourceLabel: 'Visa Old Name',
          classificationSource: 'rule',
        },
      ],
    });
    store.commitStatementImportBatch({
      batch: {
        fileName: 'stmt_b.csv',
        fileType: 'csv',
        sourceLabel: 'Mastercard Main',
        parserMode: 'rules-only',
        importedCount: 1,
        skippedCount: 0,
      },
      transactions: [
        {
          date: '2026-11-03',
          merchant: 'Transit Pass',
          rawDescription: 'TRANSIT PASS',
          amount: 35,
          type: 'expense',
          categoryId: 'cat_transit',
          sourceLabel: 'Mastercard Main',
          classificationSource: 'rule',
        },
      ],
    });

    const beforeExp = getExpenseModuleData(useVaultStore.getState().document);
    const coffeeTx = beforeExp.transactions.find((t) => t.merchant === 'Coffee Shop');
    expect(coffeeTx).toBeDefined();

    // 1. Bulk update sourceLabel on selected transaction(s)
    useVaultStore
      .getState()
      .bulkUpdateExpenses([coffeeTx!.id], { sourceLabel: 'Mastercard Main' });
    const afterBulk = getExpenseModuleData(useVaultStore.getState().document);
    expect(afterBulk.transactions.find((t) => t.id === coffeeTx!.id)?.sourceLabel).toBe(
      'Mastercard Main',
    );

    // 2. Rename an existing card/source label across remaining transactions & import batches
    const renameResult = useVaultStore
      .getState()
      .renameExpenseSourceLabel('Visa Old Name', 'Visa Rewards');
    expect(renameResult.updatedTransactions).toBe(1);
    expect(renameResult.updatedBatches).toBe(1);

    const afterRename = getExpenseModuleData(useVaultStore.getState().document);
    expect(afterRename.transactions.some((t) => t.sourceLabel === 'Visa Old Name')).toBe(false);
    expect(afterRename.transactions.some((t) => t.sourceLabel === 'Visa Rewards')).toBe(true);
    expect(afterRename.importBatches.some((b) => b.sourceLabel === 'Visa Rewards')).toBe(true);

    // 3. Merge 'Visa Rewards' into 'Mastercard Main'
    const mergeResult = useVaultStore
      .getState()
      .renameExpenseSourceLabel('Visa Rewards', 'Mastercard Main');
    expect(mergeResult.updatedTransactions).toBe(1);
    expect(mergeResult.updatedBatches).toBe(1);

    const afterMerge = getExpenseModuleData(useVaultStore.getState().document);
    expect(afterMerge.transactions.some((t) => t.sourceLabel === 'Visa Rewards')).toBe(false);
    expect(
      afterMerge.transactions.filter((t) => t.sourceLabel === 'Mastercard Main').length,
    ).toBeGreaterThanOrEqual(3);

    // 4. Remove a card/source label cleanly (clearing label without deleting transactions)
    const txCountBeforeRemove = afterMerge.transactions.length;
    const removeRes = useVaultStore.getState().removeExpenseSourceLabel('Mastercard Main');
    expect(removeRes.updatedTransactions).toBeGreaterThanOrEqual(3);
    const afterRemove = getExpenseModuleData(useVaultStore.getState().document);
    expect(afterRemove.transactions.length).toBe(txCountBeforeRemove);
    expect(afterRemove.transactions.some((t) => t.sourceLabel === 'Mastercard Main')).toBe(false);
    expect(afterRemove.importBatches.some((b) => b.sourceLabel === 'Mastercard Main')).toBe(false);
  });
});
