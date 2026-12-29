import type { VaultDocument } from '../types/vault';

export const ENVELOPE_APP = 'vaultledger' as const;
export const ENVELOPE_FORMAT_VERSION = 1 as const;
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;

export interface WrappedKeySlot {
  salt: string;
  iv: string;
  wrappedKey: string;
  iterations: number;
}

export interface EncryptedVaultEnvelope {
  app: typeof ENVELOPE_APP;
  formatVersion: typeof ENVELOPE_FORMAT_VERSION;
  vaultId: string;
  revision: number;
  updatedAt: string;
  kdf: 'PBKDF2-SHA256';
  cipher: 'AES-256-GCM';
  slots: {
    passphrase: WrappedKeySlot;
    recovery: WrappedKeySlot;
  };
  payload: {
    iv: string;
    ciphertext: string;
  };
}

export interface CryptoOptions {
  iterations?: number;
}

const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getCrypto(): Crypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('Web Crypto API is not available in this environment.');
  }
  return c;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  getCrypto().getRandomValues(out);
  return out;
}

/**
 * Generates a 160-bit cryptographically random recovery key formatted in Crockford Base32:
 * 8 groups of 4 characters (e.g., A7KP-9MQX-4TRV-2BWN-8YHC-5DFJ-3ZEG-6NRS).
 */
export function generateRecoveryKey(): string {
  const bytes = randomBytes(20); // 160 bits = 32 Base32 characters
  let bits = 0;
  let value = 0;
  let chars = '';

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      chars += CROCKFORD_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 4) {
    groups.push(chars.slice(i, i + 4));
  }
  return groups.join('-');
}

export function normalizeRecoveryKey(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
}

function buildPayloadAad(vaultId: string, formatVersion: number): Uint8Array {
  return textEncoder.encode(
    JSON.stringify({
      app: ENVELOPE_APP,
      formatVersion,
      vaultId,
    }),
  );
}

async function deriveKek(
  secret: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const subtle = getCrypto().subtle;
  const baseKey = await subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function generateDek(): Promise<CryptoKey> {
  return getCrypto().subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

async function wrapDekWithSecret(
  dek: CryptoKey,
  secret: string,
  iterations: number,
): Promise<WrappedKeySlot> {
  const subtle = getCrypto().subtle;
  const rawDek = new Uint8Array(await subtle.exportKey('raw', dek));
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const kek = await deriveKek(secret, salt, iterations);

  const wrapped = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      kek,
      rawDek as BufferSource,
    ),
  );

  rawDek.fill(0);

  return {
    salt: toBase64(salt),
    iv: toBase64(iv),
    wrappedKey: toBase64(wrapped),
    iterations,
  };
}

async function unwrapDekWithSecret(
  slot: WrappedKeySlot,
  secret: string,
): Promise<CryptoKey> {
  const subtle = getCrypto().subtle;
  const salt = fromBase64(slot.salt);
  const iv = fromBase64(slot.iv);
  const wrapped = fromBase64(slot.wrappedKey);
  const kek = await deriveKek(secret, salt, slot.iterations);

  try {
    const rawDek = await subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      kek,
      wrapped as BufferSource,
    );
    return subtle.importKey(
      'raw',
      rawDek,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt'],
    );
  } catch {
    throw new Error('Incorrect passphrase or recovery key.');
  }
}

async function encryptDocumentPayload(
  document: VaultDocument,
  dek: CryptoKey,
): Promise<{ iv: string; ciphertext: string }> {
  const subtle = getCrypto().subtle;
  const iv = randomBytes(12);
  const plaintext = textEncoder.encode(JSON.stringify(document));
  const aad = buildPayloadAad(document.vaultId, ENVELOPE_FORMAT_VERSION);

  const ciphertext = new Uint8Array(
    await subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: aad as BufferSource,
      },
      dek,
      plaintext as BufferSource,
    ),
  );

  return {
    iv: toBase64(iv),
    ciphertext: toBase64(ciphertext),
  };
}

async function decryptDocumentPayload(
  envelope: EncryptedVaultEnvelope,
  dek: CryptoKey,
): Promise<VaultDocument> {
  const subtle = getCrypto().subtle;
  const iv = fromBase64(envelope.payload.iv);
  const ciphertext = fromBase64(envelope.payload.ciphertext);
  const aad = buildPayloadAad(envelope.vaultId, envelope.formatVersion);

  try {
    const plaintext = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: aad as BufferSource,
      },
      dek,
      ciphertext as BufferSource,
    );
    const parsed = JSON.parse(textDecoder.decode(plaintext)) as VaultDocument;
    if (!parsed || parsed.schemaVersion !== 1 || !parsed.modules?.netWorth) {
      throw new Error('Invalid vault document schema.');
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.message === 'Invalid vault document schema.') {
      throw err;
    }
    throw new Error('Vault integrity check failed. Data may be corrupted or tampered with.');
  }
}

