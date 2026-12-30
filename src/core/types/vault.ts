export type AccountCategory = 'banking' | 'investment' | 'other_asset' | 'liability';

export type BankingSubType = 'checking' | 'savings';
export type InvestmentSubType = 'tfsa' | 'fhsa' | 'rrsp' | 'margin';
export type OtherAssetSubType = 'insurance_cash_value' | 'loan_receivable';
export type LiabilitySubType = 'credit_card' | 'loan' | 'mortgage' | 'other_liability';
export type AccountSubType =
  | BankingSubType
  | InvestmentSubType
  | OtherAssetSubType
  | LiabilitySubType;

export type RegisteredAccountType = 'tfsa' | 'fhsa' | 'rrsp';

export const BANKING_SUBTYPES: { value: BankingSubType; label: string }[] = [
  { value: 'checking', label: 'Checking' },
  { value: 'savings', label: 'Savings' },
];

export const INVESTMENT_SUBTYPES: { value: InvestmentSubType; label: string }[] = [
  { value: 'tfsa', label: 'TFSA' },
  { value: 'fhsa', label: 'FHSA' },
  { value: 'rrsp', label: 'RRSP' },
  { value: 'margin', label: 'Margin' },
];

export const OTHER_ASSET_SUBTYPES: { value: OtherAssetSubType; label: string }[] = [
  { value: 'insurance_cash_value', label: 'Insurance (Cash Value)' },
  { value: 'loan_receivable', label: 'Loan (Amount Lent Out)' },
];

export const LIABILITY_SUBTYPES: { value: LiabilitySubType; label: string }[] = [
  { value: 'credit_card', label: 'Credit Card' },
  { value: 'loan', label: 'Loan' },
  { value: 'mortgage', label: 'Mortgage' },
  { value: 'other_liability', label: 'Other Liability' },
];

export const REGISTERED_ACCOUNT_TYPES: { value: RegisteredAccountType; label: string }[] = [
  { value: 'tfsa', label: 'TFSA' },
  { value: 'fhsa', label: 'FHSA' },
  { value: 'rrsp', label: 'RRSP' },
];

export const SUBTYPE_LABELS: Record<AccountSubType, string> = {
  checking: 'Checking',
  savings: 'Savings',
  tfsa: 'TFSA',
  fhsa: 'FHSA',
  rrsp: 'RRSP',
  margin: 'Margin',
  insurance_cash_value: 'Insurance (Cash Value)',
  loan_receivable: 'Loan (Amount Lent Out)',
  credit_card: 'Credit Card',
  loan: 'Loan',
  mortgage: 'Mortgage',
  other_liability: 'Other Liability',
};

export const CATEGORY_LABELS: Record<AccountCategory, string> = {
  banking: 'Banking',
  investment: 'Investment',
  other_asset: 'Other Assets',
  liability: 'Liability',
};

export function getSubTypesForCategory(
  category: AccountCategory,
): { value: AccountSubType; label: string }[] {
  if (category === 'banking') return BANKING_SUBTYPES;
  if (category === 'investment') return INVESTMENT_SUBTYPES;
  if (category === 'other_asset') return OTHER_ASSET_SUBTYPES;
  return LIABILITY_SUBTYPES;
}

export interface Account {
  id: string;
  name: string;
  institution?: string;
  category: AccountCategory;
  subType: AccountSubType;
  tags: string[];
  notes?: string;
  isActive: boolean;
  createdAt: string;
  deactivatedAt?: string;
}

export interface BalanceSnapshot {
  id: string;
  /** Unique YYYY-MM-DD date string */
  date: string;
  /** Map of accountId -> positive CAD dollar value (liabilities stored positive and subtracted from net worth) */
  balances: Record<string, number>;
  note?: string;
  updatedAt: string;
}

export type InvestmentTransactionType = 'contribution' | 'withdrawal';

export interface InvestmentTransaction {
  id: string;
  /** Investment account type (TFSA, FHSA, RRSP, Margin) */
  accountType: InvestmentSubType;
  /** YYYY-MM-DD */
  date: string;
  /** Defaults to calendar year of date; editable for RRSP first-60-days */
  taxYear: number;
  type: InvestmentTransactionType;
  /** Positive CAD dollar amount */
  amount: number;
  note?: string;
}

