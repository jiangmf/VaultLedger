import { describe, expect, it } from 'vitest';
import { createDemoVaultDocument } from '../../../core/storage/demoAdapter';
import {
  analyzeContributionCsv,
  buildLedgerContributionPreview,
  buildWideContributionPreview,
} from '../../../core/utils/contributionCsvImport';
import {
  buildDefaultColumnMappings,
  buildImportPayload,
  inferAccountClassification,
  normalizeDateString,
  parseWideBalanceCsv,
} from '../../../core/utils/csvImport';
import type { Account, BalanceSnapshot, InvestmentTransaction } from '../../../core/types/vault';
import { evaluateMathExpression } from '../../../core/utils/mathExpression';
import { computeContributionRoomSummary } from './contributionRoom';
import { generateDashboardInsights } from './insights';
import { computeInvestmentPnl } from './pnl';
import { buildSnapshotTimeline, computeNetWorthDelta, filterTimelineByRange } from './snapshots';

describe('Safe Inline Math Expression Parser', () => {
  it('evaluates simple equations like 100+200+300 and operator precedence', () => {
    expect(evaluateMathExpression('100+200+300')).toEqual({
      ok: true,
      value: 600,
      isExpression: true,
    });
    expect(evaluateMathExpression('100 + 200 * 3')).toEqual({
      ok: true,
      value: 700,
      isExpression: true,
    });
    expect(evaluateMathExpression('(500 + 250) * 2')).toEqual({
      ok: true,
      value: 1500,
      isExpression: true,
    });
    expect(evaluateMathExpression('$1,250.50 + 349.50 - 100')).toEqual({
      ok: true,
      value: 1500,
      isExpression: true,
    });
  });

  it('handles plain numbers without flagging them as compound expressions', () => {
    expect(evaluateMathExpression('12345.67')).toEqual({
      ok: true,
      value: 12345.67,
      isExpression: false,
    });
    expect(evaluateMathExpression('$42,000')).toEqual({
      ok: true,
      value: 42000,
      isExpression: false,
    });
  });

  it('rejects division by zero, bad characters, and unbalanced parentheses', () => {
    expect(evaluateMathExpression('100 / 0').ok).toBe(false);
    expect(evaluateMathExpression('(100 + 200').ok).toBe(false);
    expect(evaluateMathExpression('alert(1)').ok).toBe(false);
    expect(evaluateMathExpression('100 +').ok).toBe(false);
  });
});

describe('Wide-Format CSV Balance History Importer', () => {
  it('parses Date, Account 1, Account 2, Account 3 format with quotes, $, commas, and blank cells', () => {
    const csv = [
      'Date, TD Checking, Wealthsimple TFSA, Legacy RRSP, Visa Card',
      '2018-07-26, 100, "$1,200.50", 300, 50',
      '08/26/2018, 150+50, 1400, , 0',
    ].join('\n');

    const parsed = parseWideBalanceCsv(csv);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].date).toBe('2018-07-26');
    expect(parsed.rows[0].values[1]).toBe(100);
    expect(parsed.rows[0].values[2]).toBe(1200.5);
    expect(parsed.rows[0].values[3]).toBe(300);
    expect(parsed.rows[0].values[4]).toBe(50);

    // Second row: normalized US date, evaluated equation 150+50=200, omitted blank cell for col 3
    expect(parsed.rows[1].date).toBe('2018-08-26');
    expect(parsed.rows[1].values[1]).toBe(200);
    expect(parsed.rows[1].values[2]).toBe(1400);
    expect(parsed.rows[1].values[3]).toBeUndefined();
    expect(parsed.rows[1].values[4]).toBe(0);

    // Verify smart auto-classification
    const mappings = buildDefaultColumnMappings(parsed, []);
    expect(mappings.find((m) => m.header === 'TD Checking')?.newAccountSubType).toBe('checking');
    expect(mappings.find((m) => m.header === 'Wealthsimple TFSA')?.newAccountSubType).toBe('tfsa');
    expect(mappings.find((m) => m.header === 'Legacy RRSP')?.newAccountSubType).toBe('rrsp');
    expect(mappings.find((m) => m.header === 'Visa Card')?.newAccountCategory).toBe('liability');

    const payload = buildImportPayload(parsed, mappings);
    expect(payload.newAccounts).toHaveLength(4);
    expect(payload.importedSnapshots).toHaveLength(2);
  });

  it('normalizes dates cleanly and rejects impossible dates', () => {
    expect(normalizeDateString('2018-07-26')).toBe('2018-07-26');
    expect(normalizeDateString('2018/7/6')).toBe('2018-07-06');
    expect(normalizeDateString('07/26/2018')).toBe('2018-07-26');
    expect(normalizeDateString('2026-02-30')).toBeNull();
    expect(normalizeDateString('not-a-date')).toBeNull();
  });

  it('auto-classifies insurance cash value and loans lent out as other_asset, while keeping debt loans as liability', () => {
    expect(inferAccountClassification('Sun Life Insurance Cash Value')).toEqual({
      category: 'other_asset',
      subType: 'insurance_cash_value',
    });
    expect(inferAccountClassification('Whole Life Policy')).toEqual({
      category: 'other_asset',
      subType: 'insurance_cash_value',
    });
    expect(inferAccountClassification('Family Loan Lent Out')).toEqual({
      category: 'other_asset',
      subType: 'loan_receivable',
    });
    expect(inferAccountClassification('Personal Loan Receivable')).toEqual({
      category: 'other_asset',
      subType: 'loan_receivable',
    });
    expect(inferAccountClassification('Car Loan')).toEqual({
      category: 'liability',
      subType: 'loan',
    });
  });
});

