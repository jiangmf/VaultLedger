import type {
  Account,
  AccountSubType,
  BalanceSnapshot,
  InvestmentSubType,
} from '../../../core/types/vault';

export type TimeframeRange = '3M' | '6M' | '1Y' | 'YTD' | 'ALL';

export interface SnapshotSummary {
  snapshotId: string;
  date: string;
  note?: string;
  bankingTotal: number;
  investmentTotal: number;
  otherAssetTotal: number;
  liabilityTotal: number;
  totalAssets: number;
  netWorth: number;
  byInvestmentSubType: Record<InvestmentSubType, number>;
  bySubType: Partial<Record<AccountSubType, number>>;
  balances: Record<string, number>;
}

export interface NetWorthDelta {
  dollarChange: number;
  percentChange: number | null;
  fromDate: string;
  toDate: string;
}

export function sortSnapshotsAsc(snapshots: BalanceSnapshot[]): BalanceSnapshot[] {
  return [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Computes exact totals for a single snapshot using strict snapshot semantics.
 * All accounts recorded in the snapshot (including accounts later marked inactive)
 * contribute to that snapshot's totals.
 */
export function summarizeSnapshot(
  snapshot: BalanceSnapshot,
  accountMap: Map<string, Account>,
): SnapshotSummary {
  let bankingTotal = 0;
  let investmentTotal = 0;
  let otherAssetTotal = 0;
  let liabilityTotal = 0;

  const byInvestmentSubType: Record<InvestmentSubType, number> = {
    tfsa: 0,
    fhsa: 0,
    rrsp: 0,
    margin: 0,
  };
  const bySubType: Partial<Record<AccountSubType, number>> = {};

  for (const [accountId, rawVal] of Object.entries(snapshot.balances)) {
    const val = Number.isFinite(rawVal) ? rawVal : 0;
    const account = accountMap.get(accountId);
    if (!account) continue;

    bySubType[account.subType] = (bySubType[account.subType] ?? 0) + val;

    if (account.category === 'banking') {
      bankingTotal += val;
    } else if (account.category === 'investment') {
      investmentTotal += val;
      if (
        account.subType === 'tfsa' ||
        account.subType === 'fhsa' ||
        account.subType === 'rrsp' ||
        account.subType === 'margin'
      ) {
        byInvestmentSubType[account.subType] += val;
      }
    } else if (account.category === 'other_asset') {
      otherAssetTotal += val;
    } else if (account.category === 'liability') {
      liabilityTotal += val;
    }
  }

  const totalAssets = round2(bankingTotal + investmentTotal + otherAssetTotal);
  const netWorth = round2(totalAssets - liabilityTotal);

  return {
    snapshotId: snapshot.id,
    date: snapshot.date,
    note: snapshot.note,
    bankingTotal: round2(bankingTotal),
    investmentTotal: round2(investmentTotal),
    otherAssetTotal: round2(otherAssetTotal),
    liabilityTotal: round2(liabilityTotal),
    totalAssets,
    netWorth,
    byInvestmentSubType: {
      tfsa: round2(byInvestmentSubType.tfsa),
      fhsa: round2(byInvestmentSubType.fhsa),
      rrsp: round2(byInvestmentSubType.rrsp),
      margin: round2(byInvestmentSubType.margin),
    },
    bySubType,
    balances: snapshot.balances,
  };
}

export function buildSnapshotTimeline(
  snapshots: BalanceSnapshot[],
  accounts: Account[],
): SnapshotSummary[] {
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  return sortSnapshotsAsc(snapshots).map((snap) => summarizeSnapshot(snap, accountMap));
}

export function filterTimelineByRange(
  timeline: SnapshotSummary[],
  range: TimeframeRange,
): SnapshotSummary[] {
  if (timeline.length === 0 || range === 'ALL') return timeline;

  const latestDateStr = timeline[timeline.length - 1].date;
  const [y, m, d] = latestDateStr.split('-').map(Number);
  let cutoff: Date;

  if (range === 'YTD') {
    cutoff = new Date(y, 0, 1);
  } else if (range === '3M') {
    cutoff = new Date(y, m - 1 - 3, d);
  } else if (range === '6M') {
    cutoff = new Date(y, m - 1 - 6, d);
  } else {
    // 1Y
    cutoff = new Date(y - 1, m - 1, d);
  }

  const cutoffIso = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(
    cutoff.getDate(),
  ).padStart(2, '0')}`;

  // Always include at least the filtered items (and fallback to full if cutoff matches nothing)
  const filtered = timeline.filter((s) => s.date >= cutoffIso);
  return filtered.length > 0 ? filtered : timeline.slice(-1);
}

export function computeNetWorthDelta(
  from: SnapshotSummary | undefined,
  to: SnapshotSummary | undefined,
): NetWorthDelta | null {
  if (!from || !to) return null;
  const dollarChange = round2(to.netWorth - from.netWorth);
  const percentChange =
    Math.abs(from.netWorth) > 0.005 ? (dollarChange / Math.abs(from.netWorth)) * 100 : null;
  return {
    dollarChange,
    percentChange,
    fromDate: from.date,
    toDate: to.date,
  };
}

export function computeLatestAccountBalances(
  snapshots: BalanceSnapshot[],
): Record<string, number> {
  const sorted = sortSnapshotsAsc(snapshots);
  if (sorted.length === 0) return {};
  return sorted[sorted.length - 1].balances;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