export function isEncryptedVaultEnvelope(data: unknown): data is EncryptedVaultEnvelope {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  return (
    obj.app === ENVELOPE_APP &&
    obj.formatVersion === ENVELOPE_FORMAT_VERSION &&
    typeof obj.vaultId === 'string' &&
    typeof obj.revision === 'number' &&
    typeof obj.slots === 'object' &&
    obj.slots !== null &&
    typeof obj.payload === 'object' &&
    obj.payload !== null
  );
}

export async function createEncryptedVault(
  document: VaultDocument,
  passphrase: string,
  options?: CryptoOptions,
): Promise<{
  envelope: EncryptedVaultEnvelope;
  dek: CryptoKey;
  recoveryKey: string;
}> {
  if (passphrase.trim().length < 8) {
    throw new Error('Passphrase must be at least 8 characters long.');
  }

  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const dek = await generateDek();
  const recoveryKey = generateRecoveryKey();

  const [passphraseSlot, recoverySlot, payload] = await Promise.all([
    wrapDekWithSecret(dek, passphrase, iterations),
    wrapDekWithSecret(dek, normalizeRecoveryKey(recoveryKey), iterations),
    encryptDocumentPayload(document, dek),
  ]);

  const envelope: EncryptedVaultEnvelope = {
    app: ENVELOPE_APP,
    formatVersion: ENVELOPE_FORMAT_VERSION,
    vaultId: document.vaultId,
    revision: document.revision,
    updatedAt: document.updatedAt,
    kdf: 'PBKDF2-SHA256',
    cipher: 'AES-256-GCM',
    slots: {
      passphrase: passphraseSlot,
      recovery: recoverySlot,
    },
    payload,
  };

  return { envelope, dek, recoveryKey };
}

export async function unlockVaultWithPassphrase(
  envelope: EncryptedVaultEnvelope,
  passphrase: string,
): Promise<{ document: VaultDocument; dek: CryptoKey }> {
  const dek = await unwrapDekWithSecret(envelope.slots.passphrase, passphrase);
  const document = await decryptDocumentPayload(envelope, dek);
  return { document, dek };
}

export async function unlockVaultWithRecoveryKey(
  envelope: EncryptedVaultEnvelope,
  recoveryKey: string,
): Promise<{ document: VaultDocument; dek: CryptoKey }> {
  const normalized = normalizeRecoveryKey(recoveryKey);
  if (normalized.length < 16) {
    throw new Error('Recovery key appears incomplete.');
  }
  const dek = await unwrapDekWithSecret(envelope.slots.recovery, normalized);
  const document = await decryptDocumentPayload(envelope, dek);
  return { document, dek };
}

export async function encryptVaultWithDek(
  document: VaultDocument,
  previousEnvelope: EncryptedVaultEnvelope,
  dek: CryptoKey,
): Promise<EncryptedVaultEnvelope> {
  const payload = await encryptDocumentPayload(document, dek);
  return {
    ...previousEnvelope,
    vaultId: document.vaultId,
    revision: document.revision,
    updatedAt: document.updatedAt,
    payload,
  };
}

export async function rotateVaultPassphrase(
  document: VaultDocument,
  previousEnvelope: EncryptedVaultEnvelope,
  dek: CryptoKey,
  newPassphrase: string,
  options?: CryptoOptions,
): Promise<EncryptedVaultEnvelope> {
  if (newPassphrase.trim().length < 8) {
    throw new Error('New passphrase must be at least 8 characters long.');
  }
  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const [passphraseSlot, payload] = await Promise.all([
    wrapDekWithSecret(dek, newPassphrase, iterations),
    encryptDocumentPayload(document, dek),
  ]);

  return {
    ...previousEnvelope,
    revision: document.revision,
    updatedAt: document.updatedAt,
    slots: {
      ...previousEnvelope.slots,
      passphrase: passphraseSlot,
    },
    payload,
  };
}

export async function rotateVaultRecoveryKey(
  document: VaultDocument,
  previousEnvelope: EncryptedVaultEnvelope,
  dek: CryptoKey,
  options?: CryptoOptions,
): Promise<{ envelope: EncryptedVaultEnvelope; recoveryKey: string }> {
  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const recoveryKey = generateRecoveryKey();
  const [recoverySlot, payload] = await Promise.all([
    wrapDekWithSecret(dek, normalizeRecoveryKey(recoveryKey), iterations),
    encryptDocumentPayload(document, dek),
  ]);

  return {
    recoveryKey,
    envelope: {
      ...previousEnvelope,
      revision: document.revision,
      updatedAt: document.updatedAt,
      slots: {
        ...previousEnvelope.slots,
        recovery: recoverySlot,
      },
      payload,
    },
  };
}
