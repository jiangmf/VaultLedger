import React, { useState } from 'react';
import { Check, Copy, Download, ShieldAlert } from 'lucide-react';
import { downloadRecoveryKeyFile } from '../../core/utils/export';
import { Modal } from '../ui/Modal';

interface RecoveryKeyModalProps {
  recoveryKey: string | null;
  vaultId?: string;
  onAcknowledge: () => void;
}

export const RecoveryKeyModal: React.FC<RecoveryKeyModalProps> = ({
  recoveryKey,
  vaultId,
  onAcknowledge,
}) => {
  const [copied, setCopied] = useState(false);
  const [savedChecked, setSavedChecked] = useState(false);

  if (!recoveryKey) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleDownload = () => {
    downloadRecoveryKeyFile(recoveryKey, vaultId);
  };

  return (
    <Modal
      open={Boolean(recoveryKey)}
      title="Save Your Emergency Recovery Key"
      subtitle="Zero-knowledge encryption means nobody — not even Google — can reset your passphrase."
      hideCloseButton
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-5">
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <p>
            This key is shown <strong>only once</strong>. If you ever forget your master passphrase,
            this recovery key is the only way to unlock your encrypted vault.
          </p>
        </div>

        <div className="rounded-xl border border-border-strong bg-surface-canvas p-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-ink-muted">
            Emergency Recovery Key
          </p>
          <p className="select-all break-all font-mono text-base font-semibold tracking-wider text-emerald-400">
            {recoveryKey}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-2 rounded-lg border border-border-strong bg-surface px-3.5 py-2 text-sm font-medium text-ink-primary transition hover:bg-surface-subtle"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-emerald-400" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" /> Copy Key
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              <Download className="h-4 w-4" /> Download .txt Backup
            </button>
          </div>
        </div>

        <label className="flex cursor-pointer items-start gap-3 text-sm text-ink-secondary">
          <input
            type="checkbox"
            checked={savedChecked}
            onChange={(e) => setSavedChecked(e.target.checked)}
            className="mt-1 h-4 w-4 rounded border-border-strong accent-emerald-500"
          />
          <span>
            I have saved my emergency recovery key in a safe place (e.g., password manager or
            offline backup).
          </span>
        </label>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={!savedChecked}
            onClick={() => {
              setSavedChecked(false);
              onAcknowledge();
            }}
            className="rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Continue to Dashboard
          </button>
        </div>
      </div>
    </Modal>
  );
};
