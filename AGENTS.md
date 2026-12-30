# AGENTS.md — VaultLedger Contributor & AI Agent Guide

This file documents VaultLedger's architecture, non-negotiable invariants, tooling constraints, and verification workflow for AI coding agents and human contributors.

---

## 1. Project Summary

VaultLedger is a **zero-knowledge, client-side personal finance application** targeting Canadian users, packaged both as a **Vite + React PWA** and a **standalone Windows Electron desktop app**.

It contains two decoupled financial modules sharing one encrypted vault (`VaultDocument`, `schemaVersion: 1`):
1. **Feature 1 — Net Worth Tracker** (`src/features/net-worth/`): Accounts, strict daily balance snapshots, inline math equations, Canadian registered contribution rooms (`TFSA`, `FHSA`, `RRSP`), investment P&L, and analytics.
2. **Feature 2 — Expense Tracker** (`src/features/expenses/`): Multi-institution CSV & PDF statement ingestion, optional on-device vision LLM classification (`llama.cpp` + `Qwen3-VL`), persistent merchant rules, Spending Dashboard with Year-over-Year analytics, recurring charge detection, and paginated ledger.

---

## 2. Tech Stack & Environment Constraints

- **Frontend**: React `18.3`, TypeScript `5.6`, Vite `5.4`, Tailwind CSS `3.4`, Zustand `5.0`, Recharts `2.13`, `lucide-react`
- **PDF Rendering**: `pdfjs-dist` pinned to **`4.8.69`** (do not upgrade to v5+ without verifying Vite 5 + Node 18/20 compatibility)
- **Testing**: Vitest `2.1` (`npm test` runs `vitest run`)
- **Desktop**: Electron `31.7` + `electron-builder` `24.13` (Windows x64 portable target)
- **CI Runtime**: `.github/workflows/release.yml` runs on **Node `20`** (`windows-latest`). Keep all runtime and build code compatible with Node `18.16+` / `20+`.
- **Windows Shell**: On Windows machines using PowerShell 5.1, avoid bash-only `&&` / `||` chains; use `;` with `$LASTEXITCODE` checks.

---

## 3. Repository Layout

```text
VaultLedger/
├── electron/                        # Electron main process, preload bridge, OAuth PKCE, local AI sidecar
│   ├── main.cjs                     # Window lifecycle, IPC handlers, CSP, clean shutdown
│   ├── preload.cjs                  # window.vaultElectron contextBridge (OAuth + Local AI IPC)
│   ├── googleOAuth.cjs              # Desktop loopback (127.0.0.1) OAuth 2.0 + PKCE flow
│   └── localAi.cjs                  # Private llama.cpp + Qwen3-VL downloader, GPU probe, HTTP proxy
├── src/
│   ├── App.tsx                      # Top-level route switcher & Vault unlock gate
│   ├── components/
│   │   ├── layout/                  # AppShell (sidebar/theme), AuthVaultGate, RecoveryKeyModal
│   │   └── ui/                      # Badge, CurrencyExpressionInput, Modal
│   ├── core/
│   │   ├── ai/localAiClient.ts      # Renderer IPC wrapper for Electron Local AI bridge
│   │   ├── crypto/envelope.ts       # AES-256-GCM + PBKDF2-SHA256 (600k) + Recovery Key wrapping
│   │   ├── storage/                 # StorageAdapter, GoogleDriveAdapter, LocalIndexedDbAdapter, DemoAdapter
│   │   ├── store/useVaultStore.ts   # Single Zustand store for vault lifecycle & all mutations
│   │   ├── types/vault.ts           # VaultDocument v1 schema, ExpenseModuleData, default categories
│   │   └── utils/                   # mathExpression.ts (safe parser), export.ts, format.ts, csvImport.ts
│   ├── features/
│   │   ├── net-worth/               # Feature 1 pages, modals, and pure calculation modules
│   │   ├── expenses/
│   │   │   ├── calculations/        # analytics.ts (incl. YoY), insights.ts, recurring.ts, expenses.test.ts
│   │   │   ├── components/          # StatementImportModal.tsx, ManageSourcesList.tsx
│   │   │   ├── ingestion/           # CSV parser, PDF renderer/triage/period/native table/icon cropper/AI extractor
│   │   │   └── pages/               # ExpensesDashboardPage.tsx, TransactionsPage.tsx, CategoriesRulesPage.tsx
│   │   └── system/pages/LocalAiPage.tsx
├── docs/                            # Comprehensive technical & user documentation + Demo Mode screenshots
├── .github/workflows/release.yml    # Automated tag/manual Windows portable Electron release workflow
└── vitest.setup.mjs                 # WebCrypto polyfill setup for Vitest
```

