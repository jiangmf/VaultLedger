# Architecture & Data Model

VaultLedger is a **zero-backend**, client-side application built with React 18, TypeScript, Vite 5, Tailwind CSS, Zustand, and Recharts, optionally wrapped inside an Electron 31 desktop shell for loopback OAuth PKCE and local GPU AI inference.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
  UI["React UI (Web / Electron Renderer)"]
  Store["Zustand Store (useVaultStore)"]
  Crypto["WebCrypto Envelope (AES-256-GCM + PBKDF2)"]
  Adapters["Storage Adapters"]
  GDrive["Google Drive (drive.file)"]
  IDB["Local IndexedDB"]
  Demo["Demo Sandbox (In-Memory)"]
  IPC["Electron Preload IPC (window.vaultElectron)"]
  OAuth["Loopback OAuth PKCE (googleOAuth.cjs)"]
  LocalAI["Local AI Sidecar (localAi.cjs -> llama-server)"]

  UI --> Store
  Store --> Crypto
  Crypto --> Adapters
  Adapters --> GDrive
  Adapters --> IDB
  Adapters --> Demo

  UI --> IPC
  IPC --> OAuth
  IPC --> LocalAI
```

---

## 2. Module Boundaries

### Core Layer (`src/core/`)
- **`crypto/envelope.ts`**: Pure WebCrypto implementation of `vault.enc.json` encryption/decryption, passphrase wrapping, and emergency recovery key wrapping.
- **`storage/`**: Pluggable `StorageAdapter` interface implemented by:
  - `GoogleDriveAdapter` (`googleDrive.ts`) — stores `FinancialTracker/vault.enc.json` and up to 10 rolling backups in `FinancialTracker/backups/`, with ETag/modifiedTime conflict detection.
  - `LocalIndexedDbAdapter` (`localIndexedDb.ts`) — stores the exact same AES-256-GCM envelope inside browser/Electron IndexedDB.
  - `DemoAdapter` (`demoAdapter.ts`) — in-memory sandbox seeded with synthetic 2-year Canadian Net Worth and Expense data (`createDemoVaultDocument()`).
- **`store/useVaultStore.ts`**: Single source of truth for vault lifecycle (`unauthenticated` → `needs-setup` / `locked` → `unlocked`), auto-save debouncing (1,200 ms), rolling backups, and all Net Worth + Expense mutations.
- **`types/vault.ts`**: Canonical TypeScript definitions for `VaultDocument` (`schemaVersion: 1`) and `getExpenseModuleData()` lazy initialization/migration helper.
- **`ai/localAiClient.ts`**: Typed wrapper over `window.vaultElectron.localAi` with graceful fallback when running in a standard web browser.
- **`utils/`**: Safe recursive-descent math expression parser (`mathExpression.ts`), CAD/date formatters (`format.ts`), CSV export helpers (`export.ts`), and Net Worth CSV importers (`csvImport.ts`, `contributionCsvImport.ts`).

### Feature 1 — Net Worth Tracker (`src/features/net-worth/`)
- **Pages**: `DashboardPage`, `BalancesPage`, `AccountsPage`, `InvestmentsPage`, `VaultSettingsPage`
- **Calculations**: Pure functions in `snapshots.ts`, `contributionRoom.ts`, `pnl.ts`, and `insights.ts` tested by `calculations.test.ts`.

### Feature 2 — Expense Tracker (`src/features/expenses/`)
- **Pages**: `ExpensesDashboardPage`, `TransactionsPage`, `CategoriesRulesPage`
- **Components**: `StatementImportModal` (3-step queue → local parse/classify → review/commit) and `ManageSourcesList` (shared Card & Source rename/merge/remove UI).
- **Ingestion Pipeline (`ingestion/`)**:
  - `csvStatementParser.ts` — delimiter/encoding detection, header/headerless heuristic column & sign mapping, flexible date/currency parsing.
  - `pdfRenderer.ts` — `pdfjs-dist@4.8.69` page text extraction, text item coordinates, and high-res canvas rendering.
  - `pdfStatementPeriod.ts` — all-page billing period detection & year-crossing date reconciliation.
  - `pdfPageTriage.ts` — skips boilerplate/legal/cover pages while preserving transaction and scanned image pages.
  - `pdfTextTableExtractor.ts` — deterministic row extraction for native-text PDFs with wrapped lines, refunds, bilingual transfers, and same-day duplicate preservation.
  - `pdfIconExtractor.ts` — pixel-exact gap cropping, ink-density blank rejection, `20×20` glyph template clustering, and 96×96px merchant-free contact sheet builder.
  - `aiStatementExtractor.ts` — structured JSON prompts for Local AI (contact sheet icon labeling, vision fallback strip extraction, and reason-first merchant classification).
  - `merchantNormalization.ts` — payment processor/city/store stripping, user rule matching, Canadian keyword fallback, non-spending detection, and multiset deduplication.
  - `statementPipeline.ts` — orchestrates CSV and PDF pipelines with cross-file session caches.
- **Calculations (`calculations/`)**:
  - `analytics.ts` — period window resolution, KPIs, category breakdown, stacked monthly trends, top merchants, and multi-year Year-over-Year (`computeYearOverYearComparison`) analytics.
  - `recurring.ts` — cadence- and category-aware recurring charge detector with active-first prioritization and per-card statement recency.
  - `insights.ts` — MoM spikes, same-month YoY, overall YoY pace, YoY category movers, active recurring summary, and netted refunds.

### System Layer (`src/features/system/` & `electron/`)
- **`LocalAiPage.tsx`**: Hardware/VRAM inspector, model preset selector (`Qwen3-VL-8B` / `Qwen3-VL-4B`), backend picker (`CUDA` / `Vulkan` / `CPU`), one-click downloader with progress bar, and manual Start/Stop/Uninstall controls.
- **`electron/main.cjs` & `preload.cjs`**: Hardened Electron shell (`contextIsolation: true`, `nodeIntegration: false`) exposing only narrow IPC methods on `window.vaultElectron`.

---

## 3. Vault Document Schema (`schemaVersion: 1`)

All user data is serialized as a single JSON object inside the encrypted AES-256-GCM payload:

```ts
interface VaultDocument {
  schemaVersion: 1;
  vaultId: string;
  revision: number;
  currency: 'CAD';
  updatedAt: string;
  preferences: {
    autoLockMinutes: number;
    theme?: 'dark' | 'light';
  };
  modules: {
    netWorth: {
      accounts: Account[];
      snapshots: BalanceSnapshot[];
      contributionRooms: ContributionRoomConfig[];
      investmentTransactions: InvestmentTransaction[];
    };
    expenses?: {
      categories: ExpenseCategory[];
      transactions: ExpenseTransaction[];
      merchantRules: MerchantCategoryRule[];
      importBatches: StatementImportBatch[];
    };
  };
}
```

### Design Highlights
- **Backward Compatibility**: `modules.expenses` is optional so any v1 vault created before Feature 2 loads without a breaking migration. `getExpenseModuleData()` lazily initializes default categories and transparently upgrades untouched defaults while respecting user customizations.
- **Decoupled Expense Sources**: `ExpenseTransaction.sourceLabel` is a standalone string (e.g., `"Amex Cobalt"`) rather than an `Account.id` reference, so users can track any card or bank statement without cluttering their Net Worth account list.
- **No Raw Statements Stored**: Raw PDFs and CSVs are processed strictly in memory and discarded after review; only normalized `ExpenseTransaction` records and lightweight `StatementImportBatch` metadata are committed to the vault.
