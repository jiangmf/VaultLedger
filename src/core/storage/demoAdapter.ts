import type { EncryptedVaultEnvelope } from '../crypto/envelope';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  type ExpenseModuleData,
  type ExpenseTransaction,
  type VaultDocument,
} from '../types/vault';
import type {
  StorageAdapter,
  StorageBackupInfo,
  StorageLoadResult,
  StorageSaveResult,
} from './adapter';

export function createDemoVaultDocument(): VaultDocument {
  return {
    schemaVersion: 1,
    vaultId: 'demo_vault_cad_2026',
    revision: 12,
    currency: 'CAD',
    updatedAt: '2026-12-01T18:00:00.000Z',
    preferences: {
      autoLockMinutes: 0,
    },
    modules: {
      netWorth: {
        accounts: [
          {
            id: 'acc_checking',
            name: 'TD Everyday Checking',
            institution: 'TD Bank',
            category: 'banking',
            subType: 'checking',
            tags: ['daily', 'liquid'],
            isActive: true,
            createdAt: '2024-01-01T00:00:00.000Z',
          },
          {
            id: 'acc_hisa',
            name: 'EQ Bank High-Interest Savings',
            institution: 'EQ Bank',
            category: 'banking',
            subType: 'savings',
            tags: ['emergency-fund', 'liquid'],
            isActive: true,
            createdAt: '2024-01-01T00:00:00.000Z',
          },
          {
            id: 'acc_ws_tfsa',
            name: 'Wealthsimple TFSA',
            institution: 'Wealthsimple',
            category: 'investment',
            subType: 'tfsa',
            tags: ['etf', 'long-term'],
            isActive: true,
            createdAt: '2024-01-01T00:00:00.000Z',
          },
          {
            id: 'acc_td_tfsa_old',
            name: 'TD Direct TFSA (Closed)',
            institution: 'TD Direct Investing',
            category: 'investment',
            subType: 'tfsa',
            tags: ['legacy', 'closed'],
            notes: 'Cashed out and closed in May 2026 — kept inactive for historical net worth and realized P&L.',
            isActive: false,
            createdAt: '2023-02-01T00:00:00.000Z',
            deactivatedAt: '2026-06-01T00:00:00.000Z',
          },
          {
            id: 'acc_fhsa',
            name: 'Questrade FHSA',
            institution: 'Questrade',
            category: 'investment',
            subType: 'fhsa',
            tags: ['home-downpayment'],
            isActive: true,
            createdAt: '2024-03-01T00:00:00.000Z',
          },
          {
            id: 'acc_rrsp',
            name: 'Wealthsimple RRSP',
            institution: 'Wealthsimple',
            category: 'investment',
            subType: 'rrsp',
            tags: ['retirement', 'etf'],
            isActive: true,
            createdAt: '2024-01-01T00:00:00.000Z',
          },
          {
            id: 'acc_margin',
            name: 'IBKR Margin',
            institution: 'Interactive Brokers',
            category: 'investment',
            subType: 'margin',
            tags: ['taxable', 'equities'],
            isActive: true,
            createdAt: '2025-01-15T00:00:00.000Z',
          },
          {
            id: 'acc_visa',
            name: 'Aeroplan Visa Infinite',
            institution: 'TD Bank',
            category: 'liability',
            subType: 'credit_card',
            tags: ['monthly-payoff'],
            isActive: true,
            createdAt: '2024-01-01T00:00:00.000Z',
          },
        ],
        snapshots: [
          {
            id: 'snap_2026_01',
            date: '2026-01-31',
            balances: {
              acc_checking: 5400,
              acc_hisa: 16200,
              acc_ws_tfsa: 42800,
              acc_td_tfsa_old: 12400,
              acc_fhsa: 17100,
              acc_rrsp: 39600,
              acc_margin: 11200,
              acc_visa: 1850,
            },
            note: 'January month-end check-in',
            updatedAt: '2026-01-31T20:00:00.000Z',
          },
          {
            id: 'snap_2026_02',
            date: '2026-02-28',
            balances: {
              acc_checking: 5900,
              acc_hisa: 16600,
              acc_ws_tfsa: 44600,
              acc_td_tfsa_old: 12750,
              acc_fhsa: 19200,
              acc_rrsp: 43800,
              acc_margin: 11650,
              acc_visa: 1420,
            },
            note: 'RRSP deadline top-up',
            updatedAt: '2026-02-28T20:00:00.000Z',
          },
          {
            id: 'snap_2026_03',
            date: '2026-03-31',
            balances: {
              acc_checking: 5150,
              acc_hisa: 17100,
              acc_ws_tfsa: 46100,
              acc_td_tfsa_old: 13100,
              acc_fhsa: 20400,
              acc_rrsp: 45100,
              acc_margin: 12100,
              acc_visa: 1640,
            },
            updatedAt: '2026-03-31T20:00:00.000Z',
          },
          {
            id: 'snap_2026_04',
            date: '2026-04-30',
            balances: {
              acc_checking: 6200,
              acc_hisa: 17500,
              acc_ws_tfsa: 47250,
              acc_td_tfsa_old: 13400,
              acc_fhsa: 21800,
              acc_rrsp: 46200,
              acc_margin: 12900,
              acc_visa: 1280,
            },
            updatedAt: '2026-04-30T20:00:00.000Z',
          },
          {
            id: 'snap_2026_05',
            date: '2026-05-31',
            balances: {
              acc_checking: 6850,
              acc_hisa: 18000,
              acc_ws_tfsa: 49100,
              acc_td_tfsa_old: 13800,
              acc_fhsa: 23200,
              acc_rrsp: 48400,
              acc_margin: 14100,
              acc_visa: 1510,
            },
            updatedAt: '2026-05-31T20:00:00.000Z',
          },
          {
            id: 'snap_2026_06',
            date: '2026-06-30',
            balances: {
              acc_checking: 6400,
              acc_hisa: 24200,
              acc_ws_tfsa: 51400,
              acc_fhsa: 24900,
              acc_rrsp: 50100,
              acc_margin: 19800,
              acc_visa: 1760,
            },
            note: 'Closed TD Direct TFSA (proceeds moved to savings & IBKR)',
            updatedAt: '2026-06-30T20:00:00.000Z',
          },
          {
            id: 'snap_2026_07',
            date: '2026-07-31',
            balances: {
              acc_checking: 6100,
              acc_hisa: 24600,
              acc_ws_tfsa: 52900,
              acc_fhsa: 26300,
              acc_rrsp: 52400,
              acc_margin: 20700,
              acc_visa: 1390,
            },
            updatedAt: '2026-07-31T20:00:00.000Z',
          },
          {
            id: 'snap_2026_08',
            date: '2026-08-31',
            balances: {
              acc_checking: 6550,
              acc_hisa: 25100,
              acc_ws_tfsa: 54100,
              acc_fhsa: 27050,
              acc_rrsp: 53900,
              acc_margin: 21400,
              acc_visa: 1620,
            },
            updatedAt: '2026-08-31T20:00:00.000Z',
          },
          {
            id: 'snap_2026_09',
            date: '2026-09-30',
            balances: {
              acc_checking: 5950,
              acc_hisa: 25600,
              acc_ws_tfsa: 55200,
              acc_fhsa: 27900,
              acc_rrsp: 55300,
              acc_margin: 22100,
              acc_visa: 1480,
            },
            updatedAt: '2026-09-30T20:00:00.000Z',
          },
          {
            id: 'snap_2026_10',
            date: '2026-10-31',
            balances: {
              acc_checking: 6700,
              acc_hisa: 26100,
              acc_ws_tfsa: 56900,
              acc_fhsa: 28800,
              acc_rrsp: 57200,
              acc_margin: 23350,
              acc_visa: 1210,
            },
            updatedAt: '2026-10-31T20:00:00.000Z',
          },
          {
            id: 'snap_2026_11',
            date: '2026-11-30',
            balances: {
              acc_checking: 7100,
              acc_hisa: 26600,
              acc_ws_tfsa: 58650,
              acc_fhsa: 29950,
              acc_rrsp: 59400,
              acc_margin: 24900,
              acc_visa: 1350,
            },
            updatedAt: '2026-11-30T20:00:00.000Z',
          },
          {
            id: 'snap_2026_12',
            date: '2026-12-15',
            balances: {
              acc_checking: 7450,
              acc_hisa: 27100,
              acc_ws_tfsa: 60400,
              acc_fhsa: 30850,
              acc_rrsp: 61500,
              acc_margin: 26150,
              acc_visa: 1180,
            },
            note: 'Mid-December update',
            updatedAt: '2026-12-15T18:00:00.000Z',
          },
        ],
        contributionRooms: [
          {
            year: 2024,
            tfsa: 42000,
            fhsa: 8000,
            rrsp: 28000,
            notes: {
              tfsa: 'Cumulative TFSA room available entering 2024',
              fhsa: 'Year FHSA opened ($8,000)',
              rrsp: '2024 RRSP deduction limit per NOA',
            },
          },
          {
            year: 2025,
            tfsa: 7000,
            fhsa: 8000,
            rrsp: 14500,
            notes: {
              tfsa: '2025 annual TFSA limit',
              fhsa: '2025 annual FHSA limit',
              rrsp: 'New 2025 RRSP room per 2024 NOA',
            },
          },
          {
            year: 2026,
            tfsa: 7000,
            fhsa: 8000,
            rrsp: 16200,
            notes: {
              tfsa: '2026 annual TFSA limit',
              fhsa: '2026 annual FHSA limit',
              rrsp: 'New 2026 RRSP room per 2025 NOA',
            },
          },
        ],
        investmentTransactions: [
          // Historical prior-year cost basis entries
          {
            id: 'tx_hist_ws_tfsa',
            accountType: 'tfsa',
            date: '2025-12-15',
            taxYear: 2025,
            type: 'contribution',
            amount: 35000,
            note: 'Historical cumulative TFSA contributions through 2025',
          },
          {
            id: 'tx_hist_td_tfsa',
            accountType: 'tfsa',
            date: '2024-06-15',
            taxYear: 2024,
            type: 'contribution',
            amount: 10000,
            note: 'Original TD TFSA contributions',
          },
          {
            id: 'tx_hist_fhsa',
            accountType: 'fhsa',
            date: '2025-11-10',
            taxYear: 2025,
            type: 'contribution',
            amount: 16000,
            note: '2024 + 2025 FHSA contributions',
          },
          {
            id: 'tx_hist_rrsp',
            accountType: 'rrsp',
            date: '2025-12-01',
            taxYear: 2025,
            type: 'contribution',
            amount: 34000,
            note: 'Prior cumulative RRSP contributions',
          },
          {
            id: 'tx_hist_margin',
            accountType: 'margin',
            date: '2025-09-20',
            taxYear: 2025,
            type: 'contribution',
            amount: 10500,
            note: 'Initial margin funding',
          },
          // 2026 contributions & withdrawals
          {
            id: 'tx_2026_tfsa_1',
            accountType: 'tfsa',
            date: '2026-01-12',
            taxYear: 2026,
            type: 'contribution',
            amount: 3500,
            note: 'January TFSA contribution',
          },
          {
            id: 'tx_2026_tfsa_2',
            accountType: 'tfsa',
            date: '2026-06-15',
            taxYear: 2026,
            type: 'contribution',
            amount: 2000,
            note: 'Mid-year TFSA deposit',
          },
          {
            id: 'tx_2026_td_close',
            accountType: 'tfsa',
            date: '2026-06-01',
            taxYear: 2026,
            type: 'withdrawal',
            amount: 13800,
            note: 'Final withdrawal upon closing legacy TFSA (+$3,800 realized gain)',
          },
          {
            id: 'tx_2026_fhsa_1',
            accountType: 'fhsa',
            date: '2026-02-10',
            taxYear: 2026,
            type: 'contribution',
            amount: 4000,
            note: 'Q1 FHSA contribution',
          },
          {
            id: 'tx_2026_fhsa_2',
            accountType: 'fhsa',
            date: '2026-06-20',
            taxYear: 2026,
            type: 'contribution',
            amount: 4000,
            note: 'Completed 2026 FHSA limit',
          },
          {
            id: 'tx_2026_rrsp_first60',
            accountType: 'rrsp',
            date: '2026-02-22',
            taxYear: 2025,
            type: 'contribution',
            amount: 3500,
            note: 'First-60-days contribution claimed for 2025 tax year',
          },
          {
            id: 'tx_2026_rrsp_1',
            accountType: 'rrsp',
            date: '2026-05-15',
            taxYear: 2026,
            type: 'contribution',
            amount: 5000,
            note: '2026 RRSP contribution',
          },
          {
            id: 'tx_2026_rrsp_2',
            accountType: 'rrsp',
            date: '2026-10-15',
            taxYear: 2026,
            type: 'contribution',
            amount: 4500,
            note: 'Autumn RRSP contribution',
          },
          {
            id: 'tx_2026_margin_1',
            accountType: 'margin',
            date: '2026-06-05',
            taxYear: 2026,
            type: 'contribution',
            amount: 7500,
            note: 'Funded from closed TFSA proceeds',
          },
          {
            id: 'tx_2026_margin_2',
            accountType: 'margin',
            date: '2026-10-01',
            taxYear: 2026,
            type: 'contribution',
            amount: 2500,
            note: 'Additional taxable equity buy',
          },
        ],
      },
      expenses: createDemoExpenseModuleData(),
    },
  };
}

