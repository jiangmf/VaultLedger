import React, { useMemo, useState } from 'react';
import {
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
  BarChart3,
  CalendarRange,
  Cpu,
  CreditCard,
  Lightbulb,
  Receipt,
  Repeat,
  Store,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react';
import type { NavTab } from '../../../components/layout/AppShell';
import { Badge } from '../../../components/ui/Badge';
import { useVaultStore } from '../../../core/store/useVaultStore';
import { getExpenseModuleData } from '../../../core/types/vault';
import { formatCAD, formatShortDate } from '../../../core/utils/format';
import {
  computeCategoryBreakdown,
  computeMonthlySpendingTrend,
  computeNetSpendingForList,
  computeSpendingKpis,
  computeTopMerchants,
  computeYearOverYearComparison,
  filterTransactionsByWindow,
  getAvailableMonths,
  getAvailableSources,
  getAvailableYears,
  resolvePeriodWindows,
  type ExpensePeriodPreset,
} from '../calculations/analytics';
import { generateExpenseInsights } from '../calculations/insights';
import { detectRecurringCharges } from '../calculations/recurring';
import { StatementImportModal } from '../components/StatementImportModal';

export interface ExpenseDrilldownRequest {
  categoryId?: string;
  sourceLabel?: string;
  startDate?: string;
  endDate?: string;
}

interface ExpensesDashboardPageProps {
  onNavigate: (tab: NavTab) => void;
  onDrilldown: (filter: ExpenseDrilldownRequest) => void;
}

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

interface PieEntry {
  name?: string;
  value?: number;
  payload?: { categoryName?: string; netSpending?: number; color?: string; sharePercent?: number };
}

const CategoryPieTooltip: React.FC<{ active?: boolean; payload?: PieEntry[] }> = ({
  active,
  payload,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const entry = payload[0];
  const name = entry.payload?.categoryName ?? entry.name ?? '';
  const value = Number(entry.payload?.netSpending ?? entry.value ?? 0);
  const color = entry.payload?.color ?? '#10b981';
  const pct = Number(entry.payload?.sharePercent ?? 0);

  return (
    <div
      style={{
        backgroundColor: '#0f172a',
        border: '1px solid #334155',
        borderRadius: '12px',
        padding: '10px 12px',
        fontSize: '12px',
        color: '#f8fafc',
        boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.45)',
      }}
    >
      <div className="flex items-center gap-2 font-semibold">
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
        <span>{name}</span>
      </div>
      <div className="mt-1 tabular-nums text-slate-200">
        {formatCAD(value)} <span className="text-slate-400">({pct.toFixed(1)}%)</span>
      </div>
    </div>
  );
};

interface StackedEntry {
  dataKey?: string | number;
  value?: number;
  color?: string;
  payload?: { netSpending?: number };
}

const StackedCategoryTooltip: React.FC<{
  active?: boolean;
  label?: string | number;
  payload?: StackedEntry[];
  series: Array<{ key: string; label: string; color: string }>;
}> = ({ active, label, payload, series }) => {
  if (!active || !payload || payload.length === 0) return null;
  const seriesMap = new Map(series.map((s) => [s.key, s]));
  const rows = payload
    .map((entry) => {
      const key = String(entry.dataKey ?? '');
      const meta = seriesMap.get(key);
      return {
        key,
        label: meta?.label ?? key,
        color: meta?.color ?? entry.color ?? '#64748b',
        value: Number(entry.value ?? 0),
      };
    })
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);

  const total = Number(
    payload[0]?.payload?.netSpending ?? rows.reduce((sum, r) => sum + r.value, 0),
  );

  return (
    <div
      style={{
        backgroundColor: '#0f172a',
        border: '1px solid #334155',
        borderRadius: '12px',
        padding: '10px 12px',
        fontSize: '12px',
        color: '#f8fafc',
        boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.45)',
        minWidth: '185px',
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-4 border-b border-slate-700/80 pb-1 font-semibold">
        <span className="text-slate-200">{label}</span>
        <span className="tabular-nums text-emerald-400">{formatCAD(total)}</span>
      </div>
      <div className="space-y-1">
        {rows.map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-4 text-[11px]">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: r.color }} />
              {r.label}
            </span>
            <span className="font-medium tabular-nums text-slate-100">{formatCAD(r.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const ExpensesDashboardPage: React.FC<ExpensesDashboardPageProps> = ({
  onNavigate,
  onDrilldown,
}) => {
  const vaultDoc = useVaultStore((s) => s.document);
  const expenseData = useMemo(() => getExpenseModuleData(vaultDoc), [vaultDoc]);
  const { categories, transactions } = expenseData;

  const availableMonths = useMemo(() => getAvailableMonths(transactions), [transactions]);
  const availableSources = useMemo(() => getAvailableSources(transactions), [transactions]);

  const [preset, setPreset] = useState<ExpensePeriodPreset>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => availableMonths[0] ?? '');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [yoyBaseYear, setYoyBaseYear] = useState<number | null>(null);
  const [yoyCompareYear, setYoyCompareYear] = useState<number | null>(null);
  const [yoyChartMode, setYoyChartMode] = useState<'monthly' | 'cumulative' | 'annual'>('monthly');
  const [yoyScope, setYoyScope] = useState<'matched' | 'full'>('matched');
  const [recurringView, setRecurringView] = useState<'active' | 'all'>('active');
  const [importOpen, setImportOpen] = useState(false);

  const availableYears = useMemo(
    () => getAvailableYears(transactions, sourceFilter || undefined),
    [transactions, sourceFilter],
  );

  const effectiveMonth =
    selectedMonth && availableMonths.includes(selectedMonth)
      ? selectedMonth
      : availableMonths[0] ?? '';

  const windows = useMemo(
    () =>
      resolvePeriodWindows(transactions, {
        preset,
        selectedMonth: effectiveMonth,
        customStart: customStart || undefined,
        customEnd: customEnd || undefined,
        sourceLabel: sourceFilter || undefined,
      }),
    [transactions, preset, effectiveMonth, customStart, customEnd, sourceFilter],
  );

  const periodTxs = useMemo(
    () => filterTransactionsByWindow(transactions, windows.current, sourceFilter || undefined),
    [transactions, windows.current, sourceFilter],
  );

  const previousTxs = useMemo(
    () =>
      windows.previous
        ? filterTransactionsByWindow(transactions, windows.previous, sourceFilter || undefined)
        : null,
    [transactions, windows.previous, sourceFilter],
  );

  const kpis = useMemo(
    () => computeSpendingKpis(periodTxs, previousTxs, windows.current.daySpan),
    [periodTxs, previousTxs, windows.current.daySpan],
  );

  const breakdown = useMemo(
    () => computeCategoryBreakdown(periodTxs, categories),
    [periodTxs, categories],
  );
  const positiveBreakdown = useMemo(
    () => breakdown.filter((b) => b.netSpending > 0),
    [breakdown],
  );

  const monthlyTrend = useMemo(() => {
    if (preset === 'month') {
      // Show trailing 6 months ending at the selected month for context
      const upToSelected = effectiveMonth
        ? transactions.filter((tx) => tx.date.slice(0, 7) <= effectiveMonth)
        : transactions;
      return computeMonthlySpendingTrend(upToSelected, categories, {
        monthsBack: 6,
        sourceLabel: sourceFilter || undefined,
      });
    }

    // For 3M, 6M, 12M, YTD, All, and Custom, plot every month in the active period
    return computeMonthlySpendingTrend(periodTxs, categories, {
      sourceLabel: sourceFilter || undefined,
    });
  }, [transactions, periodTxs, categories, preset, effectiveMonth, sourceFilter]);

  const stackedChartRows = useMemo(
    () =>
      monthlyTrend.points.map((pt) => ({
        label: pt.label,
        netSpending: pt.netSpending,
        ...pt.byCategory,
      })),
    [monthlyTrend.points],
  );

  const topMerchants = useMemo(
    () => computeTopMerchants(periodTxs, categories, 8),
    [periodTxs, categories],
  );

  const recurringCharges = useMemo(
    () => detectRecurringCharges(transactions, categories, sourceFilter || undefined),
    [transactions, categories, sourceFilter],
  );

  const yoyComparison = useMemo(
    () =>
      computeYearOverYearComparison(transactions, categories, {
        baseYear: yoyBaseYear ?? undefined,
        compareYear: yoyCompareYear ?? undefined,
        sourceLabel: sourceFilter || undefined,
      }),
    [transactions, categories, yoyBaseYear, yoyCompareYear, sourceFilter],
  );

  const annualStackedRows = useMemo(
    () =>
      (yoyComparison?.annualSummaries ?? []).map((row) => ({
        year: row.year,
        netSpending: row.netSpending,
        ...row.byCategory,
      })),
    [yoyComparison],
  );

  const sameMonthYoY = useMemo(() => {
    if (preset !== 'month' || !effectiveMonth) return null;
    const year = Number(effectiveMonth.slice(0, 4));
    const priorYm = `${year - 1}${effectiveMonth.slice(4)}`;
    const priorTxs = transactions.filter(
      (t) =>
        !t.excluded &&
        (!sourceFilter || t.sourceLabel === sourceFilter) &&
        t.date.slice(0, 7) === priorYm,
    );
    if (priorTxs.length === 0) return null;
    const priorNet = computeNetSpendingForList(priorTxs).netSpending;
    if (priorNet <= 0) return null;
    const delta = Math.round((kpis.netSpending - priorNet) * 100) / 100;
    const pct = Math.round((delta / priorNet) * 1000) / 10;
    const label = new Date(
      Date.UTC(year - 1, Number(effectiveMonth.slice(5, 7)) - 1, 1),
    ).toLocaleDateString('en-CA', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    return { priorNet, delta, pct, label };
  }, [preset, effectiveMonth, transactions, sourceFilter, kpis.netSpending]);

  const insights = useMemo(
    () =>
      generateExpenseInsights({
        periodTxs,
        allTransactions: transactions,
        categories,
        recurringCharges,
        periodLabel: windows.current.label,
        sourceLabel: sourceFilter || undefined,
        yoyComparison,
      }),
    [
      periodTxs,
      transactions,
      categories,
      recurringCharges,
      windows.current.label,
      sourceFilter,
      yoyComparison,
    ],
  );

  const activeRecurringCharges = useMemo(
    () => recurringCharges.filter((r) => r.isActive),
    [recurringCharges],
  );
  const endedRecurringCount = recurringCharges.length - activeRecurringCharges.length;
  const displayedRecurringCharges =
    recurringView === 'active' && activeRecurringCharges.length > 0
      ? activeRecurringCharges
      : recurringCharges;

  const monthlyRecurringTotal = useMemo(
    () => activeRecurringCharges.reduce((s, r) => s + r.averageAmount, 0),
    [activeRecurringCharges],
  );

  const handleCategoryClick = (categoryId: string) => {
    onDrilldown({
      categoryId,
      sourceLabel: sourceFilter || undefined,
      startDate: windows.current.startDate ?? undefined,
      endDate: windows.current.endDate ?? undefined,
    });
  };

  if (transactions.length === 0) {
    return (
      <div className="space-y-6">
        <div className="rounded-3xl border border-border-subtle bg-surface p-10 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
            <Receipt className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-xl font-bold text-ink-primary">
            Start Tracking Your Expenses Privately
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-ink-secondary">
            Import CSV or PDF statements from any bank or credit card to track spending, trends,
            year-over-year changes, and recurring bills — encrypted inside your vault.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
            >
              <Upload className="h-4 w-4" /> Import Your First Statement (CSV / PDF)
            </button>
            <button
              type="button"
              onClick={() => onNavigate('system-ai')}
              className="inline-flex items-center gap-2 rounded-xl border border-border-subtle bg-surface-subtle px-5 py-2.5 text-sm font-medium text-ink-primary transition hover:border-border-strong"
            >
              <Cpu className="h-4 w-4 text-sky-400" /> Set Up Local AI Runtime
            </button>
          </div>
        </div>

        <StatementImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          onOpenLocalAiSetup={() => onNavigate('system-ai')}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Toolbar: Period + Source Filter + Import CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-border-subtle bg-surface p-1">
            {(
              [
                { id: 'month', label: 'Month' },
                { id: '3m', label: '3M' },
                { id: '6m', label: '6M' },
                { id: '12m', label: '12M' },
                { id: 'ytd', label: 'YTD' },
                { id: 'all', label: 'All' },
                { id: 'custom', label: 'Custom' },
              ] as Array<{ id: ExpensePeriodPreset; label: string }>
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  preset === p.id
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'month' && availableMonths.length > 0 && (
            <select
              value={effectiveMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-primary focus:border-emerald-500 focus:outline-none"
            >
              {availableMonths.map((ym) => (
                <option key={ym} value={ym}>
                  {ym}
                </option>
              ))}
            </select>
          )}

          {preset === 'custom' && (
            <div className="flex items-center gap-1.5 text-xs">
              <CalendarRange className="h-3.5 w-3.5 text-ink-muted" />
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-xs text-ink-primary"
              />
              <span className="text-ink-muted">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-xs text-ink-primary"
              />
            </div>
          )}

          {availableSources.length > 1 && (
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-primary focus:border-emerald-500 focus:outline-none"
            >
              <option value="">All Cards &amp; Sources</option>
              {availableSources.map((src) => (
                <option key={src} value={src}>
                  {src}
                </option>
              ))}
            </select>
          )}
        </div>

        <button
          type="button"
          onClick={() => setImportOpen(true)}
          className="inline-flex items-center gap-2 whitespace-nowrap rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-sm shadow-emerald-500/20 transition hover:bg-emerald-400"
        >
          <Upload className="h-3.5 w-3.5" /> Import Statements
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-ink-muted">
              Net Spending · {windows.current.label}
            </span>
            <Receipt className="h-4 w-4 shrink-0 text-emerald-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-ink-primary">
            {formatCAD(kpis.netSpending)}
          </p>
          <div className="mt-2 space-y-0.5 text-xs">
            <div className="flex items-center gap-1 whitespace-nowrap">
              {kpis.deltaAmount !== null ? (
                <span
                  className={`inline-flex items-center gap-1 font-medium tabular-nums ${
                    kpis.deltaAmount > 0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {kpis.deltaAmount > 0 ? (
                    <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                  )}
                  {formatCAD(kpis.deltaAmount, { signed: true, whole: true })}
                  {kpis.deltaPercent !== null &&
                    ` (${kpis.deltaPercent > 0 ? '+' : ''}${kpis.deltaPercent.toFixed(1)}%)`}
                  {windows.previous ? ` vs ${windows.previous.label}` : ''}
                </span>
              ) : (
                <span className="text-ink-muted">No prior baseline</span>
              )}
            </div>
            {sameMonthYoY && (
              <p className="whitespace-nowrap text-[11px] tabular-nums text-ink-muted">
                YoY vs {sameMonthYoY.label}:{' '}
                <span
                  className={`font-semibold ${
                    sameMonthYoY.delta > 0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {sameMonthYoY.delta > 0 ? '+' : ''}
                  {sameMonthYoY.pct.toFixed(1)}% (
                  {formatCAD(sameMonthYoY.delta, { signed: true, whole: true })})
                </span>
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink-muted">Daily Average Spend</span>
            <CalendarRange className="h-4 w-4 shrink-0 text-sky-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-ink-primary">
            {formatCAD(kpis.dailyAverage)}
          </p>
          <p className="mt-2 text-xs text-ink-muted">
            Across {windows.current.daySpan} day{windows.current.daySpan === 1 ? '' : 's'}
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink-muted">Activity &amp; Refunds</span>
            <CreditCard className="h-4 w-4 shrink-0 text-violet-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-ink-primary">
            {kpis.transactionCount}{' '}
            <span className="font-sans text-sm font-medium text-ink-muted">charges</span>
          </p>
          <p className="mt-2 text-xs text-ink-secondary">
            {kpis.refundCount > 0 ? (
              <span className="text-emerald-400">
                {kpis.refundCount} refund{kpis.refundCount === 1 ? '' : 's'} (-
                {formatCAD(kpis.totalRefunds)})
              </span>
            ) : (
              'No refunds in period'
            )}
          </p>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink-muted">Largest Purchase</span>
            <TrendingUp className="h-4 w-4 shrink-0 text-amber-400" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums text-ink-primary">
            {kpis.largestExpense ? formatCAD(kpis.largestExpense.amount) : '—'}
          </p>
          {kpis.largestExpense ? (
            <div className="mt-2 flex items-center justify-between gap-2 text-xs">
              <span
                className="truncate text-ink-secondary"
                title={kpis.largestExpense.merchant}
              >
                {kpis.largestExpense.merchant}
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-ink-muted">
                {formatShortDate(kpis.largestExpense.date)}
              </span>
            </div>
          ) : (
            <p className="mt-2 text-xs text-ink-muted">No expenses in range</p>
          )}
        </div>
      </div>

      {/* Main Charts Row */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Spending Breakdown Donut + Drilldown Table */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card xl:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-ink-primary">Spending by Category</h3>
              <p className="text-xs text-ink-muted">Click a category to filter transactions</p>
            </div>
            <Badge variant="slate">{positiveBreakdown.length} categories</Badge>
          </div>

          {positiveBreakdown.length > 0 ? (
            <>
              <div className="mt-3 h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={positiveBreakdown}
                      dataKey="netSpending"
                      nameKey="categoryName"
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={88}
                      paddingAngle={2}
                      onClick={(entry) => {
                        if (entry?.categoryId) handleCategoryClick(String(entry.categoryId));
                      }}
                      className="cursor-pointer outline-none"
                    >
                      {positiveBreakdown.map((item) => (
                        <Cell key={item.categoryId} fill={item.color} stroke="transparent" />
                      ))}
                    </Pie>
                    <Tooltip content={<CategoryPieTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {breakdown.map((item) => (
                  <button
                    key={item.categoryId}
                    type="button"
                    onClick={() => handleCategoryClick(item.categoryId)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-1.5 text-left text-xs transition hover:bg-surface-subtle"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate font-medium text-ink-primary">
                        {item.categoryName}
                      </span>
                      <span className="text-[11px] text-ink-muted">({item.transactionCount})</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 tabular-nums">
                      <span className="text-ink-muted">{item.sharePercent.toFixed(1)}%</span>
                      <span className="w-20 text-right font-semibold text-ink-primary">
                        {formatCAD(item.netSpending)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="py-16 text-center text-xs text-ink-muted">
              No spending recorded for {windows.current.label}.
            </p>
          )}
        </div>

        {/* Monthly Spending Trend */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card xl:col-span-7">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">Monthly Spending Trend</h3>
            <p className="text-xs text-ink-muted">Monthly net spend by category</p>
          </div>

          <div className="mt-4 h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stackedChartRows}>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.35} />
                <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                <YAxis
                  stroke="#94a3b8"
                  fontSize={11}
                  tickFormatter={(v) => `$${Math.round(Number(v))}`}
                />
                <Tooltip content={<StackedCategoryTooltip series={monthlyTrend.stackSeries} />} />
                {monthlyTrend.stackSeries.map((s) => (
                  <Bar
                    key={s.key}
                    dataKey={s.key}
                    stackId="spend"
                    fill={s.color}
                    maxBarSize={48}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>

          {monthlyTrend.stackSeries.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-ink-secondary">
              {monthlyTrend.stackSeries.map((s) => (
                <span key={s.key} className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                  {s.label}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Year-over-Year Comparison */}
      {yoyComparison && (
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          {(() => {
            const useMatched =
              yoyScope === 'matched' &&
              (yoyComparison.baseActiveMonths < 12 ||
                yoyComparison.compareActiveMonths < 12 ||
                yoyComparison.matchedMonthCount < 12);
            const activeBaseTotal = useMatched
              ? yoyComparison.matchedBaseTotal
              : yoyComparison.fullBaseTotal;
            const activeCompareTotal = useMatched
              ? yoyComparison.matchedCompareTotal
              : yoyComparison.fullCompareTotal;
            const activeDeltaAmount = useMatched
              ? yoyComparison.matchedDeltaAmount
              : yoyComparison.fullDeltaAmount;
            const activeDeltaPercent = useMatched
              ? yoyComparison.matchedDeltaPercent
              : yoyComparison.fullDeltaPercent;
            const activeBaseMonths = useMatched
              ? yoyComparison.matchedMonthCount
              : yoyComparison.baseActiveMonths;
            const activeCompareMonths = useMatched
              ? yoyComparison.matchedMonthCount
              : yoyComparison.compareActiveMonths;
            const activeCategoryDeltas = useMatched
              ? yoyComparison.categoryDeltasMatched
              : yoyComparison.categoryDeltasFull;
            const maxAbsCategoryDelta = Math.max(
              1,
              ...activeCategoryDeltas.map((c) => Math.abs(c.deltaAmount)),
            );
            const hasPartialYear =
              yoyComparison.baseActiveMonths < 12 ||
              yoyComparison.compareActiveMonths < 12 ||
              yoyComparison.matchedMonthCount < 12;

            return (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <BarChart3 className="h-4 w-4 text-emerald-400" />
                    <h3 className="text-base font-semibold text-ink-primary">
                      Year-over-Year Comparison
                    </h3>
                    {activeDeltaPercent !== null && (
                      <Badge variant={activeDeltaAmount > 0 ? 'rose' : 'emerald'}>
                        {activeDeltaAmount > 0 ? '+' : ''}
                        {activeDeltaPercent.toFixed(1)}% YoY
                      </Badge>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {/* Year pair selectors */}
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Base year"
                        value={yoyComparison.baseYear}
                        onChange={(e) => {
                          const nextBase = Number(e.target.value);
                          setYoyBaseYear(nextBase);
                          if (nextBase === yoyComparison.compareYear) {
                            const alt = availableYears.find((y) => y !== nextBase) ?? null;
                            setYoyCompareYear(alt);
                          }
                        }}
                        className="rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1 text-xs font-semibold text-emerald-400 focus:border-emerald-500 focus:outline-none"
                      >
                        {yoyComparison.availableYears.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                      <span className="text-ink-muted">vs</span>
                      <select
                        aria-label="Comparison year"
                        value={yoyComparison.compareYear}
                        onChange={(e) => setYoyCompareYear(Number(e.target.value))}
                        className="rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1 text-xs font-semibold text-sky-400 focus:border-emerald-500 focus:outline-none"
                      >
                        {yoyComparison.availableYears
                          .filter((y) => y !== yoyComparison.baseYear)
                          .map((y) => (
                            <option key={y} value={y}>
                              {y}
                            </option>
                          ))}
                      </select>
                    </div>

                    {hasPartialYear && (
                      <div className="inline-flex rounded-lg border border-border-subtle bg-surface-subtle p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setYoyScope('matched')}
                          className={`rounded-md px-2 py-0.5 font-medium transition ${
                            yoyScope === 'matched'
                              ? 'bg-surface text-ink-primary shadow-sm'
                              : 'text-ink-secondary hover:text-ink-primary'
                          }`}
                        >
                          Same Months ({yoyComparison.matchedMonthCount})
                        </button>
                        <button
                          type="button"
                          onClick={() => setYoyScope('full')}
                          className={`rounded-md px-2 py-0.5 font-medium transition ${
                            yoyScope === 'full'
                              ? 'bg-surface text-ink-primary shadow-sm'
                              : 'text-ink-secondary hover:text-ink-primary'
                          }`}
                        >
                          Full Year
                        </button>
                      </div>
                    )}

                    <div className="inline-flex rounded-lg border border-border-subtle bg-surface-subtle p-0.5 text-[11px]">
                      {(
                        [
                          { id: 'monthly', label: 'Monthly' },
                          { id: 'cumulative', label: 'Cumulative' },
                          { id: 'annual', label: 'All Years' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setYoyChartMode(m.id)}
                          className={`rounded-md px-2.5 py-0.5 font-medium transition ${
                            yoyChartMode === m.id
                              ? 'bg-surface text-ink-primary shadow-sm'
                              : 'text-ink-secondary hover:text-ink-primary'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* YoY Summary Strip */}
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 px-3.5 py-2.5">
                    <p className="text-[11px] font-medium text-ink-muted">
                      {yoyComparison.baseYear} ·{' '}
                      {useMatched
                        ? `${activeBaseMonths} matched mo`
                        : `${yoyComparison.baseActiveMonths} active mo`}
                    </p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-ink-primary">
                      {formatCAD(activeBaseTotal)}
                    </p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-ink-secondary">
                      Avg {formatCAD(activeBaseTotal / Math.max(1, activeBaseMonths))}/mo
                      {yoyComparison.projectedBaseAnnual !== null &&
                        ` · est. ${formatCAD(yoyComparison.projectedBaseAnnual)}/yr`}
                    </p>
                  </div>

                  <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 px-3.5 py-2.5">
                    <p className="text-[11px] font-medium text-ink-muted">
                      {yoyComparison.compareYear} ·{' '}
                      {useMatched
                        ? `${activeCompareMonths} matched mo`
                        : `${yoyComparison.compareActiveMonths} active mo`}
                    </p>
                    <p className="mt-1 text-lg font-bold tabular-nums text-ink-primary">
                      {formatCAD(activeCompareTotal)}
                    </p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-ink-secondary">
                      Avg {formatCAD(activeCompareTotal / Math.max(1, activeCompareMonths))}/mo
                    </p>
                  </div>

                  <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 px-3.5 py-2.5">
                    <p className="text-[11px] font-medium text-ink-muted">
                      Net Change ({yoyComparison.baseYear} vs {yoyComparison.compareYear})
                    </p>
                    <p
                      className={`mt-1 flex items-center gap-1.5 text-lg font-bold tabular-nums ${
                        activeDeltaAmount > 0 ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {activeDeltaAmount > 0 ? (
                        <TrendingUp className="h-4 w-4" />
                      ) : (
                        <TrendingDown className="h-4 w-4" />
                      )}
                      {activeDeltaAmount > 0 ? '+' : ''}
                      {formatCAD(activeDeltaAmount)}
                    </p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-ink-secondary">
                      {activeDeltaPercent !== null
                        ? `${activeDeltaPercent > 0 ? '+' : ''}${activeDeltaPercent.toFixed(1)}% ${
                            activeDeltaAmount > 0 ? 'more' : 'less'
                          } spent`
                        : 'No baseline in comparison year'}
                    </p>
                  </div>
                </div>

                {/* YoY Chart + Category Movers */}
                <div className="mt-5 grid grid-cols-1 gap-6 xl:grid-cols-12">
                  {/* Left: Chart */}
                  <div className="xl:col-span-7">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-secondary">
                      <span>
                        {yoyChartMode === 'monthly'
                          ? 'Monthly comparison (Jan–Dec)'
                          : yoyChartMode === 'cumulative'
                            ? 'Cumulative Jan–Dec pace'
                            : 'Annual spend by category'}
                      </span>
                      {yoyChartMode !== 'annual' && (
                        <div className="flex items-center gap-3">
                          <span className="inline-flex items-center gap-1.5 font-medium text-ink-primary">
                            <span className="h-2 w-2 rounded-full bg-emerald-400" />
                            {yoyComparison.baseYear}
                          </span>
                          <span className="inline-flex items-center gap-1.5 font-medium text-ink-primary">
                            <span className="h-2 w-2 rounded-full bg-sky-400" />
                            {yoyComparison.compareYear}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        {yoyChartMode === 'monthly' ? (
                          <BarChart data={yoyComparison.monthlyOverlay}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.35} />
                            <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                            <YAxis
                              stroke="#94a3b8"
                              fontSize={11}
                              tickFormatter={(v) => `$${Math.round(Number(v))}`}
                            />
                            <Tooltip
                              contentStyle={TOOLTIP_CONTENT_STYLE}
                              itemStyle={TOOLTIP_ITEM_STYLE}
                              labelStyle={TOOLTIP_LABEL_STYLE}
                              formatter={(val, name) => [
                                formatCAD(Number(val)),
                                name === 'baseSpend'
                                  ? String(yoyComparison.baseYear)
                                  : String(yoyComparison.compareYear),
                              ]}
                            />
                            <Bar
                              dataKey="compareSpend"
                              fill="#38bdf8"
                              fillOpacity={0.65}
                              radius={[5, 5, 0, 0]}
                              maxBarSize={20}
                            />
                            <Bar
                              dataKey="baseSpend"
                              fill="#10b981"
                              radius={[5, 5, 0, 0]}
                              maxBarSize={20}
                            />
                          </BarChart>
                        ) : yoyChartMode === 'cumulative' ? (
                          <LineChart data={yoyComparison.monthlyOverlay}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.35} />
                            <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                            <YAxis
                              stroke="#94a3b8"
                              fontSize={11}
                              tickFormatter={(v) => `$${Math.round(Number(v))}`}
                            />
                            <Tooltip
                              contentStyle={TOOLTIP_CONTENT_STYLE}
                              itemStyle={TOOLTIP_ITEM_STYLE}
                              labelStyle={TOOLTIP_LABEL_STYLE}
                              formatter={(val, name) => [
                                formatCAD(Number(val)),
                                name === 'baseCumulative'
                                  ? `${yoyComparison.baseYear} Cumulative`
                                  : `${yoyComparison.compareYear} Cumulative`,
                              ]}
                            />
                            <Line
                              type="monotone"
                              dataKey="compareCumulative"
                              stroke="#38bdf8"
                              strokeWidth={2}
                              strokeDasharray="5 4"
                              dot={{ r: 3, fill: '#38bdf8' }}
                              connectNulls={false}
                            />
                            <Line
                              type="monotone"
                              dataKey="baseCumulative"
                              stroke="#10b981"
                              strokeWidth={2.5}
                              dot={{ r: 3.5, fill: '#10b981' }}
                              connectNulls={false}
                            />
                          </LineChart>
                        ) : (
                          <BarChart data={annualStackedRows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.35} />
                            <XAxis dataKey="year" stroke="#94a3b8" fontSize={11} />
                            <YAxis
                              stroke="#94a3b8"
                              fontSize={11}
                              tickFormatter={(v) => `$${Math.round(Number(v))}`}
                            />
                            <Tooltip
                              content={
                                <StackedCategoryTooltip series={yoyComparison.annualStackSeries} />
                              }
                            />
                            {yoyComparison.annualStackSeries.map((s) => (
                              <Bar
                                key={s.key}
                                dataKey={s.key}
                                stackId="annual"
                                fill={s.color}
                                maxBarSize={56}
                              />
                            ))}
                          </BarChart>
                        )}
                      </ResponsiveContainer>
                    </div>

                    {yoyChartMode === 'annual' && yoyComparison.annualStackSeries.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-ink-secondary">
                        {yoyComparison.annualStackSeries.map((s) => (
                          <span key={s.key} className="inline-flex items-center gap-1.5">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: s.color }}
                            />
                            {s.label}
                          </span>
                        ))}
                      </div>
                    )}

                    {yoyChartMode === 'annual' && (
                      <div className="mt-3 overflow-x-auto rounded-xl border border-border-subtle">
                        <table className="w-full text-left text-[11px]">
                          <thead className="bg-surface-subtle/60 text-ink-muted">
                            <tr>
                              <th className="px-3 py-2 font-medium">Year</th>
                              <th className="px-3 py-2 text-right font-medium">Total</th>
                              <th className="px-3 py-2 text-right font-medium">Months</th>
                              <th className="px-3 py-2 text-right font-medium">Avg / Mo</th>
                              <th className="px-3 py-2 text-right font-medium">Pace YoY</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border-subtle tabular-nums">
                            {yoyComparison.annualSummaries.map((row) => (
                              <tr key={row.year}>
                                <td className="px-3 py-1.5 font-semibold text-ink-primary">
                                  {row.year}
                                </td>
                                <td className="px-3 py-1.5 text-right font-medium text-ink-primary">
                                  {formatCAD(row.netSpending)}
                                </td>
                                <td className="px-3 py-1.5 text-right text-ink-secondary">
                                  {row.activeMonths}
                                </td>
                                <td className="px-3 py-1.5 text-right text-ink-secondary">
                                  {formatCAD(row.monthlyAverage)}
                                </td>
                                <td className="px-3 py-1.5 text-right font-semibold">
                                  {row.yoyPacePercent !== null ? (
                                    <span
                                      className={
                                        row.yoyPacePercent > 0
                                          ? 'text-rose-400'
                                          : 'text-emerald-400'
                                      }
                                    >
                                      {row.yoyPacePercent > 0 ? '+' : ''}
                                      {row.yoyPacePercent.toFixed(1)}%
                                    </span>
                                  ) : (
                                    <span className="text-ink-muted">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Right: Category YoY Movers */}
                  <div className="xl:col-span-5">
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className="font-semibold text-ink-primary">Category YoY Movers</span>
                      <span className="text-[11px] text-ink-muted">Click to inspect</span>
                    </div>
                    <div className="max-h-[280px] space-y-1.5 overflow-y-auto pr-1">
                      {activeCategoryDeltas.map((cat) => {
                        const barWidth = Math.max(
                          4,
                          Math.round((Math.abs(cat.deltaAmount) / maxAbsCategoryDelta) * 100),
                        );
                        const isUp = cat.deltaAmount > 0;
                        return (
                          <button
                            key={cat.categoryId}
                            type="button"
                            onClick={() =>
                              onDrilldown({
                                categoryId: cat.categoryId,
                                sourceLabel: sourceFilter || undefined,
                                startDate: `${yoyComparison.baseYear}-01-01`,
                                endDate: `${yoyComparison.baseYear}-12-31`,
                              })
                            }
                            className="w-full rounded-xl border border-transparent px-2.5 py-2 text-left text-xs transition hover:border-border-subtle hover:bg-surface-subtle/60"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: cat.color }}
                                />
                                <span className="truncate font-medium text-ink-primary">
                                  {cat.categoryName}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                                <span
                                  className={`font-semibold ${
                                    isUp
                                      ? 'text-rose-400'
                                      : cat.deltaAmount < 0
                                        ? 'text-emerald-400'
                                        : 'text-ink-muted'
                                  }`}
                                >
                                  {isUp ? '+' : ''}
                                  {formatCAD(cat.deltaAmount)}
                                </span>
                                {cat.deltaPercent !== null && (
                                  <span className="text-[10px] text-ink-muted">
                                    ({cat.deltaPercent > 0 ? '+' : ''}
                                    {cat.deltaPercent.toFixed(0)}%)
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="mt-1 flex items-center justify-between gap-2 text-[10px] tabular-nums text-ink-muted">
                              <span>
                                {yoyComparison.baseYear}: {formatCAD(cat.baseSpend)} ·{' '}
                                {yoyComparison.compareYear}: {formatCAD(cat.compareSpend)}
                              </span>
                            </div>
                            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface-subtle">
                              <div
                                className={`h-full rounded-full ${
                                  isUp ? 'bg-rose-400/80' : 'bg-emerald-400/80'
                                }`}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* Insights Row */}
      {insights.length > 0 && (
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center gap-2 text-base font-semibold text-ink-primary">
            <Lightbulb className="h-4 w-4 text-amber-400" />
            Spending Insights
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {insights.map((ins) => {
              const handleInsightDrilldown = () => {
                if (ins.actionCategoryId) {
                  if (ins.id.startsWith('yoy-') && yoyComparison) {
                    onDrilldown({
                      categoryId: ins.actionCategoryId,
                      sourceLabel: sourceFilter || undefined,
                      startDate: `${yoyComparison.baseYear}-01-01`,
                      endDate: `${yoyComparison.baseYear}-12-31`,
                    });
                  } else {
                    handleCategoryClick(ins.actionCategoryId);
                  }
                  return;
                }
                if (ins.id === 'yoy-overall-pace' && yoyComparison) {
                  onDrilldown({
                    sourceLabel: sourceFilter || undefined,
                    startDate: `${yoyComparison.baseYear}-01-01`,
                    endDate: `${yoyComparison.baseYear}-12-31`,
                  });
                  return;
                }
                onDrilldown({
                  sourceLabel: sourceFilter || undefined,
                  startDate: windows.current.startDate ?? undefined,
                  endDate: windows.current.endDate ?? undefined,
                });
              };

              return (
                <div
                  key={ins.id}
                  className={`flex flex-col justify-between rounded-xl border p-3.5 text-xs ${
                    ins.tone === 'warning'
                      ? 'border-amber-500/30 bg-amber-500/10'
                      : ins.tone === 'positive'
                        ? 'border-emerald-500/30 bg-emerald-500/10'
                        : 'border-border-subtle bg-surface-subtle/50'
                  }`}
                >
                  <div>
                    <p className="font-semibold text-ink-primary">{ins.title}</p>
                    <p className="mt-1 leading-relaxed text-ink-secondary">{ins.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleInsightDrilldown}
                    className="mt-2.5 inline-flex items-center gap-1 self-start text-[11px] font-semibold text-emerald-400 hover:underline"
                  >
                    Inspect transactions <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bottom Row: Top Merchants & Recurring Charges */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Top Merchants */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-base font-semibold text-ink-primary">
                <Store className="h-4 w-4 text-sky-400" />
                Top Merchants ({windows.current.label})
              </div>
              <p className="mt-0.5 text-xs text-ink-muted">Highest net spend merchants in period</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('expenses-transactions')}
              className="shrink-0 whitespace-nowrap text-xs font-medium text-emerald-400 hover:underline"
            >
              View Ledger →
            </button>
          </div>

          <div className="mt-4 space-y-3">
            {topMerchants.map((m) => {
              const barPct = Math.max(4, Math.min(100, m.sharePercent * 2.2));
              return (
                <div key={m.normalizedKey} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: m.categoryColor }}
                      />
                      <span className="truncate font-medium text-ink-primary">{m.merchant}</span>
                      <span className="shrink-0 text-[11px] text-ink-muted">
                        {m.transactionCount}× · avg {formatCAD(m.averageTicket)}
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-ink-primary">
                      {formatCAD(m.netSpending)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${barPct}%`, backgroundColor: m.categoryColor }}
                    />
                  </div>
                </div>
              );
            })}
            {topMerchants.length === 0 && (
              <p className="py-8 text-center text-xs text-ink-muted">
                No merchants in this period.
              </p>
            )}
          </div>
        </div>

        {/* Detected Recurring Charges */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-base font-semibold text-ink-primary">
                <Repeat className="h-4 w-4 shrink-0 text-violet-400" />
                Detected Recurring Charges
              </div>
              <p className="mt-0.5 text-xs tabular-nums text-ink-muted">
                {activeRecurringCharges.length > 0
                  ? `Active: ~${formatCAD(monthlyRecurringTotal)}/mo · ${formatCAD(monthlyRecurringTotal * 12)}/yr`
                  : 'Monthly bills and subscriptions'}
              </p>
            </div>
            {endedRecurringCount > 0 && activeRecurringCharges.length > 0 && (
              <div className="inline-flex shrink-0 rounded-lg border border-border-subtle bg-surface-subtle p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setRecurringView('active')}
                  className={`whitespace-nowrap rounded-md px-2 py-0.5 font-medium transition ${
                    recurringView === 'active'
                      ? 'bg-surface text-ink-primary shadow-sm'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Active ({activeRecurringCharges.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRecurringView('all')}
                  className={`whitespace-nowrap rounded-md px-2 py-0.5 font-medium transition ${
                    recurringView === 'all'
                      ? 'bg-surface text-ink-primary shadow-sm'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  All ({recurringCharges.length})
                </button>
              </div>
            )}
          </div>

          <div className="mt-4 max-h-[420px] divide-y divide-border-subtle overflow-y-auto pr-1">
            {displayedRecurringCharges.map((r) => (
              <div
                key={r.normalizedKey}
                className={`flex items-center justify-between gap-3 py-2.5 text-xs ${
                  r.isActive ? '' : 'opacity-60'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: r.categoryColor }}
                    />
                    <span className="truncate font-medium text-ink-primary">{r.merchant}</span>
                    {r.isActive ? (
                      <Badge variant={r.confidence === 'high' ? 'emerald' : 'slate'}>
                        {r.distinctMonths} mo
                      </Badge>
                    ) : (
                      <Badge variant="slate">Ended · {r.distinctMonths} mo</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
                    <CreditCard className="h-3 w-3" /> {r.sourceLabel || 'Unassigned'} · Last:{' '}
                    {formatShortDate(r.lastChargedDate)}
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="font-semibold text-ink-primary">{formatCAD(r.averageAmount)}/mo</p>
                  <p className="text-[11px] text-ink-muted">
                    ~{formatCAD(r.annualizedEstimate)}/yr
                  </p>
                </div>
              </div>
            ))}
            {displayedRecurringCharges.length === 0 && (
              <p className="py-10 text-center text-xs text-ink-muted">
                Import 2+ months of statements to automatically detect recurring bills and
                subscriptions.
              </p>
            )}
          </div>
        </div>
      </div>

      <StatementImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onOpenLocalAiSetup={() => onNavigate('system-ai')}
      />
    </div>
  );
};
