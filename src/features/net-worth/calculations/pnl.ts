import {
  INVESTMENT_SUBTYPES,
  type Account,
  type BalanceSnapshot,
  type InvestmentSubType,
  type InvestmentTransaction,
} from '../../../core/types/vault';
import { computeLatestAccountBalances } from './snapshots';

export interface InvestmentTypePnlSummary {
  subType: InvestmentSubType | 'all';
  label: string;
  accountCount: number;
  activeAccountCount: number;
  currentBalance: number;
  totalContributions: number;
  totalWithdrawals: number;
  netContributed: number;
  pnlDollars: number;
  pnlPercent: number | null;
  isNetWithdrawn: boolean;
}

export interface PnlReport {
  byType: InvestmentTypePnlSummary[];
  overall: InvestmentTypePnlSummary;
}

function computeReturnPercent(
  pnlDollars: number,
  netContributed: number,
  totalContributions: number,
): { pnlPercent: number | null; isNetWithdrawn: boolean } {
  if (netContributed > 0.005) {
    return {
      pnlPercent: (pnlDollars / netContributed) * 100,
      isNetWithdrawn: false,
    };
  }
  if (totalContributions > 0.005) {
    // Type had more withdrawn than contributed (e.g., closed with profit)
    return {
      pnlPercent: (pnlDollars / totalContributions) * 100,
      isNetWithdrawn: true,
    };
  }
  return { pnlPercent: null, isNetWithdrawn: false };
}

/**
 * Computes Investment P&L strictly by Account Type (TFSA / FHSA / RRSP / Margin / All Investments).
 * Formula: P&L = Current Balance - (Total Contributions - Total Withdrawals).
 * Current balances aggregate all investment accounts of each type from the latest snapshot;
 * contributions and withdrawals are tracked at the account-type level (with fallback for legacy accountId entries).
 */
export function computeInvestmentPnl(params: {
  accounts: Account[];
  snapshots: BalanceSnapshot[];
  transactions: InvestmentTransaction[];
}): PnlReport {
  const { accounts, snapshots, transactions } = params;
  const latestBalances = computeLatestAccountBalances(snapshots);
  const investmentAccounts = accounts.filter((a) => a.category === 'investment');

  const contributionsByType = new Map<InvestmentSubType, number>();
  const withdrawalsByType = new Map<InvestmentSubType, number>();

  for (const tx of transactions) {
    if (tx.type === 'contribution') {
      contributionsByType.set(
        tx.accountType,
        (contributionsByType.get(tx.accountType) ?? 0) + tx.amount,
      );
    } else {
      withdrawalsByType.set(
        tx.accountType,
        (withdrawalsByType.get(tx.accountType) ?? 0) + tx.amount,
      );
    }
  }

  const byType: InvestmentTypePnlSummary[] = INVESTMENT_SUBTYPES.map(({ value, label }) => {
    const typeAccounts = investmentAccounts.filter((a) => a.subType === value);
    const currentBalance = round2(
      typeAccounts.reduce((sum, acc) => sum + (latestBalances[acc.id] ?? 0), 0),
    );
    const totalContributions = round2(contributionsByType.get(value) ?? 0);
    const totalWithdrawals = round2(withdrawalsByType.get(value) ?? 0);
    const netContributed = round2(totalContributions - totalWithdrawals);
    const pnlDollars = round2(currentBalance - netContributed);
    const { pnlPercent, isNetWithdrawn } = computeReturnPercent(
      pnlDollars,
      netContributed,
      totalContributions,
    );

    return {
      subType: value,
      label,
      accountCount: typeAccounts.length,
      activeAccountCount: typeAccounts.filter((a) => a.isActive).length,
      currentBalance,
      totalContributions,
      totalWithdrawals,
      netContributed,
      pnlDollars,
      pnlPercent,
      isNetWithdrawn,
    };
  });

  const overallCurrentBalance = round2(byType.reduce((sum, r) => sum + r.currentBalance, 0));
  const overallContributions = round2(byType.reduce((sum, r) => sum + r.totalContributions, 0));
  const overallWithdrawals = round2(byType.reduce((sum, r) => sum + r.totalWithdrawals, 0));
  const overallNetContributed = round2(overallContributions - overallWithdrawals);
  const overallPnlDollars = round2(overallCurrentBalance - overallNetContributed);
  const overallReturn = computeReturnPercent(
    overallPnlDollars,
    overallNetContributed,
    overallContributions,
  );

  const overall: InvestmentTypePnlSummary = {
    subType: 'all',
    label: 'All Investments',
    accountCount: investmentAccounts.length,
    activeAccountCount: investmentAccounts.filter((a) => a.isActive).length,
    currentBalance: overallCurrentBalance,
    totalContributions: overallContributions,
    totalWithdrawals: overallWithdrawals,
    netContributed: overallNetContributed,
    pnlDollars: overallPnlDollars,
    pnlPercent: overallReturn.pnlPercent,
    isNetWithdrawn: overallReturn.isNetWithdrawn,
  };

  return {
    byType,
    overall,
  };
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
