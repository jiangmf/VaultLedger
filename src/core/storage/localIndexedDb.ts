import { isEncryptedVaultEnvelope, type EncryptedVaultEnvelope } from '../crypto/envelope';
import {
  StorageConflictError,
  type StorageAdapter,
  type StorageBackupInfo,
  type StorageLoadResult,
  type StorageSaveResult,
} from './adapter';

const DB_NAME = 'vaultledger_encrypted_store';
const DB_VERSION = 1;
const STORE_VAULT = 'vault';
const STORE_BACKUPS = 'backups';
const PRIMARY_KEY = 'primary_vault';
const MAX_BACKUPS = 10;

interface StoredVaultRecord {
  key: string;
  envelope: EncryptedVaultEnvelope;
  modifiedTime: string;
}

interface StoredBackupRecord {
  id: string;
  name: string;
  createdAt: string;
  sizeBytes: number;
  envelope: EncryptedVaultEnvelope;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_VAULT)) {
        db.createObjectStore(STORE_VAULT, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
        db.createObjectStore(STORE_BACKUPS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function formatBackupTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export class LocalIndexedDbAdapter implements StorageAdapter {
  readonly mode = 'local' as const;
  readonly label = 'Local Encrypted Vault (Browser)';

  async loadEnvelope(): Promise<StorageLoadResult> {
    const db = await openDb();
    try {
      const record = await new Promise<StoredVaultRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_VAULT, 'readonly');
        const req = tx.objectStore(STORE_VAULT).get(PRIMARY_KEY);
        req.onsuccess = () => resolve(req.result as StoredVaultRecord | undefined);
        req.onerror = () => reject(req.error);
      });

      if (!record || !isEncryptedVaultEnvelope(record.envelope)) {
        return { envelope: null };
      }

      return {
        envelope: record.envelope,
        remoteModifiedTime: record.modifiedTime,
      };
    } finally {
      db.close();
    }
  }

  async saveEnvelope(
    envelope: EncryptedVaultEnvelope,
    options?: {
      expectedModifiedTime?: string;
      force?: boolean;
      createBackup?: boolean;
    },
  ): Promise<StorageSaveResult> {
    const db = await openDb();
    try {
      const existing = await new Promise<StoredVaultRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_VAULT, 'readonly');
        const req = tx.objectStore(STORE_VAULT).get(PRIMARY_KEY);
        req.onsuccess = () => resolve(req.result as StoredVaultRecord | undefined);
        req.onerror = () => reject(req.error);
      });

      if (
        !options?.force &&
        existing &&
        options?.expectedModifiedTime &&
        existing.modifiedTime !== options.expectedModifiedTime
      ) {
        throw new StorageConflictError(
          'Local vault was updated in another tab since you loaded it.',
          existing.modifiedTime,
        );
      }

      const now = new Date();
      const modifiedTime = now.toISOString();

      // Create rolling backup of previous encrypted vault before overwriting
      if (existing && (options?.createBackup ?? true)) {
        const serializedPrev = JSON.stringify(existing.envelope);
        const backupRecord: StoredBackupRecord = {
          id: `local_bak_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`,
          name: `vault-${formatBackupTimestamp(now)}.enc.json`,
          createdAt: modifiedTime,
          sizeBytes: serializedPrev.length,
          envelope: existing.envelope,
        };

        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_BACKUPS, 'readwrite');
          tx.objectStore(STORE_BACKUPS).put(backupRecord);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });

        await this.pruneBackups(db);
      }

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_VAULT, 'readwrite');
        tx.objectStore(STORE_VAULT).put({
          key: PRIMARY_KEY,
          envelope,
          modifiedTime,
        } satisfies StoredVaultRecord);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      return { remoteModifiedTime: modifiedTime };
    } finally {
      db.close();
    }
  }

  private async pruneBackups(db: IDBDatabase): Promise<void> {
    const all = await new Promise<StoredBackupRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_BACKUPS, 'readonly');
      const req = tx.objectStore(STORE_BACKUPS).getAll();
      req.onsuccess = () => resolve((req.result as StoredBackupRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });

    if (all.length <= MAX_BACKUPS) return;
    const sorted = [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const toDelete = sorted.slice(MAX_BACKUPS);

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BACKUPS, 'readwrite');
      const store = tx.objectStore(STORE_BACKUPS);
      for (const item of toDelete) {
        store.delete(item.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async listBackups(): Promise<StorageBackupInfo[]> {
    const db = await openDb();
    try {
      const all = await new Promise<StoredBackupRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_BACKUPS, 'readonly');
        const req = tx.objectStore(STORE_BACKUPS).getAll();
        req.onsuccess = () => resolve((req.result as StoredBackupRecord[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      return all
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(({ id, name, createdAt, sizeBytes }) => ({
          id,
          name,
          createdAt,
          sizeBytes,
        }));
    } finally {
      db.close();
    }
  }

  async loadBackup(backupId: string): Promise<EncryptedVaultEnvelope> {
    const db = await openDb();
    try {
      const rec = await new Promise<StoredBackupRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_BACKUPS, 'readonly');
        const req = tx.objectStore(STORE_BACKUPS).get(backupId);
        req.onsuccess = () => resolve(req.result as StoredBackupRecord | undefined);
        req.onerror = () => reject(req.error);
      });
      if (!rec || !isEncryptedVaultEnvelope(rec.envelope)) {
        throw new Error('Backup not found or invalid.');
      }
      return rec.envelope;
    } finally {
      db.close();
    }
  }

  async clearAll(): Promise<void> {
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_VAULT, STORE_BACKUPS], 'readwrite');
        tx.objectStore(STORE_VAULT).clear();
        tx.objectStore(STORE_BACKUPS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
}
