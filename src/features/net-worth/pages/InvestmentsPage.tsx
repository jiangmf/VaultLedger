import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileSpreadsheet,
  Plus,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { AccountTypeBadge, Badge } from '../../../components/ui/Badge';
import { CurrencyExpressionInput } from '../../../components/ui/CurrencyExpressionInput';
import { Modal } from '../../../components/ui/Modal';
import { useVaultStore } from '../../../core/store/useVaultStore';
import {
  INVESTMENT_SUBTYPES,
  REGISTERED_ACCOUNT_TYPES,
  type InvestmentSubType,
  type InvestmentTransaction,
  type InvestmentTransactionType,
  type RegisteredAccountType,
} from '../../../core/types/vault';
import { formatCAD, formatPercent, todayIsoDate } from '../../../core/utils/format';
import {
  computeContributionRoomSummary,
  FHSA_LIFETIME_LIMIT,
  FHSA_MAX_CARRY_FORWARD,
  getAvailableRoomYears,
} from '../calculations/contributionRoom';
import { computeInvestmentPnl } from '../calculations/pnl';
import { ContributionCsvImportModal } from '../components/ContributionCsvImportModal';

export const InvestmentsPage: React.FC = () => {
  const vaultDoc = useVaultStore((s) => s.document);
  const upsertContributionRoom = useVaultStore((s) => s.upsertContributionRoom);
  const upsertInvestmentTransaction = useVaultStore((s) => s.upsertInvestmentTransaction);
  const deleteInvestmentTransaction = useVaultStore((s) => s.deleteInvestmentTransaction);

  const accounts = vaultDoc?.modules.netWorth.accounts ?? [];
  const snapshots = vaultDoc?.modules.netWorth.snapshots ?? [];
  const transactions = vaultDoc?.modules.netWorth.investmentTransactions ?? [];
  const roomConfigs = vaultDoc?.modules.netWorth.contributionRooms ?? [];

  const currentYear = new Date().getFullYear();

  const availableYears = useMemo(
    () => getAvailableRoomYears(roomConfigs, transactions),
    [roomConfigs, transactions],
  );

  const [historyOpen, setHistoryOpen] = useState(true);
  const [historyTab, setHistoryTab] = useState<RegisteredAccountType>('tfsa');
  const [addYearInput, setAddYearInput] = useState('');
  const [showAddYear, setShowAddYear] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  // Room Edit Modal (for any year + account type)
  const [editingRoom, setEditingRoom] = useState<{
    accountType: RegisteredAccountType;
    year: number;
  } | null>(null);
  const [roomLimitDraft, setRoomLimitDraft] = useState<number | null>(null);
  const [roomNoteDraft, setRoomNoteDraft] = useState('');

  // Transaction filters
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | InvestmentSubType>('all');
  const [txYearFilter, setTxYearFilter] = useState<'all' | number>('all');
  const [txFlowFilter, setTxFlowFilter] = useState<'all' | InvestmentTransactionType>('all');

  // Add / Edit Transaction Modal (Account Type only)
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<InvestmentTransaction | null>(null);
  const [txAccountType, setTxAccountType] = useState<InvestmentSubType>('tfsa');
  const [txFlowType, setTxFlowType] = useState<InvestmentTransactionType>('contribution');
  const [txDate, setTxDate] = useState(() => todayIsoDate());
  const [txTaxYear, setTxTaxYear] = useState<number>(() => new Date().getFullYear());
  const [txAmount, setTxAmount] = useState<number | null>(null);
  const [txNote, setTxNote] = useState('');
  const [txError, setTxError] = useState<string | null>(null);

  const roomSummary = useMemo(
    () =>
      computeContributionRoomSummary({
        transactions,
        roomConfigs,
        asOfYear: currentYear,
      }),
    [transactions, roomConfigs, currentYear],
  );

  const activeHistoryStatus = useMemo(
    () => roomSummary.byType.find((r) => r.accountType === historyTab) ?? roomSummary.byType[0],
    [roomSummary, historyTab],
  );

  const pnlReport = useMemo(
    () => computeInvestmentPnl({ accounts, snapshots, transactions }),
    [accounts, snapshots, transactions],
  );

  const filteredTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      if (txTypeFilter !== 'all' && tx.accountType !== txTypeFilter) return false;
      if (txYearFilter !== 'all' && tx.taxYear !== txYearFilter) return false;
      if (txFlowFilter !== 'all' && tx.type !== txFlowFilter) return false;
      return true;
    });
  }, [transactions, txTypeFilter, txYearFilter, txFlowFilter]);

  const openRoomEdit = (accountType: RegisteredAccountType, year: number) => {
    const existing = roomConfigs.find((c) => c.year === year);
    setEditingRoom({ accountType, year });
    setRoomLimitDraft(existing?.[accountType] ?? null);
    setRoomNoteDraft(existing?.notes?.[accountType] ?? '');
  };

  const handleSaveRoom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom) return;
    const { accountType, year } = editingRoom;
    const existing = roomConfigs.find((c) => c.year === year) ?? { year };
    const nextNotes = { ...(existing.notes ?? {}) };
    if (roomNoteDraft.trim()) {
      nextNotes[accountType] = roomNoteDraft.trim();
    } else {
      delete nextNotes[accountType];
    }

    upsertContributionRoom({
      ...existing,
      year,
      [accountType]: roomLimitDraft === null ? undefined : roomLimitDraft,
      notes: Object.keys(nextNotes).length > 0 ? nextNotes : undefined,
    });
    setEditingRoom(null);
  };

  const handleAddYear = () => {
    const yr = Number(addYearInput.trim());
    if (!Number.isInteger(yr) || yr < 2009 || yr > 2100) return;
    if (!roomConfigs.some((c) => c.year === yr)) {
      upsertContributionRoom({ year: yr });
    }
    setAddYearInput('');
    setShowAddYear(false);
    setHistoryOpen(true);
    openRoomEdit(historyTab, yr);
  };

  const openAddTxModal = (presetType?: InvestmentTransactionType) => {
    setEditingTx(null);
    setTxAccountType('tfsa');
    setTxFlowType(presetType ?? 'contribution');
    const today = todayIsoDate();
    setTxDate(today);
    setTxTaxYear(Number(today.slice(0, 4)));
    setTxAmount(null);
    setTxNote('');
    setTxError(null);
    setTxModalOpen(true);
  };

  const openEditTxModal = (tx: InvestmentTransaction) => {
    setEditingTx(tx);
    setTxAccountType(tx.accountType);
    setTxFlowType(tx.type);
    setTxDate(tx.date);
    setTxTaxYear(tx.taxYear);
    setTxAmount(tx.amount);
    setTxNote(tx.note ?? '');
    setTxError(null);
    setTxModalOpen(true);
  };

  const handleSaveTx = (e: React.FormEvent) => {
    e.preventDefault();
    if (txAmount === null || txAmount <= 0) {
      setTxError('Enter an amount greater than $0.');
      return;
    }
    if (!txDate) {
      setTxError('Select a date.');
      return;
    }
    const calendarYear = Number(txDate.slice(0, 4));
    const effectiveTaxYear = txAccountType === 'rrsp' ? txTaxYear : calendarYear;

    upsertInvestmentTransaction({
      id: editingTx?.id,
      accountType: txAccountType,
      date: txDate,
      taxYear: effectiveTaxYear,
      type: txFlowType,
      amount: txAmount,
      note: txNote.trim() || undefined,
    });
    setTxModalOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-ink-secondary">
          Registered contribution room, flows, and total P&amp;L.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-border-strong bg-surface px-4 py-2 text-xs font-medium text-ink-primary transition hover:bg-surface-subtle"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
            Import Contributions
          </button>
          <button
            type="button"
            onClick={() => openAddTxModal('contribution')}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" /> Log Flow
          </button>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {feedback}
        </div>
      )}

      {/* Section 1: Current Remaining Allocation Room (CRA Multi-Year Aggregation) */}
      <section className="rounded-2xl border border-border-subtle bg-surface p-5 sm:p-6 shadow-card space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">
              Remaining Allocation Room ({currentYear})
            </h3>
            <p className="text-xs text-ink-secondary">
              TFSA withdrawals restore next year · FHSA caps at{' '}
              {formatCAD(FHSA_MAX_CARRY_FORWARD, { whole: true })}/yr &amp;{' '}
              {formatCAD(FHSA_LIFETIME_LIMIT, { whole: true })} lifetime
            </p>
          </div>
        </div>

        {/* Top 3 Current Remaining Room Cards */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {roomSummary.byType.map((room) => {
            const clampedPct = Math.min(100, Math.max(0, room.percentUsed ?? 0));
            const barColor = room.isOverContributed
              ? 'bg-rose-500'
              : room.accountType === 'tfsa'
                ? 'bg-emerald-500'
                : room.accountType === 'fhsa'
                  ? 'bg-amber-400'
                  : 'bg-violet-500';

            return (
              <div
                key={room.accountType}
                className="flex flex-col justify-between rounded-xl border border-border-subtle bg-surface-canvas/50 p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AccountTypeBadge category="investment" subType={room.accountType} />
                      <span className="font-mono text-xs text-ink-muted">As of {currentYear}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openRoomEdit(room.accountType, currentYear)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ink-secondary transition hover:bg-surface-subtle hover:text-ink-primary"
                    >
                      <Edit3 className="h-3 w-3" />
                      {room.hasConfiguredRoom ? `Edit ${currentYear}` : 'Set Room'}
                    </button>
                  </div>

                  <div className="mt-4 flex items-baseline justify-between gap-2">
                    <div>
                      <p className="text-[11px] uppercase tracking-wider text-ink-muted">
                        Current Remaining Room
                      </p>
                      <p
                        className={`mt-0.5 font-mono text-2xl font-bold tabular-nums ${
                          room.isOverContributed
                            ? 'text-rose-400'
                            : room.remainingRoom === null
                              ? 'text-ink-muted'
                              : 'text-ink-primary'
                        }`}
                      >
                        {room.remainingRoom === null ? 'Not set' : formatCAD(room.remainingRoom)}
                      </p>
                    </div>
                    {room.isOverContributed && (
                      <Badge variant="rose">
                        <AlertTriangle className="h-3 w-3" /> Over Limit
                      </Badge>
                    )}
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${room.hasConfiguredRoom ? clampedPct : 0}%` }}
                    />
                  </div>

                  {/* Breakdown Grid */}
                  <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs tabular-nums text-ink-secondary">
                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                      <span className="text-ink-muted">Carry-in</span>
                      <span className="font-mono text-ink-primary">
                        {room.hasConfiguredRoom ? formatCAD(room.carryIn, { whole: true }) : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                      <span className="text-ink-muted">Added</span>
                      <span className="font-mono text-ink-primary">
                        {room.hasConfiguredRoom
                          ? formatCAD(room.newRoomAddedThisYear, { whole: true })
                          : '—'}
                      </span>
                    </div>
                    {room.accountType === 'tfsa' && room.withdrawalsRestoredThisYear > 0 && (
                      <div className="col-span-2 flex items-center justify-between gap-2 whitespace-nowrap">
                        <span className="text-ink-muted">Prior-yr withdrawals restored</span>
                        <span className="font-mono text-sky-400">
                          +{formatCAD(room.withdrawalsRestoredThisYear, { whole: true })}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                      <span className="text-ink-muted">Available</span>
                      <span className="font-mono font-semibold text-ink-primary">
                        {room.totalAvailableRoom !== null
                          ? formatCAD(room.totalAvailableRoom, { whole: true })
                          : '—'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                      <span className="text-ink-muted">Used</span>
                      <span className="font-mono font-semibold text-ink-primary">
                        {formatCAD(room.usedThisYear, { whole: true })}
                      </span>
                    </div>
                  </div>
                </div>

                {/* CRA Rule Callouts */}
                <div className="mt-3 space-y-1 border-t border-border-subtle pt-2.5 text-[11px] text-ink-muted">
                  {room.accountType === 'tfsa' && room.pendingNextYearRestoral > 0 && (
                    <p className="text-sky-400">
                      +{formatCAD(room.pendingNextYearRestoral)} from {currentYear} withdrawals
                      restores Jan 1, {currentYear + 1}
                    </p>
                  )}
                  {room.accountType === 'fhsa' && room.lifetimeLimit !== null && (
                    <p>
                      Lifetime used:{' '}
                      <strong className="font-mono text-ink-secondary">
                        {formatCAD(room.lifetimeContributions, { whole: true })}
                      </strong>{' '}
                      / {formatCAD(room.lifetimeLimit, { whole: true })}
                      {room.expiredCarryForward > 0 && (
                        <span className="ml-1.5 text-amber-400">
                          ({formatCAD(room.expiredCarryForward, { whole: true })} carry-forward
                          capped)
                        </span>
                      )}
                    </p>
                  )}
                  {room.accountType === 'rrsp' && room.withdrawalsThisYear > 0 && (
                    <p className="text-amber-400">
                      {currentYear} withdrawals ({formatCAD(room.withdrawalsThisYear, { whole: true })}
                      ) do not restore RRSP room.
                    </p>
                  )}
                  {room.note ? (
                    <p>{room.note}</p>
                  ) : (
                    <p>
                      {room.contributionCountThisYear} contribution
                      {room.contributionCountThisYear === 1 ? '' : 's'} applied to {currentYear}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Collapsible Year-by-Year Room History Table */}
        <div className="rounded-xl border border-border-subtle bg-surface-canvas/40">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <button
              type="button"
              onClick={() => setHistoryOpen((prev) => !prev)}
              className="inline-flex items-center gap-2 text-sm font-semibold text-ink-primary hover:text-emerald-400 transition"
            >
              {historyOpen ? (
                <ChevronDown className="h-4 w-4 text-ink-muted" />
              ) : (
                <ChevronRight className="h-4 w-4 text-ink-muted" />
              )}
              Room History
              <span className="font-normal text-xs text-ink-muted">
                ({roomSummary.years[0]}–{roomSummary.years[roomSummary.years.length - 1]})
              </span>
            </button>

            {historyOpen && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-lg bg-surface-subtle p-0.5 text-xs font-medium">
                  {REGISTERED_ACCOUNT_TYPES.map((rt) => (
                    <button
                      key={rt.value}
                      type="button"
                      onClick={() => setHistoryTab(rt.value)}
                      className={`rounded-md px-3 py-1 transition ${
                        historyTab === rt.value
                          ? 'bg-surface text-ink-primary shadow-sm font-semibold'
                          : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {rt.label}
                    </button>
                  ))}
                </div>

                {showAddYear ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={2009}
                      max={2100}
                      value={addYearInput}
                      onChange={(e) => setAddYearInput(e.target.value)}
                      placeholder="e.g. 2022"
                      className="w-24 rounded-lg border border-border-strong bg-surface-subtle px-2 py-1 font-mono text-xs text-ink-primary"
                    />
                    <button
                      type="button"
                      onClick={handleAddYear}
                      className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950"
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddYear(false);
                        setAddYearInput('');
                      }}
                      className="rounded-lg px-2 py-1 text-xs text-ink-muted hover:text-ink-primary"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowAddYear(true)}
                    className="rounded-lg border border-dashed border-border-strong px-2.5 py-1 text-xs text-ink-secondary hover:text-ink-primary"
                  >
                    + Add Year
                  </button>
                )}
              </div>
            )}
          </div>

          {historyOpen && activeHistoryStatus && (
            <div className="overflow-x-auto border-t border-border-subtle">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border-subtle bg-surface-subtle/40 text-ink-muted">
                  <tr className="whitespace-nowrap">
                    <th className="px-4 py-2.5 font-medium">Year</th>
                    <th
                      className="px-3 py-2.5 text-right font-medium"
                      title={historyTab === 'fhsa' ? 'Max $8,000 carry-forward' : undefined}
                    >
                      Carry-In{historyTab === 'fhsa' ? ' (max $8k)' : ''}
                    </th>
                    <th className="px-3 py-2.5 text-right font-medium">+ New Room</th>
                    {historyTab === 'tfsa' && (
                      <th
                        className="px-3 py-2.5 text-right font-medium"
                        title="Prior-year withdrawals restored on Jan 1"
                      >
                        + Restored
                      </th>
                    )}
                    <th className="px-3 py-2.5 text-right font-medium">Available</th>
                    <th
                      className="px-3 py-2.5 text-right font-medium"
                      title={historyTab === 'rrsp' ? 'Attributed by tax year' : undefined}
                    >
                      − Contributed
                    </th>
                    <th className="px-3 py-2.5 text-right font-medium">Remaining</th>
                    {historyTab === 'tfsa' && (
                      <th
                        className="px-3 py-2.5 text-right font-medium"
                        title="Withdrawals restoring Jan 1 next year"
                      >
                        Next Year
                      </th>
                    )}
                    {historyTab === 'fhsa' && (
                      <th className="px-3 py-2.5 text-right font-medium">Lifetime Used</th>
                    )}
                    <th className="px-4 py-2.5 text-right font-medium">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle font-mono tabular-nums">
                  {[...activeHistoryStatus.history].reverse().map((row) => {
                    const isCurrent = row.year === currentYear;
                    return (
                      <tr
                        key={row.year}
                        className={
                          isCurrent ? 'bg-emerald-500/5' : 'hover:bg-surface-subtle/30'
                        }
                      >
                        <td className="px-4 py-2.5 font-semibold text-ink-primary whitespace-nowrap">
                          {row.year}
                          {isCurrent && (
                            <span className="ml-1.5 font-sans text-[10px] font-medium text-emerald-400">
                              Current
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right text-ink-secondary">
                          {formatCAD(row.carryIn)}
                          {row.expiredCarryForward > 0 && (
                            <span
                              title={`${formatCAD(row.expiredCarryForward)} unused FHSA room expired due to CRA $8,000 carry-forward cap`}
                              className="ml-1 text-[10px] text-amber-400"
                            >
                              (-{formatCAD(row.expiredCarryForward, { whole: true })} cap)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => openRoomEdit(historyTab, row.year)}
                            className={`rounded px-1.5 py-0.5 transition hover:bg-surface-subtle ${
                              row.isYearConfigured
                                ? 'font-semibold text-emerald-400'
                                : 'text-ink-muted underline decoration-dashed'
                            }`}
                          >
                            {row.isYearConfigured ? formatCAD(row.newRoomAdded) : 'Set room'}
                          </button>
                        </td>
                        {historyTab === 'tfsa' && (
                          <td className="px-3 py-2.5 text-right text-sky-400">
                            {row.withdrawalsRestored > 0
                              ? `+${formatCAD(row.withdrawalsRestored)}`
                              : '—'}
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-right font-semibold text-ink-primary">
                          {formatCAD(row.totalAvailableRoom)}
                          {row.lifetimeCapReducedBy > 0 && (
                            <span
                              title="Capped by CRA $40,000 FHSA lifetime contribution limit"
                              className="ml-1 text-[10px] text-amber-400"
                            >
                              ($40k cap)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right text-ink-secondary">
                          {row.contributionsUsed > 0 ? formatCAD(row.contributionsUsed) : '—'}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-bold ${
                            row.isOverContributed ? 'text-rose-400' : 'text-ink-primary'
                          }`}
                        >
                          {formatCAD(row.remainingRoom)}
                        </td>
                        {historyTab === 'tfsa' && (
                          <td className="px-3 py-2.5 text-right text-sky-400">
                            {row.pendingNextYearRestoral > 0
                              ? `+${formatCAD(row.pendingNextYearRestoral)}`
                              : '—'}
                          </td>
                        )}
                        {historyTab === 'fhsa' && (
                          <td className="px-3 py-2.5 text-right text-ink-secondary">
                            {formatCAD(row.lifetimeContributions, { whole: true })} / $40,000
                          </td>
                        )}
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => openRoomEdit(historyTab, row.year)}
                            title={`Edit ${row.year} ${historyTab.toUpperCase()} new room added`}
                            className="rounded-lg p-1 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Section 2: Total P&L by Account Type */}
      <section className="rounded-2xl border border-border-subtle bg-surface shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-5 py-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-emerald-400" />
            <div>
              <h3 className="text-base font-semibold text-ink-primary">
                Investment P&amp;L by Account Type
              </h3>
              <p className="text-xs text-ink-secondary">
                Current balance minus net invested capital by account type
              </p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border-subtle bg-surface-subtle/40 text-xs text-ink-muted">
              <tr>
                <th className="px-5 py-3 font-medium">Account Type</th>
                <th className="px-4 py-3 text-right font-medium">Current Balance</th>
                <th className="px-4 py-3 text-right font-medium">Contributions</th>
                <th className="px-4 py-3 text-right font-medium">Withdrawals</th>
                <th className="px-4 py-3 text-right font-medium">Net Invested</th>
                <th className="px-4 py-3 text-right font-medium">Total P&amp;L ($)</th>
                <th className="px-4 py-3 text-right font-medium">Return (%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {pnlReport.byType.map((group) => {
                const hasActivity =
                  group.accountCount > 0 ||
                  group.currentBalance > 0 ||
                  group.totalContributions > 0 ||
                  group.totalWithdrawals > 0;
                return (
                  <tr
                    key={group.subType}
                    className={`transition ${
                      hasActivity ? 'hover:bg-surface-subtle/30' : 'opacity-60'
                    }`}
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <AccountTypeBadge
                          category="investment"
                          subType={group.subType as InvestmentSubType}
                        />
                        {group.accountCount > 0 && (
                          <span className="text-xs text-ink-muted">
                            ({group.accountCount} acct{group.accountCount === 1 ? '' : 's'})
                          </span>
                        )}
                        {group.isNetWithdrawn && <Badge variant="sky">Realized</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-ink-primary">
                      {formatCAD(group.currentBalance)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-secondary">
                      {formatCAD(group.totalContributions)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-secondary">
                      {group.totalWithdrawals > 0 ? formatCAD(group.totalWithdrawals) : '—'}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-primary">
                      {formatCAD(group.netContributed)}
                    </td>
                    <td
                      className={`px-4 py-3.5 text-right font-mono text-xs font-bold tabular-nums ${
                        group.pnlDollars >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatCAD(group.pnlDollars, { signed: true })}
                    </td>
                    <td
                      className={`px-4 py-3.5 text-right font-mono text-xs font-semibold tabular-nums ${
                        (group.pnlPercent ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatPercent(group.pnlPercent, { signed: true })}
                    </td>
                  </tr>
                );
              })}

              {/* Overall Totals Row */}
              <tr className="bg-surface-subtle/50 font-semibold">
                <td className="px-5 py-3.5 text-xs uppercase tracking-wider text-ink-primary">
                  All Investments Total
                </td>
                <td className="px-4 py-3.5 text-right font-mono text-xs font-bold tabular-nums text-ink-primary">
                  {formatCAD(pnlReport.overall.currentBalance)}
                </td>
                <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-secondary">
                  {formatCAD(pnlReport.overall.totalContributions)}
                </td>
                <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-secondary">
                  {formatCAD(pnlReport.overall.totalWithdrawals)}
                </td>
                <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-ink-primary">
                  {formatCAD(pnlReport.overall.netContributed)}
                </td>
                <td
                  className={`px-4 py-3.5 text-right font-mono text-sm font-bold tabular-nums ${
                    pnlReport.overall.pnlDollars >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatCAD(pnlReport.overall.pnlDollars, { signed: true })}
                </td>
                <td
                  className={`px-4 py-3.5 text-right font-mono text-sm font-bold tabular-nums ${
                    (pnlReport.overall.pnlPercent ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatPercent(pnlReport.overall.pnlPercent, { signed: true })}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Contributions & Withdrawals Ledger */}
      <section className="rounded-2xl border border-border-subtle bg-surface shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">
              Contributions &amp; Withdrawals Ledger
            </h3>
            <p className="text-xs text-ink-secondary">
              {filteredTransactions.length} transaction{filteredTransactions.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={txTypeFilter}
              onChange={(e) => setTxTypeFilter(e.target.value as 'all' | InvestmentSubType)}
              className="rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-ink-primary"
            >
              <option value="all">All Account Types</option>
              {INVESTMENT_SUBTYPES.map((st) => (
                <option key={st.value} value={st.value}>
                  {st.label}
                </option>
              ))}
            </select>

            <select
              value={txYearFilter}
              onChange={(e) =>
                setTxYearFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              className="rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-ink-primary"
            >
              <option value="all">All Tax Years</option>
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>

            <select
              value={txFlowFilter}
              onChange={(e) =>
                setTxFlowFilter(e.target.value as 'all' | InvestmentTransactionType)
              }
              className="rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-ink-primary"
            >
              <option value="all">Contributions &amp; Withdrawals</option>
              <option value="contribution">Contributions Only</option>
              <option value="withdrawal">Withdrawals Only</option>
            </select>
          </div>
        </div>

        {filteredTransactions.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            No investment cash flows match the current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border-subtle bg-surface-subtle/40 text-xs text-ink-muted">
                <tr>
                  <th className="px-5 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Tax Year</th>
                  <th className="px-4 py-3 font-medium">Account Type</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 text-right font-medium">Amount</th>
                  <th className="px-4 py-3 font-medium">Note</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {filteredTransactions.map((tx) => (
                  <tr key={tx.id} className="hover:bg-surface-subtle/30">
                    <td className="px-5 py-3 font-mono text-xs text-ink-primary whitespace-nowrap">
                      {tx.date}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-secondary">
                      {tx.taxYear}
                    </td>
                    <td className="px-4 py-3">
                      <AccountTypeBadge category="investment" subType={tx.accountType} />
                    </td>
                    <td className="px-4 py-3">
                      {tx.type === 'contribution' ? (
                        <Badge variant="emerald">
                          <ArrowDownLeft className="h-3 w-3" /> Contribution
                        </Badge>
                      ) : (
                        <Badge variant="amber">
                          <ArrowUpRight className="h-3 w-3" /> Withdrawal
                        </Badge>
                      )}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums ${
                        tx.type === 'contribution' ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {tx.type === 'contribution' ? '+' : '-'}
                      {formatCAD(tx.amount)}
                    </td>
                    <td className="max-w-[240px] truncate px-4 py-3 text-xs text-ink-secondary">
                      {tx.note ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditTxModal(tx)}
                          className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm('Delete this investment transaction?')) {
                              deleteInvestmentTransaction(tx.id);
                            }
                          }}
                          className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Edit New Room Added Modal */}
      <Modal
        open={Boolean(editingRoom)}
        onClose={() => setEditingRoom(null)}
        title={`New ${editingRoom?.accountType.toUpperCase() ?? ''} Room Added in ${editingRoom?.year ?? ''}`}
        subtitle="Enter the new contribution room granted for this year (carry-forward from prior years and TFSA withdrawal restorations are calculated automatically)."
      >
        <form onSubmit={handleSaveRoom} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
              New Room Added for {editingRoom?.year} (CAD) — equations supported
            </label>
            <CurrencyExpressionInput
              value={roomLimitDraft}
              allowEmpty
              placeholder={
                editingRoom?.accountType === 'fhsa'
                  ? 'e.g., 8000'
                  : editingRoom?.accountType === 'tfsa'
                    ? 'e.g., 7000'
                    : 'e.g., 16200'
              }
              onChange={setRoomLimitDraft}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
              Note (Optional)
            </label>
            <input
              type="text"
              value={roomNoteDraft}
              onChange={(e) => setRoomNoteDraft(e.target.value)}
              placeholder="e.g., Per CRA Notice of Assessment"
              className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingRoom(null)}
              className="rounded-xl border border-border-subtle px-4 py-2 text-sm text-ink-secondary hover:bg-surface-subtle"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Save Yearly Addition
            </button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Investment Transaction Modal (Account Type only) */}
      <Modal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        title={editingTx ? 'Edit Investment Cash Flow' : 'Log Contribution or Withdrawal'}
        subtitle="Tracked by account type (TFSA, FHSA, RRSP, Margin) to update CRA contribution room and P&L."
      >
        <form onSubmit={handleSaveTx} className="space-y-4">
          {txError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {txError}
            </div>
          )}

          <div className="flex rounded-xl bg-surface-subtle p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setTxFlowType('contribution')}
              className={`flex-1 rounded-lg py-2 transition ${
                txFlowType === 'contribution'
                  ? 'bg-emerald-500 text-slate-950 font-semibold'
                  : 'text-ink-secondary'
              }`}
            >
              Contribution (Deposit)
            </button>
            <button
              type="button"
              onClick={() => setTxFlowType('withdrawal')}
              className={`flex-1 rounded-lg py-2 transition ${
                txFlowType === 'withdrawal'
                  ? 'bg-amber-400 text-slate-950 font-semibold'
                  : 'text-ink-secondary'
              }`}
            >
              Withdrawal
            </button>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
              Account Type *
            </label>
            <div className="grid grid-cols-4 gap-2">
              {INVESTMENT_SUBTYPES.map((st) => (
                <button
                  key={st.value}
                  type="button"
                  onClick={() => {
                    setTxAccountType(st.value);
                    if (st.value !== 'rrsp' && txDate) {
                      const yr = Number(txDate.slice(0, 4));
                      if (yr >= 2000 && yr <= 2100) setTxTaxYear(yr);
                    }
                  }}
                  className={`rounded-xl border py-2 text-xs font-semibold transition ${
                    txAccountType === st.value
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
                      : 'border-border-subtle bg-surface-subtle/50 text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`grid grid-cols-1 gap-3 ${txAccountType === 'rrsp' ? 'sm:grid-cols-2' : ''}`}
          >
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-secondary">Date *</label>
              <input
                type="date"
                value={txDate}
                onChange={(e) => {
                  setTxDate(e.target.value);
                  const yr = Number(e.target.value.slice(0, 4));
                  if (yr >= 2000 && yr <= 2100) setTxTaxYear(yr);
                }}
                className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {txAccountType === 'rrsp' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-secondary">
                  Tax Year (RRSP 1st-60-days)
                </label>
                <input
                  type="number"
                  min={2000}
                  max={2100}
                  value={txTaxYear}
                  onChange={(e) => setTxTaxYear(Number(e.target.value))}
                  className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3 py-2 font-mono text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
                />
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-secondary">
              Amount (CAD) * — equations supported
            </label>
            <CurrencyExpressionInput
              value={txAmount}
              placeholder="e.g., 500 or 250+250"
              onChange={setTxAmount}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-secondary">
              Note (Optional)
            </label>
            <input
              type="text"
              value={txNote}
              onChange={(e) => setTxNote(e.target.value)}
              placeholder="e.g., Bi-weekly auto-deposit, historical cost basis"
              className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTxModalOpen(false)}
              className="rounded-xl border border-border-subtle px-4 py-2 text-sm text-ink-secondary hover:bg-surface-subtle"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              {editingTx ? 'Save Changes' : 'Save Transaction'}
            </button>
          </div>
        </form>
      </Modal>

      <ContributionCsvImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onImported={({ added, skipped }) => {
          setFeedback(
            `Contribution import complete: ${added} added${skipped > 0 ? `, ${skipped} duplicate/invalid skipped` : ''}.`,
          );
          setTimeout(() => setFeedback(null), 5000);
        }}
      />
    </div>
  );
};
