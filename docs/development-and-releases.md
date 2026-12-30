# Development & Releases

This guide covers local development, testing, Electron desktop packaging, and automated GitHub Releases.

---

## 1. Prerequisites

- **Node.js**: `20.x` recommended (CI runs on Node `20`; `18.16+` also supported)
- **npm**: bundled with Node.js
- **OS**: Web development works on Windows, macOS, and Linux. Electron portable builds and the Local AI Runtime target **Windows x64**.

---

## 2. Local Development Commands

```bash
# Install dependencies
npm install

# Start Vite web dev server (http://localhost:5173)
npm run dev

# Start Electron desktop app with live hot reload
npm run electron:dev

# Build production bundle and launch Electron desktop app
npm run electron:start
```

---

## 3. Typechecking, Testing & Production Build

Always run the full verification suite before committing:

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm test            # Vitest single-run suite (vitest run)
npm run build       # TypeScript check + Vite production bundle (dist/)
```

### Test Suites
- [`src/core/crypto/envelope.test.ts`](../src/core/crypto/envelope.test.ts) — AES-256-GCM encryption/decryption, passphrase & recovery key rotation, tamper rejection
- [`src/features/net-worth/calculations/calculations.test.ts`](../src/features/net-worth/calculations/calculations.test.ts) — strict snapshots, inactive accounts, safe math expressions, CRA `TFSA`/`FHSA`/`RRSP` room math, investment P&L, and CSV imports
- [`src/features/expenses/calculations/expenses.test.ts`](../src/features/expenses/calculations/expenses.test.ts) — merchant normalization, rule priority, multiset deduplication, heterogeneous CSV parsing, PDF period/year-crossing reconciliation, native text extraction, pixel-exact icon clustering, recurring detection, Year-over-Year analytics, YoY insights, and Card/Source store mutations

> **Privacy Rule for Tests**: Keep all test fixtures 100% synthetic. Never commit real merchant store numbers, personal names, card masks, or excerpts from real bank statements.

---

## 4. Packaging a Standalone Windows Portable `.exe`

```bash
# Builds dist/ and packages release/VaultLedger-<version>-portable.exe
npm run electron:build

# Unpacked directory build for fast local smoke testing
npm run electron:pack
```

Packaging configuration lives under `"build"` in [`package.json`](../package.json). Public builds intentionally omit `.env` / Google OAuth credentials so every user configures their own OAuth Client ID via the in-app wizard.

---

## 5. Automated GitHub Releases

[`.github/workflows/release.yml`](../.github/workflows/release.yml) automatically builds and publishes Windows portable releases whenever a `v*` tag is pushed (or via manual `workflow_dispatch`):

```bash
git tag v1.1.0
git push origin v1.1.0
```

The workflow executes:
1. `npm ci` on `windows-latest` with Node `20`
2. `npm run typecheck` and `npm test`
3. `npm run electron:build` → `release/VaultLedger-<version>-portable.exe`
4. SHA-256 checksum generation → `release/SHA256SUMS.txt`
5. GitHub Release publication attaching both the `.exe` and `SHA256SUMS.txt` with auto-generated release notes.
