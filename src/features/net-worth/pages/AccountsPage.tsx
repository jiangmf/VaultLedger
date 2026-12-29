import React, { useMemo, useState } from 'react';
import {
  Archive,
  Building2,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Wallet,
} from 'lucide-react';
import { AccountTypeBadge, Badge } from '../../../components/ui/Badge';
import { Modal } from '../../../components/ui/Modal';
import { useVaultStore } from '../../../core/store/useVaultStore';
import {
  CATEGORY_LABELS,
  SUBTYPE_LABELS,
  getSubTypesForCategory,
  type Account,
  type AccountCategory,
  type AccountSubType,
} from '../../../core/types/vault';
import { formatCAD } from '../../../core/utils/format';
import { computeLatestAccountBalances } from '../calculations/snapshots';

export const AccountsPage: React.FC = () => {
  const vaultDoc = useVaultStore((s) => s.document);
  const upsertAccount = useVaultStore((s) => s.upsertAccount);
  const toggleAccountActive = useVaultStore((s) => s.toggleAccountActive);
  const deleteAccount = useVaultStore((s) => s.deleteAccount);

  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive' | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | AccountCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [category, setCategory] = useState<AccountCategory>('investment');
  const [subType, setSubType] = useState<AccountSubType>('tfsa');
  const [tagsInput, setTagsInput] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const accounts = vaultDoc?.modules.netWorth.accounts ?? [];
  const snapshots = vaultDoc?.modules.netWorth.snapshots ?? [];
  const latestBalances = useMemo(() => computeLatestAccountBalances(snapshots), [snapshots]);

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (statusFilter === 'active' && !acc.isActive) return false;
      if (statusFilter === 'inactive' && acc.isActive) return false;
      if (categoryFilter !== 'all' && acc.category !== categoryFilter) return false;
      if (q) {
        const haystack = [
          acc.name,
          acc.institution ?? '',
          acc.subType,
          SUBTYPE_LABELS[acc.subType],
          acc.category,
          CATEGORY_LABELS[acc.category],
          ...acc.tags,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [accounts, statusFilter, categoryFilter, searchQuery]);

  const openCreateModal = () => {
    setEditingAccount(null);
    setName('');
    setInstitution('');
    setCategory('investment');
    setSubType('tfsa');
    setTagsInput('');
    setNotes('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (acc: Account) => {
    setEditingAccount(acc);
    setName(acc.name);
    setInstitution(acc.institution ?? '');
    setCategory(acc.category);
    setSubType(acc.subType);
    setTagsInput(acc.tags.join(', '));
    setNotes(acc.notes ?? '');
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Account name is required.');
      return;
    }
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    upsertAccount({
      id: editingAccount?.id,
      name: name.trim(),
      institution: institution.trim() || undefined,
      category,
      subType,
      tags,
      notes: notes.trim() || undefined,
      isActive: editingAccount?.isActive ?? true,
    });
    setModalOpen(false);
  };

  const handleDelete = (acc: Account) => {
    const confirmed = window.confirm(
      `Permanently delete "${acc.name}" and remove it from all historical snapshots and investment transactions?\n\nTip: Use "Mark Inactive" instead if you want to hide it from new entries while preserving historical net worth and P&L.`,
    );
    if (confirmed) {
      deleteAccount(acc.id);
    }
  };

  const activeCount = accounts.filter((a) => a.isActive).length;
  const inactiveCount = accounts.length - activeCount;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-ink-primary">Accounts</h2>
          <p className="mt-0.5 text-sm text-ink-secondary">
            {activeCount} active · {inactiveCount} inactive (archived accounts remain included in
            historical totals and realized P&amp;L)
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
        >
          <Plus className="h-4 w-4" /> Add Account
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-4">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, institution, TFSA, tag..."
            className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 py-2 pl-9 pr-3 text-sm text-ink-primary placeholder:text-ink-muted focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div className="flex rounded-xl bg-surface-subtle p-1 text-xs font-medium">
          {(['all', 'active', 'inactive'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-lg px-3 py-1.5 capitalize transition ${
                statusFilter === st
                  ? 'bg-surface text-ink-primary shadow-sm'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap rounded-xl bg-surface-subtle p-1 text-xs font-medium">
          {(['all', 'banking', 'investment', 'other_asset', 'liability'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`rounded-lg px-3 py-1.5 transition ${
                categoryFilter === cat
                  ? 'bg-surface text-ink-primary shadow-sm'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {cat === 'all' ? 'All Types' : CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>
      </div>

      {/* Accounts Grid */}
      {filteredAccounts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-strong bg-surface/50 px-6 py-12 text-center">
          <Wallet className="mx-auto h-10 w-10 text-ink-muted/60" />
          <h3 className="mt-3 text-base font-semibold text-ink-primary">No accounts found</h3>
          <p className="mt-1 text-sm text-ink-secondary">
            {accounts.length === 0
              ? 'Add your first Banking, Investment, Other Asset (Insurance Cash Value, Loan Lent Out), or Liability account to begin tracking net worth.'
              : 'Try adjusting your search or filter selections.'}
          </p>
          {accounts.length === 0 && (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Plus className="h-4 w-4" /> Create First Account
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredAccounts.map((acc) => {
            const hasLatest = acc.id in latestBalances;
            const latestBal = latestBalances[acc.id] ?? 0;

            return (
              <div
                key={acc.id}
                className={`flex flex-col justify-between rounded-2xl border p-5 transition ${
                  acc.isActive
                    ? 'border-border-subtle bg-surface hover:border-border-strong'
                    : 'border-border-subtle/60 bg-surface/50 opacity-80'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <AccountTypeBadge category={acc.category} subType={acc.subType} />
                      {!acc.isActive && <Badge variant="slate">Inactive</Badge>}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(acc)}
                        title="Edit account"
                        className="rounded-lg p-1.5 text-ink-muted transition hover:bg-surface-subtle hover:text-ink-primary"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleAccountActive(acc.id)}
                        title={
                          acc.isActive
                            ? 'Mark inactive (hide from daily entry, preserve history)'
                            : 'Reactivate account'
                        }
                        className="rounded-lg p-1.5 text-ink-muted transition hover:bg-surface-subtle hover:text-amber-400"
                      >
                        {acc.isActive ? (
                          <Archive className="h-4 w-4" />
                        ) : (
                          <RotateCcw className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(acc)}
                        title="Delete account permanently"
                        className="rounded-lg p-1.5 text-ink-muted transition hover:bg-surface-subtle hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <h3 className="mt-3 text-base font-semibold text-ink-primary">{acc.name}</h3>
                  {acc.institution && (
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-secondary">
                      <Building2 className="h-3.5 w-3.5 text-ink-muted" />
                      {acc.institution}
                    </p>
                  )}

                  {acc.tags.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {acc.tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-md bg-surface-subtle px-2 py-0.5 text-[11px] text-ink-secondary"
                        >
                          <Tag className="h-2.5 w-2.5 text-ink-muted" />
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {acc.notes && (
                    <p className="mt-2.5 text-xs leading-relaxed text-ink-muted">{acc.notes}</p>
                  )}
                </div>

                <div className="mt-4 flex items-baseline justify-between border-t border-border-subtle pt-3.5">
                  <span className="text-xs text-ink-muted">Latest Snapshot</span>
                  {hasLatest ? (
                    <span
                      className={`font-mono text-base font-semibold tabular-nums ${
                        acc.category === 'liability' ? 'text-rose-400' : 'text-ink-primary'
                      }`}
                    >
                      {acc.category === 'liability' ? '-' : ''}
                      {formatCAD(latestBal)}
                    </span>
                  ) : (
                    <span className="text-xs font-medium text-ink-muted">
                      {acc.isActive ? 'No entry yet' : 'Historical only'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Account Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingAccount ? 'Edit Account' : 'Add Account'}
        subtitle="Tag accounts under Banking, Investment (TFSA, FHSA, RRSP, Margin), Other Assets (Insurance, Loans Lent Out), or Liabilities."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {formError}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-secondary">
              Account Name *
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Wealthsimple TFSA"
              className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-secondary">
              Institution (Optional)
            </label>
            <input
              type="text"
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              placeholder="e.g., Wealthsimple, TD Bank, Questrade"
              className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-ink-secondary">Category</label>
              <select
                value={category}
                onChange={(e) => {
                  const nextCat = e.target.value as AccountCategory;
                  setCategory(nextCat);
                  setSubType(getSubTypesForCategory(nextCat)[0].value);
                }}
                className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
              >
                <option value="banking">Banking</option>
                <option value="investment">Investment</option>
                <option value="other_asset">Other Assets</option>
                <option value="liability">Liability / Debt</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-ink-secondary">
                Account Type
              </label>
              <select
                value={subType}
                onChange={(e) => setSubType(e.target.value as AccountSubType)}
                className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
              >
                {getSubTypesForCategory(category).map((st) => (
                  <option key={st.value} value={st.value}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-secondary">
              Custom Tags (comma-separated)
            </label>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g., retirement, etf, emergency-fund"
              className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-secondary">
              Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional account notes..."
              className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded-xl border border-border-subtle px-4 py-2 text-sm text-ink-secondary hover:bg-surface-subtle"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              {editingAccount ? 'Save Changes' : 'Create Account'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
