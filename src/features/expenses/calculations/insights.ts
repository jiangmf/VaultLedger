import {
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseCategory,
  type ExpenseTransaction,
} from '../../../core/types/vault';
import { formatCAD } from '../../../core/utils/format';
import {
  computeCategoryBreakdown,
  computeNetSpendingForList,
  type YearOverYearComparison,
} from './analytics';
import type { RecurringCharge } from './recurring';

export interface ExpenseInsight {
  id: string;
  tone: 'positive' | 'warning' | 'info';
  title: string;
  detail: string;
  /** Optional categoryId to allow click-to-drill-down */
  actionCategoryId?: string;
}

/**
 * Generates actionable spending insights comparing the active period against
 * trailing historical baselines, Year-over-Year trends, recurring commitments,
 * refunds, and uncategorized items.
 */
export function generateExpenseInsights(params: {
  periodTxs: ExpenseTransaction[];
  allTransactions: ExpenseTransaction[];
  categories: ExpenseCategory[];
  recurringCharges: RecurringCharge[];
  periodLabel: string;
  sourceLabel?: string;
  yoyComparison?: YearOverYearComparison | null;
}): ExpenseInsight[] {
  const {
    periodTxs,
    allTransactions,
    categories,
    recurringCharges,
    periodLabel,
    sourceLabel,
    yoyComparison,
  } = params;
  const insights: ExpenseInsight[] = [];

  if (periodTxs.length === 0) {
    return insights;
  }

  const breakdown = computeCategoryBreakdown(periodTxs, categories);
  const { totalRefunds, netSpending } = computeNetSpendingForList(periodTxs);

  // 1. Uncategorized items reminder
  const uncategorized = periodTxs.filter(
    (t) => !t.excluded && t.categoryId === UNCATEGORIZED_CATEGORY_ID,
  );
  if (uncategorized.length > 0) {
    const uncatSum = uncategorized.reduce(
      (s, t) => s + (t.type === 'refund' ? -t.amount : t.amount),
      0,
    );
    insights.push({
      id: 'uncategorized-reminder',
      tone: 'warning',
      title: `${uncategorized.length} uncategorized ${uncategorized.length === 1 ? 'transaction' : 'transactions'}`,
      detail: `${formatCAD(Math.max(0, uncatSum))} in ${periodLabel} is still Uncategorized. Categorize once and save a rule so future statements classify automatically.`,
      actionCategoryId: UNCATEGORIZED_CATEGORY_ID,
    });
  }

  // 2. Category spike vs trailing 3-month monthly average (when viewing a single month or latest month)
  const activeAll = allTransactions.filter(
    (t) => !t.excluded && (!sourceLabel || t.sourceLabel === sourceLabel),
  );
  const periodMonths = Array.from(new Set(periodTxs.map((t) => t.date.slice(0, 7)))).sort();
  if (periodMonths.length === 1) {
    const targetMonth = periodMonths[0];
    const priorMonths = Array.from(new Set(activeAll.map((t) => t.date.slice(0, 7))))
      .filter((m) => m < targetMonth)
      .sort()
      .slice(-3);

    if (priorMonths.length >= 2) {
      const priorSet = new Set(priorMonths);
      const priorSums = new Map<string, number>();

      for (const tx of activeAll) {
        if (!priorSet.has(tx.date.slice(0, 7))) continue;
        const signed = tx.type === 'refund' ? -tx.amount : tx.amount;
        priorSums.set(tx.categoryId, (priorSums.get(tx.categoryId) ?? 0) + signed);
      }

      let topSpike: {
        catId: string;
        catName: string;
        current: number;
        avg: number;
        pctDiff: number;
        diff: number;
      } | null = null;

      for (const item of breakdown) {
        if (item.categoryId === 'cat_housing' || item.netSpending < 75) continue;
        const avg = (priorSums.get(item.categoryId) ?? 0) / priorMonths.length;
        if (avg < 40) continue;
        const diff = item.netSpending - avg;
        const pctDiff = (diff / avg) * 100;
        if (pctDiff >= 25 && diff >= 40) {
          if (!topSpike || diff > topSpike.diff) {
            topSpike = {
              catId: item.categoryId,
              catName: item.categoryName,
              current: item.netSpending,
              avg,
              pctDiff,
              diff,
            };
          }
        }
      }

      if (topSpike) {
        insights.push({
          id: `spike-${topSpike.catId}`,
          tone: 'warning',
          title: `${topSpike.catName} spiked +${Math.round(topSpike.pctDiff)}%`,
          detail: `You spent ${formatCAD(topSpike.current)} in ${periodLabel} — ${formatCAD(topSpike.diff)} above your ${priorMonths.length}-month average of ${formatCAD(topSpike.avg)}.`,
          actionCategoryId: topSpike.catId,
        });
      }
    }
  }

  // 2b. Same-month Year-over-Year comparison (when viewing a single month with prior-year history)
  if (periodMonths.length === 1) {
    const targetMonth = periodMonths[0];
    const targetYear = Number(targetMonth.slice(0, 4));
    const sameMonthLastYear = `${targetYear - 1}${targetMonth.slice(4)}`;
    const priorYearMonthTxs = activeAll.filter(
      (t) => t.date.slice(0, 7) === sameMonthLastYear,
    );
    if (priorYearMonthTxs.length > 0) {
      const priorNet = computeNetSpendingForList(priorYearMonthTxs).netSpending;
      if (priorNet > 0) {
        const diff = netSpending - priorNet;
        const pct = Math.round((diff / priorNet) * 1000) / 10;
        const monthShort = new Date(
          Date.UTC(targetYear - 1, Number(targetMonth.slice(5, 7)) - 1, 1),
        ).toLocaleDateString('en-CA', {
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        });
        insights.push({
          id: 'yoy-same-month',
          tone: diff > 0 ? 'warning' : 'positive',
          title: `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(pct).toFixed(1)}% vs ${monthShort}`,
          detail: `You spent ${formatCAD(netSpending)} in ${periodLabel} compared to ${formatCAD(priorNet)} in ${monthShort} (${diff > 0 ? '+' : ''}${formatCAD(diff)}).`,
        });
      }
    }
  }

  // 2c. Multi-year Year-over-Year pace & biggest category movers
  if (yoyComparison && yoyComparison.matchedCompareTotal > 0) {
    const {
      baseYear,
      compareYear,
      matchedMonthCount,
      matchedBaseTotal,
      matchedCompareTotal,
      matchedDeltaAmount,
      matchedDeltaPercent,
      categoryDeltasMatched,
    } = yoyComparison;

    if (matchedDeltaPercent !== null && Math.abs(matchedDeltaAmount) >= 50) {
      const scopeDesc =
        matchedMonthCount === 12
          ? 'full year'
          : `${matchedMonthCount} matched ${matchedMonthCount === 1 ? 'month' : 'months'}`;
      insights.push({
        id: 'yoy-overall-pace',
        tone: matchedDeltaAmount > 0 ? 'warning' : 'positive',
        title: `${baseYear} pace is ${matchedDeltaAmount > 0 ? '+' : ''}${matchedDeltaPercent.toFixed(1)}% vs ${compareYear}`,
        detail: `${formatCAD(matchedBaseTotal)} in ${baseYear} vs ${formatCAD(matchedCompareTotal)} in ${compareYear} (${matchedDeltaAmount > 0 ? '+' : ''}${formatCAD(matchedDeltaAmount)} across ${scopeDesc}).`,
      });
    }

    const biggestIncrease = categoryDeltasMatched
      .filter((c) => c.deltaAmount >= 100 && c.compareSpend > 0)
      .sort((a, b) => b.deltaAmount - a.deltaAmount)[0];
    if (biggestIncrease) {
      const pctText =
        biggestIncrease.deltaPercent !== null
          ? ` (+${biggestIncrease.deltaPercent.toFixed(1)}%)`
          : '';
      insights.push({
        id: `yoy-increase-${biggestIncrease.categoryId}`,
        tone: 'warning',
        title: `${biggestIncrease.categoryName} up +${formatCAD(biggestIncrease.deltaAmount)} YoY`,
        detail: `${formatCAD(biggestIncrease.baseSpend)} in ${baseYear} vs ${formatCAD(biggestIncrease.compareSpend)} in ${compareYear}${pctText} across matched months.`,
        actionCategoryId: biggestIncrease.categoryId,
      });
    }

    const biggestSavings = categoryDeltasMatched
      .filter((c) => c.deltaAmount <= -100 && c.compareSpend > 0)
      .sort((a, b) => a.deltaAmount - b.deltaAmount)[0];
    if (biggestSavings) {
      const pctText =
        biggestSavings.deltaPercent !== null
          ? ` (${biggestSavings.deltaPercent.toFixed(1)}%)`
          : '';
      insights.push({
        id: `yoy-savings-${biggestSavings.categoryId}`,
        tone: 'positive',
        title: `${biggestSavings.categoryName} down ${formatCAD(Math.abs(biggestSavings.deltaAmount))} YoY`,
        detail: `Saved ${formatCAD(Math.abs(biggestSavings.deltaAmount))} vs ${compareYear}${pctText} (${formatCAD(biggestSavings.baseSpend)} vs ${formatCAD(biggestSavings.compareSpend)}).`,
        actionCategoryId: biggestSavings.categoryId,
      });
    }
  }

  // 3. Top spending driver (excluding housing if another discretionary category is significant, else top overall)
  const topDriver = breakdown.find((b) => b.netSpending > 0);
  if (topDriver && netSpending > 0) {
    insights.push({
      id: 'top-driver',
      tone: 'info',
      title: `${topDriver.categoryName} leads at ${topDriver.sharePercent.toFixed(1)}%`,
      detail: `${formatCAD(topDriver.netSpending)} across ${topDriver.transactionCount} ${topDriver.transactionCount === 1 ? 'charge' : 'charges'} in ${periodLabel}.`,
      actionCategoryId: topDriver.categoryId,
    });
  }

  // 4. Active recurring commitments summary
  const activeRecurring = recurringCharges.filter((r) => r.isActive);
  if (activeRecurring.length > 0) {
    const monthlyRecurring = activeRecurring.reduce((s, r) => s + r.averageAmount, 0);
    const annualRecurring = monthlyRecurring * 12;
    insights.push({
      id: 'recurring-summary',
      tone: 'info',
      title: `${activeRecurring.length} active recurring ${activeRecurring.length === 1 ? 'charge' : 'charges'} (~${formatCAD(monthlyRecurring)}/mo)`,
      detail: `Estimated ${formatCAD(annualRecurring)}/year in currently active bills & subscriptions detected from your statement history.`,
    });
  }

  // 5. Refunds & statement credits netted
  if (totalRefunds > 0) {
    insights.push({
      id: 'refunds-netted',
      tone: 'positive',
      title: `${formatCAD(totalRefunds)} in refunds & credits netted`,
      detail: `Refunds and cashback credits lowered your net spending in ${periodLabel} cleanly within their matched categories.`,
    });
  }

  return insights.slice(0, 6);
}