function createDemoExpenseModuleData(): ExpenseModuleData {
  const created = '2026-12-01T18:00:00.000Z';
  const years = [2025, 2026];
  const txs: ExpenseTransaction[] = [];
  let seq = 1;

  const push = (
    date: string,
    merchant: string,
    rawDescription: string,
    amount: number,
    categoryId: string,
    sourceLabel: string,
    classificationSource: ExpenseTransaction['classificationSource'] = 'ai_name',
    type: ExpenseTransaction['type'] = 'expense',
    importBatchId?: string,
    note?: string,
  ) => {
    txs.push({
      id: `demo_exp_${seq++}`,
      date,
      merchant,
      rawDescription,
      amount: Math.round(amount * 100) / 100,
      type,
      categoryId,
      sourceLabel,
      classificationSource,
      confidence: classificationSource === 'rule' ? 1 : 0.94,
      importBatchId,
      note,
      createdAt: created,
    });
  };

  for (const year of years) {
    const is2026 = year === 2026;
    const rent = is2026 ? 2150.0 : 2050.0;
    const groceryFactor = is2026 ? 1.06 : 0.94;
    const diningFactor = is2026 ? 0.92 : 1.12;

    for (let m = 1; m <= 12; m += 1) {
      const ym = `${year}-${String(m).padStart(2, '0')}`;
      const idx = m - 1;
      const batchId =
        year === 2026 && m >= 11 ? `demo_batch_${ym}` : undefined;

      // Monthly recurring charges
      push(`${ym}-01`, 'Rent — Maple Leaf Properties', 'PRE-AUTH RENT MAPLE LEAF PROP', rent, 'cat_housing', 'TD Everyday Checking', 'rule', 'expense', batchId);
      push(`${ym}-05`, 'Rogers Wireless', 'ROGERS WIRELESS AUTO PAY TORONTO ON', is2026 ? 74.58 : 68.93, 'cat_utilities', 'Amex Cobalt', 'rule', 'expense', batchId);
      push(`${ym}-08`, 'Spotify', 'SPOTIFY P28394812 TORONTO ON', 12.69, 'cat_subscriptions', 'Amex Cobalt', 'pdf_icon', 'expense', batchId);
      push(`${ym}-12`, 'Netflix', 'NETFLIX.COM VANCOUVER BC', 18.99, 'cat_subscriptions', 'Amex Cobalt', 'pdf_icon', 'expense', batchId);
      push(`${ym}-15`, 'Beanfield Internet', 'BEANFIELD METROCONNECT TORONTO ON', 56.5, 'cat_utilities', 'TD Cash Back Visa', 'rule', 'expense', batchId);
      push(`${ym}-18`, 'GoodLife Fitness', 'GOODLIFE FITNESS #104 TORONTO ON', 67.8, 'cat_health', 'TD Cash Back Visa', 'rule', 'expense', batchId);
      push(`${ym}-22`, 'Toronto Hydro', 'TORONTO HYDRO ELECTRIC SYSTEM', 64 + Math.abs(6 - m) * 5.5, 'cat_utilities', 'TD Everyday Checking', 'rule', 'expense', batchId);

      // Ended 2025 subscription (demonstrates Active vs All recurring detection)
      if (year === 2025 && m <= 8) {
        push(`${ym}-10`, 'Cloud Backup Pro', 'CLOUD BACKUP PRO MONTHLY', 14.99, 'cat_subscriptions', 'TD Cash Back Visa', 'rule', 'expense');
      }

      // Regular groceries
      push(`${ym}-03`, 'Loblaws', 'LOBLAWS #1024 TORONTO ON', (135 + (idx % 4) * 12) * groceryFactor, 'cat_groceries', 'Amex Cobalt', 'pdf_icon', 'expense', batchId);
      push(`${ym}-11`, 'No Frills', 'NO FRILLS #3812 TORONTO ON', (92 + (idx % 3) * 11) * groceryFactor, 'cat_groceries', 'Amex Cobalt', 'rule', 'expense', batchId);
      push(`${ym}-20`, 'Farm Boy', 'FARM BOY #48 TORONTO ON', (84 + (idx % 2) * 14) * groceryFactor, 'cat_groceries', 'Amex Cobalt', 'pdf_icon', 'expense', batchId);
      push(`${ym}-26`, 'Costco Wholesale', 'COSTCO WHOLESALE W1254', (178 + (idx % 3) * 24) * groceryFactor, 'cat_groceries', 'TD Cash Back Visa', 'csv_category', 'expense', batchId);

      // Restaurants
      push(`${ym}-04`, 'Tim Hortons', 'TIM HORTONS #4421 TORONTO ON', 8.45, 'cat_dining', 'Amex Cobalt', 'pdf_icon', 'expense', batchId);
      push(`${ym}-09`, 'Kinka Izakaya', 'SQ *KINKA IZAKAYA TORONTO ON', (76 + (m === 12 && is2026 ? 64 : (idx % 3) * 12)) * diningFactor, 'cat_dining', 'Amex Cobalt', 'pdf_icon', 'expense', batchId);
      push(`${ym}-16`, 'Starbucks', 'STARBUCKS COFFEE #1882', 11.25, 'cat_dining', 'Amex Cobalt', 'rule', 'expense', batchId);
      push(`${ym}-23`, 'Pai Northern Thai', 'TST*PAI NORTHERN THAI TORONTO ON', (64 + (m === 12 && is2026 ? 55 : (idx % 2) * 10)) * diningFactor, 'cat_dining', 'Amex Cobalt', 'ai_name', 'expense', batchId);

      // Transit & Gas
      push(`${ym}-06`, 'Presto Transit', 'PRESTO AUTOLOAD TORONTO ON', 60.0, 'cat_transit', 'TD Cash Back Visa', 'rule', 'expense', batchId);
      push(`${ym}-19`, 'Shell', 'SHELL C04218 MISSISSAUGA ON', 62.4 + (idx % 2) * 9, 'cat_transit', 'TD Cash Back Visa', 'csv_category', 'expense', batchId);

      // Shopping & Health
      const seasonalShopping = m === 11 ? 145 : m === 12 ? 225 : (idx % 4) * 18;
      push(`${ym}-14`, 'Amazon.ca', 'AMZN MKTP CA*8X21K9', 62 + seasonalShopping, 'cat_shopping', 'Amex Cobalt', 'ai_name', 'expense', batchId);
      push(`${ym}-24`, 'Shoppers Drug Mart', 'SHOPPERS DRUG MART #0892', 34.8 + (idx % 2) * 12, 'cat_health', 'Amex Cobalt', 'pdf_icon', 'expense', batchId);
    }
  }

  // Notable seasonal trips, entertainment, refunds, and 1 uncategorized item for insights
  push('2025-07-12', 'Air Canada', 'AIR CANADA 0142190011 MONTREAL QC', 610.0, 'cat_travel', 'Amex Cobalt', 'pdf_icon', 'expense');
  push('2025-07-15', 'Fairmont Hotels', 'FAIRMONT BANFF SPRINGS AB', 780.0, 'cat_travel', 'Amex Cobalt', 'ai_name', 'expense');
  push('2026-03-14', 'Porter Airlines', 'PORTER AIRLINES TORONTO ON', 540.0, 'cat_travel', 'Amex Cobalt', 'pdf_icon', 'expense');
  push('2026-08-14', 'Air Canada', 'AIR CANADA 0142198223 MONTREAL QC', 920.5, 'cat_travel', 'Amex Cobalt', 'pdf_icon', 'expense');
  push('2026-08-18', 'Marriott Hotels', 'MARRIOTT VANCOUVER BC', 845.0, 'cat_travel', 'Amex Cobalt', 'ai_name', 'expense');
  push('2026-05-22', 'Cineplex Cinemas', 'CINEPLEX YONGE DUNDAS TORONTO ON', 44.5, 'cat_entertainment', 'Amex Cobalt', 'rule', 'expense');
  push('2026-10-11', 'IKEA', 'IKEA ETOBICOKE ON', 214.7, 'cat_shopping', 'TD Cash Back Visa', 'csv_category', 'expense');
  push('2026-11-28', 'Amazon.ca', 'AMZN MKTP CA*8X21K9 REFUND', 58.99, 'cat_shopping', 'Amex Cobalt', 'ai_name', 'refund', 'demo_batch_2026-11', 'Returned winter gloves');
  push('2026-12-10', 'Canoe Restaurant', 'CANOE RESTAURANT TORONTO ON', 192.4, 'cat_dining', 'Amex Cobalt', 'pdf_icon', 'expense', 'demo_batch_2026-12', 'Holiday dinner');
  push('2026-12-19', 'Indigo Books', 'INDIGO #204 TORONTO ON', 118.65, 'cat_gifts', 'Amex Cobalt', 'pdf_icon', 'expense', 'demo_batch_2026-12');
  push('2026-12-21', 'Local Artisan Market', 'SQ *HARBOURFRONT POPUP', 45.0, 'cat_uncategorized', 'Amex Cobalt', 'ai_name', 'expense', 'demo_batch_2026-12');

  return {
    categories: DEFAULT_EXPENSE_CATEGORIES.map((c) => ({ ...c })),
    transactions: txs.sort((a, b) => b.date.localeCompare(a.date)),
    merchantRules: [
      {
        id: 'demo_rule_1',
        pattern: 'rogers wireless',
        displayPattern: 'Rogers Wireless',
        matchType: 'contains',
        categoryId: 'cat_utilities',
        normalizedMerchant: 'Rogers Wireless',
        createdAt: created,
        updatedAt: created,
      },
      {
        id: 'demo_rule_2',
        pattern: 'no frills',
        displayPattern: 'No Frills',
        matchType: 'contains',
        categoryId: 'cat_groceries',
        normalizedMerchant: 'No Frills',
        createdAt: created,
        updatedAt: created,
      },
      {
        id: 'demo_rule_3',
        pattern: 'goodlife fitness',
        displayPattern: 'GoodLife Fitness',
        matchType: 'contains',
        categoryId: 'cat_health',
        normalizedMerchant: 'GoodLife Fitness',
        createdAt: created,
        updatedAt: created,
      },
    ],
    importBatches: [
      {
        id: 'demo_batch_2026-12',
        fileName: 'Amex-Cobalt-Dec-2026.pdf',
        fileType: 'pdf',
        sourceLabel: 'Amex Cobalt',
        parserMode: 'local-ai-vision',
        importedAt: '2026-12-27T15:30:00.000Z',
        importedCount: 20,
        skippedCount: 1,
      },
      {
        id: 'demo_batch_2026-11',
        fileName: 'TD-CashBack-Nov-2026.csv',
        fileType: 'csv',
        sourceLabel: 'TD Cash Back Visa',
        parserMode: 'local-ai-csv',
        importedAt: '2026-12-01T10:15:00.000Z',
        importedCount: 19,
        skippedCount: 2,
      },
    ],
  };
}

export class DemoAdapter implements StorageAdapter {
  readonly mode = 'demo' as const;
  readonly label = 'Demo Sandbox (In-Memory)';

  async loadEnvelope(): Promise<StorageLoadResult> {
    return { envelope: null };
  }

  async saveEnvelope(_envelope: EncryptedVaultEnvelope): Promise<StorageSaveResult> {
    return { remoteModifiedTime: new Date().toISOString() };
  }

  async listBackups(): Promise<StorageBackupInfo[]> {
    return [];
  }

  async loadBackup(): Promise<EncryptedVaultEnvelope> {
    throw new Error('Backups are not stored in Demo Sandbox mode.');
  }
}
