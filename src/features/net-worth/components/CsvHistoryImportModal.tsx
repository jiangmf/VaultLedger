import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import {
  useVaultStore,
  type ImportConflictStrategy,
} from '../../../core/store/useVaultStore';
import {
  SUBTYPE_LABELS,
  getSubTypesForCategory,
  type AccountCategory,
  type AccountSubType,
} from '../../../core/types/vault';
import {
  buildDefaultColumnMappings,
  buildImportPayload,
  parseWideBalanceCsv,
  type CsvColumnMapping,
  type ParsedWideCsv,
} from '../../../core/utils/csvImport';
import { formatCAD } from '../../../core/utils/format';

interface CsvHistoryImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported?: (summary: { added: number; updated: number; skipped: number }) => void;
}

const SAMPLE_CSV = `Date, TD Checking, EQ Savings, Wealthsimple TFSA, Questrade FHSA, Legacy RRSP
2025-10-31, 4200, 12500, 38400, 14000, 29500
2025-11-30, 4650, 13000, 39950, 15200, 30400
2025-12-31, 5100, 13800, 41200, 16000, 31900`;

export const CsvHistoryImportModal: React.FC<CsvHistoryImportModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const vaultDoc = useVaultStore((s) => s.document);
  const bulkImportSnapshots = useVaultStore((s) => s.bulkImportSnapshots);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<'input' | 'map'>('input');
  const [rawCsv, setRawCsv] = useState('');
  const [treatBlankAsZero, setTreatBlankAsZero] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedWideCsv | null>(null);
  const [mappings, setMappings] = useState<CsvColumnMapping[]>([]);
  const [conflictStrategy, setConflictStrategy] = useState<ImportConflictStrategy>('merge');

  const existingAccounts = vaultDoc?.modules.netWorth.accounts ?? [];
  const existingDates = useMemo(
    () => new Set((vaultDoc?.modules.netWorth.snapshots ?? []).map((s) => s.date)),
    [vaultDoc],
  );

  const resetAndClose = () => {
    setStep('input');
    setRawCsv('');
    setParseError(null);
    setParsed(null);
    setMappings([]);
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

  const handleParse = () => {
    setParseError(null);
    try {
      const result = parseWideBalanceCsv(rawCsv, { treatBlankAsZero });
      if (result.rows.length === 0) {
        setParseError('No valid dated rows with balances were found in the CSV.');
        return;
      }
      setParsed(result);
      setMappings(buildDefaultColumnMappings(result, existingAccounts));
      setStep('map');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to parse CSV.');
    }
  };

  const updateMapping = (colIndex: number, patch: Partial<CsvColumnMapping>) => {
    setMappings((prev) =>
      prev.map((m) => {
        if (m.columnIndex !== colIndex) return m;
        const next = { ...m, ...patch };
        if (patch.newAccountCategory && patch.newAccountCategory !== m.newAccountCategory) {
          next.newAccountSubType = getSubTypesForCategory(patch.newAccountCategory)[0].value;
        }
        return next;
      }),
    );
  };

  const previewStats = useMemo(() => {
    if (!parsed) return null;
    const activeMappings = mappings.filter((m) => m.action !== 'skip');
    const newAccountCount = mappings.filter((m) => m.action === 'create-new').length;
    const uniqueDates = Array.from(new Set(parsed.rows.map((r) => r.date))).sort();
    const overlappingDates = uniqueDates.filter((d) => existingDates.has(d)).length;
    return {
      mappedColumns: activeMappings.length,
      newAccountCount,
      dateCount: uniqueDates.length,
      firstDate: uniqueDates[0],
      lastDate: uniqueDates[uniqueDates.length - 1],
      overlappingDates,
    };
  }, [parsed, mappings, existingDates]);

  const handleCommitImport = () => {
    if (!parsed) return;
    const { newAccounts, importedSnapshots } = buildImportPayload(parsed, mappings);
    if (importedSnapshots.length === 0) {
      setParseError('Map at least one account column with valid balances before importing.');
      return;
    }
    const result = bulkImportSnapshots({
      newAccounts,
      importedSnapshots,
      conflictStrategy,
    });
    onImported?.(result);
    resetAndClose();
  };

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title="Import Account Balance History (CSV)"
      subtitle="Import wide-format history: Date, Account 1, Account 2, Account 3..."
      maxWidthClass="max-w-4xl"
    >
      {step === 'input' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-surface-subtle/40 p-3.5 text-xs text-ink-secondary">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>
                Upload a <code>.csv</code> file or paste rows directly from Google Sheets / Excel.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRawCsv(SAMPLE_CSV)}
                className="rounded-lg border border-border-strong px-2.5 py-1 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
              >
                Load Example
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
              placeholder={`Date, Account 1, Account 2, Account 3\n2018-07-26, 100, 200, 300\n2018-08-26, 150, 225, 310`}
              className="w-full rounded-xl border border-border-subtle bg-surface-canvas p-3 font-mono text-xs text-ink-primary placeholder:text-ink-muted/60 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={treatBlankAsZero}
              onChange={(e) => setTreatBlankAsZero(e.target.checked)}
              className="h-4 w-4 rounded accent-emerald-500"
            />
            <span>
              Treat blank cells as <strong>$0</strong> (leave unchecked to omit blank accounts from
              that date — recommended for accounts opened later or closed earlier)
            </span>
          </label>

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
              onClick={handleParse}
              className="rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              Preview &amp; Map Columns
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {previewStats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
                <p className="text-[11px] text-ink-muted">Snapshots Found</p>
                <p className="mt-0.5 text-lg font-bold tabular-nums text-ink-primary">
                  {previewStats.dateCount}
                </p>
              </div>
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
                <p className="text-[11px] text-ink-muted">Date Range</p>
                <p className="mt-1 font-mono text-xs font-medium text-ink-primary">
                  {previewStats.firstDate} → {previewStats.lastDate}
                </p>
              </div>
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
                <p className="text-[11px] text-ink-muted">Mapped Columns</p>
                <p className="mt-0.5 text-lg font-bold tabular-nums text-emerald-400">
                  {previewStats.mappedColumns}
                </p>
              </div>
              <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3">
                <p className="text-[11px] text-ink-muted">New Accounts</p>
                <p className="mt-0.5 text-lg font-bold tabular-nums text-sky-400">
                  {previewStats.newAccountCount}
                </p>
              </div>
            </div>
          )}

          {parsed && parsed.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                {parsed.warnings.length} parsing warning(s)
              </div>
              <ul className="mt-1.5 max-h-24 list-disc space-y-0.5 overflow-y-auto pl-5">
                {parsed.warnings.slice(0, 8).map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Column Mapping Table */}
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Map CSV Columns to Accounts
            </h3>
            <div className="overflow-x-auto rounded-xl border border-border-subtle">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border-subtle bg-surface-subtle/60 text-ink-muted">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">CSV Column</th>
                    <th className="px-3 py-2.5 font-medium">Action</th>
                    <th className="px-3 py-2.5 font-medium">Account Configuration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {mappings.map((m) => {
                    const colMeta = parsed?.accountColumns.find(
                      (c) => c.columnIndex === m.columnIndex,
                    );
                    const subTypes = getSubTypesForCategory(m.newAccountCategory);
                    return (
                      <tr key={m.columnIndex} className="bg-surface">
                        <td className="px-3 py-2.5 align-top">
                          <p className="font-semibold text-ink-primary">{m.header}</p>
                          <p className="text-[11px] text-ink-muted">
                            {colMeta?.nonEmptyCount ?? 0} values
                            {colMeta?.sampleValue ? ` · e.g. ${colMeta.sampleValue}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          <select
                            value={m.action}
                            onChange={(e) => {
                              const action = e.target.value as CsvColumnMapping['action'];
                              updateMapping(m.columnIndex, {
                                action,
                                existingAccountId:
                                  action === 'map-existing'
                                    ? m.existingAccountId ?? existingAccounts[0]?.id
                                    : m.existingAccountId,
                              });
                            }}
                            className="rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary focus:border-emerald-500 focus:outline-none"
                          >
                            <option value="create-new">Create New Account</option>
                            {existingAccounts.length > 0 && (
                              <option value="map-existing">Map to Existing</option>
                            )}
                            <option value="skip">Skip Column</option>
                          </select>
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          {m.action === 'skip' && (
                            <span className="text-ink-muted">Column will be ignored</span>
                          )}

                          {m.action === 'map-existing' && (
                            <select
                              value={m.existingAccountId ?? ''}
                              onChange={(e) =>
                                updateMapping(m.columnIndex, {
                                  existingAccountId: e.target.value,
                                })
                              }
                              className="w-full max-w-xs rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-primary focus:border-emerald-500 focus:outline-none"
                            >
                              {existingAccounts.map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.name} ({SUBTYPE_LABELS[acc.subType]}
                                  {!acc.isActive ? ' · Inactive' : ''})
                                </option>
                              ))}
                            </select>
                          )}

                          {m.action === 'create-new' && (
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={m.newAccountName}
                                onChange={(e) =>
                                  updateMapping(m.columnIndex, {
                                    newAccountName: e.target.value,
                                  })
                                }
                                placeholder="Account name"
                                className="w-36 rounded-lg border border-border-subtle bg-surface-subtle px-2 py-1 text-xs text-ink-primary"
                              />
                              <select
                                value={m.newAccountCategory}
                                onChange={(e) =>
                                  updateMapping(m.columnIndex, {
                                    newAccountCategory: e.target.value as AccountCategory,
                                  })
                                }
                                className="rounded-lg border border-border-subtle bg-surface-subtle px-2 py-1 text-xs text-ink-primary"
                              >
                                <option value="banking">Banking</option>
                                <option value="investment">Investment</option>
                                <option value="other_asset">Other Assets</option>
                                <option value="liability">Liability</option>
                              </select>
                              <select
                                value={m.newAccountSubType}
                                onChange={(e) =>
                                  updateMapping(m.columnIndex, {
                                    newAccountSubType: e.target.value as AccountSubType,
                                  })
                                }
                                className="rounded-lg border border-border-subtle bg-surface-subtle px-2 py-1 text-xs text-ink-primary"
                              >
                                {subTypes.map((st) => (
                                  <option key={st.value} value={st.value}>
                                    {st.label}
                                  </option>
                                ))}
                              </select>
                              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-secondary">
                                <input
                                  type="checkbox"
                                  checked={!m.newAccountIsActive}
                                  onChange={(e) =>
                                    updateMapping(m.columnIndex, {
                                      newAccountIsActive: !e.target.checked,
                                    })
                                  }
                                  className="rounded accent-emerald-500"
                                />
                                Historical / Inactive
                              </label>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Conflict Strategy */}
          {previewStats && previewStats.overlappingDates > 0 && (
            <div className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-3.5 text-xs">
              <p className="font-semibold text-ink-primary">
                {previewStats.overlappingDates} imported date(s) already exist in your vault:
              </p>
              <div className="mt-2 flex flex-wrap gap-3">
                {(
                  [
                    ['merge', 'Merge (update mapped accounts, keep others)'],
                    ['overwrite', 'Overwrite existing dates completely'],
                    ['skip', 'Skip existing dates'],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className="inline-flex cursor-pointer items-center gap-1.5 text-ink-secondary">
                    <input
                      type="radio"
                      name="conflictStrategy"
                      checked={conflictStrategy === value}
                      onChange={() => setConflictStrategy(value)}
                      className="accent-emerald-500"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Sample Rows Preview */}
          {parsed && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Preview (First {Math.min(5, parsed.rows.length)} Rows)
              </h3>
              <div className="overflow-x-auto rounded-xl border border-border-subtle">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border-subtle bg-surface-subtle/60 text-ink-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">Date</th>
                      {mappings
                        .filter((m) => m.action !== 'skip')
                        .map((m) => (
                          <th key={m.columnIndex} className="px-3 py-2 text-right font-medium">
                            {m.action === 'create-new' ? m.newAccountName : m.header}
                          </th>
                        ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle font-mono tabular-nums">
                    {parsed.rows.slice(0, 5).map((row) => (
                      <tr key={row.rowNumber} className="bg-surface">
                        <td className="px-3 py-2 text-ink-primary">{row.date}</td>
                        {mappings
                          .filter((m) => m.action !== 'skip')
                          .map((m) => {
                            const val = row.values[m.columnIndex];
                            return (
                              <td key={m.columnIndex} className="px-3 py-2 text-right text-ink-secondary">
                                {val === undefined ? '—' : formatCAD(val)}
                              </td>
                            );
                          })}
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
              onClick={handleCommitImport}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <CheckCircle2 className="h-4 w-4" />
              Import {previewStats?.dateCount ?? 0} Snapshot(s)
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};
