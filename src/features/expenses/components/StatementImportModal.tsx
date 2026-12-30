import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Cpu,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { Badge } from '../../../components/ui/Badge';
import { Modal } from '../../../components/ui/Modal';
import { getLocalAiStatus, type LocalAiStatus } from '../../../core/ai/localAiClient';
import { useVaultStore } from '../../../core/store/useVaultStore';
import {
  getExpenseModuleData,
  UNCATEGORIZED_CATEGORY_ID,
  type ExpenseClassificationSource,
} from '../../../core/types/vault';
import { formatCAD } from '../../../core/utils/format';
import { getAvailableSources } from '../calculations/analytics';
import type { CsvSignConvention, CsvStatementMapping } from '../ingestion/csvStatementParser';
import { normalizeMerchantName } from '../ingestion/merchantNormalization';
import { PdfPasswordRequiredError } from '../ingestion/pdfRenderer';
import type { CachedIconTemplate } from '../ingestion/pdfIconExtractor';
import {
  processCsvStatementText,
  processPdfStatementBytes,
  type SessionCachedClassification,
  type StagedExpenseRow,
  type StagedStatementFile,
} from '../ingestion/statementPipeline';

interface StatementImportModalProps {
  open: boolean;
  onClose: () => void;
  onOpenLocalAiSetup?: () => void;
}

interface QueuedFile {
  id: string;
  file: File;
  fileType: 'csv' | 'pdf';
  password?: string;
  needsPassword?: boolean;
  passwordError?: string;
  status: 'queued' | 'processing' | 'done' | 'error';
  progressMessage?: string;
  progressPercent?: number;
  error?: string;
}

type ReviewFilter = 'all' | 'selected' | 'duplicates' | 'non_spending' | 'uncategorized';

const SOURCE_BADGE_INFO: Record<
  ExpenseClassificationSource,
  { label: string; variant: 'emerald' | 'sky' | 'violet' | 'amber' | 'slate' | 'teal' }
> = {
  rule: { label: 'Rule', variant: 'emerald' },
  csv_category: { label: 'CSV', variant: 'sky' },
  pdf_icon: { label: 'PDF Icon', variant: 'violet' },
  ai_name: { label: 'Local AI', variant: 'teal' },
  keyword: { label: 'Keyword', variant: 'amber' },
  manual: { label: 'Edited', variant: 'slate' },
};