export interface ContributionRoomConfig {
  year: number;
  tfsa?: number;
  fhsa?: number;
  rrsp?: number;
  notes?: Partial<Record<RegisteredAccountType, string>>;
}

export interface NetWorthModuleData {
  accounts: Account[];
  snapshots: BalanceSnapshot[];
  investmentTransactions: InvestmentTransaction[];
  contributionRooms: ContributionRoomConfig[];
}

export type ExpenseTransactionType = 'expense' | 'refund';

export type ExpenseClassificationSource =
  | 'rule'
  | 'csv_category'
  | 'pdf_icon'
  | 'ai_name'
  | 'keyword'
  | 'manual';

export interface ExpenseCategory {
  id: string;
  name: string;
  color: string;
  icon?: string;
  isDefault?: boolean;
  isArchived?: boolean;
}

export interface ExpenseTransaction {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** Cleaned merchant display name (e.g., "Loblaws", "Netflix") */
  merchant: string;
  /** Original raw statement description preserved for audit & deduplication */
  rawDescription: string;
  /** Positive CAD dollar amount (refunds subtract from net spending) */
  amount: number;
  type: ExpenseTransactionType;
  categoryId: string;
  /** Standalone card/institution label (decoupled from Feature 1 accounts) */
  sourceLabel: string;
  note?: string;
  /** Links to StatementImportBatch.id for one-click batch undo */
  importBatchId?: string;
  classificationSource: ExpenseClassificationSource;
  /** Optional 0..1 confidence from AI or heuristic */
  confidence?: number;
  /** True if excluded from spending totals */
  excluded?: boolean;
  createdAt: string;
}

export interface MerchantCategoryRule {
  id: string;
  /** Normalized merchant match key (lowercase, noise stripped) */
  pattern: string;
  /** Human-readable label shown in the Rules manager */
  displayPattern: string;
  matchType: 'exact' | 'contains';
  categoryId: string;
  /** Optional clean merchant display name applied when matched */
  normalizedMerchant?: string;
  createdAt: string;
  updatedAt: string;
}

export interface StatementImportBatch {
  id: string;
  fileName: string;
  fileType: 'csv' | 'pdf';
  sourceLabel: string;
  parserMode: 'local-ai-vision' | 'local-ai-csv' | 'rules-only';
  importedAt: string;
  importedCount: number;
  skippedCount: number;
}

export interface ExpenseModuleData {
  categories: ExpenseCategory[];
  transactions: ExpenseTransaction[];
  merchantRules: MerchantCategoryRule[];
  importBatches: StatementImportBatch[];
}

export const UNCATEGORIZED_CATEGORY_ID = 'cat_uncategorized';

export const DEFAULT_EXPENSE_CATEGORIES: ExpenseCategory[] = [
  { id: 'cat_groceries', name: 'Groceries', color: '#10b981', icon: 'shopping-cart', isDefault: true },
  { id: 'cat_dining', name: 'Restaurants', color: '#f59e0b', icon: 'utensils', isDefault: true },
  { id: 'cat_housing', name: 'Housing & Rent', color: '#6366f1', icon: 'home', isDefault: true },
  { id: 'cat_utilities', name: 'Utilities & Telecom', color: '#38bdf8', icon: 'zap', isDefault: true },
  { id: 'cat_transit', name: 'Transit & Gas', color: '#14b8a6', icon: 'car', isDefault: true },
  { id: 'cat_shopping', name: 'Shopping', color: '#ec4899', icon: 'shopping-bag', isDefault: true },
  { id: 'cat_entertainment', name: 'Entertainment', color: '#a855f7', icon: 'tv', isDefault: true },
  { id: 'cat_subscriptions', name: 'Subscriptions', color: '#c084fc', icon: 'repeat', isDefault: true },
  { id: 'cat_travel', name: 'Travel', color: '#0ea5e9', icon: 'plane', isDefault: true },
  { id: 'cat_health', name: 'Health & Fitness', color: '#22c55e', icon: 'heart', isDefault: true },
  { id: 'cat_education', name: 'Education & Work', color: '#8b5cf6', icon: 'briefcase', isDefault: true },
  { id: 'cat_gifts', name: 'Gifts & Donations', color: '#f97316', icon: 'gift', isDefault: true },
  { id: 'cat_fees', name: 'Fees & Interest', color: '#ef4444', icon: 'receipt', isDefault: true },
  { id: UNCATEGORIZED_CATEGORY_ID, name: 'Uncategorized', color: '#64748b', icon: 'tag', isDefault: true },
];

