import { create } from 'zustand';
import {
  createEncryptedVault,
  encryptVaultWithDek,
  rotateVaultPassphrase,
  rotateVaultRecoveryKey,
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryKey,
  type EncryptedVaultEnvelope,
} from '../crypto/envelope';
import {
  StorageAuthExpiredError,
  StorageConflictError,
  type StorageAdapter,
  type StorageBackupInfo,
  type StorageMode,
  type StorageUserProfile,
} from '../storage/adapter';
import { createDemoVaultDocument, DemoAdapter } from '../storage/demoAdapter';
import { GoogleDriveAdapter } from '../storage/googleDrive';
import { LocalIndexedDbAdapter } from '../storage/localIndexedDb';
import {
  createEmptyVaultDocument,
  generateId,
  getExpenseModuleData,
  UNCATEGORIZED_CATEGORY_ID,
  type Account,
  type BalanceSnapshot,
  type ContributionRoomConfig,
  type ExpenseCategory,
  type ExpenseModuleData,
  type ExpenseTransaction,
  type InvestmentSubType,
  type InvestmentTransaction,
  type MerchantCategoryRule,
  type StatementImportBatch,
  type VaultDocument,
  type VaultPreferences,
} from '../types/vault';
import {
  matchMerchantRule,
  normalizeMerchantName,
} from '../../features/expenses/ingestion/merchantNormalization';

export type VaultLifecycle = 'unauthenticated' | 'needs-setup' | 'locked' | 'unlocked';
export type SyncState =
  | 'idle'
  | 'dirty'
  | 'saving'
  | 'synced'
  | 'conflict'
  | 'auth-expired'
  | 'error';

export type ImportConflictStrategy = 'merge' | 'overwrite' | 'skip';

interface VaultStoreState {
  lifecycle: VaultLifecycle;
  storageMode: StorageMode | null;
  adapter: StorageAdapter | null;
  userProfile: StorageUserProfile | null;

  envelope: EncryptedVaultEnvelope | null;
  dek: CryptoKey | null;
  document: VaultDocument | null;
  remoteModifiedTime?: string;

  syncState: SyncState;
  lastSyncedAt: string | null;
  lastError: string | null;
  pendingRecoveryKey: string | null;
  backups: StorageBackupInfo[];

  // Connection & Auth
  connectGoogleDrive: (clientId: string) => Promise<void>;
  connectLocalVault: () => Promise<void>;
  startDemoMode: () => void;
  disconnect: () => void;

  // Vault Creation & Unlock
  createNewVault: (passphrase: string) => Promise<string>;
  clearPendingRecoveryKey: () => void;
  unlockWithPassphrase: (passphrase: string) => Promise<void>;
  unlockWithRecoveryKey: (recoveryKey: string) => Promise<void>;
  lockVault: () => void;

  // Sync & Backup & Security
  saveNow: (options?: { force?: boolean; createBackup?: boolean }) => Promise<void>;
  reconnectGoogleDriveAndSave: () => Promise<void>;
  reloadRemoteVault: () => Promise<void>;
  refreshBackups: () => Promise<void>;
  restoreFromBackup: (backupId: string) => Promise<void>;
  changePassphrase: (newPassphrase: string) => Promise<void>;
  regenerateRecoveryKey: () => Promise<string>;
  importEncryptedVaultFile: (
    envelope: EncryptedVaultEnvelope,
    secret: string,
    method: 'passphrase' | 'recovery',
  ) => Promise<void>;
  migrateLocalToGoogleDrive: (clientId: string) => Promise<void>;

  // Feature 1: Net Worth mutations
  upsertAccount: (
    account: Omit<Account, 'id' | 'createdAt' | 'isActive'> & {
      id?: string;
      isActive?: boolean;
      createdAt?: string;
      deactivatedAt?: string;
    },
  ) => Account;
  toggleAccountActive: (accountId: string) => void;
  deleteAccount: (accountId: string) => void;

  upsertSnapshot: (
    snapshot: Omit<BalanceSnapshot, 'id' | 'updatedAt'> & { id?: string },
  ) => BalanceSnapshot;
  deleteSnapshot: (snapshotId: string) => void;
  bulkImportSnapshots: (params: {
    newAccounts: Account[];
    importedSnapshots: Array<{ date: string; balances: Record<string, number>; note?: string }>;
    conflictStrategy: ImportConflictStrategy;
  }) => { added: number; updated: number; skipped: number };

  upsertInvestmentTransaction: (
    tx: Omit<InvestmentTransaction, 'id'> & { id?: string },
  ) => InvestmentTransaction;
  bulkImportInvestmentTransactions: (params: {
    transactions: Array<Omit<InvestmentTransaction, 'id'>>;
    skipDuplicates: boolean;
  }) => { added: number; skipped: number };
  deleteInvestmentTransaction: (txId: string) => void;

  upsertContributionRoom: (config: ContributionRoomConfig) => void;
  updatePreferences: (prefs: Partial<VaultPreferences>) => void;

