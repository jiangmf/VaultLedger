# Security & Zero-Knowledge Encryption

VaultLedger is built around a **zero-knowledge client-side security model**: neither Google Drive nor any third-party server ever sees your plaintext balances, accounts, statements, passphrases, or encryption keys.

---

## 1. Cryptographic Design (`src/core/crypto/envelope.ts`)

All encryption and key derivation use the browser/Electron standard **Web Crypto API (`crypto.subtle`)** — zero custom crypto primitives.

### Envelope Key Hierarchy

1. **Data Encryption Key (DEK)**:
   - A fresh, random **256-bit AES-GCM key** is generated when creating a vault.
   - The entire `VaultDocument` JSON payload is encrypted with this DEK using a fresh **96-bit (12-byte) random IV** on every save.
2. **Passphrase Key Wrapping (KEK-Passphrase)**:
   - Your master passphrase is stretched via **`PBKDF2-SHA256` with `600,000` iterations** and a random 128-bit salt to derive a 256-bit Key Encryption Key (KEK).
   - That KEK wraps (encrypts) the raw DEK with AES-256-GCM + a fresh 96-bit IV.
   - Changing your master passphrase only re-wraps the DEK with a new salt/KEK — your existing Emergency Recovery Key continues to work without interruption.
3. **Emergency Recovery Key Wrapping (KEK-Recovery)**:
   - On vault creation (or rotation in **Vault & Sync**), VaultLedger generates a **160-bit cryptographically random recovery key** formatted as base32 groups (downloadable as `.txt`).
   - A second KEK derived from the recovery key wraps the same DEK independently, allowing full vault recovery if you forget your master passphrase.

### Encrypted File Format (`vault.enc.json`)

```json
{
  "format": "vaultledger-encrypted-vault",
  "version": 1,
  "vaultId": "vault_...",
  "updatedAt": "2026-12-29T00:00:00.000Z",
  "kdf": {
    "algorithm": "PBKDF2",
    "hash": "SHA-256",
    "iterations": 600000
  },
  "keySlots": {
    "passphrase": { "salt": "...", "iv": "...", "wrappedKey": "..." },
    "recovery":   { "salt": "...", "iv": "...", "wrappedKey": "..." }
  },
  "ciphertext": {
    "algorithm": "AES-GCM",
    "iv": "...",
    "data": "..."
  }
}
```

---

## 2. Session Memory & Auto-Lock

- **Memory-Only Secrets**: The unlocked `VaultDocument` and raw `CryptoKey` DEK live strictly in React/Zustand memory. They are **never** written to `localStorage`, `sessionStorage`, IndexedDB (plaintext), or disk.
- **Inactivity Auto-Lock**: Configurable in **Vault & Sync** (`5`, `15`, `30`, `60` minutes, or `Disabled`). When triggered, the DEK and decrypted document are immediately wiped from store memory and the lock gate returns.
- **No Raw Statement Storage**: Uploaded PDF and CSV files are read into memory solely during the Import Review flow and discarded once transactions are committed or the modal is closed.

---

## 3. Sync Safety, Conflict Detection & Rolling Backups

- **Conflict Detection**: Before overwriting `FinancialTracker/vault.enc.json` on Google Drive, `GoogleDriveAdapter` checks the remote file's `modifiedTime`. If another device modified the vault since your last load, VaultLedger alerts you instead of silently clobbering remote edits.
- **Rolling Encrypted Backups**: Explicit syncs, passphrase changes, and recovery key rotations store up to **10 prior encrypted revisions** in `FinancialTracker/backups/` (or in IndexedDB for local vaults). Any backup can be restored in one click from **Vault & Sync**.
- **Raw Encrypted Export**: You can download `vaultledger-YYYY-MM-DD.enc.json` directly from **Vault & Sync** for offline archival.

---

## 4. Electron & Local AI Hardening

- **Preload Isolation**: The Electron BrowserWindow runs with `contextIsolation: true` and `nodeIntegration: false`, exposing only explicit IPC channels via `electron/preload.cjs`.
- **Loopback-Only Local AI**: `llama-server.exe` binds strictly to `127.0.0.1` on an ephemeral OS-assigned port and requires a freshly generated per-launch random `--api-key` passed only from the Electron main process (`electron/localAi.cjs`).
- **No Bundled OAuth Secrets**: Public releases contain no embedded Google OAuth Client IDs or Client Secrets.
- **No Dynamic Code Evaluation**: Inline math expressions are evaluated with a custom recursive-descent parser (`src/core/utils/mathExpression.ts`), never `eval()` or `new Function()`.

---

## 5. Threat Model Summary

| Protected Against | Notes / User Responsibility |
| :--- | :--- |
| Cloud storage breach (Google Drive compromise) | Strong — attacker only obtains AES-256-GCM ciphertext protected by 600k-iteration PBKDF2. |
| Statement leakage to external AI APIs | Strong — Local AI runs 100% offline on `127.0.0.1`; zero statement text or images leave your machine. |
| Accidental overwrite / bad bulk edit | Mitigated by conflict detection, 10 rolling encrypted backups, and one-click statement batch undo. |
| Forgotten master passphrase | Mitigated by the offline 160-bit Emergency Recovery Key — store it safely (e.g., password manager or printed copy). |
| Compromised host OS / keylogger while unlocked | Out of scope for any client-side app; keep OS patched and enable inactivity auto-lock. |