describe('Net Worth Snapshots, Contribution Room, P&L & Insights', () => {
  const demo = createDemoVaultDocument();
  const { accounts, snapshots, investmentTransactions, contributionRooms } = demo.modules.netWorth;

  it('computes strict snapshot net worth and preserves inactive accounts in historical totals', () => {
    const timeline = buildSnapshotTimeline(snapshots, accounts);
    expect(timeline).toHaveLength(12);

    // January 2026 snapshot includes inactive TD Direct TFSA ($12,400)
    const jan = timeline[0];
    expect(jan.date).toBe('2026-01-31');
    expect(jan.bankingTotal).toBe(5400 + 16200); // 21,600
    expect(jan.investmentTotal).toBe(42800 + 12400 + 17100 + 39600 + 11200); // 123,100
    expect(jan.liabilityTotal).toBe(1850);
    expect(jan.netWorth).toBe(21600 + 123100 - 1850); // 142,850

    // Latest December 2026 snapshot excludes inactive TD Direct TFSA (absent from snapshot)
    const dec = timeline[timeline.length - 1];
    expect(dec.date).toBe('2026-12-15');
    expect(dec.balances['acc_td_tfsa_old']).toBeUndefined();
    expect(dec.netWorth).toBe(7450 + 27100 + 60400 + 30850 + 61500 + 26150 - 1180); // 212,270

    const delta = computeNetWorthDelta(jan, dec);
    expect(delta?.dollarChange).toBe(212270 - 142850);

    const last3m = filterTimelineByRange(timeline, '3M');
    expect(last3m.length).toBeGreaterThanOrEqual(3);
    expect(last3m.length).toBeLessThan(timeline.length);
  });

  it('aggregates demo TFSA, FHSA, and RRSP room across 2024-2026 per CRA rules', () => {
    const summary = computeContributionRoomSummary({
      transactions: investmentTransactions,
      roomConfigs: contributionRooms,
      asOfYear: 2026,
    });

    const tfsa = summary.byType.find((r) => r.accountType === 'tfsa')!;
    // 2024: +42k -10k = 32k; 2025: 32k +7k -35k = 4k; 2026: 4k +7k -5.5k = 5.5k
    expect(tfsa.carryIn).toBe(4000);
    expect(tfsa.newRoomAddedThisYear).toBe(7000);
    expect(tfsa.totalAvailableRoom).toBe(11000);
    expect(tfsa.usedThisYear).toBe(5500);
    expect(tfsa.remainingRoom).toBe(5500);
    expect(tfsa.withdrawalsThisYear).toBe(13800);
    expect(tfsa.pendingNextYearRestoral).toBe(13800); // Restores in 2027, NOT 2026
    expect(tfsa.isOverContributed).toBe(false);

    const fhsa = summary.byType.find((r) => r.accountType === 'fhsa')!;
    // 2024: +8k -0 = 8k; 2025: min(8k,8k)+8k -16k = 0; 2026: 0 +8k -8k = 0 (lifetime 24k/40k)
    expect(fhsa.usedThisYear).toBe(8000);
    expect(fhsa.remainingRoom).toBe(0);
    expect(fhsa.lifetimeContributions).toBe(24000);
    expect(fhsa.lifetimeRemaining).toBe(16000);

    const rrsp = summary.byType.find((r) => r.accountType === 'rrsp')!;
    // 2024: +28k -0 = 28k; 2025: 28k +14.5k - (34k + 3.5k first-60-days) = 5k; 2026: 5k +16.2k -9.5k = 11.7k
    expect(rrsp.carryIn).toBe(5000);
    expect(rrsp.totalAvailableRoom).toBe(21200);
    expect(rrsp.usedThisYear).toBe(9500);
    expect(rrsp.remainingRoom).toBe(11700);
  });

  it('enforces CRA TFSA next-year withdrawal restoration, FHSA $8k carry-forward & $40k lifetime caps, and non-restoring RRSP/FHSA withdrawals', () => {
    const rooms = [
      { year: 2023, tfsa: 6500, fhsa: 8000, rrsp: 10000 },
      { year: 2024, tfsa: 7000, fhsa: 8000, rrsp: 12000 },
      { year: 2025, tfsa: 7000, fhsa: 8000, rrsp: 12000 },
      { year: 2026, tfsa: 7000, fhsa: 8000, rrsp: 12000 },
      { year: 2027, tfsa: 7000, fhsa: 8000, rrsp: 12000 },
      { year: 2028, tfsa: 7000, fhsa: 8000, rrsp: 12000 },
    ];

    const txs: InvestmentTransaction[] = [
      // TFSA: contribute 6500 in 2023, withdraw 5000 in 2024 (must NOT restore in 2024, MUST restore in 2025)
      { id: 't1', accountType: 'tfsa', date: '2023-05-01', taxYear: 2023, type: 'contribution', amount: 6500 },
      { id: 't2', accountType: 'tfsa', date: '2024-06-01', taxYear: 2024, type: 'withdrawal', amount: 5000 },
      { id: 't3', accountType: 'tfsa', date: '2024-07-01', taxYear: 2024, type: 'contribution', amount: 7000 },

      // FHSA: 0 contrib in 2023 & 2024 -> 2025 has 16k unused entering, so 8k expires due to $8k carry-forward cap!
      // Then contribute 16k in 2025, 16k? Wait: 2025 avail = min(8k, 16k) + 8k = 16k. Contrib 16k -> remaining 0, lifetime 16k.
      // 2026: avail 8k, contrib 8k, withdraw 4k (does NOT restore!). Lifetime 24k.
      // 2027: avail 8k, contrib 8k. Lifetime 32k.
      // 2028: avail 8k, contrib 8k -> lifetime 40k.
      { id: 'f1', accountType: 'fhsa', date: '2025-04-01', taxYear: 2025, type: 'contribution', amount: 16000 },
      { id: 'f2', accountType: 'fhsa', date: '2026-04-01', taxYear: 2026, type: 'contribution', amount: 8000 },
      { id: 'f3', accountType: 'fhsa', date: '2026-08-01', taxYear: 2026, type: 'withdrawal', amount: 4000 },
      { id: 'f4', accountType: 'fhsa', date: '2027-04-01', taxYear: 2027, type: 'contribution', amount: 8000 },
      { id: 'f5', accountType: 'fhsa', date: '2028-04-01', taxYear: 2028, type: 'contribution', amount: 6000 },

      // RRSP: withdraw 3000 in 2024 (does NOT restore room); first-60-days contrib in Feb 2025 applied to taxYear 2024
      { id: 'r1', accountType: 'rrsp', date: '2023-06-01', taxYear: 2023, type: 'contribution', amount: 4000 },
      { id: 'r2', accountType: 'rrsp', date: '2024-09-01', taxYear: 2024, type: 'withdrawal', amount: 3000 },
      { id: 'r3', accountType: 'rrsp', date: '2025-02-15', taxYear: 2024, type: 'contribution', amount: 10000 },
    ];

    const s2024 = computeContributionRoomSummary({ transactions: txs, roomConfigs: rooms, asOfYear: 2024 });
    const tfsa2024 = s2024.byType.find((r) => r.accountType === 'tfsa')!;
    // In 2024: carryIn 0 + added 7000 - contrib 7000 = 0 (5000 withdrawal does NOT restore in 2024!)
    expect(tfsa2024.remainingRoom).toBe(0);
    expect(tfsa2024.pendingNextYearRestoral).toBe(5000);

    const s2025 = computeContributionRoomSummary({ transactions: txs, roomConfigs: rooms, asOfYear: 2025 });
    const tfsa2025 = s2025.byType.find((r) => r.accountType === 'tfsa')!;
    // In 2025: carryIn 0 + added 7000 + restored 5000 = 12000!
    expect(tfsa2025.withdrawalsRestoredThisYear).toBe(5000);
    expect(tfsa2025.totalAvailableRoom).toBe(12000);
    expect(tfsa2025.remainingRoom).toBe(12000);

    const fhsa2025 = s2025.byType.find((r) => r.accountType === 'fhsa')!;
    // 2023 ended with 8k, 2024 had 8k+8k=16k unused -> entering 2025 carryIn capped at 8k (8k expired!)
    expect(fhsa2025.carryIn).toBe(8000);
    expect(fhsa2025.expiredCarryForward).toBe(8000);
    expect(fhsa2025.totalAvailableRoom).toBe(16000);
    expect(fhsa2025.remainingRoom).toBe(0);

    const s2029 = computeContributionRoomSummary({
      transactions: txs,
      roomConfigs: [...rooms, { year: 2029, tfsa: 7000, fhsa: 8000, rrsp: 12000 }],
      asOfYear: 2029,
    });
    const fhsa2029 = s2029.byType.find((r) => r.accountType === 'fhsa')!;
    // Lifetime contrib through 2028 = 16k + 8k + 8k + 6k = 38k (the 4k withdrawal did NOT restore!)
    // Entering 2029: carryIn 2k + added 8k = 10k uncapped, but lifetime cap remaining is only 40k - 38k = 2k!
    expect(fhsa2029.lifetimeContributions).toBe(38000);
    expect(fhsa2029.totalAvailableRoom).toBe(2000);
    expect(fhsa2029.remainingRoom).toBe(2000);

    // RRSP in 2024: 2023 ended 6000 -> 2024: 6000 + 12000 - 10000 (first-60-days) = 8000 (3000 withdrawal ignored!)
    const rrsp2024 = s2024.byType.find((r) => r.accountType === 'rrsp')!;
    expect(rrsp2024.remainingRoom).toBe(8000);
  });

  it('computes investment P&L strictly by account type', () => {
    const pnl = computeInvestmentPnl({
      accounts,
      snapshots,
      transactions: investmentTransactions,
    });

    const tfsaGroup = pnl.byType.find((g) => g.subType === 'tfsa')!;
    // TFSA: current 60400, contrib 35000+10000+3500+2000 = 50500, withdraw 13800 -> net 36700 -> P&L = +23,700
    expect(tfsaGroup.currentBalance).toBe(60400);
    expect(tfsaGroup.totalContributions).toBe(50500);
    expect(tfsaGroup.totalWithdrawals).toBe(13800);
    expect(tfsaGroup.netContributed).toBe(36700);
    expect(tfsaGroup.pnlDollars).toBe(23700);

    // Overall investment P&L check
    expect(pnl.overall.currentBalance).toBe(60400 + 30850 + 61500 + 26150);
    expect(pnl.overall.pnlDollars).toBeGreaterThan(0);
  });

  it('generates actionable dashboard insights', () => {
    const timeline = buildSnapshotTimeline(snapshots, accounts);
    const pnlReport = computeInvestmentPnl({
      accounts,
      snapshots,
      transactions: investmentTransactions,
    });
    const roomSummary = computeContributionRoomSummary({
      transactions: investmentTransactions,
      roomConfigs: contributionRooms,
      asOfYear: 2026,
    });

    const insights = generateDashboardInsights({
      timeline,
      accounts,
      pnlReport,
      roomStatuses: roomSummary.byType,
      transactions: investmentTransactions,
    });

    expect(insights.length).toBeGreaterThanOrEqual(3);
    expect(insights.some((i) => i.id === 'biggest-mover')).toBe(true);
    expect(insights.some((i) => i.id === 'growth-attribution')).toBe(true);
    expect(insights.some((i) => i.id === 'room-remaining')).toBe(true);
  });

  it('counts insurance cash value and loans lent out as positive other assets in net worth without polluting investment P&L', () => {
    const customAccounts: Account[] = [
      {
        id: 'acc_chk',
        name: 'Checking',
        category: 'banking',
        subType: 'checking',
        tags: [],
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'acc_ins',
        name: 'Whole Life Policy',
        category: 'other_asset',
        subType: 'insurance_cash_value',
        tags: [],
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'acc_lent',
        name: 'Loan to Brother',
        category: 'other_asset',
        subType: 'loan_receivable',
        tags: [],
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'acc_debt',
        name: 'Auto Loan',
        category: 'liability',
        subType: 'loan',
        tags: [],
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
      },
    ];

    const customSnapshots: BalanceSnapshot[] = [
      {
        id: 'snap_1',
        date: '2026-12-01',
        balances: {
          acc_chk: 5000,
          acc_ins: 18500,
          acc_lent: 6000,
          acc_debt: 10000,
        },
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ];

    const timeline = buildSnapshotTimeline(customSnapshots, customAccounts);
    expect(timeline).toHaveLength(1);
    expect(timeline[0].bankingTotal).toBe(5000);
    expect(timeline[0].investmentTotal).toBe(0);
    expect(timeline[0].otherAssetTotal).toBe(24500);
    expect(timeline[0].liabilityTotal).toBe(10000);
    expect(timeline[0].totalAssets).toBe(29500);
    expect(timeline[0].netWorth).toBe(19500);
    expect(timeline[0].bySubType.insurance_cash_value).toBe(18500);
    expect(timeline[0].bySubType.loan_receivable).toBe(6000);

    const pnl = computeInvestmentPnl({
      accounts: customAccounts,
      snapshots: customSnapshots,
      transactions: [],
    });
    expect(pnl.overall.accountCount).toBe(0);
    expect(pnl.overall.currentBalance).toBe(0);
  });
});

describe('Contribution CSV Importer (Ledger & Wide Matrix)', () => {
  it('auto-detects and parses ledger CSV with explicit flow, taxYear, equations, and signed amounts', () => {
    const csv = [
      'Date, Account Type, Type, Amount, Tax Year, Note',
      '2025-02-20, RRSP, contribution, "$2,500+2000", 2024, First 60 days',
      '2025-03-15, TSFA, Deposit, 7000, , Annual limit',
      '2025-09-10, Non-Registered, Withdrawal, 1500, 2025, Cash out',
    ].join('\n');

    const analyzed = analyzeContributionCsv(csv);
    expect(analyzed.detectedFormat).toBe('ledger');

    const preview = buildLedgerContributionPreview(analyzed, analyzed.defaultLedgerConfig);
    expect(preview.warnings).toHaveLength(0);
    expect(preview.transactions).toHaveLength(3);

    expect(preview.transactions[0]).toMatchObject({
      date: '2025-02-20',
      accountType: 'rrsp',
      type: 'contribution',
      amount: 4500,
      taxYear: 2024,
      note: 'First 60 days',
    });
    expect(preview.transactions[1]).toMatchObject({
      date: '2025-03-15',
      accountType: 'tfsa',
      type: 'contribution',
      amount: 7000,
      taxYear: 2025,
    });
    expect(preview.transactions[2]).toMatchObject({
      date: '2025-09-10',
      accountType: 'margin',
      type: 'withdrawal',
      amount: 1500,
      taxYear: 2025,
    });
  });

  it('auto-detects and parses wide matrix CSV (positive = contribution, negative/parentheses = withdrawal)', () => {
    const csv = [
      'Date, TFSA, FHSA, RRSP, Margin',
      '2025-01-15, 3500, 4000, 2500, "($1,000)"',
      '2025-06-15, -1500, , 3000, 0',
    ].join('\n');

    const analyzed = analyzeContributionCsv(csv);
    expect(analyzed.detectedFormat).toBe('wide');

    const preview = buildWideContributionPreview(
      analyzed,
      analyzed.defaultWideDateColumnIndex,
      analyzed.defaultWideMappings,
    );
    expect(preview.warnings).toHaveLength(0);
    expect(preview.transactions).toHaveLength(6);

    expect(
      preview.transactions.find((t) => t.date === '2025-01-15' && t.accountType === 'margin'),
    ).toMatchObject({
      type: 'withdrawal',
      amount: 1000,
    });
    expect(
      preview.transactions.find((t) => t.date === '2025-06-15' && t.accountType === 'tfsa'),
    ).toMatchObject({
      type: 'withdrawal',
      amount: 1500,
    });
  });
});
