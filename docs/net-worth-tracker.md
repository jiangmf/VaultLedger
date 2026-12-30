# Net Worth & Canadian Registered Accounts Guide

Feature 1 of VaultLedger provides a structured, snapshot-based net worth tracker tailored to Canadian personal finance (`CAD`, `TFSA`, `FHSA`, `RRSP`, `Margin`, Banking, and Liabilities).

---

## 1. Accounts & Tags (`Accounts` Page)

Organize accounts under three top-level categories:
- **Banking**: `Checking`, `Savings`
- **Investments**: `TFSA`, `FHSA`, `RRSP`, `Margin`, `Insurance Cash Value`
- **Liabilities**: `Credit Card`, `Loan`, `Mortgage`, `Other Liability` (subtracted automatically from total assets)
- **Other Assets**: `Loan Receivable`

Each account supports an optional **institution**, custom **tags** (e.g. `emergency-fund`, `etf`, `monthly-payoff`), notes, and an **Active / Inactive** status:
- Marking an account **Inactive** hides it from new daily balance entry forms while preserving 100% of its historical snapshots, net worth contribution, and realized investment P&L.

---

## 2. Strict Snapshot Daily Balances (`Daily Balances` Page)

- Each `BalanceSnapshot` records exact balances for a given ISO date (`YYYY-MM-DD`) — VaultLedger uses **strict snapshot accounting** (no silent forward-filling of missing accounts that could mask closed accounts or stale balances).
- **Inline Equation Entry**: Every balance and amount field uses `CurrencyExpressionInput` (`src/core/utils/mathExpression.ts`), letting you type plain numbers or arithmetic expressions directly:
  - `1250.50 + 400 - 50`
  - `(500 + 250) * 2`
  - `$1,420.00 + $380.25`
- **Wide-Format CSV History Import**: Bulk-import historical balance sheets formatted as `Date, Account 1, Account 2, ...` with interactive column mapping, on-the-fly account creation (active or inactive), and `Merge` / `Overwrite` / `Skip` conflict strategies.

---

## 3. Canadian Contribution Room & Investment P&L (`Investments & Room` Page)

VaultLedger calculates registered allocation room across tax years using CRA rules (`src/features/net-worth/calculations/contributionRoom.ts`):

- **TFSA**:
  - Unused room carries forward indefinitely.
  - Withdrawals made in year `Y` automatically restore contribution room on **January 1 of year `Y + 1`** (displayed in the "Restores Next Yr" column).
- **FHSA**:
  - Annual new room is tracked per year (e.g., `$8,000`), with carry-forward capped at **`$8,000/year`** and a **`$40,000` lifetime contribution cap**.
  - Withdrawals never restore FHSA room.
- **RRSP**:
  - Tracks annual deduction limit additions per your Notice of Assessment (`NOA`).
  - Supports **First-60-Days attribution**: a contribution dated in Jan–Feb of year `Y` can be attributed to `Tax Year = Y - 1` cleanly.
  - Withdrawals never restore RRSP room.

### Investment P&L (`src/features/net-worth/calculations/pnl.ts`)

For every investment account type (`TFSA`, `FHSA`, `RRSP`, `Margin`), total P&L is computed as:

```text
Net Capital Invested = Cumulative Contributions - Cumulative Withdrawals
Total P&L            = Current Balance - Net Capital Invested
Return %             = Total P&L / Cumulative Contributions
```

Because closed/inactive accounts retain their final withdrawals, realized gains from closed accounts (for example, closing an older TFSA and moving proceeds elsewhere) stay accurately reflected in your lifetime P&L.

---

## 4. Net Worth Dashboard & Exports

- **Net Worth Over Time**: Toggle between total Net Worth and stacked Category Breakdown across `3M`, `6M`, `1Y`, `YTD`, and `ALL`.
- **Per-Account History**: Interactive multi-line chart with clickable legend toggles and an inactive-account visibility switch.
- **Asset Allocation & Insights**: Asset breakdown donut, Biggest Mover, Market Return vs. Capital, Remaining Registered Room, and Next Net Worth Milestone cards.
- **CSV Exports** (on **Vault & Sync**): Export wide-format balances (`vaultledger-balances-*.csv`) and investment contribution/withdrawal flows (`vaultledger-investment-flows-*.csv`).