export function createDefaultExpenseModuleData(): ExpenseModuleData {
  return {
    categories: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ ...c })),
    transactions: [],
    merchantRules: [],
    importBatches: [],
  };
}

export function getExpenseModuleData(doc: VaultDocument | null | undefined): ExpenseModuleData {
  if (!doc?.modules.expenses) {
    return createDefaultExpenseModuleData();
  }
  const existing = doc.modules.expenses;
  const transactions = existing.transactions ?? [];
  const merchantRules = existing.merchantRules ?? [];

  let categories = existing.categories.map((c) => {
    if (c.id === 'cat_dining' && c.name === 'Dining & Coffee') {
      return { ...c, name: 'Restaurants' };
    }
    if (c.id === 'cat_subscriptions' && c.name === 'Subscriptions & Entertainment') {
      return { ...c, name: 'Subscriptions' };
    }
    return c;
  });

  // Add separate Entertainment category if vault came from the old combined default
  const hadCombinedSubEnt = existing.categories.some(
    (c) => c.id === 'cat_subscriptions' && c.name === 'Subscriptions & Entertainment',
  );
  if (hadCombinedSubEnt && !categories.some((c) => c.id === 'cat_entertainment')) {
    const subIdx = categories.findIndex((c) => c.id === 'cat_subscriptions');
    const entCat: ExpenseCategory = {
      id: 'cat_entertainment',
      name: 'Entertainment',
      color: '#a855f7',
      icon: 'tv',
      isDefault: true,
    };
    if (subIdx >= 0) {
      categories = [...categories.slice(0, subIdx), entCat, ...categories.slice(subIdx)];
    } else {
      categories = [...categories, entCat];
    }
  }

  // Drop unused default Personal Care category cleanly
  const personalInUse =
    transactions.some((t) => t.categoryId === 'cat_personal') ||
    merchantRules.some((r) => r.categoryId === 'cat_personal');
  if (!personalInUse) {
    categories = categories.filter((c) => !(c.id === 'cat_personal' && c.name === 'Personal Care'));
  }

  if (!categories.some((c) => c.id === UNCATEGORIZED_CATEGORY_ID)) {
    categories = [
      ...categories,
      { id: UNCATEGORIZED_CATEGORY_ID, name: 'Uncategorized', color: '#64748b', icon: 'tag', isDefault: true },
    ];
  }

  return {
    categories,
    transactions,
    merchantRules,
    importBatches: existing.importBatches ?? [],
  };
}

export interface VaultPreferences {
  autoLockMinutes: number;
}

export interface VaultDocument {
  schemaVersion: 1;
  vaultId: string;
  revision: number;
  currency: 'CAD';
  updatedAt: string;
  preferences: VaultPreferences;
  modules: {
    netWorth: NetWorthModuleData;
    expenses?: ExpenseModuleData;
  };
}

export function createEmptyVaultDocument(vaultId?: string): VaultDocument {
  const now = new Date().toISOString();
  const currentYear = new Date().getFullYear();
  return {
    schemaVersion: 1,
    vaultId: vaultId ?? generateId('vault'),
    revision: 1,
    currency: 'CAD',
    updatedAt: now,
    preferences: {
      autoLockMinutes: 15,
    },
    modules: {
      netWorth: {
        accounts: [],
        snapshots: [],
        investmentTransactions: [],
        contributionRooms: [
          {
            year: currentYear,
          },
        ],
      },
    },
  };
}

export function generateId(prefix = 'id'): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isInvestmentSubType(subType: AccountSubType): subType is InvestmentSubType {
  return subType === 'tfsa' || subType === 'fhsa' || subType === 'rrsp' || subType === 'margin';
}

export function isRegisteredAccountType(subType: AccountSubType): subType is RegisteredAccountType {
  return subType === 'tfsa' || subType === 'fhsa' || subType === 'rrsp';
}
