import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  CalendarPlus,
  Landmark,
  Lightbulb,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { NavTab } from '../../../components/layout/AppShell';
import { Badge } from '../../../components/ui/Badge';
import { useVaultStore } from '../../../core/store/useVaultStore';
import { CATEGORY_LABELS, type AccountCategory } from '../../../core/types/vault';
import {
  formatCAD,
  formatChartDate,
  formatPercent,
  formatShortDate,
} from '../../../core/utils/format';
import { computeContributionRoomSummary } from '../calculations/contributionRoom';
import { generateDashboardInsights } from '../calculations/insights';
import { computeInvestmentPnl } from '../calculations/pnl';
import {
  buildSnapshotTimeline,
  computeNetWorthDelta,
  filterTimelineByRange,
  type TimeframeRange,
} from '../calculations/snapshots';

interface DashboardPageProps {
  onNavigate: (tab: NavTab) => void;
}

const ACCOUNT_LINE_COLORS = [
  '#10b981',
  '#38bdf8',
  '#a78bfa',
  '#f59e0b',
  '#f43f5e',
  '#14b8a6',
  '#fb7185',
  '#60a5fa',
  '#facc15',
  '#c084fc',
];

const ALLOCATION_COLORS: Record<string, string> = {
  Banking: '#38bdf8',
  TFSA: '#10b981',
  FHSA: '#f59e0b',
  RRSP: '#8b5cf6',
  Margin: '#64748b',
  'Insurance (Cash Value)': '#14b8a6',
  'Loan (Amount Lent Out)': '#f97316',
};

const TOOLTIP_CONTENT_STYLE: React.CSSProperties = {
  backgroundColor: '#0f172a',
  borderColor: '#334155',
  borderRadius: '12px',
  fontSize: '12px',
  color: '#f8fafc',
  boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.45)',
};

const TOOLTIP_ITEM_STYLE: React.CSSProperties = {
  color: '#f8fafc',
  paddingTop: '2px',
  paddingBottom: '2px',
};

const TOOLTIP_LABEL_STYLE: React.CSSProperties = {
  color: '#cbd5e1',
  fontWeight: 600,
  marginBottom: '4px',
};

interface PieTooltipEntry {
  name?: string;
  value?: number;
  payload?: { name?: string; value?: number; color?: string };
}

