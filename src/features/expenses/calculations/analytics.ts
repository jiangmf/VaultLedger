import {
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseCategory,
  type ExpenseTransaction,
} from '../../../core/types/vault';
import { normalizeMerchantName } from '../ingestion/merchantNormalization';

export type ExpensePeriodPreset = 'month' | '3m' | '6m' | '12m' | 'ytd' | 'all' | 'custom';

export interface ExpensePeriodFilter {
  preset: ExpensePeriodPreset;
  /** YYYY-MM when preset === 'month' */
  selectedMonth?: string;
  customStart?: string;
  customEnd?: string;
  sourceLabel?: string;
}

export interface DateWindow {
  startDate: string | null;
  endDate: string | null;
  daySpan: number;
  label: string;
}

export interface SpendingKpis {
  grossExpenses: number;
  totalRefunds: number;
  netSpending: number;
  previousNetSpending: number | null;
  deltaAmount: number | null;
  deltaPercent: number | null;
  dailyAverage: number;
  transactionCount: number;
  refundCount: number;
  largestExpense: ExpenseTransaction | null;
}

export interface CategoryBreakdownItem {
  categoryId: string;
  categoryName: string;
  color: string;
  grossExpenses: number;
  refunds: number;
  netSpending: number;
  transactionCount: number;
  sharePercent: number;
}

export interface MonthlySpendingPoint {
  month: string; // YYYY-MM
  label: string; // e.g., "Dec 26"
  grossExpenses: number;
  refunds: number;
  netSpending: number;
  /** Top category IDs (plus 'other') mapped to monthly net spend */
  byCategory: Record<string, number>;
}

export interface MonthlyTrendResult {
  points: MonthlySpendingPoint[];
  stackSeries: Array<{ key: string; label: string; color: string }>;
}

export interface TopMerchantItem {
  normalizedKey: string;
  merchant: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  transactionCount: number;
  netSpending: number;
  averageTicket: number;
  sharePercent: number;
}

export interface AnnualSummaryItem {
  year: number;
  netSpending: number;
  grossExpenses: number;
  refunds: number;
  transactionCount: number;
  activeMonths: number;
  monthlyAverage: number;
  /** YoY percent change of total net spend vs year-1 (null if prior year missing) */
  yoyTotalPercent: number | null;
  /** YoY percent change of monthly average pace vs year-1 (null if prior year missing) */
  yoyPacePercent: number | null;
  /** Category IDs (plus optional 'other') mapped to annual net spend */
  byCategory: Record<string, number>;
}

export interface YoYMonthlyPoint {
  monthIndex: number; // 1..12
  monthKey: string; // '01'..'12'
  label: string; // 'Jan'..'Dec'
  baseSpend: number;
  compareSpend: number;
  deltaAmount: number;
  deltaPercent: number | null;
  baseCumulative: number | null;
  compareCumulative: number | null;
  hasBaseData: boolean;
  hasCompareData: boolean;
  isMatchedMonth: boolean;
}

export interface YoYCategoryDelta {
  categoryId: string;
  categoryName: string;
  color: string;
  baseSpend: number;
  compareSpend: number;
  deltaAmount: number;
  deltaPercent: number | null;
  baseCount: number;
  compareCount: number;
}

export interface YearOverYearComparison {
  availableYears: number[];
  baseYear: number;
  compareYear: number;
  annualSummaries: AnnualSummaryItem[];
  annualStackSeries: Array<{ key: string; label: string; color: string }>;
  monthlyOverlay: YoYMonthlyPoint[];
  matchedMonthCount: number;
  baseActiveMonths: number;
  compareActiveMonths: number;
  fullBaseTotal: number;
  fullCompareTotal: number;
  fullDeltaAmount: number;
  fullDeltaPercent: number | null;
  matchedBaseTotal: number;
  matchedCompareTotal: number;
  matchedDeltaAmount: number;
  matchedDeltaPercent: number | null;
  baseMonthlyAverage: number;
  compareMonthlyAverage: number;
  /** Projected 12-month spend for baseYear when <12 months have data */
  projectedBaseAnnual: number | null;
  categoryDeltasMatched: YoYCategoryDelta[];
  categoryDeltasFull: YoYCategoryDelta[];
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100;
}

function toIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseIsoUtc(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function daysBetweenInclusive(startIso: string, endIso: string): number {
  const ms = parseIsoUtc(endIso).getTime() - parseIsoUtc(startIso).getTime();
  return Math.max(1, Math.round(ms / (24 * 60 * 60 * 1000)) + 1);
}

function monthBounds(ym: string): { start: string; end: string; label: string } {
  const [y, m] = ym.split('-').map(Number);
  const startDate = new Date(Date.UTC(y, m - 1, 1));
  const endDate = new Date(Date.UTC(y, m, 0));
  const label = startDate.toLocaleDateString('en-CA', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return {
    start: toIsoDateUtc(startDate),
    end: toIsoDateUtc(endDate),
    label,
  };
}

export function getAvailableMonths(transactions: ExpenseTransaction[]): string[] {
  const set = new Set<string>();
  for (const tx of transactions) {
    if (!tx.excluded && tx.date.length >= 7) {
      set.add(tx.date.slice(0, 7));
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function getAvailableSources(transactions: ExpenseTransaction[]): string[] {
  const set = new Set<string>();
  for (const tx of transactions) {
    if (tx.sourceLabel.trim()) {
      set.add(tx.sourceLabel.trim());
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function resolvePeriodWindows(
  transactions: ExpenseTransaction[],
  filter: ExpensePeriodFilter,
): { current: DateWindow; previous: DateWindow | null } {
  const active = transactions.filter((t) => !t.excluded);
  const sortedDates = active.map((t) => t.date).sort();
  const latestDate = sortedDates[sortedDates.length - 1] ?? toIsoDateUtc(new Date());
  const earliestDate = sortedDates[0] ?? latestDate;
  const anchor = parseIsoUtc(latestDate);

  if (filter.preset === 'month') {
    const ym = filter.selectedMonth || latestDate.slice(0, 7);
    const bounds = monthBounds(ym);
    const [y, m] = ym.split('-').map(Number);
    const prevDate = new Date(Date.UTC(y, m - 2, 1));
    const prevYm = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
    const prevBounds = monthBounds(prevYm);

    return {
      current: {
        startDate: bounds.start,
        endDate: bounds.end,
        daySpan: daysBetweenInclusive(bounds.start, bounds.end),
        label: bounds.label,
      },
      previous: {
        startDate: prevBounds.start,
        endDate: prevBounds.end,
        daySpan: daysBetweenInclusive(prevBounds.start, prevBounds.end),
        label: prevBounds.label,
      },
    };
  }

  if (filter.preset === '3m' || filter.preset === '6m' || filter.preset === '12m') {
    const months = filter.preset === '3m' ? 3 : filter.preset === '6m' ? 6 : 12;
    const endDate = latestDate;
    const startObj = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() - (months - 1), 1));
    const startDate = toIsoDateUtc(startObj);

    const prevEndObj = new Date(Date.UTC(startObj.getUTCFullYear(), startObj.getUTCMonth(), 0));
    const prevStartObj = new Date(
      Date.UTC(startObj.getUTCFullYear(), startObj.getUTCMonth() - months, 1),
    );
    const prevStart = toIsoDateUtc(prevStartObj);
    const prevEnd = toIsoDateUtc(prevEndObj);

    return {
      current: {
        startDate,
        endDate,
        daySpan: daysBetweenInclusive(startDate, endDate),
        label: `Last ${months} Months`,
      },
      previous: {
        startDate: prevStart,
        endDate: prevEnd,
        daySpan: daysBetweenInclusive(prevStart, prevEnd),
        label: `Prior ${months} Months`,
      },
    };
  }

  if (filter.preset === 'ytd') {
    const year = anchor.getUTCFullYear();
    const startDate = `${year}-01-01`;
    const endDate = latestDate;
    const prevStart = `${year - 1}-01-01`;
    const prevEnd = `${year - 1}${latestDate.slice(4)}`;
    return {
      current: {
        startDate,
        endDate,
        daySpan: daysBetweenInclusive(startDate, endDate),
        label: `${year} YTD`,
      },
      previous: {
        startDate: prevStart,
        endDate: prevEnd,
        daySpan: daysBetweenInclusive(prevStart, prevEnd),
        label: `${year - 1} YTD`,
      },
    };
  }

  if (filter.preset === 'custom' && filter.customStart && filter.customEnd) {
    const startDate = filter.customStart <= filter.customEnd ? filter.customStart : filter.customEnd;
    const endDate = filter.customStart <= filter.customEnd ? filter.customEnd : filter.customStart;
    const span = daysBetweenInclusive(startDate, endDate);
    const prevEndObj = new Date(parseIsoUtc(startDate).getTime() - 24 * 60 * 60 * 1000);
    const prevStartObj = new Date(prevEndObj.getTime() - (span - 1) * 24 * 60 * 60 * 1000);
    return {
      current: {
        startDate,
        endDate,
        daySpan: span,
        label: `${startDate} → ${endDate}`,
      },
      previous: {
        startDate: toIsoDateUtc(prevStartObj),
        endDate: toIsoDateUtc(prevEndObj),
        daySpan: span,
        label: 'Prior Period',
      },
    };
  }

  // All time
  return {
    current: {
      startDate: null,
      endDate: null,
      daySpan: daysBetweenInclusive(earliestDate, latestDate),
      label: 'All Time',
    },
    previous: null,
  };
}

export function filterTransactionsByWindow(
  transactions: ExpenseTransaction[],
  window: DateWindow,
  sourceLabel?: string,
): ExpenseTransaction[] {
  const sourceFilter = sourceLabel?.trim();
  return transactions.filter((tx) => {
    if (tx.excluded) return false;
    if (sourceFilter && tx.sourceLabel !== sourceFilter) return false;
    if (window.startDate && tx.date < window.startDate) return false;
    if (window.endDate && tx.date > window.endDate) return false;
    return true;
  });
}

export function computeNetSpendingForList(transactions: ExpenseTransaction[]): {
  grossExpenses: number;
  totalRefunds: number;
  netSpending: number;
} {
  let grossExpenses = 0;
  let totalRefunds = 0;

  for (const tx of transactions) {
    if (tx.excluded) continue;
    if (tx.type === 'refund') {
      totalRefunds += tx.amount;
    } else {
      grossExpenses += tx.amount;
    }
  }

  return {
    grossExpenses: roundCents(grossExpenses),
    totalRefunds: roundCents(totalRefunds),
    netSpending: roundCents(grossExpenses - totalRefunds),
  };
}

export function computeSpendingKpis(
  periodTxs: ExpenseTransaction[],
  previousPeriodTxs: ExpenseTransaction[] | null,
  daySpan: number,
): SpendingKpis {
  const { grossExpenses, totalRefunds, netSpending } = computeNetSpendingForList(periodTxs);
  const expensesOnly = periodTxs.filter((t) => !t.excluded && t.type === 'expense');
  const refundCount = periodTxs.filter((t) => !t.excluded && t.type === 'refund').length;

  let largestExpense: ExpenseTransaction | null = null;
  for (const tx of expensesOnly) {
    if (!largestExpense || tx.amount > largestExpense.amount) {
      largestExpense = tx;
    }
  }

  let previousNetSpending: number | null = null;
  let deltaAmount: number | null = null;
  let deltaPercent: number | null = null;

  if (previousPeriodTxs && previousPeriodTxs.length > 0) {
    previousNetSpending = computeNetSpendingForList(previousPeriodTxs).netSpending;
    deltaAmount = roundCents(netSpending - previousNetSpending);
    deltaPercent =
      previousNetSpending > 0
        ? Math.round(((netSpending - previousNetSpending) / previousNetSpending) * 1000) / 10
        : null;
  }

  return {
    grossExpenses,
    totalRefunds,
    netSpending,
    previousNetSpending,
    deltaAmount,
    deltaPercent,
    dailyAverage: roundCents(netSpending / Math.max(1, daySpan)),
    transactionCount: expensesOnly.length,
    refundCount,
    largestExpense,
  };
}

export function computeCategoryBreakdown(
  periodTxs: ExpenseTransaction[],
  categories: ExpenseCategory[],
): CategoryBreakdownItem[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const acc = new Map<
    string,
    { gross: number; refunds: number; count: number }
  >();

  for (const tx of periodTxs) {
    if (tx.excluded) continue;
    const catId = catMap.has(tx.categoryId) ? tx.categoryId : UNCATEGORIZED_CATEGORY_ID;
    const cur = acc.get(catId) ?? { gross: 0, refunds: 0, count: 0 };
    if (tx.type === 'refund') {
      cur.refunds += tx.amount;
    } else {
      cur.gross += tx.amount;
      cur.count += 1;
    }
    acc.set(catId, cur);
  }

  const rawItems = Array.from(acc.entries()).map(([categoryId, sums]) => {
    const cat = catMap.get(categoryId);
    const netSpending = roundCents(sums.gross - sums.refunds);
    return {
      categoryId,
      categoryName: cat?.name ?? 'Uncategorized',
      color: cat?.color ?? '#64748b',
      grossExpenses: roundCents(sums.gross),
      refunds: roundCents(sums.refunds),
      netSpending,
      transactionCount: sums.count,
      sharePercent: 0,
    };
  });

  const positiveTotal = rawItems.reduce((sum, item) => sum + Math.max(0, item.netSpending), 0);

  return rawItems
    .map((item) => ({
      ...item,
      sharePercent:
        positiveTotal > 0 && item.netSpending > 0
          ? Math.round((item.netSpending / positiveTotal) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.netSpending - a.netSpending);
}

export function computeMonthlySpendingTrend(
  transactions: ExpenseTransaction[],
  categories: ExpenseCategory[],
  options?: { monthsBack?: number; sourceLabel?: string; topCategoryCount?: number },
): MonthlyTrendResult {
  const topN = options?.topCategoryCount ?? 6;
  const sourceFilter = options?.sourceLabel?.trim();
  const active = transactions.filter(
    (tx) => !tx.excluded && (!sourceFilter || tx.sourceLabel === sourceFilter),
  );

  if (active.length === 0) {
    return { points: [], stackSeries: [] };
  }

  const catMap = new Map(categories.map((c) => [c.id, c]));
  const monthsAll = Array.from(new Set(active.map((t) => t.date.slice(0, 7)))).sort();
  const selectedMonths = options?.monthsBack
    ? monthsAll.slice(-options.monthsBack)
    : monthsAll;
  const monthSet = new Set(selectedMonths);

  // Rank categories across the selected months so stacked series remain consistent
  const catTotals = new Map<string, number>();
  for (const tx of active) {
    const ym = tx.date.slice(0, 7);
    if (!monthSet.has(ym)) continue;
    const catId = catMap.has(tx.categoryId) ? tx.categoryId : UNCATEGORIZED_CATEGORY_ID;
    const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
    catTotals.set(catId, (catTotals.get(catId) ?? 0) + signed);
  }

  const topCatIds = Array.from(catTotals.entries())
    .filter(([, total]) => total > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([id]) => id);
  const topSet = new Set(topCatIds);

  let hasOther = false;
  const points: MonthlySpendingPoint[] = selectedMonths.map((ym) => {
    const [y, m] = ym.split('-').map(Number);
    const label = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-CA', {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    });

    const monthTxs = active.filter((t) => t.date.slice(0, 7) === ym);
    const { grossExpenses, totalRefunds, netSpending } = computeNetSpendingForList(monthTxs);

    const byCategory: Record<string, number> = {};
    for (const id of topCatIds) byCategory[id] = 0;

    let otherSum = 0;
    for (const tx of monthTxs) {
      const catId = catMap.has(tx.categoryId) ? tx.categoryId : UNCATEGORIZED_CATEGORY_ID;
      const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
      if (topSet.has(catId)) {
        byCategory[catId] = roundCents((byCategory[catId] ?? 0) + signed);
      } else {
        otherSum = roundCents(otherSum + signed);
      }
    }

    // Clamp negative stacked slices to 0 for visual chart integrity
    for (const id of topCatIds) {
      if (byCategory[id] < 0) byCategory[id] = 0;
    }
    if (otherSum > 0) {
      hasOther = true;
      byCategory.other = otherSum;
    }

    return {
      month: ym,
      label,
      grossExpenses,
      refunds: totalRefunds,
      netSpending,
      byCategory,
    };
  });

  const stackSeries = topCatIds.map((id) => ({
    key: id,
    label: catMap.get(id)?.name ?? 'Uncategorized',
    color: catMap.get(id)?.color ?? '#64748b',
  }));
  if (hasOther) {
    stackSeries.push({ key: 'other', label: 'Other Categories', color: '#475569' });
  }

  return { points, stackSeries };
}

export function computeTopMerchants(
  periodTxs: ExpenseTransaction[],
  categories: ExpenseCategory[],
  limit = 10,
): TopMerchantItem[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const groups = new Map<
    string,
    {
      displayName: string;
      categoryCounts: Map<string, number>;
      netSpending: number;
      expenseCount: number;
    }
  >();

  for (const tx of periodTxs) {
    if (tx.excluded) continue;
    const key = normalizeMerchantName(tx.merchant) || tx.merchant.trim().toLowerCase();
    if (!key) continue;

    const existing = groups.get(key) ?? {
      displayName: tx.merchant,
      categoryCounts: new Map<string, number>(),
      netSpending: 0,
      expenseCount: 0,
    };
    const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
    existing.netSpending = roundCents(existing.netSpending + signed);
    if (tx.type === 'expense') {
      existing.expenseCount += 1;
      existing.categoryCounts.set(
        tx.categoryId,
        (existing.categoryCounts.get(tx.categoryId) ?? 0) + 1,
      );
    }
    groups.set(key, existing);
  }

  const totalNet = Array.from(groups.values()).reduce(
    (sum, g) => sum + Math.max(0, g.netSpending),
    0,
  );

  return Array.from(groups.entries())
    .filter(([, g]) => g.netSpending > 0 && g.expenseCount > 0)
    .map(([normalizedKey, g]) => {
      let topCatId = UNCATEGORIZED_CATEGORY_ID;
      let bestCount = -1;
      g.categoryCounts.forEach((count, cid) => {
        if (count > bestCount) {
          bestCount = count;
          topCatId = cid;
        }
      });
      const cat = catMap.get(topCatId);

      return {
        normalizedKey,
        merchant: g.displayName,
        categoryId: topCatId,
        categoryName: cat?.name ?? 'Uncategorized',
        categoryColor: cat?.color ?? '#64748b',
        transactionCount: g.expenseCount,
        netSpending: g.netSpending,
        averageTicket: roundCents(g.netSpending / g.expenseCount),
        sharePercent:
          totalNet > 0 ? Math.round((g.netSpending / totalNet) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.netSpending - a.netSpending)
    .slice(0, limit);
}

const SHORT_MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function getAvailableYears(
  transactions: ExpenseTransaction[],
  sourceLabel?: string,
): number[] {
  const sourceFilter = sourceLabel?.trim();
  const years = new Set<number>();
  for (const tx of transactions) {
    if (tx.excluded) continue;
    if (sourceFilter && tx.sourceLabel !== sourceFilter) continue;
    const y = Number(tx.date.slice(0, 4));
    if (Number.isInteger(y) && y >= 1970 && y <= 2100) {
      years.add(y);
    }
  }
  return Array.from(years).sort((a, b) => b - a);
}

function pctChange(current: number, baseline: number): number | null {
  if (baseline <= 0) return null;
  return Math.round(((current - baseline) / baseline) * 1000) / 10;
}

/**
 * Computes comprehensive Year-over-Year analytics across all available years in the ledger:
 * - Annual summary table (with both total and monthly-pace YoY deltas)
 * - 12-month Jan-Dec overlay (monthly & cumulative pace) for any selected year pair
 * - Apples-to-apples matched-month totals & category deltas (plus full-year equivalents)
 */
export function computeYearOverYearComparison(
  transactions: ExpenseTransaction[],
  categories: ExpenseCategory[],
  options?: {
    baseYear?: number;
    compareYear?: number;
    sourceLabel?: string;
  },
): YearOverYearComparison | null {
  const sourceFilter = options?.sourceLabel?.trim();
  const active = transactions.filter(
    (tx) => !tx.excluded && (!sourceFilter || tx.sourceLabel === sourceFilter),
  );
  if (active.length === 0) return null;

  const availableYears = getAvailableYears(active);
  if (availableYears.length < 2) return null;

  const baseYear =
    options?.baseYear && availableYears.includes(options.baseYear)
      ? options.baseYear
      : availableYears[0];
  const defaultCompare =
    availableYears.find((y) => y === baseYear - 1) ??
    availableYears.find((y) => y !== baseYear) ??
    availableYears[1];
  const compareYear =
    options?.compareYear &&
    options.compareYear !== baseYear &&
    availableYears.includes(options.compareYear)
      ? options.compareYear
      : defaultCompare;

  // 1. Annual summaries across all years (ascending to compute sequential YoY & category breakdown)
  const yearsAsc = [...availableYears].sort((a, b) => a - b);
  const byYear = new Map<number, ExpenseTransaction[]>();
  const catMapAll = new Map(categories.map((c) => [c.id, c]));
  const allYearCatTotals = new Map<string, number>();

  for (const tx of active) {
    const y = Number(tx.date.slice(0, 4));
    const list = byYear.get(y) ?? [];
    list.push(tx);
    byYear.set(y, list);

    const catId = catMapAll.has(tx.categoryId) ? tx.categoryId : UNCATEGORIZED_CATEGORY_ID;
    const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
    allYearCatTotals.set(catId, (allYearCatTotals.get(catId) ?? 0) + signed);
  }

  const annualTopCatIds = Array.from(allYearCatTotals.entries())
    .filter(([, total]) => total > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([id]) => id);
  const annualTopSet = new Set(annualTopCatIds);
  let annualHasOther = false;

  const rawAnnual = yearsAsc.map((year) => {
    const list = byYear.get(year) ?? [];
    const { grossExpenses, totalRefunds, netSpending } = computeNetSpendingForList(list);
    const activeMonths = new Set(list.map((t) => t.date.slice(0, 7))).size;
    const transactionCount = list.filter((t) => t.type === 'expense').length;
    const monthlyAverage = roundCents(netSpending / Math.max(1, activeMonths));

    const byCategory: Record<string, number> = {};
    for (const id of annualTopCatIds) byCategory[id] = 0;

    let otherSum = 0;
    for (const tx of list) {
      const catId = catMapAll.has(tx.categoryId) ? tx.categoryId : UNCATEGORIZED_CATEGORY_ID;
      const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
      if (annualTopSet.has(catId)) {
        byCategory[catId] = roundCents((byCategory[catId] ?? 0) + signed);
      } else {
        otherSum = roundCents(otherSum + signed);
      }
    }
    for (const id of annualTopCatIds) {
      if (byCategory[id] < 0) byCategory[id] = 0;
    }
    if (otherSum > 0) {
      annualHasOther = true;
      byCategory.other = otherSum;
    }

    return {
      year,
      netSpending,
      grossExpenses,
      refunds: totalRefunds,
      transactionCount,
      activeMonths,
      monthlyAverage,
      byCategory,
    };
  });

  const annualStackSeries = annualTopCatIds.map((id) => ({
    key: id,
    label: catMapAll.get(id)?.name ?? 'Uncategorized',
    color: catMapAll.get(id)?.color ?? '#64748b',
  }));
  if (annualHasOther) {
    annualStackSeries.push({ key: 'other', label: 'Other Categories', color: '#475569' });
  }

  const annualByYear = new Map(rawAnnual.map((a) => [a.year, a]));
  const annualSummaries: AnnualSummaryItem[] = rawAnnual.map((item) => {
    const prev = annualByYear.get(item.year - 1);
    return {
      ...item,
      yoyTotalPercent: prev ? pctChange(item.netSpending, prev.netSpending) : null,
      yoyPacePercent: prev ? pctChange(item.monthlyAverage, prev.monthlyAverage) : null,
    };
  });

  // 2. Jan-Dec monthly overlay for baseYear vs compareYear
  const baseTxs = byYear.get(baseYear) ?? [];
  const compareTxs = byYear.get(compareYear) ?? [];

  const baseMonthNet = new Map<number, number>();
  const compareMonthNet = new Map<number, number>();
  const baseMonthsSet = new Set<number>();
  const compareMonthsSet = new Set<number>();

  for (const tx of baseTxs) {
    const m = Number(tx.date.slice(5, 7));
    if (m < 1 || m > 12) continue;
    baseMonthsSet.add(m);
    const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
    baseMonthNet.set(m, roundCents((baseMonthNet.get(m) ?? 0) + signed));
  }
  for (const tx of compareTxs) {
    const m = Number(tx.date.slice(5, 7));
    if (m < 1 || m > 12) continue;
    compareMonthsSet.add(m);
    const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
    compareMonthNet.set(m, roundCents((compareMonthNet.get(m) ?? 0) + signed));
  }

  const matchedMonthSet = new Set<number>();
  for (const m of baseMonthsSet) {
    if (compareMonthsSet.has(m)) matchedMonthSet.add(m);
  }
  // If no calendar months overlap at all, fall back to baseYear's active months
  const effectiveMatchedSet = matchedMonthSet.size > 0 ? matchedMonthSet : baseMonthsSet;

  const maxBaseMonth = baseMonthsSet.size > 0 ? Math.max(...Array.from(baseMonthsSet)) : 0;
  const maxCompareMonth =
    compareMonthsSet.size > 0 ? Math.max(...Array.from(compareMonthsSet)) : 0;

  let baseRunning = 0;
  let compareRunning = 0;
  const monthlyOverlay: YoYMonthlyPoint[] = SHORT_MONTH_LABELS.map((label, idx) => {
    const monthIndex = idx + 1;
    const monthKey = String(monthIndex).padStart(2, '0');
    const hasBaseData = baseMonthsSet.has(monthIndex);
    const hasCompareData = compareMonthsSet.has(monthIndex);
    const baseSpend = roundCents(baseMonthNet.get(monthIndex) ?? 0);
    const compareSpend = roundCents(compareMonthNet.get(monthIndex) ?? 0);

    if (monthIndex <= maxBaseMonth) {
      baseRunning = roundCents(baseRunning + baseSpend);
    }
    if (monthIndex <= maxCompareMonth) {
      compareRunning = roundCents(compareRunning + compareSpend);
    }

    const deltaAmount = roundCents(baseSpend - compareSpend);
    const deltaPercent =
      hasBaseData && hasCompareData ? pctChange(baseSpend, compareSpend) : null;

    return {
      monthIndex,
      monthKey,
      label,
      baseSpend,
      compareSpend,
      deltaAmount,
      deltaPercent,
      baseCumulative: monthIndex <= maxBaseMonth ? baseRunning : null,
      compareCumulative: monthIndex <= maxCompareMonth ? compareRunning : null,
      hasBaseData,
      hasCompareData,
      isMatchedMonth: effectiveMatchedSet.has(monthIndex),
    };
  });

  const fullBaseTotal = computeNetSpendingForList(baseTxs).netSpending;
  const fullCompareTotal = computeNetSpendingForList(compareTxs).netSpending;
  const fullDeltaAmount = roundCents(fullBaseTotal - fullCompareTotal);
  const fullDeltaPercent = pctChange(fullBaseTotal, fullCompareTotal);

  const matchedBaseTxs = baseTxs.filter((tx) =>
    effectiveMatchedSet.has(Number(tx.date.slice(5, 7))),
  );
  const matchedCompareTxs = compareTxs.filter((tx) =>
    effectiveMatchedSet.has(Number(tx.date.slice(5, 7))),
  );
  const matchedBaseTotal = computeNetSpendingForList(matchedBaseTxs).netSpending;
  const matchedCompareTotal = computeNetSpendingForList(matchedCompareTxs).netSpending;
  const matchedDeltaAmount = roundCents(matchedBaseTotal - matchedCompareTotal);
  const matchedDeltaPercent = pctChange(matchedBaseTotal, matchedCompareTotal);

  const baseActiveMonths = baseMonthsSet.size;
  const compareActiveMonths = compareMonthsSet.size;
  const baseMonthlyAverage = roundCents(fullBaseTotal / Math.max(1, baseActiveMonths));
  const compareMonthlyAverage = roundCents(fullCompareTotal / Math.max(1, compareActiveMonths));
  const projectedBaseAnnual =
    baseActiveMonths > 0 && baseActiveMonths < 12
      ? roundCents(baseMonthlyAverage * 12)
      : null;

  const buildCategoryDeltas = (
    bList: ExpenseTransaction[],
    cList: ExpenseTransaction[],
  ): YoYCategoryDelta[] => {
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const acc = new Map<
      string,
      { baseSpend: number; compareSpend: number; baseCount: number; compareCount: number }
    >();

    for (const tx of bList) {
      const catId = catMap.has(tx.categoryId) ? tx.categoryId : UNCATEGORIZED_CATEGORY_ID;
      const cur = acc.get(catId) ?? { baseSpend: 0, compareSpend: 0, baseCount: 0, compareCount: 0 };
      const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
      cur.baseSpend = roundCents(cur.baseSpend + signed);
      if (tx.type === 'expense') cur.baseCount += 1;
      acc.set(catId, cur);
    }
    for (const tx of cList) {
      const catId = catMap.has(tx.categoryId) ? tx.categoryId : UNCATEGORIZED_CATEGORY_ID;
      const cur = acc.get(catId) ?? { baseSpend: 0, compareSpend: 0, baseCount: 0, compareCount: 0 };
      const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
      cur.compareSpend = roundCents(cur.compareSpend + signed);
      if (tx.type === 'expense') cur.compareCount += 1;
      acc.set(catId, cur);
    }

    return Array.from(acc.entries())
      .map(([categoryId, sums]) => {
        const cat = catMap.get(categoryId);
        const deltaAmount = roundCents(sums.baseSpend - sums.compareSpend);
        return {
          categoryId,
          categoryName: cat?.name ?? 'Uncategorized',
          color: cat?.color ?? '#64748b',
          baseSpend: sums.baseSpend,
          compareSpend: sums.compareSpend,
          deltaAmount,
          deltaPercent: pctChange(sums.baseSpend, sums.compareSpend),
          baseCount: sums.baseCount,
          compareCount: sums.compareCount,
        };
      })
      .filter((d) => Math.abs(d.baseSpend) > 0 || Math.abs(d.compareSpend) > 0)
      .sort((a, b) => Math.abs(b.deltaAmount) - Math.abs(a.deltaAmount));
  };

  return {
    availableYears,
    baseYear,
    compareYear,
    annualSummaries,
    annualStackSeries,
    monthlyOverlay,
    matchedMonthCount: effectiveMatchedSet.size,
    baseActiveMonths,
    compareActiveMonths,
    fullBaseTotal,
    fullCompareTotal,
    fullDeltaAmount,
    fullDeltaPercent,
    matchedBaseTotal,
    matchedCompareTotal,
    matchedDeltaAmount,
    matchedDeltaPercent,
    baseMonthlyAverage,
    compareMonthlyAverage,
    projectedBaseAnnual,
    categoryDeltasMatched: buildCategoryDeltas(matchedBaseTxs, matchedCompareTxs),
    categoryDeltasFull: buildCategoryDeltas(baseTxs, compareTxs),
  };
}
