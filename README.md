# VaultLedger

**Private, zero-knowledge personal finance for Canadians — Net Worth, Registered Contribution Rooms (`TFSA` / `FHSA` / `RRSP`), and Local-AI Expense Tracking.**

VaultLedger runs 100% client-side as a **standalone Windows desktop app (Electron)** or **web app (React + Vite)** with **no backend server and no third-party telemetry**. Your entire financial vault is encrypted in memory with **AES-256-GCM** before syncing to your own Google Drive (or local IndexedDB), and bank/credit card statements (CSV or PDF) are parsed and categorized **completely offline** using a one-click local vision model (`llama.cpp` + `Qwen3-VL`).

> Want to explore without signing in? Launch the app and click **Demo Sandbox** to test every dashboard, chart, and ledger with synthetic Canadian sample data.

---

## Feature Showcase

### 1. Net Worth & Portfolio Analytics
Track Banking (`Checking`, `Savings`), Investments (`TFSA`, `FHSA`, `RRSP`, `Margin`), and Liabilities (`Credit Card`, `Loan`, `Mortgage`) with strict daily snapshots, inline math equations (`1250.50 + 400 - 50`), inactive account preservation, and automated insights.

![Net Worth Dashboard](docs/screenshots/net-worth-dashboard.png)

### 2. Canadian Registered Contribution Rooms & Investment P&L
Follows CRA contribution room rules across tax years — automatic TFSA next-year withdrawal restoration, FHSA annual (`$8,000`) & lifetime (`$40,000`) carry-forward caps, RRSP first-60-days tax-year attribution, and realized/unrealized P&L (`Current Balance - (Contributions - Withdrawals)`).

![Investments and Contribution Room](docs/screenshots/investments-room.png)

### 3. Expense Tracker & Category-Stacked Spending Trends
Ingest inconsistent CSV exports and PDF credit card statements from any bank or card issuer. View net spending (refunds netted cleanly within their category), interactive category donuts with click-to-drill-down, and monthly spending trends stacked by category.

![Spending Dashboard](docs/screenshots/spending-dashboard.png)

### 4. Year-over-Year Comparison, Insights & Recurring Charge Detection
Compare any two years side by side (`Monthly` overlay, `Cumulative` Jan–Dec spending pace, or `All Years` stacked by category) with automatic apples-to-apples matched-month mode for partial years, ranked **Category YoY Movers**, automated **Spending Insights**, and **Detected Recurring Charges** that prioritize currently active subscriptions and utilities.

![Year-over-Year Comparison and Spending Insights](docs/screenshots/yoy-comparison.png)

### 5. Paginated Expense Ledger & Smart Statement Ingestion
Filter by quick date presets (`Month`, `3M`, `6M`, `12M`, `YTD`, `Year`, `All`, `Custom`), search raw descriptions, sort any column, bulk-reassign categories or card/source labels across pages, rename/merge/remove card labels, and teach persistent merchant rules in one click.

![Expense Transactions Ledger](docs/screenshots/transactions-ledger.png)

---

## Why VaultLedger?

| Capability | How VaultLedger Handles It |
| :--- | :--- |
| **Zero-Knowledge Encryption** | Master passphrase (`PBKDF2-SHA256`, 600,000 iterations) + 160-bit Emergency Recovery Key wrapping a random 256-bit AES-GCM Data Encryption Key. Keys live in memory only and auto-lock on inactivity. |
| **Your Own Cloud Storage** | Syncs a single encrypted `FinancialTracker/vault.enc.json` file (plus up to 10 rolling backups) to your Google Drive using least-privilege `drive.file` scope — or stays 100% local in IndexedDB. |
| **100% Local On-Device AI** | Optional one-click installer in **Local AI Runtime** downloads a private `llama.cpp` server (`CUDA`, `Vulkan`, or `CPU`) + `Qwen3-VL-8B` or `Qwen3-VL-4B` (~5.6–8.2 GB VRAM, tuned for 12 GB GPUs) bound strictly to `127.0.0.1` with a per-session random API key. |
| **High-Accuracy PDF & CSV Parsing** | Scans all PDF pages for billing periods (handling Dec→Jan year boundaries), parses native text tables deterministically, crops pixel-exact merchant category icons into a merchant-free contact sheet to eliminate vision hallucinations, and falls back to rules-only mode when AI is offline. |
| **Full Data Portability** | Export balances CSV, investment flows CSV, expense transactions CSV, or the raw encrypted `.enc.json` vault anytime. |

---

## Quick Start

### Option A: Download Standalone Windows Portable App
Grab the latest `VaultLedger-*-portable.exe` and verify its checksum against `SHA256SUMS.txt` on the [GitHub Releases](https://github.com/jiangmf/VaultLedger/releases) page. No installer or admin privileges required.

### Option B: Run from Source (Web or Desktop)

**Prerequisites:** Node.js `20+` (or `18.16+`) and `npm`.

```bash
git clone https://github.com/jiangmf/VaultLedger.git
cd VaultLedger
npm install
```

Run in your browser:
```bash
npm run dev
```

Run as a standalone Electron desktop app (required for the one-click Local AI Runtime & desktop Google Drive PKCE sign-in):
```bash
# Development mode with hot reload
npm run electron:dev

# Production build inside Electron
npm run electron:start

# Package standalone portable Windows .exe (outputs to release/)
npm run electron:build
```

Run typechecking, unit tests, and production bundle verification:
```bash
npm run typecheck
npm test
npm run build
```

---

## Connecting Google Drive Sync (Optional)

VaultLedger ships with **zero bundled OAuth credentials** so you control your own Google Cloud app and least-privilege `drive.file` access.

1. Enable the **Google Drive API** in [Google Cloud Console](https://console.cloud.google.com/apis/credentials) and configure your OAuth consent screen with `https://www.googleapis.com/auth/drive.file`.
2. Create an OAuth Client ID (**Desktop app** for Electron, or **Web application** for browser dev).
3. Enter your Client ID (and Desktop Client Secret for Electron) in the in-app **Google Drive Setup Wizard** or copy `.env.example` to `.env`.

See [docs/google-drive-setup.md](docs/google-drive-setup.md) for full step-by-step instructions.

---

## Documentation

Full technical and user guides live in the [`docs/`](docs/README.md) directory:

- **[Documentation Index](docs/README.md)** — Full guide overview
- **[Architecture & Data Model](docs/architecture.md)** — Module boundaries, `VaultDocument` schema, Zustand store, storage adapters, and Electron IPC
- **[Security & Zero-Knowledge Encryption](docs/security-and-encryption.md)** — Cryptography specification, key wrapping, recovery keys, backups, and threat model
- **[Net Worth & Registered Accounts Guide](docs/net-worth-tracker.md)** — Accounts, strict snapshots, inline equations, CRA contribution room rules, and investment P&L
- **[Expense Tracker & Statement Ingestion Guide](docs/expense-tracker.md)** — CSV/PDF parsing pipeline, pixel-exact PDF icon clustering, classification precedence, YoY analytics, and recurring detection
- **[Local AI Runtime Guide](docs/local-ai-runtime.md)** — One-click `llama.cpp` + `Qwen3-VL` setup, 12 GB GPU VRAM budgets, cache tuning, and troubleshooting
- **[Google Drive Sync Setup](docs/google-drive-setup.md)** — Desktop PKCE & Web OAuth configuration, local-to-Drive migration, and backup recovery
- **[Development & Releases](docs/development-and-releases.md)** — Testing, Electron packaging, and automated GitHub Releases
- **[AGENTS.md](AGENTS.md)** — Repository guide, architectural invariants, and verification workflow for AI coding agents & contributors