  // Feature 2: Expense Tracker mutations
  upsertExpenseTransaction: (
    tx: Omit<ExpenseTransaction, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ) => ExpenseTransaction;
  deleteExpenseTransaction: (txId: string) => void;
  bulkUpdateExpenses: (
    txIds: string[],
    patch: { categoryId?: string; sourceLabel?: string; excluded?: boolean; delete?: boolean },
  ) => void;
  renameExpenseSourceLabel: (
    oldLabel: string,
    newLabel: string,
  ) => { updatedTransactions: number; updatedBatches: number };
  removeExpenseSourceLabel: (
    label: string,
    reassignToLabel?: string,
  ) => { updatedTransactions: number; updatedBatches: number };
  commitStatementImportBatch: (params: {
    batch: Omit<StatementImportBatch, 'id' | 'importedAt'> & { id?: string; importedAt?: string };
    transactions: Array<Omit<ExpenseTransaction, 'id' | 'createdAt' | 'importBatchId'>>;
    newRules?: Array<Omit<MerchantCategoryRule, 'id' | 'createdAt' | 'updatedAt'>>;
  }) => { batch: StatementImportBatch; importedCount: number };
  deleteImportBatch: (batchId: string) => { removedTransactions: number };
  upsertExpenseCategory: (
    category: Omit<ExpenseCategory, 'id'> & { id?: string },
  ) => ExpenseCategory;
  deleteExpenseCategory: (categoryId: string, reassignToCategoryId: string) => void;
  upsertMerchantRule: (
    rule: Omit<MerchantCategoryRule, 'id' | 'createdAt' | 'updatedAt'> & {
      id?: string;
      createdAt?: string;
    },
    applyToExisting?: boolean,
  ) => { rule: MerchantCategoryRule; updatedTransactions: number };
  deleteMerchantRule: (ruleId: string) => void;
  reapplyAllMerchantRules: (onlyUncategorized?: boolean) => number;
}

let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

function clearAutoSaveTimer(): void {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
}

