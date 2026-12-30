import type { EncryptedVaultEnvelope } from '../crypto/envelope';
import { getExpenseModuleData, SUBTYPE_LABELS, type VaultDocument } from '../types/vault';
import { todayIsoDate, triggerTextDownload } from './format';

function csvEscape(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadEncryptedVault(envelope: EncryptedVaultEnvelope): void {
  const filename = `vaultledger-${todayIsoDate()}.enc.json`;
  triggerTextDownload(filename, JSON.stringify(envelope, null, 2), 'application/json;charset=utf-8');
}

export function downloadRecoveryKeyFile(recoveryKey: string, vaultId?: string): void {
  const content = [
    '============================================================',
    '  VAULTLEDGER EMERGENCY RECOVERY KEY',
    '============================================================',
    '',
    'Store this file in a safe place (e.g. password manager or offline backup).',
    'Anyone with this key AND your encrypted vault file can unlock your data.',
    'If you forget your master passphrase, this key is the ONLY way to recover your vault.',
    '',
    `Vault ID:     ${vaultId ?? 'N/A'}`,
    `Generated:    ${new Date().toISOString()}`,
    `Recovery Key: ${recoveryKey}`,
    '',
  ].join('\n');

  triggerTextDownload(`vaultledger-recovery-key-${todayIsoDate()}.txt`, content);
}

/**
 * Exports balance snapshots in the exact wide matrix format:
 * Date, Account 1, Account 2, ...
 */
export function exportSnapshotsWideCsv(doc: VaultDocument): void {
  const { accounts, snapshots } = doc.modules.netWorth;
  const sortedSnapshots = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const header = ['Date', ...accounts.map((a) => csvEscape(a.name))].join(',');

  const lines = sortedSnapshots.map((snap) => {
    const cells = accounts.map((acc) => {
      const val = snap.balances[acc.id];
      return val === undefined ? '' : val.toFixed(2);
    });
    return [snap.date, ...cells].join(',');
  });

  triggerTextDownload(
    `vaultledger-balances-${todayIsoDate()}.csv`,
    [header, ...lines].join('\n'),
    'text/csv;charset=utf-8',
  );
}

export function exportInvestmentTransactionsCsv(doc: VaultDocument): void {
  const { investmentTransactions } = doc.modules.netWorth;
  const header = ['Date', 'Tax Year', 'Account Type', 'Type', 'Amount (CAD)', 'Note'].join(',');

  const lines = [...investmentTransactions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((tx) =>
      [
        tx.date,
        tx.taxYear,
        csvEscape(SUBTYPE_LABELS[tx.accountType]),
        tx.type,
        tx.amount.toFixed(2),
        csvEscape(tx.note ?? ''),
      ].join(','),
    );

  triggerTextDownload(
    `vaultledger-investment-flows-${todayIsoDate()}.csv`,
    [header, ...lines].join('\n'),
    'text/csv;charset=utf-8',
  );
}

export function exportExpenseTransactionsCsv(doc: VaultDocument): void {
  const { categories, transactions } = getExpenseModuleData(doc);
  const categoryNameById = new Map(categories.map((c) => [c.id, c.name]));

  const header = [
    'Date',
    'Merchant',
    'Raw Description',
    'Category',
    'Type',
    'Amount (CAD)',
    'Source',
    'Classification',
    'Excluded',
    'Note',
  ].join(',');

  const lines = [...transactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((tx) =>
      [
        tx.date,
        csvEscape(tx.merchant),
        csvEscape(tx.rawDescription),
        csvEscape(categoryNameById.get(tx.categoryId) ?? 'Uncategorized'),
        tx.type,
        tx.amount.toFixed(2),
        csvEscape(tx.sourceLabel),
        tx.classificationSource,
        tx.excluded ? 'Yes' : 'No',
        csvEscape(tx.note ?? ''),
      ].join(','),
    );

  triggerTextDownload(
    `vaultledger-expenses-${todayIsoDate()}.csv`,
    [header, ...lines].join('\n'),
    'text/csv;charset=utf-8',
  );
}
