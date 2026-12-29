import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import { AccountTypeBadge, Badge } from '../../../components/ui/Badge';
import { Modal } from '../../../components/ui/Modal';
import { useVaultStore } from '../../../core/store/useVaultStore';
import {
  INVESTMENT_SUBTYPES,
  type InvestmentSubType,
} from '../../../core/types/vault';
import {
  analyzeContributionCsv,
  buildLedgerContributionPreview,
  buildWideContributionPreview,
  type AnalyzedContributionTable,
  type ContributionCsvFormat,
  type LedgerColumnConfig,
  type WideContributionColumnMapping,
} from '../../../core/utils/contributionCsvImport';
import { formatCAD } from '../../../core/utils/format';

interface ContributionCsvImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported?: (summary: { added: number; skipped: number }) => void;
}

const SAMPLE_LEDGER_CSV = `Date, Account Type, Type, Amount, Tax Year, Note
2025-02-20, RRSP, contribution, 4500, 2024, First 60 days RRSP top-up
2025-03-15, TFSA, contribution, 7000, 2025, Annual TFSA limit
2025-06-01, FHSA, contribution, 8000, 2025, 2025 FHSA deposit
2025-09-10, Margin, withdrawal, 2000, 2025, Cash rebalance`;

const SAMPLE_WIDE_CSV = `Date, TFSA, FHSA, RRSP, Margin
2025-01-15, 3500, 4000, 2500, 1000
2025-06-15, 3500, 4000, 3000, -1500
2025-11-01, , , 2500, 2000`;