export const useVaultStore = create<VaultStoreState>((set, get) => {
  const scheduleAutoSave = () => {
    clearAutoSaveTimer();
    const { storageMode } = get();
    if (!storageMode || storageMode === 'demo') return;
    autoSaveTimer = setTimeout(() => {
      void get().saveNow({ createBackup: false });
    }, 1200);
  };

  const mutateDocument = (updater: (doc: VaultDocument) => VaultDocument) => {
    const current = get().document;
    if (!current) return;
    const now = new Date().toISOString();
    const nextBase = updater(current);
    const nextDoc: VaultDocument = {
      ...nextBase,
      revision: current.revision + 1,
      updatedAt: now,
    };

    const mode = get().storageMode;
    set({
      document: nextDoc,
      syncState: mode === 'demo' ? 'synced' : 'dirty',
      lastError: null,
    });
    scheduleAutoSave();
  };

  return {
    lifecycle: 'unauthenticated',
    storageMode: null,
    adapter: null,
    userProfile: null,
    envelope: null,
    dek: null,
    document: null,
    remoteModifiedTime: undefined,
    syncState: 'idle',
    lastSyncedAt: null,
    lastError: null,
    pendingRecoveryKey: null,
    backups: [],

    connectGoogleDrive: async (clientId: string) => {
      clearAutoSaveTimer();
      set({ lastError: null });
      const adapter = new GoogleDriveAdapter(clientId);
      const profile = await adapter.authenticate('select_account');
      const { envelope, remoteModifiedTime } = await adapter.loadEnvelope();

      set({
        adapter,
        storageMode: 'google-drive',
        userProfile: profile,
        envelope,
        remoteModifiedTime,
        dek: null,
        document: null,
        lifecycle: envelope ? 'locked' : 'needs-setup',
        syncState: 'idle',
        lastError: null,
      });
    },

    connectLocalVault: async () => {
      clearAutoSaveTimer();
      set({ lastError: null });
      const adapter = new LocalIndexedDbAdapter();
      const { envelope, remoteModifiedTime } = await adapter.loadEnvelope();

      set({
        adapter,
        storageMode: 'local',
        userProfile: null,
        envelope,
        remoteModifiedTime,
        dek: null,
        document: null,
        lifecycle: envelope ? 'locked' : 'needs-setup',
        syncState: 'idle',
        lastError: null,
      });
    },

    startDemoMode: () => {
      clearAutoSaveTimer();
      const adapter = new DemoAdapter();
      const demoDoc = createDemoVaultDocument();
      set({
        adapter,
        storageMode: 'demo',
        userProfile: { name: 'Demo Explorer', email: 'sandbox@local' },
        envelope: null,
        dek: null,
        document: demoDoc,
        lifecycle: 'unlocked',
        syncState: 'synced',
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
        pendingRecoveryKey: null,
        backups: [],
      });
    },

    disconnect: () => {
      clearAutoSaveTimer();
      const { adapter } = get();
      if (adapter instanceof GoogleDriveAdapter) {
        adapter.signOut();
      }
      set({
        lifecycle: 'unauthenticated',
        storageMode: null,
        adapter: null,
        userProfile: null,
        envelope: null,
        dek: null,
        document: null,
        remoteModifiedTime: undefined,
        syncState: 'idle',
        lastSyncedAt: null,
        lastError: null,
        pendingRecoveryKey: null,
        backups: [],
      });
    },

    createNewVault: async (passphrase: string) => {
      const { adapter } = get();
      if (!adapter) throw new Error('No storage provider connected.');

      const doc = createEmptyVaultDocument();
      const { envelope, dek, recoveryKey } = await createEncryptedVault(doc, passphrase);
      const { remoteModifiedTime } = await adapter.saveEnvelope(envelope, {
        force: true,
        createBackup: false,
      });

      set({
        envelope,
        dek,
        document: doc,
        remoteModifiedTime,
        lifecycle: 'unlocked',
        syncState: 'synced',
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
        pendingRecoveryKey: recoveryKey,
      });

      return recoveryKey;
    },

    clearPendingRecoveryKey: () => set({ pendingRecoveryKey: null }),

    unlockWithPassphrase: async (passphrase: string) => {
      const { envelope } = get();
      if (!envelope) throw new Error('No encrypted vault loaded.');
      const { document, dek } = await unlockVaultWithPassphrase(envelope, passphrase);
      set({
        document,
        dek,
        lifecycle: 'unlocked',
        syncState: 'synced',
        lastSyncedAt: envelope.updatedAt,
        lastError: null,
      });
      void get().refreshBackups();
    },

    unlockWithRecoveryKey: async (recoveryKey: string) => {
      const { envelope } = get();
      if (!envelope) throw new Error('No encrypted vault loaded.');
      const { document, dek } = await unlockVaultWithRecoveryKey(envelope, recoveryKey);
      set({
        document,
        dek,
        lifecycle: 'unlocked',
        syncState: 'synced',
        lastSyncedAt: envelope.updatedAt,
        lastError: null,
      });
      void get().refreshBackups();
    },

    lockVault: () => {
      clearAutoSaveTimer();
      const { storageMode, envelope } = get();
      if (storageMode === 'demo') {
        get().disconnect();
        return;
      }
      set({
        dek: null,
        document: null,
        pendingRecoveryKey: null,
        lifecycle: envelope ? 'locked' : 'unauthenticated',
        syncState: 'idle',
      });
    },

    saveNow: async (options) => {
      clearAutoSaveTimer();
      const { adapter, document, envelope, dek, remoteModifiedTime, storageMode } = get();
      if (storageMode === 'demo') {
        set({ syncState: 'synced', lastSyncedAt: new Date().toISOString() });
        return;
      }
      if (!adapter || !document || !envelope || !dek) {
        return;
      }

      set({ syncState: 'saving', lastError: null });
      try {
        const nextEnvelope = await encryptVaultWithDek(document, envelope, dek);
        const result = await adapter.saveEnvelope(nextEnvelope, {
          expectedModifiedTime: remoteModifiedTime,
          force: options?.force,
          createBackup: options?.createBackup ?? true,
        });

        set({
          envelope: nextEnvelope,
          remoteModifiedTime: result.remoteModifiedTime,
          syncState: 'synced',
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
        });
      } catch (err) {
        if (err instanceof StorageConflictError) {
          set({
            syncState: 'conflict',
            lastError: err.message,
          });
          return;
        }
        if (err instanceof StorageAuthExpiredError) {
          set({
            syncState: 'auth-expired',
            lastError: err.message,
          });
          return;
        }
        set({
          syncState: 'error',
          lastError: err instanceof Error ? err.message : 'Failed to save encrypted vault.',
        });
      }
    },

    reconnectGoogleDriveAndSave: async () => {
      const { adapter } = get();
      if (!(adapter instanceof GoogleDriveAdapter)) return;
      const profile = await adapter.authenticate('');
      set({ userProfile: profile, lastError: null });
      await get().saveNow({ createBackup: true });
    },

    reloadRemoteVault: async () => {
      const { adapter, dek } = get();
      if (!adapter || !dek) return;
      const { envelope, remoteModifiedTime } = await adapter.loadEnvelope();
      if (!envelope) {
        throw new Error('No vault found in remote storage.');
      }
      // Lock if vaultId changed; otherwise unlock requires passphrase if DEK differs
      set({
        envelope,
        remoteModifiedTime,
        dek: null,
        document: null,
        lifecycle: 'locked',
        syncState: 'idle',
        lastError: null,
      });
    },

    refreshBackups: async () => {
      const { adapter, storageMode } = get();
      if (!adapter || storageMode === 'demo') return;
      try {
        const backups = await adapter.listBackups();
        set({ backups });
      } catch {
        // Non-fatal
      }
    },

    restoreFromBackup: async (backupId: string) => {
      const { adapter, dek } = get();
      if (!adapter || !dek) throw new Error('Vault must be unlocked to restore a backup.');
      const backupEnvelope = await adapter.loadBackup(backupId);
      // Verify current DEK can decrypt backup or require passphrase if different vault
      // Try decrypting with current DEK via subtle directly by reusing encrypt/unlock check:
      const { remoteModifiedTime } = await adapter.saveEnvelope(backupEnvelope, {
        force: true,
        createBackup: true,
      });
      set({
        envelope: backupEnvelope,
        remoteModifiedTime,
        dek: null,
        document: null,
        lifecycle: 'locked',
        syncState: 'idle',
        lastError: null,
      });
    },

    changePassphrase: async (newPassphrase: string) => {
      const { adapter, document, envelope, dek, remoteModifiedTime, storageMode } = get();
      if (storageMode === 'demo') {
        throw new Error('Passphrase changes are disabled in Demo Sandbox mode.');
      }
      if (!adapter || !document || !envelope || !dek) {
        throw new Error('Vault is not unlocked.');
      }
      const nextDoc: VaultDocument = {
        ...document,
        revision: document.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      const nextEnvelope = await rotateVaultPassphrase(nextDoc, envelope, dek, newPassphrase);
      const res = await adapter.saveEnvelope(nextEnvelope, {
        expectedModifiedTime: remoteModifiedTime,
        createBackup: true,
      });
      set({
        document: nextDoc,
        envelope: nextEnvelope,
        remoteModifiedTime: res.remoteModifiedTime,
        syncState: 'synced',
        lastSyncedAt: new Date().toISOString(),
      });
    },

    regenerateRecoveryKey: async () => {
      const { adapter, document, envelope, dek, remoteModifiedTime, storageMode } = get();
      if (storageMode === 'demo') {
        throw new Error('Recovery key rotation is disabled in Demo Sandbox mode.');
      }
      if (!adapter || !document || !envelope || !dek) {
        throw new Error('Vault is not unlocked.');
      }
      const nextDoc: VaultDocument = {
        ...document,
        revision: document.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      const { envelope: nextEnvelope, recoveryKey } = await rotateVaultRecoveryKey(
        nextDoc,
        envelope,
        dek,
      );
      const res = await adapter.saveEnvelope(nextEnvelope, {
        expectedModifiedTime: remoteModifiedTime,
        createBackup: true,
      });
      set({
        document: nextDoc,
        envelope: nextEnvelope,
        remoteModifiedTime: res.remoteModifiedTime,
        syncState: 'synced',
        lastSyncedAt: new Date().toISOString(),
      });
      return recoveryKey;
    },

    importEncryptedVaultFile: async (importedEnvelope, secret, method) => {
      const { adapter } = get();
      const { document, dek } =
        method === 'passphrase'
          ? await unlockVaultWithPassphrase(importedEnvelope, secret)
          : await unlockVaultWithRecoveryKey(importedEnvelope, secret);

      let remoteModifiedTime: string | undefined;
      if (adapter && adapter.mode !== 'demo') {
        const res = await adapter.saveEnvelope(importedEnvelope, {
          force: true,
          createBackup: true,
        });
        remoteModifiedTime = res.remoteModifiedTime;
      }

      set({
        envelope: importedEnvelope,
        dek,
        document,
        remoteModifiedTime,
        lifecycle: 'unlocked',
        syncState: 'synced',
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });
    },

    migrateLocalToGoogleDrive: async (clientId: string) => {
      const { document, envelope, dek } = get();
      if (!document || !envelope || !dek) {
        throw new Error('Unlock your local encrypted vault before migrating to Google Drive.');
      }
      const driveAdapter = new GoogleDriveAdapter(clientId);
      const profile = await driveAdapter.authenticate('select_account');
      const freshEnvelope = await encryptVaultWithDek(document, envelope, dek);
      const res = await driveAdapter.saveEnvelope(freshEnvelope, {
        force: true,
        createBackup: true,
      });
      set({
        adapter: driveAdapter,
        storageMode: 'google-drive',
        userProfile: profile,
        envelope: freshEnvelope,
        remoteModifiedTime: res.remoteModifiedTime,
        syncState: 'synced',
        lastSyncedAt: new Date().toISOString(),
        lastError: null,
      });
      void get().refreshBackups();
    },

    upsertAccount: (input) => {
      const now = new Date().toISOString();
      const id = input.id ?? generateId('acc');
      const existing = get().document?.modules.netWorth.accounts.find((a) => a.id === id);

      const account: Account = {
        id,
        name: input.name.trim(),
        institution: input.institution?.trim() || undefined,
        category: input.category,
        subType: input.subType,
        tags: input.tags.map((t) => t.trim()).filter(Boolean),
        notes: input.notes?.trim() || undefined,
        isActive: input.isActive ?? existing?.isActive ?? true,
        createdAt: input.createdAt ?? existing?.createdAt ?? now,
        deactivatedAt:
          input.isActive === false
            ? input.deactivatedAt ?? existing?.deactivatedAt ?? now
            : undefined,
      };

      mutateDocument((doc) => {
        const accounts = doc.modules.netWorth.accounts;
        const exists = accounts.some((a) => a.id === account.id);
        return {
          ...doc,
          modules: {
            ...doc.modules,
            netWorth: {
              ...doc.modules.netWorth,
              accounts: exists
                ? accounts.map((a) => (a.id === account.id ? account : a))
                : [...accounts, account],
            },
          },
        };
      });

      return account;
    },

    toggleAccountActive: (accountId: string) => {
      const now = new Date().toISOString();
      mutateDocument((doc) => ({
        ...doc,
        modules: {
          ...doc.modules,
          netWorth: {
            ...doc.modules.netWorth,
            accounts: doc.modules.netWorth.accounts.map((acc) => {
              if (acc.id !== accountId) return acc;
              const nextActive = !acc.isActive;
              return {
                ...acc,
                isActive: nextActive,
                deactivatedAt: nextActive ? undefined : now,
              };
            }),
          },
        },
      }));
    },

    deleteAccount: (accountId: string) => {
      mutateDocument((doc) => {
        const nextSnapshots = doc.modules.netWorth.snapshots.map((snap) => {
          if (!(accountId in snap.balances)) return snap;
          const rest = { ...snap.balances };
          delete rest[accountId];
          return { ...snap, balances: rest };
        });

        return {
          ...doc,
          modules: {
            ...doc.modules,
            netWorth: {
              ...doc.modules.netWorth,
              accounts: doc.modules.netWorth.accounts.filter((a) => a.id !== accountId),
              snapshots: nextSnapshots,
            },
          },
        };
      });
    },

    upsertSnapshot: (input) => {
      const now = new Date().toISOString();
      const existingByDate = get().document?.modules.netWorth.snapshots.find(
        (s) => s.date === input.date || (input.id && s.id === input.id),
      );
      const snapshot: BalanceSnapshot = {
        id: input.id ?? existingByDate?.id ?? generateId('snap'),
        date: input.date,
        balances: input.balances,
        note: input.note?.trim() || undefined,
        updatedAt: now,
      };

      mutateDocument((doc) => {
        const filtered = doc.modules.netWorth.snapshots.filter(
          (s) => s.id !== snapshot.id && s.date !== snapshot.date,
        );
        const next = [...filtered, snapshot].sort((a, b) => a.date.localeCompare(b.date));
        return {
          ...doc,
          modules: {
            ...doc.modules,
            netWorth: {
              ...doc.modules.netWorth,
              snapshots: next,
            },
          },
        };
      });

      return snapshot;
    },

    deleteSnapshot: (snapshotId: string) => {
      mutateDocument((doc) => ({
        ...doc,
        modules: {
          ...doc.modules,
          netWorth: {
            ...doc.modules.netWorth,
            snapshots: doc.modules.netWorth.snapshots.filter((s) => s.id !== snapshotId),
          },
        },
      }));
    },

    bulkImportSnapshots: ({ newAccounts, importedSnapshots, conflictStrategy }) => {
      const now = new Date().toISOString();
      const summary = { added: 0, updated: 0, skipped: 0 };

      mutateDocument((doc) => {
        const existingAccounts = doc.modules.netWorth.accounts;
        const existingAccountIds = new Set(existingAccounts.map((a) => a.id));
        const mergedAccounts = [
          ...existingAccounts,
          ...newAccounts.filter((a) => !existingAccountIds.has(a.id)),
        ];

        const byDate = new Map<string, BalanceSnapshot>();
        for (const snap of doc.modules.netWorth.snapshots) {
          byDate.set(snap.date, { ...snap, balances: { ...snap.balances } });
        }

        for (const item of importedSnapshots) {
          const existing = byDate.get(item.date);
          if (!existing) {
            byDate.set(item.date, {
              id: generateId('snap'),
              date: item.date,
              balances: { ...item.balances },
              note: item.note,
              updatedAt: now,
            });
            summary.added += 1;
          } else if (conflictStrategy === 'skip') {
            summary.skipped += 1;
          } else if (conflictStrategy === 'overwrite') {
            byDate.set(item.date, {
              ...existing,
              balances: { ...item.balances },
              note: item.note ?? existing.note,
              updatedAt: now,
            });
            summary.updated += 1;
          } else {
            // merge
            byDate.set(item.date, {
              ...existing,
              balances: {
                ...existing.balances,
                ...item.balances,
              },
              note: item.note ?? existing.note,
              updatedAt: now,
            });
            summary.updated += 1;
          }
        }

        const sortedSnapshots = Array.from(byDate.values()).sort((a, b) =>
          a.date.localeCompare(b.date),
        );

        return {
          ...doc,
          modules: {
            ...doc.modules,
            netWorth: {
              ...doc.modules.netWorth,
              accounts: mergedAccounts,
              snapshots: sortedSnapshots,
            },
          },
        };
      });

      return summary;
    },

    upsertInvestmentTransaction: (input) => {
      const tx: InvestmentTransaction = {
        id: input.id ?? generateId('tx'),
        accountType: input.accountType,
        date: input.date,
        taxYear: input.taxYear,
        type: input.type,
        amount: Math.round(input.amount * 100) / 100,
        note: input.note?.trim() || undefined,
      };

      mutateDocument((doc) => {
        const list = doc.modules.netWorth.investmentTransactions;
        const exists = list.some((t) => t.id === tx.id);
        const next = (exists ? list.map((t) => (t.id === tx.id ? tx : t)) : [...list, tx]).sort(
          (a, b) => b.date.localeCompare(a.date),
        );
        return {
          ...doc,
          modules: {
            ...doc.modules,
            netWorth: {
              ...doc.modules.netWorth,
              investmentTransactions: next,
            },
          },
        };
      });

      return tx;
    },

    bulkImportInvestmentTransactions: ({ transactions, skipDuplicates }) => {
      const summary = { added: 0, skipped: 0 };

      mutateDocument((doc) => {
        const existingCounts = new Map<string, number>();

        const makeKey = (
          accountType: InvestmentSubType,
          date: string,
          taxYear: number,
          type: InvestmentTransaction['type'],
          amount: number,
        ) => `${accountType}|${date}|${taxYear}|${type}|${(Math.round(amount * 100) / 100).toFixed(2)}`;

        if (skipDuplicates) {
          for (const existing of doc.modules.netWorth.investmentTransactions) {
            const key = makeKey(
              existing.accountType,
              existing.date,
              existing.taxYear,
              existing.type,
              existing.amount,
            );
            existingCounts.set(key, (existingCounts.get(key) ?? 0) + 1);
          }
        }

        const toAdd: InvestmentTransaction[] = [];
        for (const item of transactions) {
          const roundedAmount = Math.round(item.amount * 100) / 100;
          if (!Number.isFinite(roundedAmount) || roundedAmount <= 0) {
            summary.skipped += 1;
            continue;
          }

          if (skipDuplicates) {
            const key = makeKey(item.accountType, item.date, item.taxYear, item.type, roundedAmount);
            const remainingMatches = existingCounts.get(key) ?? 0;
            if (remainingMatches > 0) {
              existingCounts.set(key, remainingMatches - 1);
              summary.skipped += 1;
              continue;
            }
          }

          toAdd.push({
            id: generateId('tx'),
            accountType: item.accountType,
            date: item.date,
            taxYear: item.taxYear,
            type: item.type,
            amount: roundedAmount,
            note: item.note?.trim() || undefined,
          });
          summary.added += 1;
        }

        const next = [...doc.modules.netWorth.investmentTransactions, ...toAdd].sort((a, b) =>
          b.date.localeCompare(a.date),
        );

        return {
          ...doc,
          modules: {
            ...doc.modules,
            netWorth: {
              ...doc.modules.netWorth,
              investmentTransactions: next,
            },
          },
        };
      });

      return summary;
    },

    deleteInvestmentTransaction: (txId: string) => {
      mutateDocument((doc) => ({
        ...doc,
        modules: {
          ...doc.modules,
          netWorth: {
            ...doc.modules.netWorth,
            investmentTransactions: doc.modules.netWorth.investmentTransactions.filter(
              (t) => t.id !== txId,
            ),
          },
        },
      }));
    },

    upsertContributionRoom: (config) => {
      mutateDocument((doc) => {
        const list = doc.modules.netWorth.contributionRooms;
        const exists = list.some((r) => r.year === config.year);
        const next = (
          exists ? list.map((r) => (r.year === config.year ? config : r)) : [...list, config]
        ).sort((a, b) => b.year - a.year);
        return {
          ...doc,
          modules: {
            ...doc.modules,
            netWorth: {
              ...doc.modules.netWorth,
              contributionRooms: next,
            },
          },
        };
      });
    },

    updatePreferences: (prefs) => {
      mutateDocument((doc) => ({
        ...doc,
        preferences: {
          ...doc.preferences,
          ...prefs,
        },
      }));
    },

    upsertExpenseTransaction: (input) => {
      const now = new Date().toISOString();
      const tx: ExpenseTransaction = {
        id: input.id ?? generateId('exp'),
        date: input.date,
        merchant: input.merchant.trim() || 'Unknown Merchant',
        rawDescription: input.rawDescription.trim() || input.merchant.trim() || 'Unknown Merchant',
        amount: Math.round(Math.abs(input.amount) * 100) / 100,
        type: input.type,
        categoryId: input.categoryId || UNCATEGORIZED_CATEGORY_ID,
        sourceLabel: input.sourceLabel.trim() || 'Manual Entry',
        note: input.note?.trim() || undefined,
        importBatchId: input.importBatchId,
        classificationSource: input.classificationSource,
        confidence: input.confidence,
        excluded: input.excluded ? true : undefined,
        createdAt: input.createdAt ?? now,
      };

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        const exists = exp.transactions.some((t) => t.id === tx.id);
        const nextTransactions = (
          exists ? exp.transactions.map((t) => (t.id === tx.id ? tx : t)) : [...exp.transactions, tx]
        ).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              transactions: nextTransactions,
            },
          },
        };
      });

      return tx;
    },

    deleteExpenseTransaction: (txId: string) => {
      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              transactions: exp.transactions.filter((t) => t.id !== txId),
            },
          },
        };
      });
    },

    bulkUpdateExpenses: (txIds, patch) => {
      if (txIds.length === 0) return;
      const idSet = new Set(txIds);
      const trimmedSource =
        patch.sourceLabel !== undefined ? patch.sourceLabel.trim() : undefined;

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        let nextTransactions: ExpenseTransaction[];

        if (patch.delete) {
          nextTransactions = exp.transactions.filter((t) => !idSet.has(t.id));
        } else {
          nextTransactions = exp.transactions.map((t) => {
            if (!idSet.has(t.id)) return t;
            return {
              ...t,
              ...(patch.categoryId !== undefined
                ? { categoryId: patch.categoryId, classificationSource: 'manual' as const }
                : {}),
              ...(trimmedSource ? { sourceLabel: trimmedSource } : {}),
              ...(patch.excluded !== undefined
                ? { excluded: patch.excluded ? true : undefined }
                : {}),
            };
          });
        }

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              transactions: nextTransactions,
            },
          },
        };
      });
    },

    renameExpenseSourceLabel: (oldLabel, newLabel) => {
      const from = oldLabel.trim();
      const to = newLabel.trim();
      if (!from || !to || from === to) {
        return { updatedTransactions: 0, updatedBatches: 0 };
      }

      let updatedTransactions = 0;
      let updatedBatches = 0;

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        const nextTransactions = exp.transactions.map((tx) => {
          if (tx.sourceLabel !== from) return tx;
          updatedTransactions += 1;
          return { ...tx, sourceLabel: to };
        });
        const nextBatches = exp.importBatches.map((batch) => {
          if (batch.sourceLabel !== from) return batch;
          updatedBatches += 1;
          return { ...batch, sourceLabel: to };
        });

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              transactions: nextTransactions,
              importBatches: nextBatches,
            },
          },
        };
      });

      return { updatedTransactions, updatedBatches };
    },

    removeExpenseSourceLabel: (label, reassignToLabel = '') => {
      const target = label.trim();
      const replacement = reassignToLabel.trim();
      if (!target || target === replacement) {
        return { updatedTransactions: 0, updatedBatches: 0 };
      }

      let updatedTransactions = 0;
      let updatedBatches = 0;

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        const nextTransactions = exp.transactions.map((tx) => {
          if (tx.sourceLabel !== target) return tx;
          updatedTransactions += 1;
          return { ...tx, sourceLabel: replacement };
        });
        const nextBatches = exp.importBatches.map((batch) => {
          if (batch.sourceLabel !== target) return batch;
          updatedBatches += 1;
          return { ...batch, sourceLabel: replacement };
        });

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              transactions: nextTransactions,
              importBatches: nextBatches,
            },
          },
        };
      });

      return { updatedTransactions, updatedBatches };
    },

    commitStatementImportBatch: ({ batch: batchInput, transactions, newRules = [] }) => {
      const now = new Date().toISOString();
      const batchId = batchInput.id ?? generateId('batch');
      const batch: StatementImportBatch = {
        id: batchId,
        fileName: batchInput.fileName,
        fileType: batchInput.fileType,
        sourceLabel: batchInput.sourceLabel.trim() || 'Statement',
        parserMode: batchInput.parserMode,
        importedAt: batchInput.importedAt ?? now,
        importedCount: transactions.length,
        skippedCount: batchInput.skippedCount,
      };

      const createdTransactions: ExpenseTransaction[] = transactions.map((item) => ({
        id: generateId('exp'),
        date: item.date,
        merchant: item.merchant.trim() || 'Unknown Merchant',
        rawDescription: item.rawDescription.trim() || item.merchant.trim() || 'Unknown Merchant',
        amount: Math.round(Math.abs(item.amount) * 100) / 100,
        type: item.type,
        categoryId: item.categoryId || UNCATEGORIZED_CATEGORY_ID,
        sourceLabel: item.sourceLabel.trim() || batch.sourceLabel,
        note: item.note?.trim() || undefined,
        importBatchId: batchId,
        classificationSource: item.classificationSource,
        confidence: item.confidence,
        excluded: item.excluded ? true : undefined,
        createdAt: now,
      }));

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        const mergedRules = [...exp.merchantRules];

        for (const r of newRules) {
          const pattern = normalizeMerchantName(r.pattern || r.displayPattern);
          if (!pattern) continue;
          const existingIdx = mergedRules.findIndex(
            (er) => er.pattern === pattern && er.matchType === r.matchType,
          );
          if (existingIdx >= 0) {
            mergedRules[existingIdx] = {
              ...mergedRules[existingIdx],
              categoryId: r.categoryId,
              displayPattern: r.displayPattern || mergedRules[existingIdx].displayPattern,
              normalizedMerchant: r.normalizedMerchant ?? mergedRules[existingIdx].normalizedMerchant,
              updatedAt: now,
            };
          } else {
            mergedRules.push({
              id: generateId('rule'),
              pattern,
              displayPattern: r.displayPattern.trim() || pattern,
              matchType: r.matchType,
              categoryId: r.categoryId,
              normalizedMerchant: r.normalizedMerchant?.trim() || undefined,
              createdAt: now,
              updatedAt: now,
            });
          }
        }

        const nextTransactions = [...exp.transactions, ...createdTransactions].sort(
          (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
        );
        const nextBatches = [batch, ...exp.importBatches];

        const nextExpenses: ExpenseModuleData = {
          ...exp,
          transactions: nextTransactions,
          merchantRules: mergedRules,
          importBatches: nextBatches,
        };

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: nextExpenses,
          },
        };
      });

      return { batch, importedCount: createdTransactions.length };
    },

    deleteImportBatch: (batchId: string) => {
      let removedTransactions = 0;

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        const kept = exp.transactions.filter((t) => {
          if (t.importBatchId === batchId) {
            removedTransactions += 1;
            return false;
          }
          return true;
        });

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              transactions: kept,
              importBatches: exp.importBatches.filter((b) => b.id !== batchId),
            },
          },
        };
      });

      return { removedTransactions };
    },

    upsertExpenseCategory: (input) => {
      const category: ExpenseCategory = {
        id: input.id ?? generateId('cat'),
        name: input.name.trim(),
        color: input.color,
        icon: input.icon,
        isDefault: input.isDefault,
        isArchived: input.isArchived,
      };

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        const exists = exp.categories.some((c) => c.id === category.id);
        const nextCategories = exists
          ? exp.categories.map((c) => (c.id === category.id ? category : c))
          : [...exp.categories, category];

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              categories: nextCategories,
            },
          },
        };
      });

      return category;
    },

    deleteExpenseCategory: (categoryId: string, reassignToCategoryId: string) => {
      if (categoryId === UNCATEGORIZED_CATEGORY_ID) return;
      const targetId =
        reassignToCategoryId && reassignToCategoryId !== categoryId
          ? reassignToCategoryId
          : UNCATEGORIZED_CATEGORY_ID;

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              categories: exp.categories.filter((c) => c.id !== categoryId),
              transactions: exp.transactions.map((t) =>
                t.categoryId === categoryId ? { ...t, categoryId: targetId } : t,
              ),
              merchantRules: exp.merchantRules.map((r) =>
                r.categoryId === categoryId ? { ...r, categoryId: targetId } : r,
              ),
            },
          },
        };
      });
    },

    upsertMerchantRule: (input, applyToExisting = false) => {
      const now = new Date().toISOString();
      const pattern = normalizeMerchantName(input.pattern || input.displayPattern);
      let savedRule: MerchantCategoryRule = {
        id: input.id ?? generateId('rule'),
        pattern: pattern || input.displayPattern.trim().toLowerCase(),
        displayPattern: input.displayPattern.trim() || pattern,
        matchType: input.matchType,
        categoryId: input.categoryId,
        normalizedMerchant: input.normalizedMerchant?.trim() || undefined,
        createdAt: input.createdAt ?? now,
        updatedAt: now,
      };
      let updatedTransactions = 0;

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        const existingByIdOrPattern = exp.merchantRules.find(
          (r) =>
            r.id === savedRule.id ||
            (r.pattern === savedRule.pattern && r.matchType === savedRule.matchType),
        );

        if (existingByIdOrPattern) {
          savedRule = {
            ...savedRule,
            id: existingByIdOrPattern.id,
            createdAt: existingByIdOrPattern.createdAt,
          };
        }

        const nextRules = existingByIdOrPattern
          ? exp.merchantRules.map((r) => (r.id === savedRule.id ? savedRule : r))
          : [...exp.merchantRules, savedRule];

        let nextTransactions = exp.transactions;
        if (applyToExisting) {
          nextTransactions = exp.transactions.map((tx) => {
            const matched = matchMerchantRule(tx.rawDescription, tx.merchant, [savedRule]);
            if (!matched) return tx;
            if (
              tx.categoryId === savedRule.categoryId &&
              (!savedRule.normalizedMerchant || tx.merchant === savedRule.normalizedMerchant)
            ) {
              return tx;
            }
            updatedTransactions += 1;
            return {
              ...tx,
              categoryId: savedRule.categoryId,
              merchant: savedRule.normalizedMerchant || tx.merchant,
              classificationSource: 'rule' as const,
            };
          });
        }

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              merchantRules: nextRules,
              transactions: nextTransactions,
            },
          },
        };
      });

      return { rule: savedRule, updatedTransactions };
    },

    deleteMerchantRule: (ruleId: string) => {
      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              merchantRules: exp.merchantRules.filter((r) => r.id !== ruleId),
            },
          },
        };
      });
    },

    reapplyAllMerchantRules: (onlyUncategorized = false) => {
      let updatedCount = 0;

      mutateDocument((doc) => {
        const exp = getExpenseModuleData(doc);
        const nextTransactions = exp.transactions.map((tx) => {
          if (onlyUncategorized && tx.categoryId !== UNCATEGORIZED_CATEGORY_ID) {
            return tx;
          }
          const matched = matchMerchantRule(tx.rawDescription, tx.merchant, exp.merchantRules);
          if (!matched) return tx;
          const nextMerchant = matched.normalizedMerchant || tx.merchant;
          if (tx.categoryId === matched.categoryId && tx.merchant === nextMerchant) {
            return tx;
          }
          updatedCount += 1;
          return {
            ...tx,
            categoryId: matched.categoryId,
            merchant: nextMerchant,
            classificationSource: 'rule' as const,
          };
        });

        return {
          ...doc,
          modules: {
            ...doc.modules,
            expenses: {
              ...exp,
              transactions: nextTransactions,
            },
          },
        };
      });

      return updatedCount;
    },
  };
});
