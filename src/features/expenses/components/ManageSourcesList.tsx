import React, { useMemo, useState } from 'react';
import { Check, CreditCard, Edit3, GitMerge, Trash2, X } from 'lucide-react';
import { useVaultStore } from '../../../core/store/useVaultStore';
import { getExpenseModuleData } from '../../../core/types/vault';
import { formatCAD } from '../../../core/utils/format';

interface ManageSourcesListProps {
  onRenamed?: (oldLabel: string, newLabel: string) => void;
  onRemoved?: (removedLabel: string, reassignedTo: string) => void;
}

export const ManageSourcesList: React.FC<ManageSourcesListProps> = ({
  onRenamed,
  onRemoved,
}) => {
  const vaultDoc = useVaultStore((s) => s.document);
  const renameExpenseSourceLabel = useVaultStore((s) => s.renameExpenseSourceLabel);
  const removeExpenseSourceLabel = useVaultStore((s) => s.removeExpenseSourceLabel);

  const expenseData = useMemo(() => getExpenseModuleData(vaultDoc), [vaultDoc]);
  const { transactions, importBatches } = expenseData;

  const [editingLabel, setEditingLabel] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [removingLabel, setRemovingLabel] = useState<string | null>(null);
  const [reassignTarget, setReassignTarget] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const sourceStats = useMemo(() => {
    const map = new Map<
      string,
      { label: string; txCount: number; netSpending: number; batchCount: number }
    >();

    for (const tx of transactions) {
      const label = tx.sourceLabel.trim();
      if (!label) continue;
      const cur = map.get(label) ?? { label, txCount: 0, netSpending: 0, batchCount: 0 };
      cur.txCount += 1;
      if (!tx.excluded) {
        cur.netSpending += tx.type === 'refund' ? -tx.amount : tx.amount;
      }
      map.set(label, cur);
    }

    for (const batch of importBatches) {
      const label = batch.sourceLabel.trim();
      if (!label) continue;
      const cur = map.get(label) ?? { label, txCount: 0, netSpending: 0, batchCount: 0 };
      cur.batchCount += 1;
      map.set(label, cur);
    }

    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [transactions, importBatches]);

  const existingLabels = useMemo(
    () => new Set(sourceStats.map((s) => s.label)),
    [sourceStats],
  );

  const startEditing = (label: string) => {
    setRemovingLabel(null);
    setReassignTarget('');
    setEditingLabel(label);
    setDraftLabel(label);
    setNotice(null);
  };

  const cancelEditing = () => {
    setEditingLabel(null);
    setDraftLabel('');
  };

  const startRemoving = (label: string) => {
    setEditingLabel(null);
    setDraftLabel('');
    setRemovingLabel(label);
    setReassignTarget('');
    setNotice(null);
  };

  const cancelRemoving = () => {
    setRemovingLabel(null);
    setReassignTarget('');
  };

  const handleSave = (oldLabel: string) => {
    const next = draftLabel.trim();
    if (!next || next === oldLabel) {
      cancelEditing();
      return;
    }
    const isMerge = existingLabels.has(next);
    const { updatedTransactions, updatedBatches } = renameExpenseSourceLabel(oldLabel, next);
    onRenamed?.(oldLabel, next);
    setNotice(
      `${isMerge ? 'Merged' : 'Renamed'} "${oldLabel}" → "${next}" (${updatedTransactions} transaction${updatedTransactions === 1 ? '' : 's'}${updatedBatches > 0 ? `, ${updatedBatches} import batch${updatedBatches === 1 ? '' : 'es'}` : ''}).`,
    );
    cancelEditing();
  };

  const handleConfirmRemove = (label: string) => {
    const target = reassignTarget.trim();
    const { updatedTransactions, updatedBatches } = removeExpenseSourceLabel(label, target);
    onRemoved?.(label, target);
    setNotice(
      target
        ? `Removed "${label}" and reassigned ${updatedTransactions} transaction${updatedTransactions === 1 ? '' : 's'}${updatedBatches > 0 ? ` & ${updatedBatches} batch${updatedBatches === 1 ? '' : 'es'}` : ''} to "${target}".`
        : `Removed "${label}" label from ${updatedTransactions} transaction${updatedTransactions === 1 ? '' : 's'}${updatedBatches > 0 ? ` & ${updatedBatches} batch${updatedBatches === 1 ? '' : 'es'}` : ''} (transactions kept).`,
    );
    cancelRemoving();
  };

  return (
    <div className="space-y-3">
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
          {notice}
        </div>
      )}

      {sourceStats.map((src) => {
        const isEditing = editingLabel === src.label;
        const isRemoving = removingLabel === src.label;
        const trimmedDraft = draftLabel.trim();
        const willMerge =
          isEditing &&
          Boolean(trimmedDraft) &&
          trimmedDraft !== src.label &&
          existingLabels.has(trimmedDraft);
        const otherSources = sourceStats.filter((s) => s.label !== src.label);

        return (
          <div
            key={src.label}
            className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle/40 px-4 py-3 text-xs"
          >
            {isEditing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSave(src.label);
                }}
                className="flex w-full flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-[200px] flex-1">
                  <input
                    type="text"
                    autoFocus
                    value={draftLabel}
                    onChange={(e) => setDraftLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') cancelEditing();
                    }}
                    placeholder="Card or source label"
                    className="w-full rounded-lg border border-emerald-500/60 bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-primary focus:border-emerald-500 focus:outline-none"
                  />
                  {willMerge && (
                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-amber-400">
                      <GitMerge className="h-3 w-3" />
                      Will merge into existing &ldquo;{trimmedDraft}&rdquo;
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="submit"
                    disabled={!trimmedDraft || trimmedDraft === src.label}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {willMerge ? 'Merge' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={cancelEditing}
                    className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-secondary hover:text-ink-primary"
                  >
                    <X className="h-3.5 w-3.5" /> Cancel
                  </button>
                </div>
              </form>
            ) : isRemoving ? (
              <div className="w-full space-y-2.5">
                <p className="font-medium text-ink-primary">
                  Remove <span className="text-rose-400">&ldquo;{src.label}&rdquo;</span> label?{' '}
                  <span className="font-normal text-ink-secondary">
                    Your {src.txCount} transaction{src.txCount === 1 ? '' : 's'} will not be
                    deleted.
                  </span>
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    aria-label="Reassign removed source label"
                    value={reassignTarget}
                    onChange={(e) => setReassignTarget(e.target.value)}
                    className="min-w-[210px] flex-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-primary focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">Clear label (leave unassigned)</option>
                    {otherSources.map((other) => (
                      <option key={other.label} value={other.label}>
                        Reassign to &ldquo;{other.label}&rdquo;
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleConfirmRemove(src.label)}
                      className="inline-flex items-center gap-1 rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove Label
                    </button>
                    <button
                      type="button"
                      onClick={cancelRemoving}
                      className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink-secondary hover:text-ink-primary"
                    >
                      <X className="h-3.5 w-3.5" /> Cancel
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface text-sky-400">
                    <CreditCard className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink-primary">{src.label}</p>
                    <p className="truncate text-[11px] tabular-nums text-ink-muted">
                      {src.txCount} tx
                      {src.batchCount > 0 &&
                        ` · ${src.batchCount} batch${src.batchCount === 1 ? '' : 'es'}`}
                      {' · '}Net {formatCAD(Math.round(src.netSpending * 100) / 100)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => startEditing(src.label)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Rename
                  </button>
                  <button
                    type="button"
                    onClick={() => startRemoving(src.label)}
                    title="Remove card/source label"
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })}

      {sourceStats.length === 0 && (
        <p className="py-8 text-center text-xs text-ink-muted">
          No card or source labels exist yet. Import a statement or add a manual expense to create
          one.
        </p>
      )}
    </div>
  );
};