export const ContributionCsvImportModal: React.FC<ContributionCsvImportModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const bulkImportInvestmentTransactions = useVaultStore(
    (s) => s.bulkImportInvestmentTransactions,
  );

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<'input' | 'map'>('input');
  const [rawCsv, setRawCsv] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);

  const [analyzed, setAnalyzed] = useState<AnalyzedContributionTable | null>(null);
  const [format, setFormat] = useState<ContributionCsvFormat>('ledger');
  const [ledgerConfig, setLedgerConfig] = useState<LedgerColumnConfig>({
    dateColumnIndex: 0,
    accountTypeColumnIndex: 1,
    amountColumnIndex: 2,
    flowTypeColumnIndex: null,
    taxYearColumnIndex: null,
    noteColumnIndex: null,
  });
  const [wideDateCol, setWideDateCol] = useState(0);
  const [wideMappings, setWideMappings] = useState<WideContributionColumnMapping[]>([]);
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const resetAndClose = () => {
    setStep('input');
    setRawCsv('');
    setParseError(null);
    setAnalyzed(null);
    onClose();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawCsv(text);
      setParseError(null);
    } catch {
      setParseError('Could not read the selected file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleAnalyze = () => {
    setParseError(null);
    try {
      const res = analyzeContributionCsv(rawCsv);
      setAnalyzed(res);
      setFormat(res.detectedFormat);
      setLedgerConfig(res.defaultLedgerConfig);
      setWideDateCol(res.defaultWideDateColumnIndex);
      setWideMappings(res.defaultWideMappings);
      setStep('map');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to parse CSV.');
    }
  };

  const preview = useMemo(() => {
    if (!analyzed) return null;
    return format === 'ledger'
      ? buildLedgerContributionPreview(analyzed, ledgerConfig)
      : buildWideContributionPreview(analyzed, wideDateCol, wideMappings);
  }, [analyzed, format, ledgerConfig, wideDateCol, wideMappings]);

  const stats = useMemo(() => {
    if (!preview) return null;
    let totalContrib = 0;
    let totalWithdraw = 0;
    let contribCount = 0;
    let withdrawCount = 0;

    for (const tx of preview.transactions) {
      if (tx.type === 'contribution') {
        totalContrib += tx.amount;
        contribCount += 1;
      } else {
        totalWithdraw += tx.amount;
        withdrawCount += 1;
      }
    }

    const dates = preview.transactions.map((t) => t.date).sort();
    return {
      totalCount: preview.transactions.length,
      contribCount,
      withdrawCount,
      totalContrib,
      totalWithdraw,
      firstDate: dates[0],
      lastDate: dates[dates.length - 1],
    };
  }, [preview]);

  const handleCommit = () => {
    if (!preview || preview.transactions.length === 0) {
      setParseError('No valid transactions to import. Check your column mapping.');
      return;
    }

    const result = bulkImportInvestmentTransactions({
      transactions: preview.transactions.map((t) => ({
        accountType: t.accountType,
        date: t.date,
        taxYear: t.taxYear,
        type: t.type,
        amount: t.amount,
        note: t.note,
      })),
      skipDuplicates,
    });

    onImported?.(result);
    resetAndClose();
  };

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title="Import Contributions & Withdrawals (CSV)"
      subtitle="Supports row-per-transaction ledgers or wide matrix tables (Date, TFSA, FHSA, RRSP, Margin)."
      maxWidthClass="max-w-4xl"
    >
      {step === 'input' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-subtle/40 p-3.5 text-xs text-ink-secondary">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>
                Upload a <code>.csv</code> file or paste rows from Google Sheets / Excel. Negative
                amounts are automatically imported as withdrawals.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRawCsv(SAMPLE_LEDGER_CSV)}
                className="rounded-lg border border-border-strong px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
              >
                Ledger Example
              </button>
              <button
                type="button"
                onClick={() => setRawCsv(SAMPLE_WIDE_CSV)}
                className="rounded-lg border border-border-strong px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
              >
                Wide Example
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.tsv,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Upload className="h-3.5 w-3.5" /> Upload CSV
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
              CSV / Spreadsheet Data
            </label>
            <textarea
              rows={9}
              value={rawCsv}
              onChange={(e) => setRawCsv(e.target.value)}
              placeholder={`Ledger format:\nDate, Account Type, Type, Amount, Tax Year, Note\n2025-03-01, TFSA, contribution, 7000, 2025, Annual max\n\nOr Wide format (positive = contribution, negative = withdrawal):\nDate, TFSA, FHSA, RRSP, Margin\n2025-03-01, 7000, 8000, 5000, -1000`}
              className="w-full rounded-xl border border-border-subtle bg-surface-canvas p-3 font-mono text-xs text-ink-primary placeholder:text-ink-muted/60 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          {parseError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              {parseError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={resetAndClose}
              className="rounded-xl border border-border-subtle px-4 py-2 text-sm text-ink-secondary hover:bg-surface-subtle"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!rawCsv.trim()}
              onClick={handleAnalyze}
              className="rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              Preview &amp; Map Columns
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Format Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
            <div className="text-xs">
              <span className="font-semibold text-ink-primary">Detected CSV Layout:</span>{' '}
              <span className="text-ink-secondary">
                {format === 'ledger'
                  ? 'Ledger (one transaction per row)'
                  : 'Wide Matrix (Date + one column per account type)'}
              </span>
            </div>
            <div className="flex rounded-lg bg-surface p-0.5 text-xs font-medium border border-border-subtle">
              <button
                type="button"
                onClick={() => setFormat('ledger')}
                className={`rounded-md px-3 py-1 transition ${
                  format === 'ledger'
                    ? 'bg-emerald-500 text-slate-950 font-semibold'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Ledger Rows
              </button>
              <button
                type="button"
                onClick={() => setFormat('wide')}
                className={`rounded-md px-3 py-1 transition ${
                  format === 'wide'
                    ? 'bg-emerald-500 text-slate-950 font-semibold'
                    : 'text-ink-secondary hover:text-ink-primary'
                }`}
              >
                Wide Matrix
              </button>
            </div>
          </div>

          {/* Summary Stats */}
          {stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
                <p className="text-[11px] text-ink-muted">Transactions Ready</p>
                <p className="mt-0.5 text-lg font-bold tabular-nums text-ink-primary">
                  {stats.totalCount}
                </p>
              </div>
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
                <p className="text-[11px] text-ink-muted">
                  Contributions ({stats.contribCount})
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-emerald-400">
                  +{formatCAD(stats.totalContrib, { whole: true })}
                </p>
              </div>
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
                <p className="text-[11px] text-ink-muted">
                  Withdrawals ({stats.withdrawCount})
                </p>
                <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-amber-300">
                  {stats.totalWithdraw > 0
                    ? `-${formatCAD(stats.totalWithdraw, { whole: true })}`
                    : '$0'}
                </p>
              </div>
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
                <p className="text-[11px] text-ink-muted">Date Range</p>
                <p className="mt-1 font-mono text-xs font-medium text-ink-primary">
                  {stats.firstDate ? `${stats.firstDate} → ${stats.lastDate}` : '—'}
                </p>
              </div>
            </div>
          )}

          {/* Column Mapping Controls */}
          {analyzed && format === 'ledger' && (
            <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Map Ledger Columns
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Date Column *
                  </label>
                  <select
                    value={ledgerConfig.dateColumnIndex}
                    onChange={(e) =>
                      setLedgerConfig((prev) => ({
                        ...prev,
                        dateColumnIndex: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary"
                  >
                    {analyzed.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Account Type Column * (TFSA/FHSA/RRSP/Margin)
                  </label>
                  <select
                    value={ledgerConfig.accountTypeColumnIndex}
                    onChange={(e) =>
                      setLedgerConfig((prev) => ({
                        ...prev,
                        accountTypeColumnIndex: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary"
                  >
                    {analyzed.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Amount Column *
                  </label>
                  <select
                    value={ledgerConfig.amountColumnIndex}
                    onChange={(e) =>
                      setLedgerConfig((prev) => ({
                        ...prev,
                        amountColumnIndex: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary"
                  >
                    {analyzed.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Contribution / Withdrawal Column
                  </label>
                  <select
                    value={ledgerConfig.flowTypeColumnIndex ?? ''}
                    onChange={(e) =>
                      setLedgerConfig((prev) => ({
                        ...prev,
                        flowTypeColumnIndex: e.target.value === '' ? null : Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary"
                  >
                    <option value="">None (use +/- sign of Amount)</option>
                    {analyzed.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Tax Year Column (Optional)
                  </label>
                  <select
                    value={ledgerConfig.taxYearColumnIndex ?? ''}
                    onChange={(e) =>
                      setLedgerConfig((prev) => ({
                        ...prev,
                        taxYearColumnIndex: e.target.value === '' ? null : Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary"
                  >
                    <option value="">Default to Date&apos;s year</option>
                    {analyzed.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                    Note Column (Optional)
                  </label>
                  <select
                    value={ledgerConfig.noteColumnIndex ?? ''}
                    onChange={(e) =>
                      setLedgerConfig((prev) => ({
                        ...prev,
                        noteColumnIndex: e.target.value === '' ? null : Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary"
                  >
                    <option value="">None</option>
                    {analyzed.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          {analyzed && format === 'wide' && (
            <div className="rounded-xl border border-border-subtle bg-surface p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Map Wide Columns to Account Types (Positive = Contribution, Negative = Withdrawal)
                </h3>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-ink-muted">Date column:</span>
                  <select
                    value={wideDateCol}
                    onChange={(e) => setWideDateCol(Number(e.target.value))}
                    className="rounded-lg border border-border-subtle bg-surface-subtle px-2 py-1 text-xs text-ink-primary"
                  >
                    {analyzed.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {analyzed.headers.map((header, idx) => {
                  if (idx === wideDateCol) return null;
                  const current =
                    wideMappings.find((m) => m.columnIndex === idx)?.targetType ?? 'skip';
                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-subtle/40 px-3 py-2 text-xs"
                    >
                      <span className="truncate font-medium text-ink-primary">{header}</span>
                      <select
                        value={current}
                        onChange={(e) => {
                          const targetType = e.target.value as InvestmentSubType | 'skip';
                          setWideMappings((prev) => {
                            const exists = prev.some((m) => m.columnIndex === idx);
                            if (exists) {
                              return prev.map((m) =>
                                m.columnIndex === idx ? { ...m, targetType } : m,
                              );
                            }
                            return [...prev, { columnIndex: idx, header, targetType }];
                          });
                        }}
                        className="rounded-md border border-border-subtle bg-surface px-2 py-1 text-xs text-ink-primary"
                      >
                        <option value="skip">Skip</option>
                        {INVESTMENT_SUBTYPES.map((st) => (
                          <option key={st.value} value={st.value}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Warnings */}
          {preview && preview.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                {preview.warnings.length} parsing warning(s)
              </div>
              <ul className="mt-1.5 max-h-24 list-disc space-y-0.5 overflow-y-auto pl-5">
                {preview.warnings.slice(0, 8).map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Duplicate handling */}
          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={skipDuplicates}
              onChange={(e) => setSkipDuplicates(e.target.checked)}
              className="h-4 w-4 rounded accent-emerald-500"
            />
            <span>
              Skip exact duplicates already in your vault (same Date, Tax Year, Account Type, Flow,
              and Amount)
            </span>
          </label>

          {/* Preview Table */}
          {preview && preview.transactions.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Preview (First {Math.min(8, preview.transactions.length)} of{' '}
                {preview.transactions.length} Transactions)
              </h3>
              <div className="overflow-x-auto rounded-xl border border-border-subtle">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border-subtle bg-surface-subtle/60 text-ink-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">Date</th>
                      <th className="px-3 py-2 font-medium">Tax Year</th>
                      <th className="px-3 py-2 font-medium">Account Type</th>
                      <th className="px-3 py-2 font-medium">Flow</th>
                      <th className="px-3 py-2 text-right font-medium">Amount</th>
                      <th className="px-3 py-2 font-medium">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle">
                    {preview.transactions.slice(0, 8).map((tx, idx) => (
                      <tr key={`${tx.rowNumber}-${tx.accountType}-${idx}`} className="bg-surface">
                        <td className="px-3 py-2 font-mono text-ink-primary whitespace-nowrap">
                          {tx.date}
                        </td>
                        <td className="px-3 py-2 font-mono text-ink-secondary">{tx.taxYear}</td>
                        <td className="px-3 py-2">
                          <AccountTypeBadge category="investment" subType={tx.accountType} />
                        </td>
                        <td className="px-3 py-2">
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
                          className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                            tx.type === 'contribution' ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {tx.type === 'contribution' ? '+' : '-'}
                          {formatCAD(tx.amount)}
                        </td>
                        <td className="max-w-[180px] truncate px-3 py-2 text-ink-secondary">
                          {tx.note ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {parseError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
              {parseError}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => setStep('input')}
              className="rounded-xl border border-border-subtle px-4 py-2 text-sm text-ink-secondary hover:bg-surface-subtle"
            >
              Back
            </button>
            <button
              type="button"
              disabled={!preview || preview.transactions.length === 0}
              onClick={handleCommit}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              <CheckCircle2 className="h-4 w-4" />
              Import {preview?.transactions.length ?? 0} Transaction(s)
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};