export const StatementImportModal: React.FC<StatementImportModalProps> = ({
  open,
  onClose,
  onOpenLocalAiSetup,
}) => {
  const vaultDoc = useVaultStore((s) => s.document);
  const commitStatementImportBatch = useVaultStore((s) => s.commitStatementImportBatch);

  const expenseData = useMemo(() => getExpenseModuleData(vaultDoc), [vaultDoc]);
  const activeCategories = useMemo(
    () => expenseData.categories.filter((c) => !c.isArchived),
    [expenseData.categories],
  );
  const existingSources = useMemo(
    () => getAvailableSources(expenseData.transactions),
    [expenseData.transactions],
  );

  const [step, setStep] = useState<'upload' | 'processing' | 'review'>('upload');
  const [aiStatus, setAiStatus] = useState<LocalAiStatus | null>(null);
  const [useLocalAi, setUseLocalAi] = useState(true);
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [stagedFiles, setStagedFiles] = useState<StagedStatementFile[]>([]);
  const [activeFileIdx, setActiveFileIdx] = useState(0);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');
  const [signalFilter, setSignalFilter] = useState<'all' | ExpenseClassificationSource>('all');
  const [showCsvMapper, setShowCsvMapper] = useState(false);
  const [reParsingCsv, setReParsingCsv] = useState(false);
  const [propagationNotice, setPropagationNotice] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('upload');
    setQueue([]);
    setStagedFiles([]);
    setActiveFileIdx(0);
    setReviewFilter('all');
    setSignalFilter('all');
    setShowCsvMapper(false);
    setGlobalError(null);

    void getLocalAiStatus().then((s) => {
      setAiStatus(s);
      setUseLocalAi(s.installed);
    });
  }, [open]);

  const addFilesToQueue = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    const additions: QueuedFile[] = [];

    for (const f of incoming) {
      const lower = f.name.toLowerCase();
      const isPdf = lower.endsWith('.pdf');
      const isCsv = lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt');
      if (!isPdf && !isCsv) continue;

      additions.push({
        id: `${f.name}-${f.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        file: f,
        fileType: isPdf ? 'pdf' : 'csv',
        status: 'queued',
      });
    }

    if (additions.length === 0) {
      setGlobalError('Please select CSV, TSV, or PDF statement files.');
      return;
    }

    setGlobalError(null);
    setQueue((prev) => [...prev, ...additions]);
  };

  const removeQueuedFile = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const updateQueuedPassword = (id: string, password: string) => {
    setQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, password, passwordError: undefined } : item)),
    );
  };

  const hasPdfQueued = queue.some((q) => q.fileType === 'pdf');
  const aiReady = Boolean(aiStatus?.installed);
  const canStartProcessing =
    queue.length > 0 && (!hasPdfQueued || (aiReady && useLocalAi));

  const runProcessingQueue = async () => {
    setGlobalError(null);
    setStep('processing');
    abortRef.current = new AbortController();
    const { signal } = abortRef.current;

    const results: StagedStatementFile[] = [];
    // Accumulate synthetic existing transactions across files in the same queue so cross-file duplicates are also caught
    const runningExisting = [...expenseData.transactions];
    // Reuse merchant classifications & learned icon glyph templates across statements in the same multi-PDF queue
    const sessionClassificationCache = new Map<string, SessionCachedClassification>();
    const sessionIconTemplateCache: CachedIconTemplate[] = [];
    let encounteredPasswordPrompt = false;

    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      if (signal.aborted) break;

      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? { ...q, status: 'processing', progressMessage: 'Starting...', progressPercent: 5, error: undefined }
            : q,
        ),
      );

      try {
        let staged: StagedStatementFile;
        const onProgress = (message: string, percent?: number) => {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? { ...q, progressMessage: message, progressPercent: percent ?? q.progressPercent }
                : q,
            ),
          );
        };

        if (item.fileType === 'csv') {
          const text = await item.file.text();
          staged = await processCsvStatementText(item.file.name, text, {
            categories: expenseData.categories,
            merchantRules: expenseData.merchantRules,
            existingTransactions: runningExisting,
            useLocalAi: aiReady && useLocalAi,
            onProgress,
            signal,
          });
        } else {
          const bytes = await item.file.arrayBuffer();
          staged = await processPdfStatementBytes(item.file.name, bytes, {
            categories: expenseData.categories,
            merchantRules: expenseData.merchantRules,
            existingTransactions: runningExisting,
            useLocalAi: aiReady && useLocalAi,
            pdfPassword: item.password,
            pdfConcurrency: aiStatus?.activeParallelSlots ?? 1,
            sessionClassificationCache,
            sessionIconTemplateCache,
            onProgress,
            signal,
          });
        }

        results.push(staged);
        for (const row of staged.rows) {
          if (row.included) {
            runningExisting.push({
              id: row.tempId,
              date: row.date,
              merchant: row.merchant,
              rawDescription: row.rawDescription,
              amount: row.amount,
              type: row.type,
              categoryId: row.categoryId,
              sourceLabel: staged.sourceLabel,
              classificationSource: row.classificationSource,
              createdAt: '',
            });
          }
        }

        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? { ...q, status: 'done', progressMessage: `${staged.rows.length} rows found`, progressPercent: 100 }
              : q,
          ),
        );
      } catch (err) {
        if (err instanceof PdfPasswordRequiredError) {
          encounteredPasswordPrompt = true;
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'queued',
                    needsPassword: true,
                    passwordError: err.message,
                    progressMessage: undefined,
                    progressPercent: undefined,
                  }
                : q,
            ),
          );
        } else {
          setQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'error',
                    error: err instanceof Error ? err.message : String(err),
                  }
                : q,
            ),
          );
        }
      }
    }

    abortRef.current = null;

    if (encounteredPasswordPrompt && results.length === 0) {
      setStep('upload');
      setGlobalError('Enter the PDF password below and click Parse Statements again.');
      return;
    }

    if (results.length === 0) {
      setStep('upload');
      setGlobalError('No statements could be parsed. Check the file errors above.');
      return;
    }

    setStagedFiles(results);
    setActiveFileIdx(0);
    setStep('review');
  };

  const handleCancelProcessing = () => {
    abortRef.current?.abort();
    setStep('upload');
  };

  const activeFile = stagedFiles[activeFileIdx] ?? null;

  const updateActiveFile = (updater: (file: StagedStatementFile) => StagedStatementFile) => {
    setStagedFiles((prev) =>
      prev.map((file, idx) => (idx === activeFileIdx ? updater(file) : file)),
    );
  };

  const updateStagedRow = (tempId: string, patch: Partial<StagedExpenseRow>) => {
    updateActiveFile((file) => ({
      ...file,
      rows: file.rows.map((r) => (r.tempId === tempId ? { ...r, ...patch } : r)),
    }));
  };

  /**
   * Propagates a category edit in Review to all other rows in the same statement
   * sharing the same normalized merchant so repeated merchants only need 1 fix.
   */
  const handleReviewCategoryChange = (row: StagedExpenseRow, nextCategoryId: string) => {
    const targetNorm = normalizeMerchantName(row.merchant || row.rawDescription);
    let propagatedCount = 0;

    updateActiveFile((file) => ({
      ...file,
      rows: file.rows.map((r) => {
        if (r.tempId === row.tempId) {
          return {
            ...r,
            categoryId: nextCategoryId,
            userEditedCategory: true,
            rememberRule: true,
          };
        }
        if (targetNorm && targetNorm.length >= 2) {
          const otherNorm = normalizeMerchantName(r.merchant || r.rawDescription);
          if (otherNorm === targetNorm && r.categoryId !== nextCategoryId) {
            propagatedCount += 1;
            return {
              ...r,
              categoryId: nextCategoryId,
              userEditedCategory: true,
            };
          }
        }
        return r;
      }),
    }));

    if (propagatedCount > 0) {
      setPropagationNotice(
        `Applied category to ${propagatedCount} other matching "${row.merchant}" ${
          propagatedCount === 1 ? 'row' : 'rows'
        } in this statement.`,
      );
    } else {
      setPropagationNotice(null);
    }
  };

  /**
   * Shifts all transaction dates in the active file to a target statement closing year
   * (preserving Dec/Jan year-boundary offsets when the file spans Dec -> Jan).
   */
  const handleOverrideStatementYear = (targetYear: number) => {
    if (!activeFile || !Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2100) {
      return;
    }
    const months = activeFile.rows.map((r) => Number(r.date.slice(5, 7)));
    const spansYearBoundary = months.includes(12) && months.includes(1);

    updateActiveFile((file) => ({
      ...file,
      statementPeriod: {
        ...file.statementPeriod,
        statementYear: targetYear,
      },
      rows: file.rows.map((r) => {
        const month = Number(r.date.slice(5, 7));
        const assignedYear = spansYearBoundary && month === 12 ? targetYear - 1 : targetYear;
        return {
          ...r,
          date: `${assignedYear}${r.date.slice(4)}`,
        };
      }),
    }));
    setPropagationNotice(`Updated all rows in ${activeFile.fileName} to statement year ${targetYear}.`);
  };

  const handleReapplyCsvMapping = async (nextMapping: CsvStatementMapping) => {
    if (!activeFile || !activeFile.rawCsvTable) return;
    setReParsingCsv(true);
    try {
      const rebuiltCsv = activeFile.rawCsvTable
        .map((row) =>
          row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(','),
        )
        .join('\n');
      const reparsed = await processCsvStatementText(activeFile.fileName, rebuiltCsv, {
        categories: expenseData.categories,
        merchantRules: expenseData.merchantRules,
        existingTransactions: expenseData.transactions,
        useLocalAi: aiReady && useLocalAi,
        defaultSourceLabel: activeFile.sourceLabel,
        csvMappingOverride: nextMapping,
      });
      updateActiveFile(() => reparsed);
    } finally {
      setReParsingCsv(false);
    }
  };

  const getRowEffectiveSignal = (r: StagedExpenseRow): ExpenseClassificationSource =>
    r.userEditedCategory ? 'manual' : r.classificationSource;

  const signalCounts = useMemo(() => {
    const counts: Record<ExpenseClassificationSource, number> = {
      ai_name: 0,
      pdf_icon: 0,
      rule: 0,
      csv_category: 0,
      keyword: 0,
      manual: 0,
    };
    if (!activeFile) return counts;
    for (const r of activeFile.rows) {
      const sig = r.userEditedCategory ? 'manual' : r.classificationSource;
      counts[sig] += 1;
    }
    return counts;
  }, [activeFile]);

  const filteredActiveRows = useMemo(() => {
    if (!activeFile) return [];
    return activeFile.rows.filter((r) => {
      if (reviewFilter === 'selected' && !r.included) return false;
      if (reviewFilter === 'duplicates' && !r.isDuplicate) return false;
      if (reviewFilter === 'non_spending' && r.rowKind !== 'non_spending') return false;
      if (reviewFilter === 'uncategorized' && r.categoryId !== UNCATEGORIZED_CATEGORY_ID) {
        return false;
      }
      if (signalFilter !== 'all' && getRowEffectiveSignal(r) !== signalFilter) {
        return false;
      }
      return true;
    });
  }, [activeFile, reviewFilter, signalFilter]);

  const totalSummary = useMemo(() => {
    let selectedCount = 0;
    let skippedCount = 0;
    let netAmount = 0;
    let rulesToLearn = 0;

    for (const file of stagedFiles) {
      for (const r of file.rows) {
        if (r.included) {
          selectedCount += 1;
          netAmount += r.type === 'refund' ? -r.amount : r.amount;
          if (r.rememberRule) rulesToLearn += 1;
        } else {
          skippedCount += 1;
        }
      }
    }

    return {
      selectedCount,
      skippedCount,
      netAmount: Math.round(netAmount * 100) / 100,
      rulesToLearn,
    };
  }, [stagedFiles]);

  const handleCommitAll = () => {
    for (const file of stagedFiles) {
      const selectedRows = file.rows.filter((r) => r.included);
      const skippedCount = file.rows.length - selectedRows.length;
      if (selectedRows.length === 0) continue;

      const newRulesMap = new Map<
        string,
        {
          pattern: string;
          displayPattern: string;
          matchType: 'contains';
          categoryId: string;
          normalizedMerchant: string;
        }
      >();

      for (const r of selectedRows) {
        if (r.rememberRule) {
          const pattern = normalizeMerchantName(r.merchant || r.rawDescription);
          if (pattern && pattern.length >= 2) {
            newRulesMap.set(pattern, {
              pattern,
              displayPattern: r.merchant,
              matchType: 'contains',
              categoryId: r.categoryId,
              normalizedMerchant: r.merchant,
            });
          }
        }
      }

      commitStatementImportBatch({
        batch: {
          fileName: file.fileName,
          fileType: file.fileType,
          sourceLabel: file.sourceLabel || 'Statement',
          parserMode: file.parserMode,
          importedCount: selectedRows.length,
          skippedCount,
        },
        transactions: selectedRows.map((r) => ({
          date: r.date,
          merchant: r.merchant,
          rawDescription: r.rawDescription,
          amount: r.amount,
          type: r.type,
          categoryId: r.categoryId,
          sourceLabel: file.sourceLabel || 'Statement',
          note: r.note,
          classificationSource: r.userEditedCategory ? 'manual' : r.classificationSource,
          confidence: r.confidence,
        })),
        newRules: Array.from(newRulesMap.values()),
      });
    }

    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={step === 'processing' ? undefined : onClose}
      hideCloseButton={step === 'processing'}
      title="Import Statements"
      subtitle="Upload CSV or PDF statements — parsed locally and reviewed before saving."
      maxWidthClass="max-w-6xl"
    >
      {/* Step indicator */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-3">
        <div className="flex items-center gap-2 text-xs font-medium">
          <span
            className={`rounded-full px-2.5 py-1 ${
              step === 'upload'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'bg-surface-subtle text-ink-muted'
            }`}
          >
            1. Upload Queue
          </span>
          <span className="text-ink-muted">→</span>
          <span
            className={`rounded-full px-2.5 py-1 ${
              step === 'processing'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'bg-surface-subtle text-ink-muted'
            }`}
          >
            2. Local Parse &amp; Classify
          </span>
          <span className="text-ink-muted">→</span>
          <span
            className={`rounded-full px-2.5 py-1 ${
              step === 'review'
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'bg-surface-subtle text-ink-muted'
            }`}
          >
            3. Review &amp; Commit
          </span>
        </div>

        <div className="flex items-center gap-2">
          {aiReady ? (
            <Badge variant="emerald">
              <Cpu className="h-3 w-3" /> Local AI Ready (
              {aiStatus?.manifest?.modelDisplayName.split(' ')[0] ??
                aiStatus?.preset?.displayName.split(' ')[0] ??
                'Local AI'}
              )
            </Badge>
          ) : (
            <div className="flex items-center gap-2">
              <Badge variant="amber">Local AI Not Set Up</Badge>
              {onOpenLocalAiSetup && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLocalAiSetup();
                  }}
                  className="text-xs font-semibold text-emerald-400 hover:underline"
                >
                  One-Click Setup →
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {globalError && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{globalError}</span>
        </div>
      )}

      {/* STEP 1: UPLOAD QUEUE */}
      {step === 'upload' && (
        <div className="space-y-4">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files.length > 0) {
                addFilesToQueue(e.dataTransfer.files);
              }
            }}
            onClick={() => fileInputRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-border-strong bg-surface-subtle/40 px-6 py-10 text-center transition hover:border-emerald-500/60 hover:bg-surface-subtle/70"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
              <Upload className="h-6 w-6" />
            </div>
            <p className="mt-3 text-sm font-semibold text-ink-primary">
              Drop one or more CSV / PDF statements here, or click to browse
            </p>
            <p className="mt-1 text-xs text-ink-secondary">
              Supports bank CSVs and PDF statements. Files are processed locally and never uploaded.
            </p>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".csv,.tsv,.pdf"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) addFilesToQueue(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {queue.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Queued Statements ({queue.length})
              </p>
              <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-surface-subtle/30">
                {queue.map((item) => (
                  <div key={item.id} className="space-y-2 px-4 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        {item.fileType === 'pdf' ? (
                          <FileText className="h-4 w-4 shrink-0 text-violet-400" />
                        ) : (
                          <FileSpreadsheet className="h-4 w-4 shrink-0 text-sky-400" />
                        )}
                        <span className="truncate text-sm font-medium text-ink-primary">
                          {item.file.name}
                        </span>
                        <Badge variant={item.fileType === 'pdf' ? 'violet' : 'sky'}>
                          {item.fileType.toUpperCase()}
                        </Badge>
                        {item.error && (
                          <span className="truncate text-xs text-rose-400">{item.error}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeQueuedFile(item.id)}
                        className="rounded-lg p-1 text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {item.needsPassword && (
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2">
                        <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                        <span className="text-xs text-amber-200">
                          {item.passwordError || 'Password required:'}
                        </span>
                        <input
                          type="password"
                          value={item.password ?? ''}
                          onChange={(e) => updateQueuedPassword(item.id, e.target.value)}
                          placeholder="Enter PDF password (in-memory only)"
                          className="ml-auto w-56 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-xs text-ink-primary focus:border-emerald-500 focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Local AI Toggle / PDF Requirement Warning */}
          {hasPdfQueued && !aiReady && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  PDF statements use local{' '}
                  <strong>{aiStatus?.preset.displayName ?? 'Local AI'}</strong> for icon reading and
                  classification. Set up <strong>Local AI Runtime</strong> first, or upload CSVs
                  now.
                </span>
              </div>
              {onOpenLocalAiSetup && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLocalAiSetup();
                  }}
                  className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  Open Local AI Setup
                </button>
              )}
            </div>
          )}

          {aiReady && (
            <label className="flex items-center gap-2.5 rounded-xl border border-border-subtle bg-surface-subtle/40 px-4 py-2.5 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={useLocalAi}
                onChange={(e) => setUseLocalAi(e.target.checked)}
                className="h-4 w-4 rounded accent-emerald-500"
              />
              <span>
                Use{' '}
                <strong>
                  Local AI ({aiStatus?.manifest?.modelDisplayName ?? aiStatus?.preset.displayName ?? 'Vision'})
                </strong>{' '}
                for PDF icons and unmatched merchants
              </span>
            </label>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle px-4 py-2 text-sm font-medium text-ink-secondary hover:bg-surface-subtle"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void runProcessingQueue()}
              disabled={!canStartProcessing}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:text-ink-muted disabled:ring-1 disabled:ring-border-subtle"
            >
              <Sparkles className="h-4 w-4" />
              Parse {queue.length > 0 ? `${queue.length} ` : ''}Statement
              {queue.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: PROCESSING */}
      {step === 'processing' && (
        <div className="space-y-4 py-4">
          <div className="space-y-3">
            {queue.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-border-subtle bg-surface-subtle/40 p-4"
              >
                <div className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2 font-medium text-ink-primary">
                    {item.status === 'processing' ? (
                      <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                    ) : item.status === 'done' ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : item.status === 'error' ? (
                      <AlertTriangle className="h-4 w-4 text-rose-400" />
                    ) : (
                      <FileText className="h-4 w-4 text-ink-muted" />
                    )}
                    <span>{item.file.name}</span>
                  </div>
                  <span className="text-xs text-ink-secondary">
                    {item.error || item.progressMessage || 'Waiting...'}
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-surface">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      item.status === 'error' ? 'bg-rose-500' : 'bg-emerald-500'
                    }`}
                    style={{ width: `${item.progressPercent ?? (item.status === 'done' ? 100 : 4)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleCancelProcessing}
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
            >
              Cancel Import
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: REVIEW & COMMIT */}
      {step === 'review' && activeFile && (
        <div className="space-y-4">
          {/* File Tabs if multi-file */}
          {stagedFiles.length > 1 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {stagedFiles.map((f, idx) => (
                <button
                  key={f.fileId}
                  type="button"
                  title={f.fileName}
                  onClick={() => {
                    setActiveFileIdx(idx);
                    setSignalFilter('all');
                    setShowCsvMapper(false);
                  }}
                  className={`flex min-w-0 items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    idx === activeFileIdx
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
                      : 'border-border-subtle bg-surface-subtle/50 text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {f.fileType === 'pdf' ? (
                      <FileText className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span className="truncate">{f.fileName}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-surface px-1.5 py-0.5 text-[10px] tabular-nums">
                    {f.rows.filter((r) => r.included).length}/{f.rows.length}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Source Label + CSV Column Override Bar */}
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle/40 p-3.5">
            <div className="min-w-[220px] flex-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Card / Source Label
              </label>
              <input
                type="text"
                list="vaultledger-existing-sources"
                value={activeFile.sourceLabel}
                onChange={(e) =>
                  updateActiveFile((f) => ({ ...f, sourceLabel: e.target.value }))
                }
                placeholder="e.g. Amex Cobalt, TD Chequing, Rogers WE"
                className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
              />
              <datalist id="vaultledger-existing-sources">
                {existingSources.map((src) => (
                  <option key={src} value={src} />
                ))}
              </datalist>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeFile.statementPeriod?.periodStart && activeFile.statementPeriod?.periodEnd && (
                <Badge variant="emerald">
                  Period: {activeFile.statementPeriod.periodStart} →{' '}
                  {activeFile.statementPeriod.periodEnd}
                </Badge>
              )}
              {activeFile.rows.length > 0 && (() => {
                const activeYear =
                  activeFile.statementPeriod?.statementYear ??
                  Number(activeFile.rows[0].date.slice(0, 4));
                const minYear = Math.min(2018, activeYear - 1);
                const maxYear = Math.max(new Date().getFullYear() + 1, activeYear + 1);
                const yearOptions: number[] = [];
                for (let y = minYear; y <= maxYear; y += 1) yearOptions.push(y);

                return (
                  <div className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-xs">
                    <span className="text-[11px] text-ink-muted">Year:</span>
                    <select
                      value={activeYear}
                      onChange={(e) => handleOverrideStatementYear(Number(e.target.value))}
                      className="bg-transparent font-semibold text-ink-primary focus:outline-none"
                    >
                      {yearOptions.map((yr) => (
                        <option key={yr} value={yr} className="bg-surface text-ink-primary">
                          {yr}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })()}
              <Badge variant="slate">
                {activeFile.parserMode === 'local-ai-vision'
                  ? 'Local AI Vision'
                  : activeFile.parserMode === 'local-ai-csv'
                    ? 'Local AI CSV'
                    : 'Rules Only'}
              </Badge>
              {activeFile.fileType === 'csv' && activeFile.csvMapping && activeFile.rawCsvTable && (
                <button
                  type="button"
                  onClick={() => setShowCsvMapper((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink-primary"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  {showCsvMapper ? 'Hide Column Mapping' : 'Adjust CSV Columns / Signs'}
                </button>
              )}
            </div>
          </div>

          {propagationNotice && (
            <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-300">
              <span>{propagationNotice}</span>
              <button
                type="button"
                onClick={() => setPropagationNotice(null)}
                className="rounded p-0.5 text-emerald-300/80 hover:text-emerald-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Optional CSV Mapping Override Panel */}
          {showCsvMapper && activeFile.csvMapping && activeFile.rawCsvTable && (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="text-[11px] text-ink-muted">Date Column</label>
                  <select
                    value={activeFile.csvMapping.dateColumn}
                    onChange={(e) =>
                      void handleReapplyCsvMapping({
                        ...activeFile.csvMapping!,
                        dateColumn: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2 py-1 text-xs text-ink-primary"
                  >
                    {activeFile.rawCsvTable[0].map((col, idx) => (
                      <option key={idx} value={idx}>
                        Col {idx + 1}: {col.slice(0, 22)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-ink-muted">Description Column</label>
                  <select
                    value={activeFile.csvMapping.descriptionColumn}
                    onChange={(e) =>
                      void handleReapplyCsvMapping({
                        ...activeFile.csvMapping!,
                        descriptionColumn: Number(e.target.value),
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2 py-1 text-xs text-ink-primary"
                  >
                    {activeFile.rawCsvTable[0].map((col, idx) => (
                      <option key={idx} value={idx}>
                        Col {idx + 1}: {col.slice(0, 22)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-ink-muted">Sign Convention</label>
                  <select
                    value={activeFile.csvMapping.signConvention}
                    disabled={activeFile.csvMapping.amountMode === 'split'}
                    onChange={(e) =>
                      void handleReapplyCsvMapping({
                        ...activeFile.csvMapping!,
                        signConvention: e.target.value as CsvSignConvention,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-border-subtle bg-surface px-2 py-1 text-xs text-ink-primary disabled:opacity-50"
                  >
                    <option value="positive-is-expense">Positive = Expense (Credit Card)</option>
                    <option value="negative-is-expense">Negative = Expense (Chequing)</option>
                  </select>
                </div>
                <div className="flex items-end">
                  <label className="flex items-center gap-2 text-ink-secondary">
                    <input
                      type="checkbox"
                      checked={activeFile.csvMapping.hasHeader}
                      onChange={(e) =>
                        void handleReapplyCsvMapping({
                          ...activeFile.csvMapping!,
                          hasHeader: e.target.checked,
                        })
                      }
                      className="accent-emerald-500"
                    />
                    Row 1 is header
                  </label>
                </div>
              </div>
              {reParsingCsv && (
                <p className="mt-2 flex items-center gap-1.5 text-sky-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Re-parsing CSV rows...
                </p>
              )}
            </div>
          )}

          {/* Warnings */}
          {activeFile.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              <p className="font-semibold">Parser Notes ({activeFile.warnings.length})</p>
              <ul className="mt-1 max-h-28 list-disc overflow-y-auto pl-4">
                {activeFile.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${activeFile.rows.length})` },
                  {
                    id: 'selected',
                    label: `Selected (${activeFile.rows.filter((r) => r.included).length})`,
                  },
                  {
                    id: 'duplicates',
                    label: `Duplicates (${activeFile.rows.filter((r) => r.isDuplicate).length})`,
                  },
                  {
                    id: 'non_spending',
                    label: `Non-Spending (${activeFile.rows.filter((r) => r.rowKind === 'non_spending').length})`,
                  },
                  {
                    id: 'uncategorized',
                    label: `Uncategorized (${activeFile.rows.filter((r) => r.categoryId === UNCATEGORIZED_CATEGORY_ID).length})`,
                  },
                ] as Array<{ id: ReviewFilter; label: string }>
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setReviewFilter(pill.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    reviewFilter === pill.id
                      ? 'bg-emerald-500/20 text-emerald-400'
                      : 'bg-surface-subtle text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {/* Signal Filter */}
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-[11px] text-ink-muted">Signal:</span>
              <select
                aria-label="Filter by classification signal"
                value={signalFilter}
                onChange={(e) =>
                  setSignalFilter(e.target.value as 'all' | ExpenseClassificationSource)
                }
                className="rounded-lg border border-border-subtle bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink-primary focus:border-emerald-500 focus:outline-none"
              >
                <option value="all">All Signals ({activeFile.rows.length})</option>
                {(
                  ['ai_name', 'pdf_icon', 'rule', 'csv_category', 'keyword', 'manual'] as ExpenseClassificationSource[]
                )
                  .filter((sig) => signalCounts[sig] > 0 || signalFilter === sig)
                  .map((sig) => (
                    <option key={sig} value={sig}>
                      {SOURCE_BADGE_INFO[sig].label} ({signalCounts[sig]})
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {/* Staging Table */}
          <div className="max-h-[380px] overflow-y-auto overflow-x-hidden rounded-xl border border-border-subtle">
            <table className="w-full table-fixed text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-border-subtle bg-surface-subtle text-[11px] uppercase tracking-wider text-ink-muted">
                <tr>
                  <th className="w-9 px-2.5 py-2.5">Use</th>
                  <th className="w-[88px] px-2 py-2.5">Date</th>
                  <th className="px-2 py-2.5">Merchant / Raw</th>
                  <th className="w-[178px] px-2 py-2.5">Category</th>
                  <th className="w-[92px] px-2 py-2.5">Type</th>
                  <th className="w-[88px] px-2 py-2.5 text-right">Amount</th>
                  <th className="w-[96px] px-2 py-2.5">Signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {filteredActiveRows.map((row) => {
                  const badgeInfo =
                    SOURCE_BADGE_INFO[row.userEditedCategory ? 'manual' : row.classificationSource];
                  return (
                    <tr
                      key={row.tempId}
                      className={`${
                        row.included ? 'bg-surface' : 'bg-surface-subtle/30 opacity-60'
                      } hover:bg-surface-subtle/60`}
                    >
                      <td className="px-2.5 py-2">
                        <input
                          type="checkbox"
                          checked={row.included}
                          onChange={(e) =>
                            updateStagedRow(row.tempId, { included: e.target.checked })
                          }
                          className="h-4 w-4 rounded accent-emerald-500"
                        />
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums text-ink-secondary">
                        {row.date}
                      </td>
                      <td className="min-w-0 px-2 py-2">
                        <input
                          type="text"
                          value={row.merchant}
                          onChange={(e) =>
                            updateStagedRow(row.tempId, { merchant: e.target.value })
                          }
                          className="w-full min-w-0 rounded border border-transparent bg-transparent px-1 py-0.5 font-medium text-ink-primary hover:border-border-subtle focus:border-emerald-500 focus:bg-surface focus:outline-none"
                        />
                        <p className="truncate px-1 text-[10px] text-ink-muted" title={row.rawDescription}>
                          {row.rawDescription}
                        </p>
                        {(row.observedIcon || row.classificationReason) && (
                          <p
                            className="truncate px-1 text-[10px] text-violet-300/90"
                            title={`${row.observedIcon ? `Icon: ${row.observedIcon}` : ''}${row.observedIcon && row.classificationReason ? ' · ' : ''}${row.classificationReason ?? ''}`}
                          >
                            {row.observedIcon ? `Icon: ${row.observedIcon}` : ''}
                            {row.observedIcon && row.classificationReason ? ' · ' : ''}
                            {row.classificationReason ?? ''}
                          </p>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex min-w-0 items-center gap-1">
                          <select
                            value={row.categoryId}
                            onChange={(e) => handleReviewCategoryChange(row, e.target.value)}
                            className="w-full min-w-0 rounded-lg border border-border-subtle bg-surface-subtle px-2 py-1 text-xs text-ink-primary focus:border-emerald-500 focus:outline-none"
                          >
                            {activeCategories.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            title={
                              row.rememberRule
                                ? 'Will save Merchant → Category rule on import'
                                : 'Save Merchant → Category rule on import'
                            }
                            onClick={() =>
                              updateStagedRow(row.tempId, { rememberRule: !row.rememberRule })
                            }
                            className={`shrink-0 rounded-lg p-1 transition ${
                              row.rememberRule
                                ? 'bg-emerald-500/20 text-emerald-400'
                                : 'text-ink-muted hover:text-ink-primary'
                            }`}
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <select
                          value={row.type}
                          onChange={(e) =>
                            updateStagedRow(row.tempId, {
                              type: e.target.value as 'expense' | 'refund',
                            })
                          }
                          className="w-full rounded-lg border border-border-subtle bg-surface-subtle px-1.5 py-1 text-xs text-ink-primary"
                        >
                          <option value="expense">Expense</option>
                          <option value="refund">Refund</option>
                        </select>
                      </td>
                      <td
                        className={`whitespace-nowrap px-2 py-2 text-right font-semibold tabular-nums ${
                          row.type === 'refund' ? 'text-emerald-400' : 'text-ink-primary'
                        }`}
                      >
                        {row.type === 'refund' ? '-' : ''}
                        {formatCAD(row.amount)}
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap gap-1">
                          <Badge variant={badgeInfo.variant}>{badgeInfo.label}</Badge>
                          {row.isDuplicate && <Badge variant="amber">Duplicate</Badge>}
                          {row.rowKind === 'non_spending' && (
                            <Badge variant="rose">Non-Spending</Badge>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredActiveRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-ink-muted">
                      No rows match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Commit Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <div className="text-xs text-ink-secondary">
              Ready to import{' '}
              <strong className="text-ink-primary">{totalSummary.selectedCount}</strong>{' '}
              transactions (Net{' '}
              <strong className="tabular-nums text-ink-primary">
                {formatCAD(totalSummary.netAmount)}
              </strong>
              ) · Skipping <strong>{totalSummary.skippedCount}</strong>
              {totalSummary.rulesToLearn > 0 && (
                <span className="ml-2 text-emerald-400">
                  · Learning {totalSummary.rulesToLearn} merchant rule
                  {totalSummary.rulesToLearn === 1 ? '' : 's'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-medium text-ink-secondary hover:bg-surface-subtle"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleCommitAll}
                disabled={totalSummary.selectedCount === 0}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                Import {totalSummary.selectedCount} Transactions
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
