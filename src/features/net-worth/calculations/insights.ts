import type { Account, InvestmentTransaction } from '../../../core/types/vault';
import { formatCAD, formatPercent } from '../../../core/utils/format';
import type { CurrentContributionRoomStatus } from './contributionRoom';
import type { PnlReport } from './pnl';
import type { SnapshotSummary } from './snapshots';

export interface DashboardInsight {
  id: string;
  tone: 'positive' | 'neutral' | 'warning' | 'info';
  title: string;
  metric: string;
  detail: string;
}

function nextRoundMilestone(currentNetWorth: number): number {
  if (currentNetWorth <= 0) return 10_000;
  const ladder = [
    10_000, 25_000, 50_000, 75_000, 100_000, 150_000, 200_000, 250_000, 300_000, 400_000,
    500_000, 750_000, 1_000_000, 1_500_000, 2_000_000, 3_000_000, 5_000_000, 10_000_000,
  ];
  for (const step of ladder) {
    if (currentNetWorth < step) return step;
  }
  return Math.ceil((currentNetWorth + 1) / 5_000_000) * 5_000_000;
}

export function generateDashboardInsights(params: {
  timeline: SnapshotSummary[];
  accounts: Account[];
  pnlReport: PnlReport;
  roomStatuses: CurrentContributionRoomStatus[];
  transactions: InvestmentTransaction[];
}): DashboardInsight[] {
  const { timeline, accounts, pnlReport, roomStatuses } = params;
  const insights: DashboardInsight[] = [];

  if (timeline.length === 0) {
    return insights;
  }

  const latest = timeline[timeline.length - 1];
  const previous = timeline.length >= 2 ? timeline[timeline.length - 2] : undefined;
  const accountMap = new Map(accounts.map((a) => [a.id, a]));

  // 1. Biggest Mover between last two snapshots
  if (previous) {
    let bestAccName = '';
    let bestDelta = 0;

    for (const [accId, currentVal] of Object.entries(latest.balances)) {
      const acc = accountMap.get(accId);
      if (!acc || acc.category === 'liability') continue;
      if (!(accId in previous.balances)) continue;
      const delta = currentVal - previous.balances[accId];
      if (Math.abs(delta) > Math.abs(bestDelta)) {
        bestDelta = delta;
        bestAccName = acc.name;
      }
    }

    if (bestAccName && Math.abs(bestDelta) >= 1) {
      insights.push({
        id: 'biggest-mover',
        tone: bestDelta >= 0 ? 'positive' : 'warning',
        title: 'Biggest Mover',
        metric: `${formatCAD(bestDelta, { signed: true, whole: true })}`,
        detail: `${bestAccName} led changes since ${previous.date}.`,
      });
    }
  }

  // 2. Investment Growth Attribution (Net Contributions vs Market P&L)
  if (pnlReport.overall.currentBalance > 0 && pnlReport.overall.totalContributions > 0) {
    const { pnlDollars, pnlPercent, netContributed } = pnlReport.overall;
    const gainShare =
      latest.investmentTotal > 0 ? (pnlDollars / latest.investmentTotal) * 100 : 0;

    insights.push({
      id: 'growth-attribution',
      tone: pnlDollars >= 0 ? 'positive' : 'warning',
      title: 'Market Return vs. Capital',
      metric: `${formatCAD(pnlDollars, { signed: true, whole: true })} (${formatPercent(pnlPercent, {
        signed: true,
      })})`,
      detail:
        pnlDollars >= 0
          ? `${gainShare.toFixed(1)}% of your current investment balance comes from market P&L on ${formatCAD(
              netContributed,
              { whole: true },
            )} net invested.`
          : `Investments are currently below net contributed capital of ${formatCAD(netContributed, {
              whole: true,
            })}.`,
    });
  }

  // 3. Registered Contribution Room Alert
  const overContributed = roomStatuses.filter((r) => r.isOverContributed);
  const configuredWithRemaining = roomStatuses.filter(
    (r) => r.remainingRoom !== null && r.remainingRoom > 0,
  );

  if (overContributed.length > 0) {
    const first = overContributed[0];
    insights.push({
      id: 'room-over',
      tone: 'warning',
      title: `${first.label} Room Exceeded`,
      metric: `${formatCAD(Math.abs(first.remainingRoom ?? 0), { whole: true })} over`,
      detail: `Review ${first.asOfYear} ${first.label} contributions to avoid CRA over-contribution penalties.`,
    });
  } else if (configuredWithRemaining.length > 0) {
    const totalLeft = configuredWithRemaining.reduce(
      (sum, r) => sum + (r.remainingRoom ?? 0),
      0,
    );
    const labels = configuredWithRemaining
      .map((r) => `${r.label} ${formatCAD(r.remainingRoom ?? 0, { compact: true })}`)
      .join(' · ');

    insights.push({
      id: 'room-remaining',
      tone: 'info',
      title: 'Current Registered Room Left',
      metric: formatCAD(totalLeft, { whole: true }),
      detail: labels,
    });
  }

  // 4. Next Net Worth Milestone
  const milestone = nextRoundMilestone(latest.netWorth);
  const remaining = Math.max(0, milestone - latest.netWorth);
  const progressPct = Math.max(0, Math.min(100, (latest.netWorth / milestone) * 100));
  insights.push({
    id: 'milestone',
    tone: 'neutral',
    title: `Next Milestone: ${formatCAD(milestone, { compact: true })}`,
    metric: `${progressPct.toFixed(1)}%`,
    detail: `${formatCAD(remaining, { whole: true })} away from ${formatCAD(milestone, {
      whole: true,
    })} net worth.`,
  });

  // 5. Liquidity vs Invested Ratio
  if (latest.totalAssets > 0) {
    const cashPct = (latest.bankingTotal / latest.totalAssets) * 100;
    const invPct = (latest.investmentTotal / latest.totalAssets) * 100;
    const otherPct = (latest.otherAssetTotal / latest.totalAssets) * 100;
    insights.push({
      id: 'liquidity',
      tone: 'neutral',
      title: 'Portfolio Mix',
      metric: `${invPct.toFixed(0)}% Invested`,
      detail:
        latest.otherAssetTotal > 0
          ? `${cashPct.toFixed(1)}% in banking, ${otherPct.toFixed(1)}% in other assets (${formatCAD(
              latest.otherAssetTotal,
              { compact: true },
            )}), and ${formatCAD(latest.investmentTotal, { compact: true })} invested.`
          : `${cashPct.toFixed(1)}% held in liquid banking (${formatCAD(latest.bankingTotal, {
              compact: true,
            })}) vs ${formatCAD(latest.investmentTotal, { compact: true })} invested.`,
    });
  }

  return insights.slice(0, 4);
}
