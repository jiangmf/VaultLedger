import type { LocalAiBridge } from '../ai/localAiClient';
import { isEncryptedVaultEnvelope, type EncryptedVaultEnvelope } from '../crypto/envelope';
import {
  StorageAuthExpiredError,
  StorageConflictError,
  type StorageAdapter,
  type StorageBackupInfo,
  type StorageLoadResult,
  type StorageSaveResult,
  type StorageUserProfile,
} from './adapter';

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'openid',
  'email',
  'profile',
].join(' ');

const ROOT_FOLDER_NAME = 'FinancialTracker';
const BACKUPS_FOLDER_NAME = 'backups';
const VAULT_FILE_NAME = 'vault.enc.json';
const MAX_DRIVE_BACKUPS = 10;
const CLIENT_ID_STORAGE_KEY = 'vaultledger_google_client_id';
const CLIENT_SECRET_STORAGE_KEY = 'vaultledger_google_client_secret';

interface VaultElectronBridge {
  isElectron: boolean;
  platform: string;
  googleOAuthSignIn: (params: {
    clientId: string;
    clientSecret?: string;
    prompt?: string;
  }) => Promise<{
    accessToken: string;
    expiresIn: number;
    refreshToken: string | null;
  }>;
  googleOAuthRefresh: (params: {
    clientId: string;
    clientSecret?: string;
    refreshToken: string;
  }) => Promise<{
    accessToken: string;
    expiresIn: number;
  }>;
  openExternal: (url: string) => Promise<void>;
  localAi?: LocalAiBridge;
}

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: '' | 'consent' | 'select_account' }) => void;
}

declare global {
  interface Window {
    vaultElectron?: VaultElectronBridge;
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: GoogleTokenResponse) => void;
            error_callback?: (error: { type: string; message?: string }) => void;
          }) => GoogleTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  createdTime?: string;
  size?: string;
}

export function isElectronApp(): boolean {
  return Boolean(typeof window !== 'undefined' && window.vaultElectron?.isElectron);
}

