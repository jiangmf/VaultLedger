# Expense Tracker & Statement Ingestion Guide

Feature 2 adds a standalone, privacy-first **Expense Tracker** supporting heterogeneous CSV and PDF bank/credit card statements, optional on-device vision LLM classification, multi-year Year-over-Year analytics, and recurring bill detection.

---

## 1. Statement Ingestion Pipeline (`StatementImportModal`)

Drop one or multiple `.csv` or `.pdf` files from different financial institutions into the upload queue. Every file runs locally in a 3-step workflow (**Upload Queue → Local Parse & Classify → Review & Commit**).

### CSV Ingestion (`csvStatementParser.ts`)
- Auto-detects delimiters (`,`, `;`, `\t`), UTF-8 BOM, header vs. headerless Canadian bank exports (e.g., `Date, Description, Debit, Credit, Balance`), single signed amount columns, accounting parentheses `($45.50)`, and `CR`/`DR` markers.
- Supports manual column & sign convention overrides right inside the Review screen (`Adjust CSV Columns / Signs`) when a bank uses an unusual layout.
- Maps institution-supplied category columns via exact match and synonym lookup (`CSV_CATEGORY_SYNONYMS`).

### PDF Ingestion (`pdfStatementPeriod.ts`, `pdfPageTriage.ts`, `pdfTextTableExtractor.ts`, `pdfIconExtractor.ts`, `aiStatementExtractor.ts`)
PDF credit card statements vary wildly across issuers (dates without years, wrapped descriptions, bilingual transfer rows, and tiny merchant category icons). VaultLedger handles them in **4 deterministic-first passes**:

1. **All-Page Billing Period & Metadata Scan**:
   - Scans text from *all* pages first (including Page 1 summaries where the year appears) to extract exact `periodStart` / `periodEnd` / `statementYear` and institution hints.
   - Reconciles every transaction date against the statement period — accurately resolving **December → January year crossings** and overriding hallucinated years.
2. **Page Triage**:
   - Skips legal disclosures, interest tables, and cover-only summary pages while keeping transaction pages and image-only scanned pages.
3. **Deterministic Native Text Extraction + Pixel-Exact Icon Clustering**:
   - On native-text PDFs, rows are parsed deterministically from the PDF text layer (handling wrapped multi-line descriptions, `CR`/negative refunds, bilingual payments/transfers, and legitimate same-day duplicate charges).
   - When a page has an icon column between the dates and description, `pdfIconExtractor.ts` crops the **exact pixel gap** on the full-resolution rendered canvas, rejects blank gaps by ink density (eliminating hallucinated icons on icon-less rows), normalizes ink to `20×20` glyph templates, clusters identical icons across the page/session, and sends only 1–4 unique **96×96 px upscaled tiles** on a **merchant-free contact sheet** to the local VLM (`identifyIconContactSheetWithAi`).
   - Icon templates are cached across multi-PDF queues so subsequent pages/statements reuse labels with zero extra vision calls.
   - Scanned/image-only PDFs automatically fall back to overlapping high-resolution strip extraction with cross-strip multiset deduplication.
4. **Reason-First Classification & Session Caching**:
   - Unknown merchants are classified in compact text batches (`classifyMerchantsBatchWithAi`) using a short reasoning rationale + category ID, cached across the entire multi-file import session.

---

## 2. Classification Precedence & Deduplication

Each imported row resolves its category using strict priority:

1. **User-Learned Merchant Rules** (`exact` match first, then longest `contains` match)
2. **Institution CSV Category Column** (when provided in CSV)
3. **PDF Category Icon** (verified pixel-cropped icon + institution legend)
4. **Local AI Merchant Classification** (reason-first on-device LLM)
5. **Deterministic Canadian Keyword Fallback** (`classifyByKeywords` — works even when Local AI is not installed)

