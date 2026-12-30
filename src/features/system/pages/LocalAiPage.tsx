import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  Monitor,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Badge } from '../../../components/ui/Badge';
import {
  cancelLocalAiInstall,
  getLocalAiStatus,
  installLocalAi,
  startLocalAiServer,
  stopLocalAiServer,
  subscribeLocalAiProgress,
  subscribeLocalAiState,
  testLocalAiModel,
  uninstallLocalAi,
  updateLocalAiSettings,
  type LocalAiBackend,
  type LocalAiInstallProgress,
  type LocalAiStatus,
} from '../../../core/ai/localAiClient';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 2 ? 2 : 0)} ${units[idx]}`;
}

export const LocalAiPage: React.FC = () => {
  const [status, setStatus] = useState<LocalAiStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<LocalAiInstallProgress | null>(null);
  const [backendChoice, setBackendChoice] = useState<'auto' | LocalAiBackend>('auto');
  const [modelPresetChoice, setModelPresetChoice] = useState<string>('qwen3-vl-8b-q4km');
  const [parallelNotice, setParallelNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testOutput, setTestOutput] = useState<{ latencyMs: number; response: string } | null>(
    null,
  );
  const [confirmUninstall, setConfirmUninstall] = useState(false);

  const refreshStatus = async () => {
    try {
      const next = await getLocalAiStatus();
      setStatus(next);
      if (next.manifest?.modelPresetId) {
        setModelPresetChoice(next.manifest.modelPresetId);
      } else if (next.preset?.id) {
        setModelPresetChoice(next.preset.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshStatus();
    const unsubProgress = subscribeLocalAiProgress((p) => {
      setProgress(p);
    });
    const unsubState = subscribeLocalAiState((s) => {
      setStatus(s);
    });
    return () => {
      unsubProgress();
      unsubState();
    };
  }, []);

  const handleParallelChange = async (value: string) => {
    setError(null);
    setParallelNotice(null);
    const wasRunning = status?.serverState === 'running' || status?.serverState === 'starting';
    const parallelSlots = value === 'auto' ? null : Number(value);
    setBusyAction('settings');
    try {
      const updated = await updateLocalAiSettings({ parallelSlots });
      setStatus(updated);
      setParallelNotice(
        wasRunning
          ? `Parallel processing set to ${updated.activeParallelSlots}× — unloaded model so the next request restarts with ${updated.activeParallelSlots}× slots.`
          : `Parallel processing set to ${updated.activeParallelSlots}× (${parallelSlots === null ? 'Auto' : 'Custom'}).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstall = async () => {
    setError(null);
    setTestOutput(null);
    setBusyAction('install');
    setProgress({
      stage: 'resolving',
      message: 'Preparing one-click local AI setup...',
      stepIndex: 1,
      totalSteps: 4,
      percent: 1,
    });

    try {
      const updated = await installLocalAi({
        ...(backendChoice === 'auto' ? {} : { backendOverride: backendChoice }),
        modelPresetId: modelPresetChoice,
      });
      setStatus(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelInstall = async () => {
    await cancelLocalAiInstall();
  };

  const handleStart = async () => {
    setError(null);
    setBusyAction('start');
    try {
      const updated = await startLocalAiServer();
      setStatus(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleStop = async () => {
    setError(null);
    setBusyAction('stop');
    try {
      const updated = await stopLocalAiServer();
      setStatus(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleTest = async () => {
    setError(null);
    setTestOutput(null);
    setBusyAction('test');
    try {
      const res = await testLocalAiModel();
      setTestOutput({ latencyMs: res.latencyMs, response: res.response });
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleUninstall = async () => {
    setError(null);
    setTestOutput(null);
    setConfirmUninstall(false);
    setBusyAction('uninstall');
    try {
      const updated = await uninstallLocalAi();
      setStatus(updated);
      setProgress(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  if (loading || !status) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-ink-secondary">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Checking local AI runtime...
      </div>
    );
  }

  const isInstallingNow = status.isInstalling || busyAction === 'install';
  const vramGb = status.hardware?.vramMb
    ? (status.hardware.vramMb / 1024).toFixed(1)
    : null;
  const hasModelUpgrade = Boolean(
    status.installed &&
      status.manifest &&
      status.manifest.modelPresetId !== status.preset.id,
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-xl font-bold tracking-tight text-ink-primary">
              Local AI Runtime
            </h2>
            {status.installed ? (
              <Badge variant="emerald">Installed</Badge>
            ) : (
              <Badge variant="slate">Not Installed</Badge>
            )}
            {status.serverState === 'running' && (
              <Badge variant="sky">Model Loaded in VRAM</Badge>
            )}
            {status.serverState === 'starting' && (
              <Badge variant="amber">Loading Model...</Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-ink-secondary">
            Self-contained <code className="text-xs">llama.cpp</code> +{' '}
            <strong>{status.preset.displayName}</strong> for private, high-accuracy PDF table &amp;
            category icon extraction and arbitrary CSV merchant classification.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshStatus()}
          disabled={isInstallingNow}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary transition hover:border-border-strong hover:text-ink-primary disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh Status
        </button>
      </div>

      {/* Zero-Knowledge Privacy Callout */}
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4 text-sm">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
        <div className="space-y-1">
          <p className="font-semibold text-emerald-300">
            100% On-Device · Zero Cloud AI · Zero System-Wide Installs
          </p>
          <p className="text-xs leading-relaxed text-ink-secondary">
            VaultLedger downloads <code className="text-[11px]">llama-server.exe</code> and the
            SHA-256 verified vision model directly into its private app data folder. During
            statement imports, the server runs strictly on{' '}
            <code className="text-[11px]">127.0.0.1</code> with an ephemeral session token and
            automatically unloads after 5 minutes of inactivity to free your GPU VRAM. Neither
            statements nor model weights are ever synced to Google Drive.
          </p>
        </div>
      </div>

      {/* Web PWA Notice */}
      {!status.available && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
          <Monitor className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div className="space-y-1">
            <p className="font-semibold text-amber-300">
              Desktop App Required for Local AI Runtime
            </p>
            <p className="text-xs leading-relaxed text-ink-secondary">
              You are currently running VaultLedger in a web browser, which cannot spawn local GPU
              processes. Launch the standalone <strong>VaultLedger Desktop (Electron)</strong> app
              to use one-click Local AI setup and PDF vision extraction. CSV statement imports,
              merchant rules, manual expenses, and the Spending Dashboard continue working fully in
              the browser.
            </p>
          </div>
        </div>
      )}

      {/* Error Alert */}
      {(error || status.serverError) && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold">Local AI Notice</p>
            <p className="whitespace-pre-wrap break-words text-xs text-rose-200/90">
              {error || status.serverError}
            </p>
          </div>
        </div>
      )}

      {/* Model Upgrade Available Banner */}
      {hasModelUpgrade && status.manifest && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-4 text-sm">
          <div className="flex items-start gap-3">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-sky-400" />
            <div className="space-y-0.5">
              <p className="font-semibold text-sky-300">
                Faster Model Available: {status.preset.displayName}
              </p>
              <p className="text-xs text-ink-secondary">
                Currently installed: <strong>{status.manifest.modelDisplayName}</strong>. Upgrading
                switches to {status.preset.displayName} (~{status.preset.estimatedDiskGb} GB,{' '}
                {status.activeParallelSlots ?? status.preset.parallelSlots}× parallel PDF page
                slots) and automatically removes old model files.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleInstall()}
            disabled={!status.available || isInstallingNow || busyAction !== null}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" /> Upgrade Model
          </button>
        </div>
      )}

      {/* Hardware + Model Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Hardware Card */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-ink-primary">
            <Cpu className="h-4 w-4 text-sky-400" />
            Detected Hardware
          </div>
          <div className="mt-4 space-y-2.5 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-ink-muted">GPU / Compute</span>
              <span className="font-medium text-ink-primary">
                {status.hardware?.gpuName ?? 'Unavailable (Web Mode)'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-muted">Detected VRAM</span>
              <span className="tabular-nums font-medium text-ink-primary">
                {vramGb ? `${vramGb} GB` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-muted">Recommended Backend</span>
              <Badge variant="sky">
                {(status.hardware?.recommendedBackend ?? 'cuda').toUpperCase()}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-muted">Est. Peak VRAM Usage</span>
              <span className="tabular-nums font-medium text-emerald-400">
                ~{status.preset.estimatedVramGb} GB ({status.activeParallelSlots ?? status.preset.parallelSlots}× parallel ·{' '}
                {status.configuredParallelSlots ? 'custom' : 'auto'})
              </span>
            </div>
          </div>
        </div>

        {/* Runtime & Storage Card */}
        <div className="rounded-2xl border border-border-subtle bg-surface p-5">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-ink-primary">
            <HardDrive className="h-4 w-4 text-violet-400" />
            Model &amp; Local Storage
          </div>
          <div className="mt-4 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-muted">Vision Model</span>
              <span className="truncate font-medium text-ink-primary">
                {status.manifest?.modelDisplayName ?? status.preset.displayName}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-muted">Installed Backend</span>
              <span className="font-medium text-ink-primary">
                {status.manifest
                  ? `${status.manifest.backend.toUpperCase()} (${status.manifest.llamaReleaseTag})`
                  : 'Not installed'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-muted">Local Disk Usage</span>
              <span className="tabular-nums font-medium text-ink-primary">
                {status.installed
                  ? formatBytes(status.diskUsageBytes)
                  : `~${status.preset.estimatedDiskGb} GB required`}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="shrink-0 text-ink-muted">Private Folder</span>
              <span
                className="truncate font-mono text-xs text-ink-secondary"
                title={status.aiRootDir}
              >
                {status.aiRootDir || '%APPDATA%\\VaultLedger\\ai'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* One-Click Setup & Controls Card */}
      <div className="rounded-2xl border border-border-subtle bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-ink-primary">
              {status.installed ? 'Runtime Controls & Maintenance' : 'One-Click Local AI Setup'}
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {status.installed
                ? 'Start, test, unload VRAM, switch GPU backend, or remove local model files.'
                : `Downloads llama.cpp (Windows x64) + ${status.preset.displayName} weights + vision projector (~${status.preset.estimatedDiskGb} GB total) with automatic resume & SHA-256 verification.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {status.presets && status.presets.length > 0 && (
              <div className="flex items-center gap-2">
                <label className="text-xs text-ink-muted" htmlFor="ai-model-select">
                  Model:
                </label>
                <select
                  id="ai-model-select"
                  value={modelPresetChoice}
                  onChange={(e) => setModelPresetChoice(e.target.value)}
                  disabled={!status.available || isInstallingNow}
                  className="rounded-xl border border-border-subtle bg-surface-subtle px-3 py-1.5 text-xs font-medium text-ink-primary focus:border-emerald-500 focus:outline-none disabled:opacity-50"
                >
                  {status.presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.displayName} (~{p.estimatedVramGb} GB VRAM)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-2">
              <label className="text-xs text-ink-muted" htmlFor="ai-parallel-select">
                Parallel:
              </label>
              <select
                id="ai-parallel-select"
                value={status.configuredParallelSlots ?? 'auto'}
                onChange={(e) => void handleParallelChange(e.target.value)}
                disabled={!status.available || isInstallingNow || busyAction === 'settings'}
                className="rounded-xl border border-border-subtle bg-surface-subtle px-3 py-1.5 text-xs font-medium text-ink-primary focus:border-emerald-500 focus:outline-none disabled:opacity-50"
              >
                <option value="auto">
                  Auto ({status.recommendedParallelSlots ?? status.preset.parallelSlots}×)
                </option>
                <option value="1">1× (Lowest VRAM · Serial)</option>
                <option value="2">2× (2 Concurrent Pages)</option>
                <option value="3">3× (3 Concurrent · More VRAM)</option>
                <option value="4">4× (Max Parallel · High VRAM)</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs text-ink-muted" htmlFor="ai-backend-select">
                Backend:
              </label>
              <select
                id="ai-backend-select"
                value={backendChoice}
                onChange={(e) => setBackendChoice(e.target.value as 'auto' | LocalAiBackend)}
                disabled={!status.available || isInstallingNow}
                className="rounded-xl border border-border-subtle bg-surface-subtle px-3 py-1.5 text-xs font-medium text-ink-primary focus:border-emerald-500 focus:outline-none disabled:opacity-50"
              >
                <option value="auto">
                  Auto ({(status.hardware?.recommendedBackend ?? 'cuda').toUpperCase()})
                </option>
                <option value="cuda">NVIDIA CUDA (Fastest on RTX)</option>
                <option value="vulkan">Vulkan (NVIDIA / AMD / Intel)</option>
                <option value="cpu">CPU Only (Slowest, No GPU)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Live Progress Bar during Install */}
        {isInstallingNow && progress && (
          <div className="mt-5 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4">
            <div className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-medium text-sky-300">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>
                  Step {progress.stepIndex}/{progress.totalSteps}: {progress.message}
                </span>
              </div>
              <span className="tabular-nums font-semibold text-sky-300">{progress.percent}%</span>
            </div>

            <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-all duration-300"
                style={{ width: `${Math.max(2, Math.min(100, progress.percent))}%` }}
              />
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-secondary">
              <span className="tabular-nums">
                {progress.bytesDownloaded !== undefined && progress.totalBytes
                  ? `${formatBytes(progress.bytesDownloaded)} / ${formatBytes(progress.totalBytes)}`
                  : progress.fileName ?? 'Working...'}
              </span>
              <div className="flex items-center gap-3">
                {progress.speedBytesPerSec ? (
                  <span className="tabular-nums">{formatBytes(progress.speedBytesPerSec)}/s</span>
                ) : null}
                <button
                  type="button"
                  onClick={() => void handleCancelInstall()}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/20"
                >
                  <XCircle className="h-3 w-3" /> Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!status.installed ? (
            <button
              type="button"
              onClick={() => void handleInstall()}
              disabled={!status.available || isInstallingNow}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isInstallingNow ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Set Up Local AI (One-Click)
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleTest()}
                disabled={!status.available || busyAction !== null || isInstallingNow}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                {busyAction === 'test' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                Test Model
              </button>

              {status.serverState === 'running' ? (
                <button
                  type="button"
                  onClick={() => void handleStop()}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm font-medium text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
                >
                  <Square className="h-3.5 w-3.5" /> Unload Model (Free VRAM)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleStart()}
                  disabled={!status.available || busyAction !== null || isInstallingNow}
                  className="inline-flex items-center gap-2 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-2 text-sm font-medium text-ink-primary transition hover:border-border-strong disabled:opacity-50"
                >
                  {busyAction === 'start' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  Preload Model
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleInstall()}
                disabled={!status.available || busyAction !== null || isInstallingNow}
                className="inline-flex items-center gap-2 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-2 text-sm font-medium text-ink-secondary transition hover:border-border-strong hover:text-ink-primary disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {status.manifest?.modelPresetId && status.manifest.modelPresetId !== modelPresetChoice
                  ? 'Switch / Download Selected Model'
                  : 'Reinstall / Switch Backend'}
              </button>

              {!confirmUninstall ? (
                <button
                  type="button"
                  onClick={() => setConfirmUninstall(true)}
                  disabled={busyAction !== null || isInstallingNow}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 px-3.5 py-2 text-xs font-medium text-rose-400 transition hover:bg-rose-500/10 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete Local AI Files
                </button>
              ) : (
                <div className="ml-auto flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5">
                  <span className="text-xs text-rose-200">Remove local AI model files?</span>
                  <button
                    type="button"
                    onClick={() => void handleUninstall()}
                    className="rounded-lg bg-rose-500 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-400"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmUninstall(false)}
                    className="rounded-lg px-2 py-1 text-xs text-ink-secondary hover:text-ink-primary"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Parallel Slots Updated Notice */}
        {parallelNotice && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-sky-400" />
            <span>{parallelNotice}</span>
          </div>
        )}

        {/* Smoke Test Output */}
        {testOutput && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div className="space-y-1">
              <p className="font-semibold text-emerald-300">
                Local AI Smoke Test Passed in {(testOutput.latencyMs / 1000).toFixed(2)}s
              </p>
              <p className="font-mono text-[11px] text-ink-secondary">{testOutput.response}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
