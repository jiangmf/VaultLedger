# VaultLedger Documentation

Welcome to the VaultLedger documentation hub. Each guide below documents the live implementation across the web app, Electron desktop shell, cryptography layer, and local AI runtime.

## Guides

| Document | Audience | What It Covers |
| :--- | :--- | :--- |
| **[Architecture & Data Model](architecture.md)** | Developers & Contributors | High-level system architecture, module boundaries, `VaultDocument` v1 schema, Zustand store, storage adapters, and Electron IPC bridge |
| **[Security & Zero-Knowledge Encryption](security-and-encryption.md)** | Users & Security Reviewers | AES-256-GCM envelope format, PBKDF2-SHA256 key derivation, 160-bit recovery key wrapping, session memory lifecycle, conflict detection, and rolling backups |
| **[Net Worth & Registered Accounts](net-worth-tracker.md)** | Users & Developers | Account types & tags, strict daily balance snapshots, inactive account preservation, inline equation input, CRA `TFSA`/`FHSA`/`RRSP` room math, and investment P&L |
| **[Expense Tracker & Statement Ingestion](expense-tracker.md)** | Users & Developers | Heterogeneous CSV & PDF ingestion pipeline, billing period & year-crossing reconciliation, pixel-exact PDF icon clustering, classification precedence, YoY analytics, recurring detection, and Card/Source management |
| **[Local AI Runtime](local-ai-runtime.md)** | Desktop Users & Developers | Self-contained `llama.cpp` sidecar, one-click Windows setup, `Qwen3-VL-8B` vs `Qwen3-VL-4B` presets for 12 GB GPUs, VRAM/cache management, and troubleshooting |
| **[Google Drive Sync Setup](google-drive-setup.md)** | Users | Creating a zero-backend Google Cloud OAuth Client ID for Desktop (PKCE) or Web, least-privilege `drive.file` scope, migrating local vaults to Drive, and restoring backups |
| **[Development & Releases](development-and-releases.md)** | Developers & Maintainers | Local web/Electron dev workflow, Vitest unit tests, Windows portable packaging, and GitHub Actions release pipeline |

## Related Files

- **[README.md](../README.md)** — Project overview, feature showcase with screenshots, and quick start
- **[AGENTS.md](../AGENTS.md)** — Concise architectural invariants and workflow guide for AI coding agents and contributors
