import {
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseCategory,
  type ExpenseTransaction,
} from '../../../core/types/vault';
import { normalizeMerchantName } from '../ingestion/merchantNormalization';

export interface RecurringCharge {
  normalizedKey: string;
  merchant: string;
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  averageAmount: number;
  annualizedEstimate: number;
  occurrences: number;
  distinctMonths: number;
  lastChargedDate: string;
  sourceLabel: string;
  confidence: 'high' | 'medium';
  /** True when charged within 45 days of the latest transaction date in the ledger */
  isActive: boolean;
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function parseIsoMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const RECURRING_BILL_CATEGORIES = new Set([
  'cat_subscriptions',
  'cat_utilities',
  'cat_housing',
]);

/**
 * Detects likely monthly recurring charges & subscriptions across non-excluded expenses:
 * - Appears in >= 2 distinct calendar months
 * - Monthly cadence (median gap ~24-36 days, allowing 30-day cycles & occasional add-ons)
 * - Uses robust median absolute deviation (MAD) & recent-window consistency so price
 *   changes, promo credits, or occasional add-on/domain-renewal spikes do not disqualify
 *   real monthly subscriptions/utilities
 * - Marks active using both global recency (50d) and per-card latest statement cycle
 */
export function detectRecurringCharges(
  transactions: ExpenseTransaction[],
  categories: ExpenseCategory[],
  sourceLabel?: string,
): RecurringCharge[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const sourceFilter = sourceLabel?.trim();

  const expenses = transactions.filter(
    (tx) =>
      !tx.excluded &&
      tx.type === 'expense' &&
      (!sourceFilter || tx.sourceLabel === sourceFilter),
  );

  if (expenses.length === 0) return [];

  let latestLedgerMs = 0;
  const latestSourceMsMap = new Map<string, number>();
  for (const tx of expenses) {
    const ms = parseIsoMs(tx.date);
    if (ms > latestLedgerMs) latestLedgerMs = ms;
    const prevSourceMs = latestSourceMsMap.get(tx.sourceLabel) ?? 0;
    if (ms > prevSourceMs) latestSourceMsMap.set(tx.sourceLabel, ms);
  }
  const GLOBAL_ACTIVE_RECENCY_MS = 50 * DAY_MS;
  const SOURCE_ACTIVE_RECENCY_MS = 45 * DAY_MS;

  const byMerchant = new Map<string, ExpenseTransaction[]>();
  for (const tx of expenses) {
    const key = normalizeMerchantName(tx.merchant) || tx.merchant.trim().toLowerCase();
    if (!key) continue;
    const list = byMerchant.get(key) ?? [];
    list.push(tx);
    byMerchant.set(key, list);
  }

  const results: RecurringCharge[] = [];

  byMerchant.forEach((list, normalizedKey) => {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const distinctMonths = new Set(sorted.map((t) => t.date.slice(0, 7))).size;
    if (distinctMonths < 2) return;

    // Exclude high-frequency discretionary merchants (e.g., grocery/coffee visited multiple times/month)
    // Allow up to 1.5 charges/distinctMonth so 30-day cycles hitting twice in a 31-day month
    // or occasional add-on bills are not rejected.
    if (sorted.length / distinctMonths > 1.5) return;

    const gapsDays: number[] = [];
    for (let i = 1; i < sorted.length; i += 1) {
      const diff = (parseIsoMs(sorted[i].date) - parseIsoMs(sorted[i - 1].date)) / DAY_MS;
      if (diff > 0) gapsDays.push(diff);
    }
    if (gapsDays.length === 0) return;

    const medGap = median(gapsDays);
    if (medGap < 24 || medGap > 36) return;

    const amounts = sorted.map((t) => t.amount);
    const medAmount = median(amounts);
    if (medAmount <= 0) return;

    const latest = sorted[sorted.length - 1];
    const recentAmounts = sorted.slice(-6).map((t) => t.amount);
    const recentMed = median(recentAmounts);
    if (recentMed <= 0) return;

    const relMadAll = median(amounts.map((a) => Math.abs(a - medAmount) / medAmount));
    const relMadRecent = median(recentAmounts.map((a) => Math.abs(a - recentMed) / recentMed));
    const maxSpreadAll = Math.max(...amounts.map((a) => Math.abs(a - medAmount) / medAmount));
    const maxSpreadRecent = Math.max(
      ...recentAmounts.map((a) => Math.abs(a - recentMed) / recentMed),
    );
    const inlierRatioAll =
      amounts.filter((a) => Math.abs(a - medAmount) / medAmount <= 0.18).length / amounts.length;

    const isRecurringCategory = RECURRING_BILL_CATEGORIES.has(latest.categoryId);

    if (isRecurringCategory) {
      // For Subscriptions, Utilities & Telecom, and Housing:
      // 3+ distinct months on a ~monthly cadence is unambiguously recurring even with
      // variable usage, promo credits, plan changes, or occasional add-ons/renewals.
      if (distinctMonths < 3 && maxSpreadAll > 0.35) {
        const dayA = Number(sorted[0].date.slice(8, 10));
        const dayB = Number(sorted[sorted.length - 1].date.slice(8, 10));
        if (Math.abs(dayA - dayB) > 3) return;
      }
    } else {
      // Discretionary/other categories require steady pricing across either the recent
      // billing window (e.g., after a plan price change) or >=75% of 4+ months.
      const steadyRecent = recentAmounts.length >= 3 && maxSpreadRecent <= 0.18;
      const steadyMajority =
        amounts.length >= 4 && relMadAll <= 0.12 && inlierRatioAll >= 0.75;
      if (!steadyRecent && !steadyMajority && maxSpreadAll > 0.18) {
        return;
      }
    }

    // Estimate current monthly run-rate from the recent window:
    // use median when there is a stable base price with occasional spikes/discounts,
    // otherwise mean for smoothly varying bills (e.g., seasonal utilities).
    const recentMean =
      recentAmounts.reduce((sum, a) => sum + a, 0) / recentAmounts.length;
    const representativeAmount = roundCents(
      maxSpreadRecent > 0.25 && relMadRecent <= 0.1 ? recentMed : recentMean,
    );

    const catId = catMap.has(latest.categoryId) ? latest.categoryId : UNCATEGORIZED_CATEGORY_ID;
    const cat = catMap.get(catId);
    const latestChargeMs = parseIsoMs(latest.date);
    const latestSourceMs = latestSourceMsMap.get(latest.sourceLabel) ?? latestLedgerMs;
    const isActive =
      latestLedgerMs - latestChargeMs <= GLOBAL_ACTIVE_RECENCY_MS ||
      (latestSourceMs - latestChargeMs <= SOURCE_ACTIVE_RECENCY_MS &&
        latestLedgerMs - latestSourceMs <= SOURCE_ACTIVE_RECENCY_MS);

    results.push({
      normalizedKey,
      merchant: latest.merchant,
      categoryId: catId,
      categoryName: cat?.name ?? 'Uncategorized',
      categoryColor: cat?.color ?? '#64748b',
      averageAmount: representativeAmount,
      annualizedEstimate: roundCents(representativeAmount * 12),
      occurrences: sorted.length,
      distinctMonths,
      lastChargedDate: latest.date,
      sourceLabel: latest.sourceLabel,
      confidence:
        distinctMonths >= 3 && (relMadRecent <= 0.08 || maxSpreadRecent <= 0.1)
          ? 'high'
          : 'medium',
      isActive,
    });
  });

  // Prioritize currently active subscriptions first (highest monthly cost first),
  // then ended/inactive recurring charges (most recently charged first).
  return results.sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (a.isActive) {
      if (b.averageAmount !== a.averageAmount) return b.averageAmount - a.averageAmount;
      return b.lastChargedDate.localeCompare(a.lastChargedDate);
    }
    const dateCmp = b.lastChargedDate.localeCompare(a.lastChargedDate);
    if (dateCmp !== 0) return dateCmp;
    return b.averageAmount - a.averageAmount;
  });
}
