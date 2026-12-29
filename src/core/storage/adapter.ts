import type { EncryptedVaultEnvelope } from '../crypto/envelope';

export type StorageMode = 'google-drive' | 'local' | 'demo';

export interface StorageBackupInfo {
  id: string;
  name: string;
  createdAt: string;
  sizeBytes?: number;
}

export interface StorageLoadResult {
  envelope: EncryptedVaultEnvelope | null;
  remoteModifiedTime?: string;
}

export interface StorageSaveResult {
  remoteModifiedTime?: string;
}

export interface StorageUserProfile {
  email?: string;
  name?: string;
  picture?: string;
}

export class StorageConflictError extends Error {
  readonly remoteModifiedTime?: string;

  constructor(message: string, remoteModifiedTime?: string) {
    super(message);
    this.name = 'StorageConflictError';
    this.remoteModifiedTime = remoteModifiedTime;
  }
}

export class StorageAuthExpiredError extends Error {
  constructor(message = 'Google Drive session expired. Please reconnect to save your changes.') {
    super(message);
    this.name = 'StorageAuthExpiredError';
  }
}

export interface StorageAdapter {
  readonly mode: StorageMode;
  readonly label: string;

  loadEnvelope(): Promise<StorageLoadResult>;
  saveEnvelope(
    envelope: EncryptedVaultEnvelope,
    options?: {
      expectedModifiedTime?: string;
      force?: boolean;
      createBackup?: boolean;
    },
  ): Promise<StorageSaveResult>;

  listBackups(): Promise<StorageBackupInfo[]>;
  loadBackup(backupId: string): Promise<EncryptedVaultEnvelope>;
  getUserProfile?(): StorageUserProfile | null;
}