export function getConfiguredGoogleClientId(): string {
  const fromEnv = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim();
  if (fromEnv) return fromEnv;
  try {
    return window.localStorage.getItem(CLIENT_ID_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveGoogleClientId(clientId: string): void {
  const trimmed = clientId.trim();
  if (!trimmed) {
    window.localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
  } else {
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, trimmed);
  }
}

export function isEnvGoogleClientIdConfigured(): boolean {
  return Boolean((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim());
}

export function getConfiguredGoogleClientSecret(): string {
  const fromEnv = (import.meta.env.VITE_GOOGLE_CLIENT_SECRET as string | undefined)?.trim();
  if (fromEnv) return fromEnv;
  try {
    return window.localStorage.getItem(CLIENT_SECRET_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveGoogleClientSecret(clientSecret: string): void {
  const trimmed = clientSecret.trim();
  if (!trimmed) {
    window.localStorage.removeItem(CLIENT_SECRET_STORAGE_KEY);
  } else {
    window.localStorage.setItem(CLIENT_SECRET_STORAGE_KEY, trimmed);
  }
}

export function isEnvGoogleClientSecretConfigured(): boolean {
  return Boolean((import.meta.env.VITE_GOOGLE_CLIENT_SECRET as string | undefined)?.trim());
}

let gisLoadPromise: Promise<void> | null = null;

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Identity Services requires a browser environment.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load Google Identity Services script.')),
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Identity Services script. Check your internet connection.'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

function formatBackupTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export class GoogleDriveAdapter implements StorageAdapter {
  readonly mode = 'google-drive' as const;
  readonly label = 'Google Drive (Encrypted)';

  private clientId: string;
  private clientSecret: string;
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private tokenExpiresAt = 0;
  private userProfile: StorageUserProfile | null = null;
  private rootFolderId: string | null = null;
  private backupsFolderId: string | null = null;

  constructor(clientId: string, clientSecret?: string) {
    this.clientId = clientId.trim();
    this.clientSecret = (clientSecret ?? getConfiguredGoogleClientSecret()).trim();
  }

  getUserProfile(): StorageUserProfile | null {
    return this.userProfile;
  }

  isTokenValid(): boolean {
    return Boolean(this.accessToken) && Date.now() < this.tokenExpiresAt - 30_000;
  }

  async authenticate(prompt: '' | 'consent' | 'select_account' = 'select_account'): Promise<StorageUserProfile | null> {
    if (!this.clientId) {
      throw new Error('Google Cloud OAuth Client ID is not configured.');
    }

    // Native desktop OAuth 2.0 + PKCE via system browser & loopback server when running in Electron
    if (isElectronApp() && window.vaultElectron) {
      const desktopResp = await window.vaultElectron.googleOAuthSignIn({
        clientId: this.clientId,
        clientSecret: this.clientSecret || undefined,
        prompt: prompt || undefined,
      });
      this.accessToken = desktopResp.accessToken;
      this.refreshToken = desktopResp.refreshToken;
      this.tokenExpiresAt = Date.now() + (desktopResp.expiresIn ?? 3500) * 1000;
      await this.fetchUserProfile();
      return this.userProfile;
    }

    await loadGisScript();
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      throw new Error('Google OAuth2 client failed to initialize.');
    }

    const tokenResp = await new Promise<GoogleTokenResponse>((resolve, reject) => {
      const client = oauth2.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPES,
        callback: (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || `Google sign-in failed: ${resp.error}`));
            return;
          }
          resolve(resp);
        },
        error_callback: (err) => {
          reject(new Error(err.message || `Google sign-in cancelled (${err.type}).`));
        },
      });
      client.requestAccessToken({ prompt });
    });

    if (!tokenResp.access_token) {
      throw new Error('Google OAuth did not return an access token.');
    }

    this.accessToken = tokenResp.access_token;
    const expiresInSec = tokenResp.expires_in ?? 3500;
    this.tokenExpiresAt = Date.now() + expiresInSec * 1000;

    await this.fetchUserProfile();
    return this.userProfile;
  }

  signOut(): void {
    const token = this.accessToken;
    this.accessToken = null;
    this.refreshToken = null;
    this.tokenExpiresAt = 0;
    this.userProfile = null;
    this.rootFolderId = null;
    this.backupsFolderId = null;

    if (token && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(token);
      } catch {
        // Ignore revoke errors on sign-out
      }
    }
  }

  private async fetchUserProfile(): Promise<void> {
    try {
      const resp = await this.authorizedFetch('https://www.googleapis.com/oauth2/v3/userinfo');
      if (resp.ok) {
        const data = (await resp.json()) as {
          email?: string;
          name?: string;
          picture?: string;
        };
        this.userProfile = {
          email: data.email,
          name: data.name,
          picture: data.picture,
        };
      }
    } catch {
      // Non-fatal if userinfo fails
    }
  }

  private async authorizedFetch(url: string, init: RequestInit = {}): Promise<Response> {
    if ((!this.accessToken || !this.isTokenValid()) && this.refreshToken && isElectronApp() && window.vaultElectron) {
      try {
        const refreshed = await window.vaultElectron.googleOAuthRefresh({
          clientId: this.clientId,
          clientSecret: this.clientSecret || undefined,
          refreshToken: this.refreshToken,
        });
        this.accessToken = refreshed.accessToken;
        this.tokenExpiresAt = Date.now() + (refreshed.expiresIn ?? 3500) * 1000;
      } catch {
        this.accessToken = null;
        this.tokenExpiresAt = 0;
      }
    }

    if (!this.accessToken || !this.isTokenValid()) {
      throw new StorageAuthExpiredError();
    }

    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.accessToken}`);

    const response = await fetch(url, {
      ...init,
      headers,
    });

    if (response.status === 401) {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      throw new StorageAuthExpiredError();
    }

    return response;
  }

  private async findOrCreateFolder(name: string, parentId?: string): Promise<string> {
    const queryParts = [
      `name = '${name.replace(/'/g, "\\'")}'`,
      `mimeType = 'application/vnd.google-apps.folder'`,
      `trashed = false`,
    ];
    if (parentId) {
      queryParts.push(`'${parentId}' in parents`);
    }

    const params = new URLSearchParams({
      q: queryParts.join(' and '),
      fields: 'files(id, name)',
      spaces: 'drive',
      pageSize: '5',
    });

    const searchResp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
    if (!searchResp.ok) {
      throw new Error(`Google Drive search failed (${searchResp.status}).`);
    }
    const searchData = (await searchResp.json()) as { files?: DriveFileMeta[] };
    if (searchData.files && searchData.files.length > 0) {
      return searchData.files[0].id;
    }

    const metadata: Record<string, unknown> = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
    };
    if (parentId) {
      metadata.parents = [parentId];
    }

    const createResp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    });

    if (!createResp.ok) {
      throw new Error(`Failed to create folder "${name}" in Google Drive (${createResp.status}).`);
    }
    const created = (await createResp.json()) as { id: string };
    return created.id;
  }

  private async ensureFolderIds(): Promise<{ rootId: string; backupsId: string }> {
    if (!this.rootFolderId) {
      this.rootFolderId = await this.findOrCreateFolder(ROOT_FOLDER_NAME);
    }
    if (!this.backupsFolderId) {
      this.backupsFolderId = await this.findOrCreateFolder(BACKUPS_FOLDER_NAME, this.rootFolderId);
    }
    return { rootId: this.rootFolderId, backupsId: this.backupsFolderId };
  }

  private async findVaultFileMeta(rootId: string): Promise<DriveFileMeta | null> {
    const q = `name = '${VAULT_FILE_NAME}' and '${rootId}' in parents and trashed = false`;
    const params = new URLSearchParams({
      q,
      fields: 'files(id, name, modifiedTime, size)',
      orderBy: 'modifiedTime desc',
      pageSize: '5',
    });

    const resp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
    if (!resp.ok) {
      throw new Error(`Failed to query vault file in Google Drive (${resp.status}).`);
    }
    const data = (await resp.json()) as { files?: DriveFileMeta[] };
    return data.files?.[0] ?? null;
  }

  private async downloadJsonFile(fileId: string): Promise<unknown> {
    const resp = await this.authorizedFetch(`${DRIVE_API_BASE}/files/${fileId}?alt=media`);
    if (!resp.ok) {
      throw new Error(`Failed to download encrypted vault from Google Drive (${resp.status}).`);
    }
    return resp.json();
  }

  private async uploadMultipartJson(
    metadata: Record<string, unknown>,
    contentJson: string,
    existingFileId?: string,
  ): Promise<DriveFileMeta> {
    const boundary = `vaultledger_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    const body = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      contentJson,
      `--${boundary}--`,
    ].join('\r\n');

    const url = existingFileId
      ? `${DRIVE_UPLOAD_BASE}/files/${existingFileId}?uploadType=multipart&fields=id,name,modifiedTime,size`
      : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,modifiedTime,size`;

    const resp = await this.authorizedFetch(url, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });

    if (!resp.ok) {
      throw new Error(`Failed to upload encrypted vault to Google Drive (${resp.status}).`);
    }
    return (await resp.json()) as DriveFileMeta;
  }

  async loadEnvelope(): Promise<StorageLoadResult> {
    const { rootId } = await this.ensureFolderIds();
    const meta = await this.findVaultFileMeta(rootId);
    if (!meta) {
      return { envelope: null };
    }

    const raw = await this.downloadJsonFile(meta.id);
    if (!isEncryptedVaultEnvelope(raw)) {
      throw new Error('The vault.enc.json file in Google Drive is not a valid VaultLedger envelope.');
    }

    return {
      envelope: raw,
      remoteModifiedTime: meta.modifiedTime,
    };
  }

  async saveEnvelope(
    envelope: EncryptedVaultEnvelope,
    options?: {
      expectedModifiedTime?: string;
      force?: boolean;
      createBackup?: boolean;
    },
  ): Promise<StorageSaveResult> {
    const { rootId, backupsId } = await this.ensureFolderIds();
    const existingMeta = await this.findVaultFileMeta(rootId);

    if (
      !options?.force &&
      existingMeta &&
      options?.expectedModifiedTime &&
      existingMeta.modifiedTime &&
      existingMeta.modifiedTime !== options.expectedModifiedTime
    ) {
      throw new StorageConflictError(
        'Your vault in Google Drive was modified by another session or device.',
        existingMeta.modifiedTime,
      );
    }

    // Create rolling encrypted backup of the prior version before overwriting
    if (existingMeta && (options?.createBackup ?? true)) {
      try {
        const previousRaw = await this.downloadJsonFile(existingMeta.id);
        const backupName = `vault-${formatBackupTimestamp(new Date())}.enc.json`;
        await this.uploadMultipartJson(
          {
            name: backupName,
            parents: [backupsId],
            mimeType: 'application/json',
          },
          JSON.stringify(previousRaw, null, 2),
        );
        await this.pruneDriveBackups(backupsId);
      } catch {
        // Backup failure should not block saving primary encrypted vault
      }
    }

    const serialized = JSON.stringify(envelope, null, 2);
    const saved = existingMeta
      ? await this.uploadMultipartJson(
          { name: VAULT_FILE_NAME, mimeType: 'application/json' },
          serialized,
          existingMeta.id,
        )
      : await this.uploadMultipartJson(
          { name: VAULT_FILE_NAME, parents: [rootId], mimeType: 'application/json' },
          serialized,
        );

    return {
      remoteModifiedTime: saved.modifiedTime,
    };
  }

  private async pruneDriveBackups(backupsId: string): Promise<void> {
    const params = new URLSearchParams({
      q: `'${backupsId}' in parents and trashed = false`,
      fields: 'files(id, createdTime)',
      orderBy: 'createdTime desc',
      pageSize: '30',
    });
    const resp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
    if (!resp.ok) return;
    const data = (await resp.json()) as { files?: DriveFileMeta[] };
    const extras = (data.files ?? []).slice(MAX_DRIVE_BACKUPS);
    for (const file of extras) {
      await this.authorizedFetch(`${DRIVE_API_BASE}/files/${file.id}`, {
        method: 'DELETE',
      }).catch(() => undefined);
    }
  }

  async listBackups(): Promise<StorageBackupInfo[]> {
    const { backupsId } = await this.ensureFolderIds();
    const params = new URLSearchParams({
      q: `'${backupsId}' in parents and trashed = false`,
      fields: 'files(id, name, createdTime, modifiedTime, size)',
      orderBy: 'createdTime desc',
      pageSize: '20',
    });
    const resp = await this.authorizedFetch(`${DRIVE_API_BASE}/files?${params.toString()}`);
    if (!resp.ok) {
      throw new Error(`Failed to list Google Drive backups (${resp.status}).`);
    }
    const data = (await resp.json()) as { files?: DriveFileMeta[] };
    return (data.files ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      createdAt: f.createdTime ?? f.modifiedTime ?? '',
      sizeBytes: f.size ? Number(f.size) : undefined,
    }));
  }

  async loadBackup(backupId: string): Promise<EncryptedVaultEnvelope> {
    const raw = await this.downloadJsonFile(backupId);
    if (!isEncryptedVaultEnvelope(raw)) {
      throw new Error('Selected backup is not a valid encrypted VaultLedger file.');
    }
    return raw;
  }

  getDriveFolderUrl(): string | null {
    return this.rootFolderId ? `https://drive.google.com/drive/folders/${this.rootFolderId}` : null;
  }
}
