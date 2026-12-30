import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookmarkPlus,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CreditCard,
  Download,
  Edit3,
  EyeOff,
  History,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { NavTab } from '../../../components/layout/AppShell';
import { Badge } from '../../../components/ui/Badge';
import { CurrencyExpressionInput } from '../../../components/ui/CurrencyExpressionInput';
import { Modal } from '../../../components/ui/Modal';
import { useVaultStore } from '../../../core/store/useVaultStore';
import {
  getExpenseModuleData,
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseTransaction,
  type ExpenseTransactionType,
} from '../../../core/types/vault';
import { exportExpenseTransactionsCsv } from '../../../core/utils/export';
import { formatCAD, todayIsoDate } from '../../../core/utils/format';
import {
  getAvailableMonths,
  getAvailableSources,
  getAvailableYears,
  resolvePeriodWindows,
  type ExpensePeriodPreset,
} from '../calculations/analytics';
import { ManageSourcesList } from '../components/ManageSourcesList';
import { StatementImportModal } from '../components/StatementImportModal';
import { normalizeMerchantName } from '../ingestion/merchantNormalization';
import type { ExpenseDrilldownRequest } from './ExpensesDashboardPage';

interface TransactionsPageProps {
  onNavigate: (tab: NavTab) => void;
  initialFilter?: ExpenseDrilldownRequest | null;
  onClearInitialFilter?: () => void;
}

