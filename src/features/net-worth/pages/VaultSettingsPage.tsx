import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  FileSpreadsheet,
  HardDrive,
  History,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { RecoveryKeyModal } from '../../../components/layout/RecoveryKeyModal';
import {
  getConfiguredGoogleClientId,
  getConfiguredGoogleClientSecret,
  GoogleDriveAdapter,
  isElectronApp,
  isEnvGoogleClientIdConfigured,
  isEnvGoogleClientSecretConfigured,
  saveGoogleClientId,
  saveGoogleClientSecret,
} from '../../../core/storage/googleDrive';
import { useVaultStore } from '../../../core/store/useVaultStore';
import {
  downloadEncryptedVault,
  exportInvestmentTransactionsCsv,
  exportSnapshotsWideCsv,
} from '../../../core/utils/export';
import { CsvHistoryImportModal } from '../components/CsvHistoryImportModal';

export const VaultSettingsPage: React.FC = () => {
  const {
    storageMode,
    adapter,
    userProfile,
    document: vaultDoc,
    envelope,
    lastSyncedAt,
    backups,
    saveNow,
    refreshBackups,
    restoreFromBackup,
    changePassphrase,
    regenerateRecoveryKey,
    updatePreferences,
    migrateLocalToGoogleDrive,
  } = useVaultStore();

  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rotatedRecoveryKey, setRotatedRecoveryKey] = useState<string | null>(null);
  const [csvImportOpen, setCsvImportOpen] = useState(false);

  // Local -> Drive migration state
  const isDesktop = isElectronApp();
  const [migrateClientId, setMigrateClientId] = useState(() => getConfiguredGoogleClientId());
  const [migrateClientSecret, setMigrateClientSecret] = useState(() =>
    getConfiguredGoogleClientSecret(),
  );

  useEffect(() => {
    void refreshBackups();
  }, [refreshBackups]);

  const driveFolderUrl =
    adapter instanceof GoogleDriveAdapter ? adapter.getDriveFolderUrl() : null;

  const handleChangePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (newPass.trim().length < 8) {
      setErrorMsg('New passphrase must be at least 8 characters.');
      return;
    }
    if (newPass !== confirmPass) {
      setErrorMsg('Passphrases do not match.');
      return;
    }
    setBusy(true);
    try {
      await changePassphrase(newPass);
      setNewPass('');
      setConfirmPass('');
      setStatusMsg('Master passphrase updated and encrypted vault re-synced.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update passphrase.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateRecovery = async () => {
    if (
      !window.confirm(
        'Generate a new emergency recovery key? Your previous recovery key will stop working immediately.',
      )
    ) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const key = await regenerateRecoveryKey();
      setRotatedRecoveryKey(key);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to rotate recovery key.');
    } finally {
      setBusy(false);
    }
  };

  const handleMigrateToDrive = async () => {
    if (!migrateClientId.trim()) {
      setErrorMsg('Enter your Google OAuth 2.0 Client ID to migrate to Google Drive.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (!isEnvGoogleClientIdConfigured()) {
        saveGoogleClientId(migrateClientId.trim());
      }
      if (isDesktop && !isEnvGoogleClientSecretConfigured()) {
        saveGoogleClientSecret(migrateClientSecret.trim());
      }
      await migrateLocalToGoogleDrive(migrateClientId.trim());
      setStatusMsg('Successfully migrated your encrypted vault to Google Drive!');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Migration to Google Drive failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-ink-primary">Vault, Security &amp; Sync</h2>
        <p className="mt-0.5 text-sm text-ink-secondary">
          Manage your Google Drive encrypted sync, master passphrase, rolling backups, and CSV
          portability.
        </p>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {statusMsg}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Storage Connection Card */}
      <section className="rounded-2xl border border-border-subtle bg-surface p-6 shadow-card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              {storageMode === 'google-drive' ? (
                <Cloud className="h-5 w-5" />
              ) : (
                <HardDrive className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3 className="text-base font-semibold text-ink-primary">
                {storageMode === 'google-drive'
                  ? 'Google Drive Encrypted Sync'
                  : storageMode === 'local'
                    ? 'Local Browser Encrypted Vault'
                    : 'Demo Sandbox Mode'}
              </h3>
              <p className="text-xs text-ink-secondary">
                {storageMode === 'google-drive'
                  ? `Signed in as ${userProfile?.email ?? 'Google User'} · FinancialTracker/vault.enc.json`
                  : storageMode === 'local'
                    ? 'Encrypted with AES-256-GCM inside IndexedDB'
                    : 'In-memory sandbox — changes are not persisted'}
              </p>
              {lastSyncedAt && (
                <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                  Last synced: {new Date(lastSyncedAt).toLocaleString()} · Revision #
                  {vaultDoc?.revision ?? 1}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {driveFolderUrl && (
              <a
                href={driveFolderUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong px-3.5 py-2 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
              >
                Open Drive Folder <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            {storageMode !== 'demo' && (
              <button
                type="button"
                onClick={() => void saveNow({ createBackup: true })}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Sync &amp; Create Backup
              </button>
            )}
          </div>
        </div>

        {/* Migrate Local Vault -> Google Drive */}
        {storageMode === 'local' && (
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-3">
            <p className="text-xs font-semibold text-emerald-300">
              Upgrade to Google Drive Sync
            </p>
            <p className="text-xs text-ink-secondary">
              Move your existing encrypted vault (with all accounts, snapshots, and same passphrase)
              to <code>FinancialTracker/vault.enc.json</code> in your Google Drive.
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={migrateClientId}
                disabled={isEnvGoogleClientIdConfigured()}
                onChange={(e) => setMigrateClientId(e.target.value)}
                placeholder={
                  isDesktop
                    ? 'Paste Google OAuth Desktop Client ID'
                    : 'Paste Google OAuth 2.0 Web Client ID'
                }
                className="min-w-[240px] flex-1 rounded-xl border border-border-subtle bg-surface px-3 py-2 font-mono text-xs text-ink-primary"
              />
              {isDesktop && (
                <input
                  type="password"
                  value={migrateClientSecret}
                  disabled={isEnvGoogleClientSecretConfigured()}
                  onChange={(e) => setMigrateClientSecret(e.target.value)}
                  placeholder="Desktop Client Secret (GOCSPX-...)"
                  className="min-w-[200px] flex-1 rounded-xl border border-border-subtle bg-surface px-3 py-2 font-mono text-xs text-ink-primary"
                />
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleMigrateToDrive()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                <Cloud className="h-3.5 w-3.5" /> Connect &amp; Migrate
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Data Portability (CSV Import/Export & Encrypted Vault Export) */}
      <section className="rounded-2xl border border-border-subtle bg-surface p-6 shadow-card space-y-4">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
          <h3 className="text-base font-semibold text-ink-primary">Data Import &amp; Export</h3>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => setCsvImportOpen(true)}
            className="flex flex-col items-start rounded-xl border border-border-subtle bg-surface-subtle/40 p-4 text-left transition hover:border-emerald-500/40 hover:bg-surface-subtle"
          >
            <FileSpreadsheet className="h-5 w-5 text-emerald-400" />
            <span className="mt-2 text-sm font-semibold text-ink-primary">
              Import CSV History
            </span>
            <span className="mt-0.5 text-xs text-ink-secondary">
              Wide format: Date, Account 1, Account 2...
            </span>
          </button>

          <button
            type="button"
            disabled={!vaultDoc}
            onClick={() => vaultDoc && exportSnapshotsWideCsv(vaultDoc)}
            className="flex flex-col items-start rounded-xl border border-border-subtle bg-surface-subtle/40 p-4 text-left transition hover:border-border-strong hover:bg-surface-subtle disabled:opacity-40"
          >
            <Download className="h-5 w-5 text-sky-400" />
            <span className="mt-2 text-sm font-semibold text-ink-primary">
              Export Balances CSV
            </span>
            <span className="mt-0.5 text-xs text-ink-secondary">
              Download wide-format spreadsheet
            </span>
          </button>

          <button
            type="button"
            disabled={!vaultDoc}
            onClick={() => vaultDoc && exportInvestmentTransactionsCsv(vaultDoc)}
            className="flex flex-col items-start rounded-xl border border-border-subtle bg-surface-subtle/40 p-4 text-left transition hover:border-border-strong hover:bg-surface-subtle disabled:opacity-40"
          >
            <Download className="h-5 w-5 text-violet-400" />
            <span className="mt-2 text-sm font-semibold text-ink-primary">
              Export Investment Flows
            </span>
            <span className="mt-0.5 text-xs text-ink-secondary">
              All contributions &amp; withdrawals CSV
            </span>
          </button>

          <button
            type="button"
            disabled={!envelope}
            onClick={() => envelope && downloadEncryptedVault(envelope)}
            className="flex flex-col items-start rounded-xl border border-border-subtle bg-surface-subtle/40 p-4 text-left transition hover:border-border-strong hover:bg-surface-subtle disabled:opacity-40"
          >
            <ShieldCheck className="h-5 w-5 text-amber-400" />
            <span className="mt-2 text-sm font-semibold text-ink-primary">
              Download .enc.json
            </span>
            <span className="mt-0.5 text-xs text-ink-secondary">
              Encrypted vault backup file
            </span>
          </button>
        </div>
      </section>

      {/* Security Controls */}
      {storageMode !== 'demo' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-border-subtle bg-surface p-6 shadow-card space-y-4">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-emerald-400" />
              <h3 className="text-base font-semibold text-ink-primary">Change Master Passphrase</h3>
            </div>
            <p className="text-xs text-ink-secondary">
              Re-wraps your vault&apos;s AES-256 Data Encryption Key with a new PBKDF2-SHA256
              passphrase while preserving your emergency recovery key.
            </p>
            <form onSubmit={handleChangePassphrase} className="space-y-3">
              <input
                type="password"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="New master passphrase (min 8 chars)"
                className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
              />
              <input
                type="password"
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                placeholder="Confirm new passphrase"
                className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                Update Passphrase
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-border-subtle bg-surface p-6 shadow-card space-y-5">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-amber-400" />
                <h3 className="text-base font-semibold text-ink-primary">
                  Emergency Recovery Key &amp; Auto-Lock
                </h3>
              </div>
              <p className="text-xs text-ink-secondary">
                Rotate your recovery key if you lost your previous backup copy.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRegenerateRecovery()}
                className="inline-flex items-center gap-2 rounded-xl border border-border-strong bg-surface-subtle px-4 py-2 text-xs font-semibold text-ink-primary hover:bg-surface-elevated"
              >
                <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                Regenerate Recovery Key
              </button>
            </div>

            <div className="border-t border-border-subtle pt-4">
              <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
                Inactivity Auto-Lock Timer
              </label>
              <select
                value={vaultDoc?.preferences.autoLockMinutes ?? 15}
                onChange={(e) => updatePreferences({ autoLockMinutes: Number(e.target.value) })}
                className="w-full max-w-xs rounded-xl border border-border-subtle bg-surface-subtle/60 px-3 py-2 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
              >
                <option value={0}>Disabled</option>
                <option value={5}>5 minutes</option>
                <option value={15}>15 minutes (Recommended)</option>
                <option value={30}>30 minutes</option>
                <option value={60}>60 minutes</option>
              </select>
            </div>
          </section>
        </div>
      )}

      {/* Rolling Encrypted Backups */}
      {storageMode !== 'demo' && (
        <section className="rounded-2xl border border-border-subtle bg-surface p-6 shadow-card space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-sky-400" />
              <div>
                <h3 className="text-base font-semibold text-ink-primary">
                  Automatic Rolling Encrypted Backups
                </h3>
                <p className="text-xs text-ink-secondary">
                  Up to 10 prior encrypted revisions stored alongside your vault
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void refreshBackups()}
              className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs text-ink-secondary hover:bg-surface-subtle"
            >
              Refresh
            </button>
          </div>

          {backups.length === 0 ? (
            <p className="text-xs text-ink-muted">
              No automatic backups created yet. Backups are created automatically on explicit syncs
              and passphrase updates.
            </p>
          ) : (
            <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle">
              {backups.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <div>
                    <p className="font-mono font-medium text-ink-primary">{b.name}</p>
                    <p className="text-ink-muted">
                      {b.createdAt ? new Date(b.createdAt).toLocaleString() : ''}
                      {b.sizeBytes ? ` · ${(b.sizeBytes / 1024).toFixed(1)} KB` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (
                        window.confirm(
                          `Restore encrypted backup "${b.name}"? Your current version will be backed up first and you will unlock the restored vault.`,
                        )
                      ) {
                        await restoreFromBackup(b.id);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-strong px-3 py-1.5 font-medium text-ink-primary hover:bg-surface-subtle"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <RecoveryKeyModal
        recoveryKey={rotatedRecoveryKey}
        vaultId={vaultDoc?.vaultId}
        onAcknowledge={() => setRotatedRecoveryKey(null)}
      />

      <CsvHistoryImportModal
        open={csvImportOpen}
        onClose={() => setCsvImportOpen(false)}
        onImported={({ added, updated, skipped }) => {
          setStatusMsg(
            `CSV history imported: ${added} added, ${updated} updated, ${skipped} skipped.`,
          );
        }}
      />
    </div>
  );
};
