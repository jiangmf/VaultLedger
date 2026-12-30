import React, { useMemo, useState } from 'react';
import {
  BookmarkCheck,
  CreditCard,
  Edit3,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
} from 'lucide-react';
import { Badge } from '../../../components/ui/Badge';
import { Modal } from '../../../components/ui/Modal';
import { useVaultStore } from '../../../core/store/useVaultStore';
import {
  getExpenseModuleData,
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseCategory,
  type MerchantCategoryRule,
} from '../../../core/types/vault';
import { formatCAD } from '../../../core/utils/format';
import { getAvailableSources } from '../calculations/analytics';
import { ManageSourcesList } from '../components/ManageSourcesList';

const COLOR_PRESETS = [
  '#10b981',
  '#f59e0b',
  '#6366f1',
  '#38bdf8',
  '#14b8a6',
  '#ec4899',
  '#a855f7',
  '#0ea5e9',
  '#22c55e',
  '#fb7185',
  '#8b5cf6',
  '#f97316',
  '#ef4444',
  '#64748b',
];

export const CategoriesRulesPage: React.FC = () => {
  const vaultDoc = useVaultStore((s) => s.document);
  const upsertExpenseCategory = useVaultStore((s) => s.upsertExpenseCategory);
  const deleteExpenseCategory = useVaultStore((s) => s.deleteExpenseCategory);
  const upsertMerchantRule = useVaultStore((s) => s.upsertMerchantRule);
  const deleteMerchantRule = useVaultStore((s) => s.deleteMerchantRule);
  const reapplyAllMerchantRules = useVaultStore((s) => s.reapplyAllMerchantRules);

  const expenseData = useMemo(() => getExpenseModuleData(vaultDoc), [vaultDoc]);
  const { categories, transactions, merchantRules, importBatches } = expenseData;
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const sourceCount = useMemo(() => {
    const set = new Set(getAvailableSources(transactions));
    for (const b of importBatches) {
      if (b.sourceLabel.trim()) set.add(b.sourceLabel.trim());
    }
    return set.size;
  }, [transactions, importBatches]);

  const [section, setSection] = useState<'categories' | 'rules' | 'sources'>('categories');
  const [reapplyNotice, setReapplyNotice] = useState<string | null>(null);

  // Category modal state
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<ExpenseCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catColor, setCatColor] = useState(COLOR_PRESETS[0]);

  // Delete category modal state
  const [deletingCat, setDeletingCat] = useState<ExpenseCategory | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState(UNCATEGORIZED_CATEGORY_ID);

  // Rule modal state
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<MerchantCategoryRule | null>(null);
  const [rulePattern, setRulePattern] = useState('');
  const [ruleMatchType, setRuleMatchType] = useState<'contains' | 'exact'>('contains');
  const [ruleCategoryId, setRuleCategoryId] = useState(categories[0]?.id ?? UNCATEGORIZED_CATEGORY_ID);
  const [ruleCleanName, setRuleCleanName] = useState('');
  const [ruleApplyExisting, setRuleApplyExisting] = useState(true);

  const categoryStats = useMemo(() => {
    const map = new Map<string, { count: number; net: number }>();
    for (const tx of transactions) {
      if (tx.excluded) continue;
      const cur = map.get(tx.categoryId) ?? { count: 0, net: 0 };
      cur.count += 1;
      cur.net += tx.type === 'refund' ? -tx.amount : tx.amount;
      map.set(tx.categoryId, cur);
    }
    return map;
  }, [transactions]);

  const openAddCategory = () => {
    setEditingCat(null);
    setCatName('');
    setCatColor(COLOR_PRESETS[categories.length % COLOR_PRESETS.length]);
    setCatModalOpen(true);
  };

  const openEditCategory = (cat: ExpenseCategory) => {
    setEditingCat(cat);
    setCatName(cat.name);
    setCatColor(cat.color);
    setCatModalOpen(true);
  };

  const handleSaveCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    upsertExpenseCategory({
      id: editingCat?.id,
      name: catName.trim(),
      color: catColor,
      icon: editingCat?.icon,
      isDefault: editingCat?.isDefault,
    });
    setCatModalOpen(false);
  };

  const handleConfirmDeleteCategory = () => {
    if (!deletingCat) return;
    deleteExpenseCategory(deletingCat.id, reassignTargetId);
    setDeletingCat(null);
  };

  const openAddRule = () => {
    setEditingRule(null);
    setRulePattern('');
    setRuleMatchType('contains');
    setRuleCategoryId(categories[0]?.id ?? UNCATEGORIZED_CATEGORY_ID);
    setRuleCleanName('');
    setRuleApplyExisting(true);
    setRuleModalOpen(true);
  };

  const openEditRule = (rule: MerchantCategoryRule) => {
    setEditingRule(rule);
    setRulePattern(rule.displayPattern);
    setRuleMatchType(rule.matchType);
    setRuleCategoryId(rule.categoryId);
    setRuleCleanName(rule.normalizedMerchant ?? '');
    setRuleApplyExisting(true);
    setRuleModalOpen(true);
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rulePattern.trim()) return;
    const { updatedTransactions } = upsertMerchantRule(
      {
        id: editingRule?.id,
        pattern: rulePattern.trim(),
        displayPattern: rulePattern.trim(),
        matchType: ruleMatchType,
        categoryId: ruleCategoryId,
        normalizedMerchant: ruleCleanName.trim() || undefined,
        createdAt: editingRule?.createdAt,
      },
      ruleApplyExisting,
    );
    if (updatedTransactions > 0) {
      setReapplyNotice(`Rule saved and applied to ${updatedTransactions} existing transactions.`);
    }
    setRuleModalOpen(false);
  };

  const handleReapplyAll = (onlyUncategorized: boolean) => {
    const updated = reapplyAllMerchantRules(onlyUncategorized);
    setReapplyNotice(
      updated > 0
        ? `Updated ${updated} transaction${updated === 1 ? '' : 's'} using your learned merchant rules.`
        : 'All matching transactions already have up-to-date rule categories.',
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Section Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink-primary">Categories &amp; Merchant Rules</h2>
          <p className="text-xs text-ink-secondary">
            Customize flat spending categories and manage auto-learned rules (used first during
            imports and as few-shot hints for Local AI).
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-border-subtle bg-surface p-1 text-xs">
          <button
            type="button"
            onClick={() => setSection('categories')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              section === 'categories'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <Tag className="h-3.5 w-3.5" /> Categories ({categories.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('rules')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              section === 'rules'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <BookmarkCheck className="h-3.5 w-3.5" /> Learned Rules ({merchantRules.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('sources')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              section === 'sources'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'text-ink-secondary hover:text-ink-primary'
            }`}
          >
            <CreditCard className="h-3.5 w-3.5" /> Cards &amp; Sources ({sourceCount})
          </button>
        </div>
      </div>

      {reapplyNotice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {reapplyNotice}
        </div>
      )}

      {/* CATEGORIES SECTION */}
      {section === 'categories' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={openAddCategory}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Plus className="h-3.5 w-3.5" /> Add Category
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {categories.map((cat) => {
              const stat = categoryStats.get(cat.id) ?? { count: 0, net: 0 };
              const isUncat = cat.id === UNCATEGORIZED_CATEGORY_ID;
              return (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface p-4"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className="h-4 w-4 shrink-0 rounded-full ring-2 ring-white/10"
                      style={{ backgroundColor: cat.color }}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink-primary">{cat.name}</p>
                      <p className="text-xs tabular-nums text-ink-muted">
                        {stat.count} tx · {formatCAD(stat.net)}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditCategory(cat)}
                      title="Edit category"
                      className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    {!isUncat && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeletingCat(cat);
                          setReassignTargetId(UNCATEGORIZED_CATEGORY_ID);
                        }}
                        title="Delete category"
                        className="rounded-lg p-1.5 text-ink-muted hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* LEARNED MERCHANT RULES SECTION */}
      {section === 'rules' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleReapplyAll(true)}
                disabled={merchantRules.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink-primary disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Apply to Uncategorized
              </button>
              <button
                type="button"
                onClick={() => handleReapplyAll(false)}
                disabled={merchantRules.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink-primary disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Re-apply to All Matching
              </button>
            </div>

            <button
              type="button"
              onClick={openAddRule}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Plus className="h-3.5 w-3.5" /> Add Merchant Rule
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-surface">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border-subtle bg-surface-subtle/60 text-[11px] uppercase tracking-wider text-ink-muted">
                <tr>
                  <th className="px-4 py-3">Merchant Pattern</th>
                  <th className="px-4 py-3">Match</th>
                  <th className="px-4 py-3">Assigned Category</th>
                  <th className="px-4 py-3">Clean Display Name</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {merchantRules.map((r) => {
                  const cat = categoryMap.get(r.categoryId);
                  return (
                    <tr key={r.id} className="hover:bg-surface-subtle/40">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-ink-primary">{r.displayPattern}</p>
                        <p className="font-mono text-[10px] text-ink-muted">key: {r.pattern}</p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={r.matchType === 'exact' ? 'violet' : 'sky'}>
                          {r.matchType}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex items-center gap-1.5 font-medium text-ink-primary">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: cat?.color ?? '#64748b' }}
                          />
                          {cat?.name ?? 'Uncategorized'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-ink-secondary">
                        {r.normalizedMerchant ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditRule(r)}
                            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteMerchantRule(r.id)}
                            className="rounded-lg p-1.5 text-ink-muted hover:bg-rose-500/15 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {merchantRules.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-xs text-ink-muted">
                      No learned rules yet. Recategorize any transaction during import or in the
                      ledger, or add a rule manually above.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CARDS & SOURCES SECTION */}
      {section === 'sources' && (
        <div className="rounded-2xl border border-border-subtle bg-surface p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-ink-primary">Card &amp; Source Labels</h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Rename any card or bank source label across all matching transactions and import
              batches. Renaming to an existing label merges both sources cleanly.
            </p>
          </div>
          <ManageSourcesList />
        </div>
      )}

      {/* Add/Edit Category Modal */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title={editingCat ? 'Edit Category' : 'Add Expense Category'}
        maxWidthClass="max-w-sm"
      >
        <form onSubmit={handleSaveCategory} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-ink-secondary">Category Name</label>
            <input
              type="text"
              required
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="e.g. Pets, Childcare, Hobbies"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-sm text-ink-primary"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary">Color</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {COLOR_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setCatColor(hex)}
                  className={`h-7 w-7 rounded-full transition ${
                    catColor === hex ? 'ring-2 ring-white ring-offset-2 ring-offset-surface' : ''
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCatModalOpen(false)}
              className="rounded-xl border border-border-subtle px-4 py-2 text-xs text-ink-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Save Category
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Category Reassignment Modal */}
      <Modal
        open={Boolean(deletingCat)}
        onClose={() => setDeletingCat(null)}
        title={`Delete "${deletingCat?.name ?? ''}"?`}
        subtitle="Existing transactions and rules in this category will be safely reassigned."
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-ink-secondary">Reassign items to:</label>
            <select
              value={reassignTargetId}
              onChange={(e) => setReassignTargetId(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
            >
              {categories
                .filter((c) => c.id !== deletingCat?.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeletingCat(null)}
              className="rounded-xl border border-border-subtle px-4 py-2 text-ink-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDeleteCategory}
              className="rounded-xl bg-rose-500 px-4 py-2 font-semibold text-white hover:bg-rose-400"
            >
              Delete &amp; Reassign
            </button>
          </div>
        </div>
      </Modal>

      {/* Add/Edit Rule Modal */}
      <Modal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        title={editingRule ? 'Edit Merchant Rule' : 'Add Merchant Rule'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveRule} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-ink-secondary">
              Merchant Text to Match
            </label>
            <input
              type="text"
              required
              value={rulePattern}
              onChange={(e) => setRulePattern(e.target.value)}
              placeholder="e.g. Loblaws, Rogers Wireless, Tim Hortons"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-sm text-ink-primary"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-ink-secondary">Match Mode</label>
              <select
                value={ruleMatchType}
                onChange={(e) => setRuleMatchType(e.target.value as 'contains' | 'exact')}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
              >
                <option value="contains">Contains (Recommended)</option>
                <option value="exact">Exact Normalized Match</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary">Category</label>
              <select
                value={ruleCategoryId}
                onChange={(e) => setRuleCategoryId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-secondary">
              Clean Merchant Name (Optional)
            </label>
            <input
              type="text"
              value={ruleCleanName}
              onChange={(e) => setRuleCleanName(e.target.value)}
              placeholder="e.g. Rogers Wireless"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-ink-primary"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={ruleApplyExisting}
              onChange={(e) => setRuleApplyExisting(e.target.checked)}
              className="accent-emerald-500"
            />
            Also apply immediately to existing matching transactions
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRuleModalOpen(false)}
              className="rounded-xl border border-border-subtle px-4 py-2 text-xs text-ink-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Save Rule
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
