import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  Calendar,
  CheckCircle2,
  Copy,
  Edit3,
  FileSpreadsheet,
  Save,
  Trash2,
} from 'lucide-react';
import { AccountTypeBadge, Badge } from '../../../components/ui/Badge';
import { CurrencyExpressionInput } from '../../../components/ui/CurrencyExpressionInput';
import { useVaultStore } from '../../../core/store/useVaultStore';
import type { Account, AccountCategory } from '../../../core/types/vault';
import { formatCAD, formatShortDate, todayIsoDate } from '../../../core/utils/format';
import { buildSnapshotTimeline } from '../calculations/snapshots';
import { CsvHistoryImportModal } from '../components/CsvHistoryImportModal';

export const BalancesPage: React.FC = () => {
  const vaultDoc = useVaultStore((s) => s.document);
  const upsertSnapshot = useVaultStore((s) => s.upsertSnapshot);
  const deleteSnapshot = useVaultStore((s) => s.deleteSnapshot);

  const accounts = vaultDoc?.modules.netWorth.accounts ?? [];
  const snapshots = vaultDoc?.modules.netWorth.snapshots ?? [];
  const timeline = useMemo(() => buildSnapshotTimeline(snapshots, accounts), [snapshots, accounts]);

  const [selectedDate, setSelectedDate] = useState<string>(() => todayIsoDate());
  const [draftBalances, setDraftBalances] = useState<Record<string, number | null>>({});
  const [note, setNote] = useState('');
  const [validityMap, setValidityMap] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const existingSnapshot = useMemo(
    () => snapshots.find((s) => s.date === selectedDate),
    [snapshots, selectedDate],
  );

  // Previous snapshot strictly before selectedDate (for delta comparison & quick-fill)
  const previousSnapshot = useMemo(() => {
    const prior = timeline.filter((s) => s.date < selectedDate);
    return prior.length > 0 ? prior[prior.length - 1] : undefined;
  }, [timeline, selectedDate]);

  // Accounts to show in the entry form:
  // - For new dates: strictly currently ACTIVE accounts (inactive accounts hidden!).
  // - When editing an existing historical snapshot: currently active accounts PLUS any
  //   inactive accounts that have recorded values on that historical snapshot.
  const formAccounts = useMemo(() => {
    return accounts.filter((acc) => {
      if (acc.isActive) return true;
      return Boolean(existingSnapshot && acc.id in existingSnapshot.balances);
    });
  }, [accounts, existingSnapshot]);

  // Populate draft form whenever selectedDate or existingSnapshot changes
  useEffect(() => {
    if (existingSnapshot) {
      const next: Record<string, number | null> = {};
      for (const acc of formAccounts) {
        next[acc.id] =
          acc.id in existingSnapshot.balances ? existingSnapshot.balances[acc.id] : null;
      }
      setDraftBalances(next);
      setNote(existingSnapshot.note ?? '');
    } else {
      const next: Record<string, number | null> = {};
      for (const acc of formAccounts) {
        next[acc.id] = null;
      }
      setDraftBalances(next);
      setNote('');
    }
    setValidityMap({});
  }, [selectedDate, existingSnapshot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCopyFromPrevious = () => {
    if (!previousSnapshot) return;
    const next: Record<string, number | null> = { ...draftBalances };
    for (const acc of formAccounts) {
      if (acc.id in previousSnapshot.balances) {
        next[acc.id] = previousSnapshot.balances[acc.id];
      }
    }
    setDraftBalances(next);
  };

  const liveTotals = useMemo(() => {
    let banking = 0;
    let investment = 0;
    let otherAsset = 0;
    let liability = 0;

    for (const acc of formAccounts) {
      const val = draftBalances[acc.id];
      if (val === null || val === undefined || !Number.isFinite(val)) continue;
      if (acc.category === 'banking') banking += val;
      else if (acc.category === 'investment') investment += val;
      else if (acc.category === 'other_asset') otherAsset += val;
      else if (acc.category === 'liability') liability += val;
    }

    const netWorth = banking + investment + otherAsset - liability;
    return { banking, investment, otherAsset, liability, netWorth };
  }, [formAccounts, draftBalances]);

  const hasOtherAssetHistory = useMemo(
    () => timeline.some((s) => s.otherAssetTotal > 0),
    [timeline],
  );

  const hasInvalidInputs = Object.values(validityMap).some((v) => v === false);

  const handleSaveSnapshot = () => {
    if (!selectedDate || hasInvalidInputs) return;

    const balances: Record<string, number> = {};
    for (const acc of formAccounts) {
      const val = draftBalances[acc.id];
      if (val !== null && val !== undefined && Number.isFinite(val)) {
        balances[acc.id] = Math.round(val * 100) / 100;
      }
    }

    if (Object.keys(balances).length === 0) {
      setFeedback('Enter at least one account balance before saving.');
      return;
    }

    upsertSnapshot({
      id: existingSnapshot?.id,
      date: selectedDate,
      balances,
      note: note.trim() || undefined,
    });

    setFeedback(`Saved balance snapshot for ${formatShortDate(selectedDate)}.`);
    setTimeout(() => setFeedback(null), 4000);
  };

  const allGroups: { category: AccountCategory; title: string; items: Account[] }[] = [
    {
      category: 'banking',
      title: 'Banking Accounts',
      items: formAccounts.filter((a) => a.category === 'banking'),
    },
    {
      category: 'investment',
      title: 'Investment Accounts',
      items: formAccounts.filter((a) => a.category === 'investment'),
    },
    {
      category: 'other_asset',
      title: 'Other Assets (Insurance Cash Value, Loans Lent Out)',
      items: formAccounts.filter((a) => a.category === 'other_asset'),
    },
    {
      category: 'liability',
      title: 'Liabilities / Debt (Subtracted from Net Worth)',
      items: formAccounts.filter((a) => a.category === 'liability'),
    },
  ];
  const groupedAccounts = allGroups.filter((g) => g.items.length > 0);

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-ink-primary">Daily Account Balances</h2>
          <p className="mt-0.5 text-sm text-ink-secondary">
            Record account balances for any date. Tip: type equations like{' '}
            <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs text-emerald-400">
              100+200+300
            </code>{' '}
            in any balance box.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setImportModalOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink-primary transition hover:bg-surface-subtle"
        >
          <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
          Import CSV History
        </button>
      </div>

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {feedback}
        </div>
      )}

      {/* Entry Form Card */}
      <div className="rounded-2xl border border-border-subtle bg-surface p-5 sm:p-6 shadow-card space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border-subtle pb-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label
                htmlFor="snapshot-date"
                className="mb-1.5 block text-xs font-medium text-ink-secondary"
              >
                Snapshot Date
              </label>
              <div className="relative">
                <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                <input
                  id="snapshot-date"
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="rounded-xl border border-border-subtle bg-surface-subtle/60 py-2 pl-9 pr-3 text-sm font-medium text-ink-primary focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {existingSnapshot ? (
              <Badge variant="amber" className="mb-1.5">
                Editing existing snapshot
              </Badge>
            ) : (
              <Badge variant="emerald" className="mb-1.5">
                New snapshot
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {previousSnapshot && (
              <button
                type="button"
                onClick={handleCopyFromPrevious}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface-subtle/60 px-3 py-2 text-xs font-medium text-ink-primary transition hover:border-border-strong hover:bg-surface-subtle"
              >
                <Copy className="h-3.5 w-3.5 text-sky-400" />
                Fill from {previousSnapshot.date}
              </button>
            )}
            <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
              <Calculator className="h-3.5 w-3.5" /> Equations supported
            </span>
          </div>
        </div>

        {formAccounts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border-strong p-8 text-center text-sm text-ink-secondary">
            You have no active accounts yet. Add your Banking, Investment, or Liability accounts in
            the <strong>Accounts</strong> tab (or import a CSV history file).
          </div>
        ) : (
          <div className="space-y-6">
            {groupedAccounts.map((group) => (
              <div key={group.category} className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  {group.title}
                </h3>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {group.items.map((acc) => {
                    const prevVal = previousSnapshot?.balances[acc.id];
                    const currentVal = draftBalances[acc.id];
                    const delta =
                      prevVal !== undefined && currentVal !== null && currentVal !== undefined
                        ? currentVal - prevVal
                        : null;

                    return (
                      <div
                        key={acc.id}
                        className="rounded-xl border border-border-subtle bg-surface-canvas/50 p-3.5"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-ink-primary">
                                {acc.name}
                              </span>
                              <AccountTypeBadge category={acc.category} subType={acc.subType} />
                              {!acc.isActive && <Badge variant="slate">Inactive</Badge>}
                            </div>
                            {prevVal !== undefined && (
                              <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                                Prev ({previousSnapshot?.date}): {formatCAD(prevVal)}
                                {delta !== null && Math.abs(delta) >= 0.01 && (
                                  <span
                                    className={`ml-2 font-medium ${
                                      (acc.category === 'liability' ? -delta : delta) >= 0
                                        ? 'text-emerald-400'
                                        : 'text-rose-400'
                                    }`}
                                  >
                                    ({formatCAD(delta, { signed: true })})
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                        </div>

                        <CurrencyExpressionInput
                          ariaLabel={`Balance for ${acc.name}`}
                          value={draftBalances[acc.id] ?? null}
                          allowEmpty
                          preventEnterSubmit
                          placeholder={
                            prevVal !== undefined
                              ? `${prevVal} or equation like 100+200+300`
                              : '0.00 or 100+200+300'
                          }
                          onChange={(val) =>
                            setDraftBalances((prev) => ({
                              ...prev,
                              [acc.id]: val,
                            }))
                          }
                          onValidityChange={(valid) =>
                            setValidityMap((prev) =>
                              prev[acc.id] === valid ? prev : { ...prev, [acc.id]: valid },
                            )
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Snapshot Note & Live Preview */}
            <div className="grid grid-cols-1 gap-4 border-t border-border-subtle pt-4 lg:grid-cols-12 items-end">
              <div className="lg:col-span-5">
                <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
                  Snapshot Note (Optional)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g., Month-end update, bonus deposited"
                  className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border-subtle bg-surface-subtle/40 px-4 py-2.5 lg:col-span-7">
                <div className="flex flex-wrap gap-4 text-xs tabular-nums">
                  <div>
                    <p className="text-ink-muted">Banking</p>
                    <p className="font-mono font-semibold text-sky-400">
                      {formatCAD(liveTotals.banking)}
                    </p>
                  </div>
                  <div>
                    <p className="text-ink-muted">Investments</p>
                    <p className="font-mono font-semibold text-emerald-400">
                      {formatCAD(liveTotals.investment)}
                    </p>
                  </div>
                  {liveTotals.otherAsset > 0 && (
                    <div>
                      <p className="text-ink-muted">Other Assets</p>
                      <p className="font-mono font-semibold text-teal-400">
                        {formatCAD(liveTotals.otherAsset)}
                      </p>
                    </div>
                  )}
                  {liveTotals.liability > 0 && (
                    <div>
                      <p className="text-ink-muted">Liabilities</p>
                      <p className="font-mono font-semibold text-rose-400">
                        -{formatCAD(liveTotals.liability)}
                      </p>
                    </div>
                  )}
                  <div>
                    <p className="text-ink-muted">Net Worth</p>
                    <p className="font-mono text-sm font-bold text-ink-primary">
                      {formatCAD(liveTotals.netWorth)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={hasInvalidInputs}
                  onClick={handleSaveSnapshot}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
                >
                  <Save className="h-4 w-4" />
                  {existingSnapshot ? 'Update Snapshot' : 'Save Snapshot'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Historical Snapshots Table */}
      <div className="rounded-2xl border border-border-subtle bg-surface shadow-card">
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">Snapshot History</h3>
            <p className="text-xs text-ink-secondary">
              {timeline.length} recorded date(s) — includes historical values from inactive accounts
            </p>
          </div>
        </div>

        {timeline.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            No snapshots saved yet. Enter balances above or import your existing CSV history.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border-subtle bg-surface-subtle/40 text-xs text-ink-muted">
                <tr>
                  <th className="px-5 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 text-right font-medium">Banking</th>
                  <th className="px-4 py-3 text-right font-medium">Investments</th>
                  {hasOtherAssetHistory && (
                    <th className="px-4 py-3 text-right font-medium">Other Assets</th>
                  )}
                  <th className="px-4 py-3 text-right font-medium">Liabilities</th>
                  <th className="px-4 py-3 text-right font-medium">Net Worth</th>
                  <th className="px-4 py-3 text-right font-medium">Change</th>
                  <th className="px-4 py-3 font-medium">Note</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {[...timeline].reverse().map((snap, revIdx) => {
                  const ascIdx = timeline.length - 1 - revIdx;
                  const prev = ascIdx > 0 ? timeline[ascIdx - 1] : undefined;
                  const delta = prev ? snap.netWorth - prev.netWorth : null;
                  const isSelected = snap.date === selectedDate;

                  return (
                    <tr
                      key={snap.snapshotId}
                      className={`transition ${
                        isSelected ? 'bg-emerald-500/5' : 'hover:bg-surface-subtle/30'
                      }`}
                    >
                      <td className="px-5 py-3 font-mono text-xs font-semibold text-ink-primary whitespace-nowrap">
                        {snap.date}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-sky-400">
                        {formatCAD(snap.bankingTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-emerald-400">
                        {formatCAD(snap.investmentTotal)}
                      </td>
                      {hasOtherAssetHistory && (
                        <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-teal-400">
                          {snap.otherAssetTotal > 0 ? formatCAD(snap.otherAssetTotal) : '—'}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-rose-400">
                        {snap.liabilityTotal > 0 ? `-${formatCAD(snap.liabilityTotal)}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-bold tabular-nums text-ink-primary">
                        {formatCAD(snap.netWorth)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {delta === null ? (
                          <span className="text-ink-muted">—</span>
                        ) : (
                          <span className={delta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {formatCAD(delta, { signed: true })}
                          </span>
                        )}
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-3 text-xs text-ink-secondary">
                        {snap.note ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(snap.date);
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            title="Edit snapshot"
                            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Delete balance snapshot for ${snap.date}?`,
                                )
                              ) {
                                deleteSnapshot(snap.snapshotId);
                              }
                            }}
                            title="Delete snapshot"
                            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <CsvHistoryImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onImported={({ added, updated, skipped }) => {
          setFeedback(
            `CSV import complete: ${added} added, ${updated} updated, ${skipped} skipped.`,
          );
          setTimeout(() => setFeedback(null), 5000);
        }}
      />
    </div>
  );
};
