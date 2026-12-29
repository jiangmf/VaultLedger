# VaultLedger — Zero-Knowledge Encrypted Financial Tracker

A client-side React + TypeScript PWA for tracking Canadian net worth, daily account balances, yearly registered contribution rooms (`TFSA`, `FHSA`, `RRSP`), and investment P&L — encrypted client-side with **AES-256-GCM** before syncing to your own Google Drive.

## Key Features (Feature 1 — Net Worth Tracker)

- **Zero-Knowledge Encryption**: Master passphrase (`PBKDF2-SHA256`, 600,000 iterations) + downloadable 160-bit Emergency Recovery Key wrapping a random 256-bit AES-GCM Data Encryption Key. Keys stay in memory only per session.
- **Google Drive Sync (`drive.file` scope)**: Stores `FinancialTracker/vault.enc.json` plus up to 10 rolling encrypted backups in `FinancialTracker/backups/`, with conflict detection and seamless token re-authentication. Also supports Local Encrypted Vault (IndexedDB) and an interactive Demo Sandbox.
- **Accounts & Tags**: Track Banking (`Checking`, `Savings`), Investments (`TFSA`, `FHSA`, `RRSP`, `Margin`), and Liabilities (`Credit Card`, `Loan`, `Mortgage`, `Other Liability`) with custom tags and institutions.
- **Strict Snapshot Daily Balances & Inactive Accounts**: Inactive accounts are hidden from new daily balance entries while preserving all historical snapshot balances and realized investment P&L.
- **Inline Equation Entry**: Type plain numbers or simple equations (e.g. `100+200+300`, `$1,250.50 + 400 - 50`, `(500 + 250) * 2`) directly into balance and amount fields.
- **Wide-Format CSV Balance History Importer**: Import existing spreadsheets in `Date, Account 1, Account 2, ...` format with column-to-account mapping, on-the-fly account creation (active or inactive), and Merge/Overwrite/Skip conflict handling.
- **Contribution Room & Investment P&L**: Manual per-year contribution room tracking for `TFSA`, `FHSA`, and `RRSP`; contribution/withdrawal ledger (with optional `Tax Year` for RRSP first-60-days); total P&L (`Current Balance - (Contributions - Withdrawals)`) per account and aggregated by account type.
- **Analytics Dashboard**: Total Net Worth & category breakdown over time, per-account history with clickable legend & inactive toggle, asset allocation donut, contribution room progress bars, capital vs. value P&L chart, and automated insights.

## Quick Start

### Web App
```bash
npm install
npm run dev
```

### Standalone Electron Desktop App (Windows)
```bash
# Run in desktop dev mode (hot reload)
npm run electron:dev

# Run production build inside Electron
npm run electron:start

# Package standalone portable Windows .exe (outputs to release/)
npm run electron:build
```

### Automated GitHub Releases
Pushing a version tag (e.g., `v1.0.0`) automatically triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which runs typechecking and unit tests, packages the standalone Windows portable `.exe`, generates `SHA256SUMS.txt`, and publishes a GitHub Release with auto-generated release notes:

```bash
git tag v1.0.0
git push origin v1.0.0
```

You can also trigger a build (or draft release) manually from the **Actions → Build & Publish Electron Release → Run workflow** button. Public release builds intentionally bundle no Google OAuth credentials — users configure their own Client ID/Secret inside the in-app **Google Drive Setup Wizard**.

Run tests & build:

```bash
npm test
npm run build
```

## Connecting Google Drive (Zero-Backend OAuth 2.0)

1. Open [Google Cloud Console → APIs & Services](https://console.cloud.google.com/apis/credentials) and enable the **Google Drive API**.
2. Configure the **OAuth consent screen** (add yourself as a Test User) and include the `https://www.googleapis.com/auth/drive.file` scope.
3. Create an **OAuth Client ID**:
   - **For Standalone Electron Desktop App**: choose Application type **Desktop app** (loopback `http://127.0.0.1` is automatic; sign-in opens securely in your system browser via PKCE). Copy both the **Client ID** and **Client Secret**.
   - **For Web Browser**: choose Application type **Web application** and add your app origin (e.g., `http://localhost:5173`) under **Authorized JavaScript origins**.
4. Either put them in `.env` (`VITE_GOOGLE_CLIENT_ID` / `VITE_GOOGLE_CLIENT_SECRET`, see `.env.example`) or enter them directly in the in-app **Google Drive Setup Wizard**.