export const TransactionsPage: React.FC<TransactionsPageProps> = ({
  onNavigate,
  initialFilter,
  onClearInitialFilter,
}) => {
  const vaultDoc = useVaultStore((s) => s.document);
  const upsertExpenseTransaction = useVaultStore((s) => s.upsertExpenseTransaction);
  const deleteExpenseTransaction = useVaultStore((s) => s.deleteExpenseTransaction);
  const bulkUpdateExpenses = useVaultStore((s) => s.bulkUpdateExpenses);
  const deleteImportBatch = useVaultStore((s) => s.deleteImportBatch);
  const upsertMerchantRule = useVaultStore((s) => s.upsertMerchantRule);

  const expenseData = useMemo(() => getExpenseModuleData(vaultDoc), [vaultDoc]);
  const { categories, transactions, importBatches } = expenseData;
  const activeCategories = useMemo(
    () => categories.filter((c) => !c.isArchived),
    [categories],
  );
  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );
  const availableMonths = useMemo(() => getAvailableMonths(transactions), [transactions]);
  const availableYears = useMemo(() => getAvailableYears(transactions), [transactions]);
  const availableSources = useMemo(() => getAvailableSources(transactions), [transactions]);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'expense' | 'refund' | 'excluded'>('all');
  const [datePreset, setDatePreset] = useState<ExpensePeriodPreset | 'year'>('all');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => availableMonths[0] ?? '');
  const [selectedYear, setSelectedYear] = useState<number | null>(() => availableYears[0] ?? null);
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'merchant' | 'category' | 'source' | 'amount'>(
    'date',
  );
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50);

  const effectiveMonth =
    selectedMonth && availableMonths.includes(selectedMonth)
      ? selectedMonth
      : availableMonths[0] ?? '';

  const effectiveYear =
    selectedYear !== null && availableYears.includes(selectedYear)
      ? selectedYear
      : availableYears[0] ?? null;

  const activeDateWindow = useMemo(() => {
    if (datePreset === 'all') {
      return { startDate: null as string | null, endDate: null as string | null };
    }
    if (datePreset === 'year') {
      if (!effectiveYear) {
        return { startDate: null as string | null, endDate: null as string | null };
      }
      return {
        startDate: `${effectiveYear}-01-01`,
        endDate: `${effectiveYear}-12-31`,
      };
    }
    if (datePreset === 'custom') {
      const start = dateStart || null;
      const end = dateEnd || null;
      if (start && end && start > end) {
        return { startDate: end, endDate: start };
      }
      return { startDate: start, endDate: end };
    }
    const { current } = resolvePeriodWindows(transactions, {
      preset: datePreset,
      selectedMonth: effectiveMonth,
      sourceLabel: sourceFilter || undefined,
    });
    return { startDate: current.startDate, endDate: current.endDate };
  }, [transactions, datePreset, effectiveMonth, effectiveYear, dateStart, dateEnd, sourceFilter]);

  const handleToggleSort = (column: 'date' | 'merchant' | 'category' | 'source' | 'amount') => {
    if (sortBy === column) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortDir(column === 'date' || column === 'amount' ? 'desc' : 'asc');
    }
    setCurrentPage(1);
  };

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [bulkSourceLabel, setBulkSourceLabel] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [batchesOpen, setBatchesOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [rulePrompt, setRulePrompt] = useState<{
    merchant: string;
    pattern: string;
    categoryId: string;
    categoryName: string;
    matchingCount: number;
  } | null>(null);

  // Add / Edit Expense Modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<ExpenseTransaction | null>(null);
  const [formDate, setFormDate] = useState(todayIsoDate());
  const [formMerchant, setFormMerchant] = useState('');
  const [formAmount, setFormAmount] = useState(0);
  const [formAmountValid, setFormAmountValid] = useState(true);
  const [formType, setFormType] = useState<ExpenseTransactionType>('expense');
  const [formCategoryId, setFormCategoryId] = useState('cat_groceries');
  const [formSourceLabel, setFormSourceLabel] = useState('');
  const [formNote, setFormNote] = useState('');
  const [formExcluded, setFormExcluded] = useState(false);

  // Apply drilldown filters when navigated from Spending Dashboard
  useEffect(() => {
    if (!initialFilter) return;
    setCategoryFilter(initialFilter.categoryId ?? '');
    setSourceFilter(initialFilter.sourceLabel ?? '');
    if (
      initialFilter.startDate &&
      initialFilter.endDate &&
      initialFilter.startDate.endsWith('-01-01') &&
      initialFilter.endDate === `${initialFilter.startDate.slice(0, 4)}-12-31`
    ) {
      setDatePreset('year');
      setSelectedYear(Number(initialFilter.startDate.slice(0, 4)));
      setDateStart('');
      setDateEnd('');
    } else if (initialFilter.startDate || initialFilter.endDate) {
      setDatePreset('custom');
      setDateStart(initialFilter.startDate ?? '');
      setDateEnd(initialFilter.endDate ?? '');
    } else {
      setDatePreset('all');
      setDateStart('');
      setDateEnd('');
    }
    setCurrentPage(1);
  }, [initialFilter]);

  // Reset to page 1 whenever filters or page size change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    search,
    categoryFilter,
    sourceFilter,
    typeFilter,
    datePreset,
    effectiveMonth,
    effectiveYear,
    dateStart,
    dateEnd,
    pageSize,
  ]);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const { startDate, endDate } = activeDateWindow;
    const filtered = transactions.filter((tx) => {
      if (typeFilter === 'excluded') {
        if (!tx.excluded) return false;
      } else {
        if (tx.excluded) return false;
        if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
      }
      if (categoryFilter && tx.categoryId !== categoryFilter) return false;
      if (sourceFilter && tx.sourceLabel !== sourceFilter) return false;
      if (startDate && tx.date < startDate) return false;
      if (endDate && tx.date > endDate) return false;
      if (q) {
        const hay = `${tx.merchant} ${tx.rawDescription} ${tx.sourceLabel} ${tx.note ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'date') {
        cmp = a.date.localeCompare(b.date);
      } else if (sortBy === 'merchant') {
        cmp = a.merchant.localeCompare(b.merchant, undefined, { sensitivity: 'base' });
      } else if (sortBy === 'category') {
        const catA = categoryMap.get(a.categoryId)?.name ?? 'Uncategorized';
        const catB = categoryMap.get(b.categoryId)?.name ?? 'Uncategorized';
        cmp = catA.localeCompare(catB, undefined, { sensitivity: 'base' });
      } else if (sortBy === 'source') {
        cmp = a.sourceLabel.localeCompare(b.sourceLabel, undefined, { sensitivity: 'base' });
      } else if (sortBy === 'amount') {
        const valA = a.type === 'refund' ? -a.amount : a.amount;
        const valB = b.type === 'refund' ? -b.amount : b.amount;
        cmp = valA - valB;
      }
      if (cmp !== 0) return cmp * dir;
      return b.date.localeCompare(a.date);
    });
  }, [
    transactions,
    search,
    categoryFilter,
    sourceFilter,
    typeFilter,
    activeDateWindow,
    sortBy,
    sortDir,
    categoryMap,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredTransactions.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const pageStartIndex = (safePage - 1) * pageSize;
  const paginatedTransactions = useMemo(
    () => filteredTransactions.slice(pageStartIndex, pageStartIndex + pageSize),
    [filteredTransactions, pageStartIndex, pageSize],
  );

  const filteredNetTotal = useMemo(() => {
    let sum = 0;
    for (const tx of filteredTransactions) {
      if (tx.excluded) continue;
      sum += tx.type === 'refund' ? -tx.amount : tx.amount;
    }
    return Math.round(sum * 100) / 100;
  }, [filteredTransactions]);

  const openAddModal = () => {
    setEditingTx(null);
    setFormDate(todayIsoDate());
    setFormMerchant('');
    setFormAmount(0);
    setFormAmountValid(true);
    setFormType('expense');
    setFormCategoryId(activeCategories[0]?.id ?? UNCATEGORIZED_CATEGORY_ID);
    setFormSourceLabel(availableSources[0] ?? 'Manual Entry');
    setFormNote('');
    setFormExcluded(false);
    setEditorOpen(true);
  };

  const openEditModal = (tx: ExpenseTransaction) => {
    setEditingTx(tx);
    setFormDate(tx.date);
    setFormMerchant(tx.merchant);
    setFormAmount(tx.amount);
    setFormAmountValid(true);
    setFormType(tx.type);
    setFormCategoryId(tx.categoryId);
    setFormSourceLabel(tx.sourceLabel);
    setFormNote(tx.note ?? '');
    setFormExcluded(Boolean(tx.excluded));
    setEditorOpen(true);
  };

  const handleSaveEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formAmountValid || formAmount <= 0 || !formMerchant.trim()) return;

    upsertExpenseTransaction({
      id: editingTx?.id,
      date: formDate,
      merchant: formMerchant.trim(),
      rawDescription: editingTx?.rawDescription ?? formMerchant.trim(),
      amount: formAmount,
      type: formType,
      categoryId: formCategoryId,
      sourceLabel: formSourceLabel.trim() || 'Manual Entry',
      note: formNote.trim() || undefined,
      importBatchId: editingTx?.importBatchId,
      classificationSource: 'manual',
      excluded: formExcluded,
      createdAt: editingTx?.createdAt,
    });
    setEditorOpen(false);
  };

  const handleInlineCategoryChange = (tx: ExpenseTransaction, nextCategoryId: string) => {
    upsertExpenseTransaction({
      ...tx,
      categoryId: nextCategoryId,
      classificationSource: 'manual',
    });

    const pattern = normalizeMerchantName(tx.merchant || tx.rawDescription);
    if (pattern && pattern.length >= 2) {
      const matchingCount = transactions.filter(
        (other) =>
          other.id !== tx.id &&
          other.categoryId !== nextCategoryId &&
          (normalizeMerchantName(other.merchant).includes(pattern) ||
            normalizeMerchantName(other.rawDescription).includes(pattern)),
      ).length;
      setRulePrompt({
        merchant: tx.merchant,
        pattern,
        categoryId: nextCategoryId,
        categoryName: categoryMap.get(nextCategoryId)?.name ?? 'Selected Category',
        matchingCount,
      });
    }
  };

  const handleConfirmRulePrompt = (applyToExisting: boolean) => {
    if (!rulePrompt) return;
    upsertMerchantRule(
      {
        pattern: rulePrompt.pattern,
        displayPattern: rulePrompt.merchant,
        matchType: 'contains',
        categoryId: rulePrompt.categoryId,
        normalizedMerchant: rulePrompt.merchant,
      },
      applyToExisting,
    );
    setRulePrompt(null);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allPageRowsSelected =
    paginatedTransactions.length > 0 &&
    paginatedTransactions.every((t) => selectedIds.has(t.id));

  const toggleSelectAllVisible = () => {
    if (allPageRowsSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const t of paginatedTransactions) next.delete(t.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const t of paginatedTransactions) next.add(t.id);
        return next;
      });
    }
  };

  const clearFilters = () => {
    setSearch('');
    setCategoryFilter('');
    setSourceFilter('');
    setTypeFilter('all');
    setDatePreset('all');
    setDateStart('');
    setDateEnd('');
    setCurrentPage(1);
    onClearInitialFilter?.();
  };

  const hasActiveFilters = Boolean(
    search ||
      categoryFilter ||
      sourceFilter ||
      typeFilter !== 'all' ||
      datePreset !== 'all' ||
      dateStart ||
      dateEnd,
  );

  return (
    <div className="space-y-5">
      {/* Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="whitespace-nowrap text-xs text-ink-secondary">
          <strong className="text-ink-primary">{filteredTransactions.length}</strong> of{' '}
          {transactions.length} · Net:{' '}
          <strong className="tabular-nums text-ink-primary">
            {formatCAD(filteredNetTotal)}
          </strong>
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSourcesOpen(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink-primary"
          >
            <CreditCard className="h-3.5 w-3.5" /> Cards &amp; Sources ({availableSources.length})
          </button>
          <button
            type="button"
            onClick={() => setBatchesOpen(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink-primary"
          >
            <History className="h-3.5 w-3.5" /> Batches ({importBatches.length})
          </button>
          {vaultDoc && transactions.length > 0 && (
            <button
              type="button"
              onClick={() => exportExpenseTransactionsCsv(vaultDoc)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink-primary"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-primary hover:border-border-strong"
          >
            <Plus className="h-3.5 w-3.5" /> Add Manual
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Upload className="h-3.5 w-3.5" /> Import Statements
          </button>
        </div>
      </div>

      {/* Inline Merchant Rule Learning Prompt */}
      {rulePrompt && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-emerald-200">
            <BookmarkPlus className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              Always classify <strong>{rulePrompt.merchant}</strong> as{' '}
              <strong>{rulePrompt.categoryName}</strong>?
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleConfirmRulePrompt(true)}
              className="rounded-lg bg-emerald-500 px-3 py-1 font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Save Rule
              {rulePrompt.matchingCount > 0 ? ` & Update ${rulePrompt.matchingCount} Past` : ''}
            </button>
            <button
              type="button"
              onClick={() => handleConfirmRulePrompt(false)}
              className="rounded-lg border border-emerald-500/40 px-2.5 py-1 text-emerald-300 hover:bg-emerald-500/20"
            >
              Future Only
            </button>
            <button
              type="button"
              onClick={() => setRulePrompt(null)}
              className="rounded-lg p-1 text-ink-muted hover:text-ink-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Quick Date Range Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-border-subtle bg-surface p-1">
          {(
            [
              { id: 'month', label: 'Month' },
              { id: '3m', label: '3M' },
              { id: '6m', label: '6M' },
              { id: '12m', label: '12M' },
              { id: 'ytd', label: 'YTD' },
              { id: 'year', label: 'Year' },
              { id: 'all', label: 'All' },
              { id: 'custom', label: 'Custom' },
            ] as Array<{ id: ExpensePeriodPreset | 'year'; label: string }>
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setDatePreset(p.id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                datePreset === p.id
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {datePreset === 'month' && availableMonths.length > 0 && (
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

        {datePreset === 'year' && availableYears.length > 0 && (
          <div className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-surface p-1">
            {availableYears.map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => setSelectedYear(yr)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium tabular-nums transition ${
                  effectiveYear === yr
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {yr}
              </button>
            ))}
          </div>
        )}

        {datePreset === 'custom' && (
          <div className="flex items-center gap-1.5 text-xs">
            <CalendarRange className="h-3.5 w-3.5 text-ink-muted" />
            <input
              type="date"
              value={dateStart}
              onChange={(e) => setDateStart(e.target.value)}
              title="Start Date"
              className="rounded-xl border border-border-subtle bg-surface px-2.5 py-1 text-xs text-ink-primary"
            />
            <span className="text-ink-muted">to</span>
            <input
              type="date"
              value={dateEnd}
              onChange={(e) => setDateEnd(e.target.value)}
              title="End Date"
              className="rounded-xl border border-border-subtle bg-surface px-2.5 py-1 text-xs text-ink-primary"
            />
          </div>
        )}

        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="ml-auto inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-border-strong hover:text-ink-primary"
          >
            <X className="h-3.5 w-3.5" /> Clear filters
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="grid grid-cols-1 items-center gap-2.5 rounded-2xl border border-border-subtle bg-surface p-3.5 sm:grid-cols-2 lg:grid-cols-12">
        <div className="relative min-w-0 sm:col-span-2 lg:col-span-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search merchant, description, note..."
            className="w-full rounded-xl border border-border-subtle bg-surface-subtle py-2 pl-8 pr-3 text-xs leading-4 text-ink-primary placeholder:text-ink-muted focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="min-w-0 rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs leading-4 text-ink-primary focus:border-emerald-500 focus:outline-none lg:col-span-3"
        >
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="min-w-0 rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs leading-4 text-ink-primary focus:border-emerald-500 focus:outline-none lg:col-span-3"
        >
          <option value="">All Cards &amp; Sources</option>
          {availableSources.map((src) => (
            <option key={src} value={src}>
              {src}
            </option>
          ))}
        </select>

        <select
          value={typeFilter}
          onChange={(e) =>
            setTypeFilter(e.target.value as 'all' | 'expense' | 'refund' | 'excluded')
          }
          className="min-w-0 rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs leading-4 text-ink-primary focus:border-emerald-500 focus:outline-none lg:col-span-2"
        >
          <option value="all">All Types</option>
          <option value="expense">Expenses</option>
          <option value="refund">Refunds</option>
          <option value="excluded">Excluded</option>
        </select>
      </div>

      {/* Bulk Selection Bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-semibold text-sky-300">{selectedIds.size} selected</span>
            {filteredTransactions.length > paginatedTransactions.length &&
              selectedIds.size < filteredTransactions.length && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(new Set(filteredTransactions.map((t) => t.id)))
                  }
                  className="font-medium text-sky-300 underline hover:text-sky-200"
                >
                  Select all {filteredTransactions.length} matching
                </button>
              )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkCategoryId}
              onChange={(e) => setBulkCategoryId(e.target.value)}
              className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-xs text-ink-primary"
            >
              <option value="">Set category...</option>
              {activeCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!bulkCategoryId}
              onClick={() => {
                bulkUpdateExpenses(Array.from(selectedIds), { categoryId: bulkCategoryId });
                setSelectedIds(new Set());
                setBulkCategoryId('');
              }}
              className="rounded-lg bg-sky-500 px-3 py-1 font-semibold text-slate-950 disabled:opacity-40"
            >
              Apply
            </button>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                list="bulk-source-options"
                value={bulkSourceLabel}
                onChange={(e) => setBulkSourceLabel(e.target.value)}
                placeholder="Set card / source..."
                aria-label="Bulk card or source label"
                className="w-40 rounded-lg border border-border-subtle bg-surface px-2 py-1 text-xs text-ink-primary focus:border-sky-400 focus:outline-none"
              />
              <datalist id="bulk-source-options">
                {availableSources.map((src) => (
                  <option key={src} value={src} />
                ))}
              </datalist>
              <button
                type="button"
                disabled={!bulkSourceLabel.trim()}
                onClick={() => {
                  bulkUpdateExpenses(Array.from(selectedIds), {
                    sourceLabel: bulkSourceLabel.trim(),
                  });
                  setSelectedIds(new Set());
                  setBulkSourceLabel('');
                }}
                className="rounded-lg bg-sky-500 px-2.5 py-1 font-semibold text-slate-950 disabled:opacity-40"
              >
                Set Source
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                bulkUpdateExpenses(Array.from(selectedIds), {
                  excluded: typeFilter !== 'excluded',
                });
                setSelectedIds(new Set());
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-ink-secondary hover:text-ink-primary"
            >
              <EyeOff className="h-3 w-3" />
              {typeFilter === 'excluded' ? 'Restore' : 'Exclude'}
            </button>
            <button
              type="button"
              onClick={() => {
                bulkUpdateExpenses(Array.from(selectedIds), { delete: true });
                setSelectedIds(new Set());
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1 font-medium text-rose-300 hover:bg-rose-500/30"
            >
              <Trash2 className="h-3 w-3" /> Delete
            </button>
          </div>
        </div>
      )}

      {/* Transactions Table */}
      <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-border-subtle bg-surface-subtle/60 text-[11px] uppercase tracking-wider text-ink-muted">
            <tr>
              <th className="w-9 px-3 py-3">
                <input
                  type="checkbox"
                  checked={allPageRowsSelected}
                  onChange={toggleSelectAllVisible}
                  title="Select all rows on this page"
                  className="h-4 w-4 rounded accent-emerald-500"
                />
              </th>
              <th
                className="px-3 py-3"
                aria-sort={sortBy === 'date' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
              >
                <button
                  type="button"
                  onClick={() => handleToggleSort('date')}
                  className={`inline-flex items-center gap-1 uppercase tracking-wider transition hover:text-ink-primary ${
                    sortBy === 'date' ? 'text-emerald-400' : ''
                  }`}
                >
                  Date
                  {sortBy === 'date' ? (
                    sortDir === 'asc' ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    )
                  ) : (
                    <ArrowUpDown className="h-3 w-3 opacity-45" />
                  )}
                </button>
              </th>
              <th
                className="px-3 py-3"
                aria-sort={
                  sortBy === 'merchant' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                }
              >
                <button
                  type="button"
                  onClick={() => handleToggleSort('merchant')}
                  className={`inline-flex items-center gap-1 uppercase tracking-wider transition hover:text-ink-primary ${
                    sortBy === 'merchant' ? 'text-emerald-400' : ''
                  }`}
                >
                  Merchant
                  {sortBy === 'merchant' ? (
                    sortDir === 'asc' ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    )
                  ) : (
                    <ArrowUpDown className="h-3 w-3 opacity-45" />
                  )}
                </button>
              </th>
              <th
                className="px-3 py-3"
                aria-sort={
                  sortBy === 'category' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                }
              >
                <button
                  type="button"
                  onClick={() => handleToggleSort('category')}
                  className={`inline-flex items-center gap-1 uppercase tracking-wider transition hover:text-ink-primary ${
                    sortBy === 'category' ? 'text-emerald-400' : ''
                  }`}
                >
                  Category
                  {sortBy === 'category' ? (
                    sortDir === 'asc' ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    )
                  ) : (
                    <ArrowUpDown className="h-3 w-3 opacity-45" />
                  )}
                </button>
              </th>
              <th
                className="px-3 py-3"
                aria-sort={
                  sortBy === 'source' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                }
              >
                <button
                  type="button"
                  onClick={() => handleToggleSort('source')}
                  className={`inline-flex items-center gap-1 uppercase tracking-wider transition hover:text-ink-primary ${
                    sortBy === 'source' ? 'text-emerald-400' : ''
                  }`}
                >
                  Source
                  {sortBy === 'source' ? (
                    sortDir === 'asc' ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    )
                  ) : (
                    <ArrowUpDown className="h-3 w-3 opacity-45" />
                  )}
                </button>
              </th>
              <th
                className="px-3 py-3 text-right"
                aria-sort={
                  sortBy === 'amount' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
                }
              >
                <button
                  type="button"
                  onClick={() => handleToggleSort('amount')}
                  className={`ml-auto inline-flex items-center gap-1 uppercase tracking-wider transition hover:text-ink-primary ${
                    sortBy === 'amount' ? 'text-emerald-400' : ''
                  }`}
                >
                  Amount
                  {sortBy === 'amount' ? (
                    sortDir === 'asc' ? (
                      <ArrowUp className="h-3 w-3" />
                    ) : (
                      <ArrowDown className="h-3 w-3" />
                    )
                  ) : (
                    <ArrowUpDown className="h-3 w-3 opacity-45" />
                  )}
                </button>
              </th>
              <th className="px-3 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {paginatedTransactions.map((tx) => {
              const cat = categoryMap.get(tx.categoryId);
              return (
                <tr key={tx.id} className="hover:bg-surface-subtle/40">
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(tx.id)}
                      onChange={() => toggleSelect(tx.id)}
                      className="h-4 w-4 rounded accent-emerald-500"
                    />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-secondary">
                    {tx.date}
                  </td>
                  <td className="max-w-[260px] px-3 py-2.5">
                    <p className="truncate font-medium text-ink-primary">{tx.merchant}</p>
                    {tx.rawDescription !== tx.merchant && (
                      <p className="truncate text-[10px] text-ink-muted" title={tx.rawDescription}>
                        {tx.rawDescription}
                      </p>
                    )}
                    {tx.note && <p className="truncate text-[10px] text-sky-400">{tx.note}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: cat?.color ?? '#64748b' }}
                      />
                      <select
                        value={tx.categoryId}
                        onChange={(e) => handleInlineCategoryChange(tx, e.target.value)}
                        className="rounded-lg border border-transparent bg-transparent py-0.5 pr-1 text-xs font-medium text-ink-primary hover:border-border-subtle focus:border-emerald-500 focus:bg-surface focus:outline-none"
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {tx.sourceLabel ? (
                      <Badge variant="slate">{tx.sourceLabel}</Badge>
                    ) : (
                      <span className="text-ink-muted">—</span>
                    )}
                  </td>
                  <td
                    className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
                      tx.type === 'refund' ? 'text-emerald-400' : 'text-ink-primary'
                    }`}
                  >
                    {tx.type === 'refund' ? '-' : ''}
                    {formatCAD(tx.amount)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(tx)}
                        title="Edit transaction"
                        className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteExpenseTransaction(tx.id)}
                        title="Delete transaction"
                        className="rounded-lg p-1.5 text-ink-muted hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {filteredTransactions.length === 0 && (
              <tr>
                <td colSpan={7} className="py-12 text-center text-xs text-ink-muted">
                  No transactions match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Pagination Footer */}
        {filteredTransactions.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle bg-surface-subtle/40 px-4 py-3 text-xs text-ink-secondary">
            <div className="flex flex-wrap items-center gap-3">
              <span className="tabular-nums">
                Showing{' '}
                <strong className="text-ink-primary">{pageStartIndex + 1}</strong>–
                <strong className="text-ink-primary">
                  {Math.min(pageStartIndex + pageSize, filteredTransactions.length)}
                </strong>{' '}
                of <strong className="text-ink-primary">{filteredTransactions.length}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-ink-muted">Rows:</span>
                <select
                  aria-label="Rows per page"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-xs font-medium text-ink-primary focus:border-emerald-500 focus:outline-none"
                >
                  {[25, 50, 100, 250].map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage(1)}
                disabled={safePage <= 1}
                aria-label="First page"
                className="rounded-lg border border-border-subtle bg-surface p-1.5 text-ink-secondary transition hover:border-border-strong hover:text-ink-primary disabled:opacity-40"
              >
                <ChevronsLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                aria-label="Previous page"
                className="rounded-lg border border-border-subtle bg-surface p-1.5 text-ink-secondary transition hover:border-border-strong hover:text-ink-primary disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-2 text-xs tabular-nums">
                Page <strong className="text-ink-primary">{safePage}</strong> of{' '}
                <strong className="text-ink-primary">{totalPages}</strong>
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                aria-label="Next page"
                className="rounded-lg border border-border-subtle bg-surface p-1.5 text-ink-secondary transition hover:border-border-strong hover:text-ink-primary disabled:opacity-40"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCurrentPage(totalPages)}
                disabled={safePage >= totalPages}
                aria-label="Last page"
                className="rounded-lg border border-border-subtle bg-surface p-1.5 text-ink-secondary transition hover:border-border-strong hover:text-ink-primary disabled:opacity-40"
              >
                <ChevronsRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Manual Expense Modal */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editingTx ? 'Edit Transaction' : 'Add Manual Expense'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveEditor} className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-ink-secondary">Date</label>
              <input
                type="date"
                required
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary">Type</label>
              <select
                value={formType}
                onChange={(e) => setFormType(e.target.value as ExpenseTransactionType)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
              >
                <option value="expense">Expense</option>
                <option value="refund">Refund / Credit</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-secondary">Merchant</label>
            <input
              type="text"
              required
              value={formMerchant}
              onChange={(e) => setFormMerchant(e.target.value)}
              placeholder="e.g. Loblaws, Tim Hortons"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-sm text-ink-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-secondary">
              Amount (CAD)
            </label>
            <div className="mt-1">
              <CurrencyExpressionInput
                value={formAmount || null}
                onChange={(val) => setFormAmount(val ?? 0)}
                onValidityChange={setFormAmountValid}
                placeholder="0.00"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-ink-secondary">Category</label>
              <select
                value={formCategoryId}
                onChange={(e) => setFormCategoryId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
              >
                {activeCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary">
                Card / Source Label
              </label>
              <input
                type="text"
                list="tx-editor-sources"
                value={formSourceLabel}
                onChange={(e) => setFormSourceLabel(e.target.value)}
                placeholder="e.g. Amex Cobalt"
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
              />
              <datalist id="tx-editor-sources">
                {availableSources.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-secondary">Note (Optional)</label>
            <input
              type="text"
              value={formNote}
              onChange={(e) => setFormNote(e.target.value)}
              placeholder="Optional note or FX detail"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={formExcluded}
              onChange={(e) => setFormExcluded(e.target.checked)}
              className="accent-emerald-500"
            />
            Exclude from spending analytics
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-medium text-ink-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!formAmountValid || formAmount <= 0 || !formMerchant.trim()}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {editingTx ? 'Save Changes' : 'Add Transaction'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Manage Cards & Sources Modal */}
      <Modal
        open={sourcesOpen}
        onClose={() => setSourcesOpen(false)}
        title="Manage Cards & Sources"
        subtitle="Rename, merge, or remove card and bank source labels across transactions and import batches."
        maxWidthClass="max-w-xl"
      >
        <ManageSourcesList
          onRenamed={(oldLabel, newLabel) => {
            if (sourceFilter === oldLabel) {
              setSourceFilter(newLabel);
            }
          }}
          onRemoved={(removedLabel, reassignedTo) => {
            if (sourceFilter === removedLabel) {
              setSourceFilter(reassignedTo);
            }
          }}
        />
      </Modal>

      {/* Import Batch History / Undo Modal */}
      <Modal
        open={batchesOpen}
        onClose={() => setBatchesOpen(false)}
        title="Statement Import History"
        subtitle="Undo any previous statement import in one click."
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-2.5">
          {importBatches.map((b) => (
            <div
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle/40 px-4 py-3 text-xs"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-semibold text-ink-primary">{b.fileName}</span>
                  <Badge variant={b.fileType === 'pdf' ? 'violet' : 'sky'}>
                    {b.fileType.toUpperCase()}
                  </Badge>
                  <Badge variant="slate">{b.sourceLabel}</Badge>
                </div>
                <p className="mt-1 text-[11px] text-ink-muted">
                  Imported {b.importedCount} rows (skipped {b.skippedCount}) ·{' '}
                  {b.parserMode === 'local-ai-vision'
                    ? 'Local AI Vision'
                    : b.parserMode === 'local-ai-csv'
                      ? 'Local AI CSV'
                      : 'Rules Only'}{' '}
                  · {new Date(b.importedAt).toLocaleString('en-CA')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => deleteImportBatch(b.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
              >
                <Trash2 className="h-3.5 w-3.5" /> Undo Batch
              </button>
            </div>
          ))}
          {importBatches.length === 0 && (
            <p className="py-10 text-center text-xs text-ink-muted">
              No statements have been imported yet.
            </p>
          )}
        </div>
      </Modal>

      <StatementImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onOpenLocalAiSetup={() => onNavigate('system-ai')}
      />
    </div>
  );
};
