import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cloud,
  ExternalLink,
  HardDrive,
  KeyRound,
  Lock,
  Play,
  Settings2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { isEncryptedVaultEnvelope } from '../../core/crypto/envelope';
import {
  getConfiguredGoogleClientId,
  getConfiguredGoogleClientSecret,
  isElectronApp,
  isEnvGoogleClientIdConfigured,
  isEnvGoogleClientSecretConfigured,
  saveGoogleClientId,
  saveGoogleClientSecret,
} from '../../core/storage/googleDrive';
import { useVaultStore } from '../../core/store/useVaultStore';
import { Modal } from '../ui/Modal';

function evaluatePassphraseStrength(pw: string): {
  score: number;
  label: string;
  color: string;
} {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^a-zA-Z0-9]/.test(pw)) score += 1;

  if (score <= 1) return { score: 1, label: 'Weak', color: 'bg-rose-500' };
  if (score === 2) return { score: 2, label: 'Fair', color: 'bg-amber-500' };
  if (score === 3) return { score: 3, label: 'Good', color: 'bg-sky-500' };
  if (score === 4) return { score: 4, label: 'Strong', color: 'bg-emerald-500' };
  return { score: 5, label: 'Excellent', color: 'bg-emerald-400' };
}

export const AuthVaultGate: React.FC = () => {
  const {
    lifecycle,
    storageMode,
    userProfile,
    connectGoogleDrive,
    connectLocalVault,
    startDemoMode,
    disconnect,
    createNewVault,
    unlockWithPassphrase,
    unlockWithRecoveryKey,
    importEncryptedVaultFile,
  } = useVaultStore();

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Google Client ID setup wizard
  const isDesktop = isElectronApp();
  const [clientIdModalOpen, setClientIdModalOpen] = useState(false);
  const [clientIdInput, setClientIdInput] = useState(() => getConfiguredGoogleClientId());
  const [clientSecretInput, setClientSecretInput] = useState(() =>
    getConfiguredGoogleClientSecret(),
  );

  // Create vault state
  const [newPassphrase, setNewPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');

  // Unlock vault state
  const [unlockMethod, setUnlockMethod] = useState<'passphrase' | 'recovery'>('passphrase');
  const [unlockSecret, setUnlockSecret] = useState('');

  // Import existing .enc.json during setup
  const importInputRef = useRef<HTMLInputElement>(null);
  const [pendingImportEnvelope, setPendingImportEnvelope] = useState<unknown>(null);
  const [importSecret, setImportSecret] = useState('');
  const [importMethod, setImportMethod] = useState<'passphrase' | 'recovery'>('passphrase');

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
  const configuredClientId = getConfiguredGoogleClientId();
  const strength = evaluatePassphraseStrength(newPassphrase);

  const handleGoogleConnect = async (overrideClientId?: string) => {
    const cid = (overrideClientId ?? getConfiguredGoogleClientId()).trim();
    if (!cid) {
      setClientIdModalOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await connectGoogleDrive(cid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to Google Drive.');
    } finally {
      setBusy(false);
    }
  };

  const handleLocalConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await connectLocalVault();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open local encrypted storage.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassphrase.trim().length < 8) {
      setError('Passphrase must be at least 8 characters long.');
      return;
    }
    if (newPassphrase !== confirmPassphrase) {
      setError('Passphrases do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createNewVault(newPassphrase);
      setNewPassphrase('');
      setConfirmPassphrase('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create encrypted vault.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockSecret.trim()) {
      setError(
        unlockMethod === 'passphrase'
          ? 'Enter your master passphrase.'
          : 'Enter your emergency recovery key.',
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (unlockMethod === 'passphrase') {
        await unlockWithPassphrase(unlockSecret);
      } else {
        await unlockWithRecoveryKey(unlockSecret);
      }
      setUnlockSecret('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlock vault.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      if (!isEncryptedVaultEnvelope(parsed)) {
        setError('Selected file is not a valid VaultLedger .enc.json encrypted vault.');
        return;
      }
      setPendingImportEnvelope(parsed);
    } catch {
      setError('Could not read the selected file. Make sure it is a valid .enc.json file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEncryptedVaultEnvelope(pendingImportEnvelope)) return;
    setBusy(true);
    setError(null);
    try {
      await importEncryptedVaultFile(pendingImportEnvelope, importSecret, importMethod);
      setPendingImportEnvelope(null);
      setImportSecret('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not decrypt imported vault.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface-canvas px-4 py-10 flex items-center justify-center">
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-8 lg:grid-cols-12 items-center">
        {/* Left Hero Column */}
        <div className="space-y-6 lg:col-span-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            Zero-Knowledge AES-256-GCM Encryption
          </div>

          <div>
            <h1 className="text-3xl font-bold tracking-tight text-ink-primary sm:text-4xl">
              VaultLedger
            </h1>
            <p className="mt-3 text-base leading-relaxed text-ink-secondary">
              Private Canadian net worth, registered contribution rooms, and offline local-AI
              expense tracking.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              {
                title: 'Encrypted in Memory',
                desc: 'PBKDF2 + AES-256-GCM encryption client-side. Keys never leave RAM.',
              },
              {
                title: 'Your Own Storage',
                desc: 'Sync vault.enc.json to Google Drive (drive.file) or keep local.',
              },
              {
                title: 'Registered Accounts',
                desc: 'TFSA, FHSA, RRSP rooms, Banking, Margin, Liabilities, and P&L.',
              },
              {
                title: 'Local-AI Expenses',
                desc: 'Parse CSV & PDF statements offline with YoY trends and recurring bills.',
              },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-xl border border-border-subtle bg-surface/70 p-3.5"
              >
                <div className="flex items-center gap-2 whitespace-nowrap text-sm font-semibold text-ink-primary">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span className="truncate">{item.title}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Right Interactive Card */}
        <div className="lg:col-span-6">
          <div className="rounded-2xl border border-border-strong bg-surface p-6 sm:p-8 shadow-card">
            {lifecycle === 'unauthenticated' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-semibold text-ink-primary">Open Your Vault</h2>
                  <p className="mt-1 text-sm text-ink-secondary">
                    Choose where your encrypted financial vault is stored.
                  </p>
                </div>

                {error && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
                    {error}
                  </div>
                )}

                {/* Google Drive Primary Card */}
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                        <Cloud className="h-5 w-5" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-ink-primary">
                          Google Drive
                        </h3>
                        <p className="text-xs text-ink-secondary">
                          Encrypted sync across devices with rolling backups
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setClientIdInput(getConfiguredGoogleClientId());
                        setClientSecretInput(getConfiguredGoogleClientSecret());
                        setClientIdModalOpen(true);
                      }}
                      title="Configure Google OAuth Client ID"
                      className="rounded-lg p-1.5 text-ink-muted transition hover:bg-surface-subtle hover:text-ink-primary"
                    >
                      <Settings2 className="h-4 w-4" />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleGoogleConnect()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    <Cloud className="h-4 w-4" />
                    {busy
                      ? 'Connecting...'
                      : configuredClientId
                        ? 'Sign in with Google Drive'
                        : 'Set up Google Drive OAuth'}
                  </button>
                </div>

                {/* Local Encrypted Vault */}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLocalConnect()}
                  className="group flex w-full items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle/40 px-4 py-3.5 text-left transition hover:border-border-strong hover:bg-surface-subtle"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                      <HardDrive className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink-primary">
                        Local Encrypted Vault
                      </p>
                      <p className="text-xs text-ink-secondary">
                        Stored on this device · migrate to Google Drive anytime
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-ink-primary" />
                </button>

                {/* Demo Sandbox */}
                <button
                  type="button"
                  disabled={busy}
                  onClick={startDemoMode}
                  className="group flex w-full items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle/20 px-4 py-3.5 text-left transition hover:border-border-strong hover:bg-surface-subtle/60"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-400">
                      <Play className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink-primary">
                        Launch Demo Sandbox
                      </p>
                      <p className="text-xs text-ink-secondary">
                        Sample accounts, rooms, and 2 years of expenses
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-ink-muted transition group-hover:translate-x-0.5 group-hover:text-ink-primary" />
                </button>
              </div>
            )}

            {lifecycle === 'needs-setup' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setPendingImportEnvelope(null);
                      disconnect();
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink-primary"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" /> Switch storage
                  </button>
                  <span className="text-xs text-ink-muted">
                    {storageMode === 'google-drive'
                      ? userProfile?.email ?? 'Google Drive'
                      : 'Local Encrypted Vault'}
                  </span>
                </div>

                <div>
                  <h2 className="text-xl font-semibold text-ink-primary">
                    Create Your Encrypted Vault
                  </h2>
                  <p className="mt-1 text-sm text-ink-secondary">
                    Choose a strong master passphrase. We&apos;ll also generate a downloadable
                    emergency recovery key.
                  </p>
                </div>

                {error && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
                    {error}
                  </div>
                )}

                {!pendingImportEnvelope ? (
                  <form onSubmit={handleCreateVault} className="space-y-4">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
                        Master Passphrase (min 8 characters)
                      </label>
                      <input
                        type="password"
                        autoFocus
                        value={newPassphrase}
                        onChange={(e) => setNewPassphrase(e.target.value)}
                        placeholder="Enter a strong passphrase"
                        className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2.5 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                      />
                      {newPassphrase.length > 0 && (
                        <div className="mt-2 space-y-1">
                          <div className="flex gap-1">
                            {[1, 2, 3, 4, 5].map((lvl) => (
                              <div
                                key={lvl}
                                className={`h-1 flex-1 rounded-full ${
                                  lvl <= strength.score ? strength.color : 'bg-surface-subtle'
                                }`}
                              />
                            ))}
                          </div>
                          <p className="text-xs text-ink-muted">
                            Strength: <span className="font-medium text-ink-secondary">{strength.label}</span>
                          </p>
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
                        Confirm Master Passphrase
                      </label>
                      <input
                        type="password"
                        value={confirmPassphrase}
                        onChange={(e) => setConfirmPassphrase(e.target.value)}
                        placeholder="Re-enter passphrase"
                        className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2.5 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <Lock className="h-4 w-4" />
                      {busy ? 'Deriving encryption keys...' : 'Encrypt & Create Vault'}
                    </button>

                    <div className="border-t border-border-subtle pt-4">
                      <input
                        ref={importInputRef}
                        type="file"
                        accept=".json,.enc.json"
                        onChange={handleImportFileSelected}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => importInputRef.current?.click()}
                        className="flex w-full items-center justify-center gap-2 rounded-xl border border-border-subtle bg-surface-subtle/40 px-4 py-2 text-xs font-medium text-ink-secondary transition hover:border-border-strong hover:text-ink-primary"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Or restore from an existing .enc.json backup file
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleImportUnlock} className="space-y-4">
                    <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-300">
                      Encrypted vault file loaded. Unlock it to import into your current storage.
                    </div>
                    <div className="flex rounded-lg bg-surface-subtle p-1 text-xs font-medium">
                      <button
                        type="button"
                        onClick={() => setImportMethod('passphrase')}
                        className={`flex-1 rounded-md py-1.5 transition ${
                          importMethod === 'passphrase'
                            ? 'bg-surface text-ink-primary shadow-sm'
                            : 'text-ink-secondary'
                        }`}
                      >
                        Passphrase
                      </button>
                      <button
                        type="button"
                        onClick={() => setImportMethod('recovery')}
                        className={`flex-1 rounded-md py-1.5 transition ${
                          importMethod === 'recovery'
                            ? 'bg-surface text-ink-primary shadow-sm'
                            : 'text-ink-secondary'
                        }`}
                      >
                        Recovery Key
                      </button>
                    </div>
                    <input
                      type={importMethod === 'passphrase' ? 'password' : 'text'}
                      value={importSecret}
                      onChange={(e) => setImportSecret(e.target.value)}
                      placeholder={
                        importMethod === 'passphrase'
                          ? 'Enter vault passphrase'
                          : 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX'
                      }
                      className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2.5 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPendingImportEnvelope(null);
                          setImportSecret('');
                        }}
                        className="rounded-xl border border-border-subtle px-4 py-2 text-sm text-ink-secondary"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busy}
                        className="flex-1 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        {busy ? 'Decrypting...' : 'Decrypt & Import Vault'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {lifecycle === 'locked' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setUnlockSecret('');
                      disconnect();
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink-primary"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" /> Switch storage
                  </button>
                  <span className="text-xs text-ink-muted">
                    {storageMode === 'google-drive'
                      ? userProfile?.email ?? 'Google Drive'
                      : 'Local Encrypted Vault'}
                  </span>
                </div>

                <div>
                  <h2 className="text-xl font-semibold text-ink-primary">Unlock Your Vault</h2>
                  <p className="mt-1 text-sm text-ink-secondary">
                    Your encrypted vault was found. Enter your key to decrypt locally in memory.
                  </p>
                </div>

                {error && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
                    {error}
                  </div>
                )}

                <div className="flex rounded-xl bg-surface-subtle p-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => {
                      setUnlockMethod('passphrase');
                      setUnlockSecret('');
                      setError(null);
                    }}
                    className={`flex-1 rounded-lg py-2 transition ${
                      unlockMethod === 'passphrase'
                        ? 'bg-surface text-ink-primary shadow-sm'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    Master Passphrase
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUnlockMethod('recovery');
                      setUnlockSecret('');
                      setError(null);
                    }}
                    className={`flex-1 rounded-lg py-2 transition ${
                      unlockMethod === 'recovery'
                        ? 'bg-surface text-ink-primary shadow-sm'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    Emergency Recovery Key
                  </button>
                </div>

                <form onSubmit={handleUnlock} className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
                      {unlockMethod === 'passphrase'
                        ? 'Master Passphrase'
                        : 'Emergency Recovery Key'}
                    </label>
                    <input
                      type={unlockMethod === 'passphrase' ? 'password' : 'text'}
                      autoFocus
                      value={unlockSecret}
                      onChange={(e) => setUnlockSecret(e.target.value)}
                      placeholder={
                        unlockMethod === 'passphrase'
                          ? 'Enter master passphrase'
                          : 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX'
                      }
                      className={`w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2.5 text-sm text-ink-primary focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 ${
                        unlockMethod === 'recovery' ? 'font-mono tracking-wider uppercase' : ''
                      }`}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4" />
                    {busy ? 'Decrypting vault...' : 'Unlock Vault'}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Google Cloud OAuth Setup Wizard Modal */}
      <Modal
        open={clientIdModalOpen}
        onClose={() => setClientIdModalOpen(false)}
        title={
          isDesktop
            ? 'Configure Google Drive Desktop OAuth'
            : 'Configure Google Drive OAuth Client ID'
        }
        subtitle="Connect VaultLedger directly to your own Google Drive with zero backend servers."
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-4 text-sm">
          <ol className="list-decimal space-y-2 pl-5 text-ink-secondary">
            <li>
              Open{' '}
              <a
                href="https://console.cloud.google.com/apis/credentials"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-emerald-400 hover:underline"
              >
                Google Cloud Console → APIs &amp; Services
                <ExternalLink className="h-3.5 w-3.5" />
              </a>{' '}
              and enable the <strong>Google Drive API</strong>.
            </li>
            <li>
              Under <strong>OAuth consent screen</strong>, add yourself as a Test User and include
              scope <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs">drive.file</code>.
            </li>
            {isDesktop ? (
              <li>
                Create an <strong>OAuth Client ID</strong> with Application type:{' '}
                <strong>Desktop app</strong> (loopback redirect{' '}
                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-xs">
                  http://127.0.0.1
                </code>{' '}
                is enabled automatically — no origins needed!). Sign-in opens securely in your
                default browser.
              </li>
            ) : (
              <li>
                Create an <strong>OAuth Client ID</strong> (Application type:{' '}
                <strong>Web application</strong>) and add this Authorized JavaScript Origin:
                <div className="mt-1.5 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-1.5 font-mono text-xs text-emerald-400 select-all">
                  {origin}
                </div>
              </li>
            )}
            <li>
              Paste your {isDesktop ? 'Desktop Client ID and Client Secret' : 'Web Client ID'}{' '}
              below (or configure in <code className="font-mono text-xs">.env</code>).
            </li>
          </ol>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
              {isDesktop
                ? 'Google OAuth 2.0 Desktop Client ID'
                : 'Google OAuth 2.0 Web Client ID'}
            </label>
            <input
              type="text"
              value={clientIdInput}
              disabled={isEnvGoogleClientIdConfigured()}
              onChange={(e) => setClientIdInput(e.target.value)}
              placeholder="1234567890-abcdefg.apps.googleusercontent.com"
              className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2.5 font-mono text-xs text-ink-primary focus:border-emerald-500 focus:outline-none"
            />
            {isEnvGoogleClientIdConfigured() && (
              <p className="mt-1 text-xs text-ink-muted">
                Loaded from <code>VITE_GOOGLE_CLIENT_ID</code> environment variable.
              </p>
            )}
          </div>

          {isDesktop && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-ink-secondary">
                Google OAuth Desktop Client Secret
              </label>
              <input
                type="password"
                value={clientSecretInput}
                disabled={isEnvGoogleClientSecretConfigured()}
                onChange={(e) => setClientSecretInput(e.target.value)}
                placeholder="GOCSPX-..."
                className="w-full rounded-xl border border-border-subtle bg-surface-subtle/60 px-3.5 py-2.5 font-mono text-xs text-ink-primary focus:border-emerald-500 focus:outline-none"
              />
              <p className="mt-1 text-xs text-ink-muted">
                Required by Google for Desktop app OAuth token exchange (stored locally on this
                device).
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setClientIdModalOpen(false)}
              className="rounded-xl border border-border-subtle px-4 py-2 text-sm text-ink-secondary hover:bg-surface-subtle"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (!isEnvGoogleClientIdConfigured()) {
                  saveGoogleClientId(clientIdInput);
                }
                if (isDesktop && !isEnvGoogleClientSecretConfigured()) {
                  saveGoogleClientSecret(clientSecretInput);
                }
                setClientIdModalOpen(false);
                if (clientIdInput.trim()) {
                  void handleGoogleConnect(clientIdInput.trim());
                }
              }}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Save &amp; Connect Google Drive
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
