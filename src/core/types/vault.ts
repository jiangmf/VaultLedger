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