---

## 4. Non-Negotiable Architectural Invariants

1. **Zero-Knowledge & Privacy**:
   - **Never** persist plaintext financial data, master passphrases, recovery keys, DEKs, or raw bank PDFs/CSVs to `localStorage`, `sessionStorage`, cookies, logs, or unencrypted disk files.
   - **Never** embed raw uploaded statements inside `vault.enc.json` — only structured transaction records and batch metadata are persisted.
   - **Never** bundle private OAuth credentials or secrets in source files or release builds.

2. **Strict Zero-PII Policy in Code, Tests, Docs & Screenshots**:
   - Never include real personal names, card masks, account numbers, store numbers, or real statement excerpts in unit tests, comments, AI prompts, fixtures, or documentation.
   - All screenshots committed under `docs/screenshots/` must be captured strictly from **Demo Sandbox** mode (`createDemoVaultDocument()`).

3. **Production Vault Backward Compatibility (`schemaVersion: 1`)**:
   - `VaultDocument.modules.expenses` is **optional** on `schemaVersion: 1` so existing encrypted production vaults without expenses unlock and upgrade seamlessly.
   - Always access expense data via `getExpenseModuleData(doc)` in `src/core/types/vault.ts` (which initializes defaults and transparently upgrades untouched default categories without disturbing user-customized categories).

4. **Module Decoupling**:
   - Feature 2 (Expenses) is intentionally decoupled from Feature 1 (Net Worth). Expense transactions carry standalone `sourceLabel` strings (e.g., `"Amex Cobalt"`, `"TD Cash Back Visa"`) rather than foreign keys into `modules.netWorth.accounts`.

5. **Safe Expression Parsing**:
   - Never use `eval()` or `new Function()` anywhere. All inline equation inputs must route through `src/core/utils/mathExpression.ts` (recursive-descent parser).

6. **Local AI Sidecar Security & Stability (`electron/localAi.cjs`)**:
   - `llama-server.exe` must bind exclusively to `127.0.0.1` on an ephemeral port and require a per-launch random `--api-key`.
   - Keep `cache_prompt: false`, `--cache-ram 0`, and `--ctx-checkpoints 0` (when supported by the installed binary) plus idle unload and periodic worker recycling to prevent VRAM/KV-cache degradation across multi-PDF batches on 12 GB GPUs.
   - Renderer code must never call `http://127.0.0.1:<port>` directly — always route through Electron IPC (`window.vaultElectron.localAi`).

7. **PDF Icon & Date Accuracy Pipeline**:
   - Always scan all pages' text first (`extractStatementPeriodFromPages`) to establish statement billing period and year-crossing boundaries before parsing rows (`reconcileDateToPeriod`).
   - On native-text PDFs, parse rows deterministically (`extractNativePdfTextRows`) and extract icons via pixel-exact coordinate gap cropping + `20×20` template clustering + merchant-free contact sheet (`pdfIconExtractor.ts` + `identifyIconContactSheetWithAi`). Do **not** revert to downscaled full-page icon scanning (it causes ViT token loss and merchant-driven hallucinations).

8. **UI & Styling Conventions**:
   - Use the semantic theme tokens (`bg-surface`, `bg-surface-subtle`, `text-ink-primary`, `text-ink-secondary`, `text-ink-muted`, `border-border-subtle`) so both Dark and Light modes stay legible.
   - Style Recharts tooltips explicitly with high-contrast dark surfaces (`#0f172a` background, `#f8fafc` text) or custom tooltip components (`CategoryPieTooltip`, `StackedCategoryTooltip`) so hover states stay readable in both themes.
   - Preserve `scrollbarGutter: 'stable'` on `Modal.tsx` and fixed-column grids for multi-file tabs so UI controls never jump when row counts change.

---

## 5. Common Commands & Verification Checklist

Before committing any change, run and verify all three checks:

```bash
npm run typecheck   # tsc --noEmit (zero errors)
npm test            # vitest run (all suites pass)
npm run build       # tsc --noEmit && vite build (clean production bundle)
```

For Electron or Local AI changes, also smoke-test:
```bash
npm run electron:start
```

### Git Workflow
- Use Conventional Commits: `<type>(<optional-scope>): <imperative summary>` (`feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `chore`).
- Keep commits atomic and inspect `git status` and `git diff` before staging.
- Never force-push or push to `origin` without explicit approval.