const AllocationPieTooltip: React.FC<{
  active?: boolean;
  payload?: PieTooltipEntry[];
  totalAssets: number;
}> = ({ active, payload, totalAssets }) => {
  if (!active || !payload || payload.length === 0) return null;
  const entry = payload[0];
  const name = entry.name ?? entry.payload?.name ?? '';
  const value = Number(entry.value ?? entry.payload?.value ?? 0);
  const color = entry.payload?.color ?? '#10b981';
  const pct = totalAssets > 0 ? (value / totalAssets) * 100 : 0;

  return (
    <div
      style={{
        backgroundColor: '#0f172a',
        border: '1px solid #334155',
        borderRadius: '12px',
        padding: '10px 12px',
        color: '#f8fafc',
        boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.5)',
      }}
      className="text-xs"
    >
      <div className="flex items-center gap-2">
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <span style={{ color: '#e2e8f0' }} className="font-semibold">
          {name}
        </span>
      </div>
      <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
        <span style={{ color: '#ffffff' }} className="text-sm font-bold">
          {formatCAD(value)}
        </span>
        <span style={{ color: '#94a3b8' }}>({pct.toFixed(1)}%)</span>
      </div>
    </div>
  );
};

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const vaultDoc = useVaultStore((s) => s.document);

  const [range, setRange] = useState<TimeframeRange>('ALL');
  const [netWorthView, setNetWorthView] = useState<'total' | 'breakdown'>('total');
  const [accountCategoryFilter, setAccountCategoryFilter] = useState<'all' | AccountCategory>('all');
  const [includeInactiveAccounts, setIncludeInactiveAccounts] = useState(true);
  const [hiddenAccountIds, setHiddenAccountIds] = useState<Record<string, boolean>>({});
  const [allocationMode, setAllocationMode] = useState<'type' | 'account'>('type');

  const accounts = vaultDoc?.modules.netWorth.accounts ?? [];
  const snapshots = vaultDoc?.modules.netWorth.snapshots ?? [];
  const transactions = vaultDoc?.modules.netWorth.investmentTransactions ?? [];
  const roomConfigs = vaultDoc?.modules.netWorth.contributionRooms ?? [];

  const fullTimeline = useMemo(
    () => buildSnapshotTimeline(snapshots, accounts),
    [snapshots, accounts],
  );
  const filteredTimeline = useMemo(
    () => filterTimelineByRange(fullTimeline, range),
    [fullTimeline, range],
  );

  const latest = fullTimeline[fullTimeline.length - 1];
  const previous = fullTimeline.length >= 2 ? fullTimeline[fullTimeline.length - 2] : undefined;
  const periodStart = filteredTimeline[0];

  const latestDelta = useMemo(() => computeNetWorthDelta(previous, latest), [previous, latest]);
  const periodDelta = useMemo(
    () => computeNetWorthDelta(periodStart, latest),
    [periodStart, latest],
  );

  const currentYear = new Date().getFullYear();

  const roomSummary = useMemo(
    () =>
      computeContributionRoomSummary({
        transactions,
        roomConfigs,
        asOfYear: currentYear,
      }),
    [currentYear, transactions, roomConfigs],
  );
  const roomStatuses = roomSummary.byType;

  const pnlReport = useMemo(
    () => computeInvestmentPnl({ accounts, snapshots, transactions }),
    [accounts, snapshots, transactions],
  );

  const insights = useMemo(
    () =>
      generateDashboardInsights({
        timeline: fullTimeline,
        accounts,
        pnlReport,
        roomStatuses,
        transactions,
      }),
    [fullTimeline, accounts, pnlReport, roomStatuses, transactions],
  );

  // Accounts eligible for Per-Account History chart
  const chartAccounts = useMemo(() => {
    return accounts.filter((acc) => {
      if (accountCategoryFilter !== 'all' && acc.category !== accountCategoryFilter) return false;
      if (!includeInactiveAccounts && !acc.isActive) return false;
      return filteredTimeline.some((snap) => acc.id in snap.balances);
    });
  }, [accounts, accountCategoryFilter, includeInactiveAccounts, filteredTimeline]);

  const perAccountChartData = useMemo(() => {
    return filteredTimeline.map((snap) => {
      const point: Record<string, string | number | null> = {
        date: snap.date,
        label: formatChartDate(snap.date),
      };
      for (const acc of chartAccounts) {
        point[acc.id] = acc.id in snap.balances ? snap.balances[acc.id] : null;
      }
      return point;
    });
  }, [filteredTimeline, chartAccounts]);

  // Asset Allocation Donut Data
  const allocationData = useMemo(() => {
    if (!latest) return [];
    if (allocationMode === 'type') {
      return [
        { name: 'Banking', value: latest.bankingTotal, color: ALLOCATION_COLORS.Banking },
        { name: 'TFSA', value: latest.byInvestmentSubType.tfsa, color: ALLOCATION_COLORS.TFSA },
        { name: 'FHSA', value: latest.byInvestmentSubType.fhsa, color: ALLOCATION_COLORS.FHSA },
        { name: 'RRSP', value: latest.byInvestmentSubType.rrsp, color: ALLOCATION_COLORS.RRSP },
        { name: 'Margin', value: latest.byInvestmentSubType.margin, color: ALLOCATION_COLORS.Margin },
        {
          name: 'Insurance (Cash Value)',
          value: latest.bySubType.insurance_cash_value ?? 0,
          color: ALLOCATION_COLORS['Insurance (Cash Value)'],
        },
        {
          name: 'Loan (Amount Lent Out)',
          value: latest.bySubType.loan_receivable ?? 0,
          color: ALLOCATION_COLORS['Loan (Amount Lent Out)'],
        },
      ].filter((d) => d.value > 0);
    }

    return accounts
      .filter((a) => a.category !== 'liability' && (latest.balances[a.id] ?? 0) > 0)
      .map((a, idx) => ({
        name: a.name,
        value: latest.balances[a.id] ?? 0,
        color: ACCOUNT_LINE_COLORS[idx % ACCOUNT_LINE_COLORS.length],
      }))
      .sort((a, b) => b.value - a.value);
  }, [latest, allocationMode, accounts]);

  // P&L Bar Chart Data
  const pnlChartData = useMemo(() => {
    return pnlReport.byType
      .filter((g) => g.accountCount > 0 || g.currentBalance > 0 || g.totalContributions > 0)
      .map((g) => ({
        name: g.label,
        netInvested: Math.max(0, g.netContributed),
        currentBalance: g.currentBalance,
        pnl: g.pnlDollars,
      }));
  }, [pnlReport]);

  if (fullTimeline.length === 0) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-dashed border-border-strong bg-surface p-10 text-center shadow-card">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
          <Sparkles className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-xl font-bold text-ink-primary">Welcome to Your Encrypted Vault</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
          Start by creating your Banking &amp; Investment accounts (TFSA, FHSA, RRSP, Margin), or
          import your existing spreadsheet history in CSV format.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('accounts')}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Wallet className="h-4 w-4" /> Add Accounts
          </button>
          <button
            type="button"
            onClick={() => onNavigate('balances')}
            className="inline-flex items-center gap-2 rounded-xl border border-border-strong bg-surface-subtle px-5 py-2.5 text-sm font-medium text-ink-primary hover:bg-surface-elevated"
          >
            <CalendarPlus className="h-4 w-4 text-emerald-400" /> Log Balances / Import CSV
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Total Net Worth */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-ink-muted">Total Net Worth</span>
            <span className="font-mono text-[11px] text-ink-muted">
              {formatShortDate(latest.date)}
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-ink-primary">
            {formatCAD(latest.netWorth)}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {latestDelta ? (
              <span
                className={`inline-flex items-center gap-1 font-mono font-semibold tabular-nums ${
                  latestDelta.dollarChange >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {latestDelta.dollarChange >= 0 ? (
                  <TrendingUp className="h-3.5 w-3.5" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5" />
                )}
                {formatCAD(latestDelta.dollarChange, { signed: true, whole: true })} (
                {formatPercent(latestDelta.percentChange, { signed: true })})
              </span>
            ) : (
              <span className="text-ink-muted">First snapshot</span>
            )}
            {previous && <span className="text-ink-muted">vs prev</span>}
          </div>
        </div>

        {/* Total Investments + P&L */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-ink-muted">Investments</span>
            <TrendingUp className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-ink-primary">
            {formatCAD(latest.investmentTotal)}
          </p>
          <div className="mt-2 flex items-center gap-1.5 whitespace-nowrap text-xs">
            <span className="text-ink-muted">P&amp;L:</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                pnlReport.overall.pnlDollars >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {formatCAD(pnlReport.overall.pnlDollars, { signed: true, whole: true })} (
              {formatPercent(pnlReport.overall.pnlPercent, { signed: true })})
            </span>
          </div>
        </div>

        {/* Liquid Banking */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-ink-muted">Banking / Cash</span>
            <Landmark className="h-4 w-4 text-sky-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-ink-primary">
            {formatCAD(latest.bankingTotal)}
          </p>
          <p className="mt-2 text-xs text-ink-muted tabular-nums">
            {latest.totalAssets > 0
              ? `${((latest.bankingTotal / latest.totalAssets) * 100).toFixed(1)}% of total assets`
              : '0% of total assets'}
          </p>
        </div>

        {/* Liabilities or Period Growth */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-ink-muted">
              {latest.liabilityTotal > 0 ? 'Liabilities' : `${range} Net Worth Change`}
            </span>
            <Wallet className="h-4 w-4 text-violet-400" />
          </div>
          {latest.liabilityTotal > 0 ? (
            <>
              <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-rose-400">
                -{formatCAD(latest.liabilityTotal)}
              </p>
              <p className="mt-2 text-xs text-ink-muted tabular-nums">
                Total Assets: {formatCAD(latest.totalAssets, { whole: true })}
              </p>
            </>
          ) : (
            <>
              <p
                className={`mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums ${
                  (periodDelta?.dollarChange ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {periodDelta
                  ? formatCAD(periodDelta.dollarChange, { signed: true, whole: true })
                  : '—'}
              </p>
              <p className="mt-2 text-xs text-ink-muted">
                {periodDelta
                  ? `${formatPercent(periodDelta.percentChange, { signed: true })} since ${periodDelta.fromDate}`
                  : 'Add more dates to track change'}
              </p>
            </>
          )}
        </div>
      </div>

      {/* Automated Insights Strip */}
      {insights.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {insights.map((ins) => {
            const accent =
              ins.tone === 'positive'
                ? 'border-emerald-500/25 bg-emerald-500/5'
                : ins.tone === 'warning'
                  ? 'border-amber-500/30 bg-amber-500/5'
                  : ins.tone === 'info'
                    ? 'border-sky-500/25 bg-sky-500/5'
                    : 'border-border-subtle bg-surface';
            const metricColor =
              ins.tone === 'positive'
                ? 'text-emerald-400'
                : ins.tone === 'warning'
                  ? 'text-amber-300'
                  : ins.tone === 'info'
                    ? 'text-sky-400'
                    : 'text-ink-primary';

            return (
              <div key={ins.id} className={`rounded-2xl border p-4 ${accent}`}>
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <Lightbulb className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">{ins.title}</span>
                </div>
                <p className={`mt-1.5 font-mono text-lg font-bold tabular-nums ${metricColor}`}>
                  {ins.metric}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-ink-secondary">{ins.detail}</p>
              </div>
            );
          })}
        </div>
      )}

      {/* Main Chart: Total Net Worth Over Time */}
      <section className="rounded-2xl border border-border-subtle bg-surface p-5 sm:p-6 shadow-card">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">Net Worth Over Time</h3>
            <p className="text-xs text-ink-secondary">
              {periodDelta
                ? `${formatCAD(periodDelta.dollarChange, { signed: true, whole: true })} (${formatPercent(
                    periodDelta.percentChange,
                    { signed: true },
                  )}) across ${filteredTimeline.length} snapshot${filteredTimeline.length === 1 ? '' : 's'}`
                : 'Historical net worth trajectory'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl bg-surface-subtle p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setNetWorthView('total')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  netWorthView === 'total'
                    ? 'bg-surface text-ink-primary shadow-sm'
                    : 'text-ink-secondary'
                }`}
              >
                Net Worth
              </button>
              <button
                type="button"
                onClick={() => setNetWorthView('breakdown')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  netWorthView === 'breakdown'
                    ? 'bg-surface text-ink-primary shadow-sm'
                    : 'text-ink-secondary'
                }`}
              >
                Breakdown
              </button>
            </div>

            <div className="flex rounded-xl bg-surface-subtle p-1 text-xs font-medium">
              {(['3M', '6M', '1Y', 'YTD', 'ALL'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    range === r
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={filteredTimeline.map((s) => ({
                ...s,
                label: formatChartDate(s.date),
              }))}
              margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
            >
              <defs>
                <linearGradient id="netWorthGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                </linearGradient>
                <linearGradient id="invGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="bankGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="otherAssetGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#14b8a6" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#14b8a6" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => formatCAD(Number(v), { compact: true })}
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
                width={64}
              />
              <Tooltip
                contentStyle={TOOLTIP_CONTENT_STYLE}
                itemStyle={TOOLTIP_ITEM_STYLE}
                labelStyle={TOOLTIP_LABEL_STYLE}
                labelFormatter={(_, payload) => {
                  const rawDate = payload?.[0]?.payload?.date as string | undefined;
                  return rawDate ? formatShortDate(rawDate) : '';
                }}
                formatter={(value: number, name: string) => [formatCAD(value), name]}
              />

              {netWorthView === 'total' ? (
                <Area
                  type="monotone"
                  dataKey="netWorth"
                  name="Total Net Worth"
                  stroke="#10b981"
                  strokeWidth={2.5}
                  fill="url(#netWorthGrad)"
                  activeDot={{ r: 5 }}
                />
              ) : (
                <>
                  <Area
                    type="monotone"
                    dataKey="investmentTotal"
                    name="Investments"
                    stroke="#10b981"
                    strokeWidth={2}
                    fill="url(#invGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="bankingTotal"
                    name="Banking"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    fill="url(#bankGrad)"
                  />
                  {filteredTimeline.some((s) => s.otherAssetTotal > 0) && (
                    <Area
                      type="monotone"
                      dataKey="otherAssetTotal"
                      name="Other Assets"
                      stroke="#14b8a6"
                      strokeWidth={2}
                      fill="url(#otherAssetGrad)"
                    />
                  )}
                  <Area
                    type="monotone"
                    dataKey="liabilityTotal"
                    name="Liabilities"
                    stroke="#f43f5e"
                    strokeWidth={2}
                    fill="none"
                    strokeDasharray="4 4"
                  />
                </>
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Row: Asset Allocation Donut + Current-Year Contribution Room */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Asset Allocation */}
        <section className="rounded-2xl border border-border-subtle bg-surface p-5 sm:p-6 shadow-card lg:col-span-6">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-ink-primary">Asset Allocation</h3>
              <p className="text-xs text-ink-secondary">
                Total Assets: {formatCAD(latest.totalAssets, { whole: true })}
              </p>
            </div>
            <div className="flex rounded-xl bg-surface-subtle p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setAllocationMode('type')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  allocationMode === 'type'
                    ? 'bg-surface text-ink-primary shadow-sm'
                    : 'text-ink-secondary'
                }`}
              >
                By Type
              </button>
              <button
                type="button"
                onClick={() => setAllocationMode('account')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  allocationMode === 'account'
                    ? 'bg-surface text-ink-primary shadow-sm'
                    : 'text-ink-secondary'
                }`}
              >
                By Account
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-12">
            <div className="h-52 sm:col-span-6">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={allocationData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={2}
                  >
                    {allocationData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} stroke="none" />
                    ))}
                  </Pie>
                  <Tooltip
                    content={<AllocationPieTooltip totalAssets={latest.totalAssets} />}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-2.5 sm:col-span-6">
              {allocationData.map((item) => {
                const pct =
                  latest.totalAssets > 0 ? (item.value / latest.totalAssets) * 100 : 0;
                return (
                  <div key={item.name} className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate font-medium text-ink-primary">{item.name}</span>
                    </div>
                    <div className="shrink-0 font-mono tabular-nums text-right">
                      <span className="font-semibold text-ink-primary">
                        {formatCAD(item.value, { whole: true })}
                      </span>
                      <span className="ml-1.5 text-ink-muted">({pct.toFixed(1)}%)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Registered Contribution Room Summary */}
        <section className="flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface p-5 sm:p-6 shadow-card lg:col-span-6">
          <div>
            <div className="mb-4 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-ink-primary">
                  Contribution Room ({currentYear})
                </h3>
                <p className="text-xs text-ink-secondary">
                  Remaining TFSA, FHSA &amp; RRSP room
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('investments')}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline"
              >
                Manage <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-4">
              {roomStatuses.map((room) => {
                const pct = Math.min(100, Math.max(0, room.percentUsed ?? 0));
                const barClass = room.isOverContributed
                  ? 'bg-rose-500'
                  : room.accountType === 'tfsa'
                    ? 'bg-emerald-500'
                    : room.accountType === 'fhsa'
                      ? 'bg-amber-400'
                      : 'bg-violet-500';
                return (
                  <div key={room.accountType} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-ink-primary">{room.label}</span>
                        {room.isOverContributed && <Badge variant="rose">Over Limit</Badge>}
                      </div>
                      <span className="font-mono tabular-nums text-ink-secondary">
                        <strong className="text-ink-primary">
                          {room.remainingRoom !== null
                            ? room.remainingRoom >= 0
                              ? `${formatCAD(room.remainingRoom, { whole: true })} left`
                              : `${formatCAD(Math.abs(room.remainingRoom), { whole: true })} over`
                            : 'Not set'}
                        </strong>
                        {room.totalAvailableRoom !== null && (
                          <span className="ml-1.5 text-ink-muted">
                            ({formatCAD(room.usedThisYear, { whole: true })} /{' '}
                            {formatCAD(room.totalAvailableRoom, { whole: true })} in {currentYear})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                      <div
                        className={`h-full rounded-full transition-all ${barClass}`}
                        style={{ width: `${room.hasConfiguredRoom ? pct : 0}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-ink-muted">
                      <span>
                        {!room.hasConfiguredRoom
                          ? 'Add yearly room in Investments tab'
                          : room.accountType === 'tfsa' && room.pendingNextYearRestoral > 0
                            ? `+${formatCAD(room.pendingNextYearRestoral, { whole: true })} restores Jan 1, ${currentYear + 1}`
                            : room.accountType === 'fhsa' && room.lifetimeLimit !== null
                              ? `Lifetime used: ${formatCAD(room.lifetimeContributions, { whole: true })} / ${formatCAD(room.lifetimeLimit, { whole: true })}`
                              : `Carry-in: ${formatCAD(room.carryIn, { whole: true })} · Added ${currentYear}: ${formatCAD(room.newRoomAddedThisYear, { whole: true })}`}
                      </span>
                      {room.percentUsed !== null && (
                        <span className="font-mono">{room.percentUsed.toFixed(0)}%</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* Per-Account Balance History Chart */}
      <section className="rounded-2xl border border-border-subtle bg-surface p-5 sm:p-6 shadow-card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">Per-Account History</h3>
            <p className="text-xs text-ink-secondary">
              Click an account to toggle visibility
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={includeInactiveAccounts}
                onChange={(e) => setIncludeInactiveAccounts(e.target.checked)}
                className="rounded accent-emerald-500"
              />
              Include inactive accounts
            </label>

            <div className="flex flex-wrap rounded-xl bg-surface-subtle p-1 text-xs font-medium">
              {(['all', 'banking', 'investment', 'other_asset', 'liability'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setAccountCategoryFilter(cat)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    accountCategoryFilter === cat
                      ? 'bg-surface text-ink-primary shadow-sm'
                      : 'text-ink-secondary'
                  }`}
                >
                  {cat === 'all' ? 'All' : CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Interactive Account Legend Chips */}
        <div className="mb-4 flex flex-wrap gap-2">
          {chartAccounts.map((acc, idx) => {
            const color = ACCOUNT_LINE_COLORS[idx % ACCOUNT_LINE_COLORS.length];
            const isHidden = Boolean(hiddenAccountIds[acc.id]);
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() =>
                  setHiddenAccountIds((prev) => ({ ...prev, [acc.id]: !prev[acc.id] }))
                }
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                  isHidden
                    ? 'border-border-subtle bg-transparent text-ink-muted line-through opacity-55'
                    : 'border-border-strong bg-surface-subtle/60 text-ink-primary'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: color }}
                />
                {acc.name}
                {!acc.isActive && !/\((closed|inactive)\)/i.test(acc.name) && (
                  <span className="text-[10px] text-ink-muted">(Inactive)</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={perAccountChartData}
              margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => formatCAD(Number(v), { compact: true })}
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
                width={64}
              />
              <Tooltip
                contentStyle={TOOLTIP_CONTENT_STYLE}
                itemStyle={TOOLTIP_ITEM_STYLE}
                labelStyle={TOOLTIP_LABEL_STYLE}
                labelFormatter={(_, payload) => {
                  const rawDate = payload?.[0]?.payload?.date as string | undefined;
                  return rawDate ? formatShortDate(rawDate) : '';
                }}
                formatter={(value: number, name: string) => [formatCAD(value), name]}
              />
              {chartAccounts.map((acc, idx) => {
                if (hiddenAccountIds[acc.id]) return null;
                const color = ACCOUNT_LINE_COLORS[idx % ACCOUNT_LINE_COLORS.length];
                return (
                  <Line
                    key={acc.id}
                    type="monotone"
                    dataKey={acc.id}
                    name={acc.name}
                    stroke={color}
                    strokeWidth={2}
                    strokeDasharray={acc.isActive ? undefined : '5 4'}
                    dot={{ r: 2.5 }}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                  />
                );
              })}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Investment P&L Chart & Summary */}
      {pnlChartData.length > 0 && (
        <section className="rounded-2xl border border-border-subtle bg-surface p-5 sm:p-6 shadow-card">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-ink-primary">Investment P&amp;L</h3>
              <p className="text-xs text-ink-secondary">
                Net invested capital vs. current value by account type
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-3 text-[11px] text-ink-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-slate-500" />
                  Net Contributed
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  Current Value
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('investments')}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline"
              >
                Full P&amp;L Ledger <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-center">
            <div className="h-64 lg:col-span-6">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={pnlChartData}
                  margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(148,163,184,0.14)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: '#94a3b8' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => formatCAD(Number(v), { compact: true })}
                    tick={{ fontSize: 11, fill: '#94a3b8' }}
                    axisLine={false}
                    tickLine={false}
                    width={62}
                  />
                  <Tooltip
                    contentStyle={TOOLTIP_CONTENT_STYLE}
                    itemStyle={TOOLTIP_ITEM_STYLE}
                    labelStyle={TOOLTIP_LABEL_STYLE}
                    formatter={(val: number, name: string) => [formatCAD(val), name]}
                  />
                  <Bar
                    dataKey="netInvested"
                    name="Net Contributed"
                    fill="#475569"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="currentBalance"
                    name="Current Value"
                    fill="#10b981"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="overflow-x-auto lg:col-span-6">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border-subtle text-ink-muted">
                  <tr>
                    <th className="pb-2.5 font-medium">Account Type</th>
                    <th className="pb-2.5 text-right font-medium">Net Invested</th>
                    <th className="pb-2.5 text-right font-medium">Current Value</th>
                    <th className="pb-2.5 text-right font-medium">Total P&amp;L</th>
                    <th className="pb-2.5 text-right font-medium">Return</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle font-mono tabular-nums">
                  {pnlReport.byType.map((g) => (
                    <tr key={g.subType}>
                      <td className="py-2.5 font-sans font-semibold text-ink-primary">
                        {g.label}
                      </td>
                      <td className="py-2.5 text-right text-ink-secondary">
                        {formatCAD(g.netContributed, { whole: true })}
                      </td>
                      <td className="py-2.5 text-right text-ink-primary">
                        {formatCAD(g.currentBalance, { whole: true })}
                      </td>
                      <td
                        className={`py-2.5 text-right font-semibold ${
                          g.pnlDollars >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatCAD(g.pnlDollars, { signed: true, whole: true })}
                      </td>
                      <td
                        className={`py-2.5 text-right ${
                          (g.pnlPercent ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatPercent(g.pnlPercent, { signed: true })}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-surface-subtle/40 font-bold">
                    <td className="py-2.5 font-sans text-ink-primary">All Investments</td>
                    <td className="py-2.5 text-right text-ink-primary">
                      {formatCAD(pnlReport.overall.netContributed, { whole: true })}
                    </td>
                    <td className="py-2.5 text-right text-ink-primary">
                      {formatCAD(pnlReport.overall.currentBalance, { whole: true })}
                    </td>
                    <td
                      className={`py-2.5 text-right ${
                        pnlReport.overall.pnlDollars >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatCAD(pnlReport.overall.pnlDollars, { signed: true, whole: true })}
                    </td>
                    <td
                      className={`py-2.5 text-right ${
                        (pnlReport.overall.pnlPercent ?? 0) >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {formatPercent(pnlReport.overall.pnlPercent, { signed: true })}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