### Non-Spending & Multiset Deduplication
- Credit card payments (`PAYMENT - THANK YOU`, `PAIEMENT - MERCI`), internal bank transfers (`TRSF FROM/DE ACCT/CPT`), and payroll deposits are automatically flagged as `non_spending` and unchecked by default.
- Multiset duplicate detection (`flagMultisetDuplicates`) matches `date | normalizedMerchant | cents | type | sourceLabel` using counts — so if you bought two identical `$4.75` coffees on the same day and one is already in your vault, only the first is flagged as a duplicate.

### Review Screen Controls
- Fixed-column multi-file tab grid (no layout jump when switching statements) with per-file **Card / Institution Label**, detected **Period**, dynamic **Year override** dropdown, and **Signal filter** (`All`, `Selected`, `Duplicates`, `Non-Spending`, `Uncategorized`, `Rule`, `PDF Icon`, `Local AI`, `CSV`, `Keyword`).
- Editing any row's category offers one-click **Remember Rule** and auto-propagates matching merchants across all staged files in the batch.

---

## 3. Spending Dashboard & Year-over-Year Analytics (`ExpensesDashboardPage`)

- **Quick Period Bar**: `Month`, `3M`, `6M`, `12M`, `YTD`, `All`, `Custom` + Card/Source filter.
- **KPI Strip**: Net Spending (with MoM delta and same-month YoY delta when viewing a single month), Daily Average Spend, Activity & Refunds netted, and Largest Single Purchase.
- **Spending by Category Donut**: Refunds are netted within their category; click any slice or row to drill directly into the Transactions ledger.
- **Monthly Spending Trend**: Always stacked by category across the active period (full range for `3M`/`6M`/`12M`/`YTD`/`All`/`Custom`; trailing 6 months for `Month`) with a combined total + per-category hover tooltip.
- **Year-over-Year Comparison** (when 2+ years exist):
  - Select any two years (`2026 vs 2025`, etc.) with automatic **Same Months** vs. **Full Year** toggle for fair partial-year pacing.
  - Three chart modes: **Monthly** Jan–Dec overlay, **Cumulative** Jan–Dec spending pace curve, and **All Years** stacked by category + multi-year pace table.
  - **Category YoY Movers**: Ranked by largest dollar swing with click-to-drill-down.
- **Spending Insights**: Automated cards for MoM spikes, same-month YoY, overall YoY pace, biggest YoY category increase/savings, active recurring total, netted refunds, and uncategorized reminders.
- **Detected Recurring Charges** (`recurring.ts`):
  - Detects monthly and 30-day billing cycles across subscriptions, utilities, and housing — robust against occasional add-on spikes (e.g., domain renewals), reward-points discounts, and plan/rate changes.
  - Prioritizes **currently active** subscriptions (`Active` vs `All` view) using both global recency (50 days) and per-card latest statement close dates.

---

## 4. Transactions Ledger, Rules & Card/Source Management

- **Paginated Transactions Page** (`TransactionsPage.tsx`):
  - Quick date bar (`Month`, `3M`, `6M`, `12M`, `YTD`, `Year` with quick year pills, `All`, `Custom`).
  - Client-side pagination (`25 / 50 / 100 / 250` rows/page, default `50`) and sorting on `Date`, `Merchant`, `Category`, `Source`, and `Amount`.
  - Bulk selection across pages (`Select all N matching`) for bulk **Category**, bulk **Card / Source**, **Exclude/Restore**, or **Delete**.
  - **Import Batches** modal to inspect or undo any past import in one click.
  - **Cards / Sources** management (also available under **Categories & Rules → Cards & Sources**) to **Rename**, **Merge** (rename into an existing source), or **Remove** card/source labels safely without deleting transactions.
- **Categories & Rules Page** (`CategoriesRulesPage.tsx`):
  - Add, edit, recolor, or safely delete/reassign flat spending categories (`Groceries`, `Restaurants`, `Housing & Rent`, `Utilities & Telecom`, `Transit & Gas`, `Shopping`, `Entertainment`, `Subscriptions`, `Travel`, `Health & Fitness`, `Education & Work`, `Gifts & Donations`, `Fees & Interest`, `Uncategorized`).
  - Manage persistent merchant rules and re-apply them across all (or only uncategorized) transactions anytime.
