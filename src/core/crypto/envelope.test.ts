import { describe, expect, it } from 'vitest';
import { createDemoVaultDocument } from '../storage/demoAdapter';
import {
  createEncryptedVault,
  encryptVaultWithDek,
  isEncryptedVaultEnvelope,
  rotateVaultPassphrase,
  rotateVaultRecoveryKey,
  unlockVaultWithPassphrase,
  unlockVaultWithRecoveryKey,
} from './envelope';

// Lower iteration count strictly for fast deterministic unit tests
const TEST_OPTS = { iterations: 5_000 };

describe('Web Crypto AES-256-GCM Envelope Encryption', () => {
  it('encrypts a vault and unlocks it with both master passphrase and recovery key', async () => {
    const doc = createDemoVaultDocument();
    const { envelope, recoveryKey } = await createEncryptedVault(
      doc,
      'Correct-Horse-Battery-99!',
      TEST_OPTS,
    );

    expect(isEncryptedVaultEnvelope(envelope)).toBe(true);
    expect(recoveryKey.split('-')).toHaveLength(8);
    expect(JSON.stringify(envelope)).not.toContain('Wealthsimple TFSA');

    // Unlock via passphrase
    const fromPass = await unlockVaultWithPassphrase(envelope, 'Correct-Horse-Battery-99!');
    expect(fromPass.document).toEqual(doc);

    // Unlock via recovery key (with lowercase and missing dashes to test normalization)
    const messyRecovery = recoveryKey.toLowerCase().replace(/-/g, ' ');
    const fromRecovery = await unlockVaultWithRecoveryKey(envelope, messyRecovery);
    expect(fromRecovery.document).toEqual(doc);
  });

  it('rejects wrong passphrase and wrong recovery key', async () => {
    const doc = createDemoVaultDocument();
    const { envelope } = await createEncryptedVault(doc, 'MySecretPass123!', TEST_OPTS);

    await expect(unlockVaultWithPassphrase(envelope, 'WrongPass123!')).rejects.toThrow(
      /Incorrect passphrase or recovery key/i,
    );

    await expect(
      unlockVaultWithRecoveryKey(envelope, 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH'),
    ).rejects.toThrow(/Incorrect passphrase or recovery key/i);
  });

  it('detects ciphertext or AAD header tampering', async () => {
    const doc = createDemoVaultDocument();
    const { envelope } = await createEncryptedVault(doc, 'StrongPass!2026', TEST_OPTS);

    // Tamper vaultId bound in AAD
    const tamperedHeader = { ...envelope, vaultId: 'tampered_vault_id' };
    await expect(unlockVaultWithPassphrase(tamperedHeader, 'StrongPass!2026')).rejects.toThrow(
      /integrity check failed/i,
    );

    // Tamper ciphertext byte
    const tamperedCipher = {
      ...envelope,
      payload: {
        ...envelope.payload,
        ciphertext:
          (envelope.payload.ciphertext[0] === 'A' ? 'B' : 'A') +
          envelope.payload.ciphertext.slice(1),
      },
    };
    await expect(unlockVaultWithPassphrase(tamperedCipher, 'StrongPass!2026')).rejects.toThrow(
      /integrity check failed/i,
    );
  });

  it('supports fast re-encryption with in-memory DEK using fresh random IVs', async () => {
    const doc = createDemoVaultDocument();
    const { envelope, dek } = await createEncryptedVault(doc, 'FastSavePass!1', TEST_OPTS);

    const updatedDoc = { ...doc, revision: doc.revision + 1 };
    const updatedEnvelope = await encryptVaultWithDek(updatedDoc, envelope, dek);

    expect(updatedEnvelope.payload.iv).not.toBe(envelope.payload.iv);
    expect(updatedEnvelope.revision).toBe(updatedDoc.revision);

    const unlocked = await unlockVaultWithPassphrase(updatedEnvelope, 'FastSavePass!1');
    expect(unlocked.document.revision).toBe(updatedDoc.revision);
  });

  it('rotates passphrase while preserving recovery key, and rotates recovery key while preserving passphrase', async () => {
    const doc = createDemoVaultDocument();
    const { envelope, dek, recoveryKey } = await createEncryptedVault(
      doc,
      'OriginalPass!1',
      TEST_OPTS,
    );

    const afterPassRotate = await rotateVaultPassphrase(
      doc,
      envelope,
      dek,
      'BrandNewPass!2',
      TEST_OPTS,
    );

    await expect(unlockVaultWithPassphrase(afterPassRotate, 'OriginalPass!1')).rejects.toThrow();
    const okNewPass = await unlockVaultWithPassphrase(afterPassRotate, 'BrandNewPass!2');
    expect(okNewPass.document.vaultId).toBe(doc.vaultId);
    const okOldRecovery = await unlockVaultWithRecoveryKey(afterPassRotate, recoveryKey);
    expect(okOldRecovery.document.vaultId).toBe(doc.vaultId);

    const { envelope: afterRecRotate, recoveryKey: newRecoveryKey } =
      await rotateVaultRecoveryKey(doc, afterPassRotate, dek, TEST_OPTS);

    expect(newRecoveryKey).not.toBe(recoveryKey);
    await expect(unlockVaultWithRecoveryKey(afterRecRotate, recoveryKey)).rejects.toThrow();
    const okNewRecovery = await unlockVaultWithRecoveryKey(afterRecRotate, newRecoveryKey);
    expect(okNewRecovery.document.vaultId).toBe(doc.vaultId);
    const okStillPass = await unlockVaultWithPassphrase(afterRecRotate, 'BrandNewPass!2');
    expect(okStillPass.document.vaultId).toBe(doc.vaultId);
  });
});
