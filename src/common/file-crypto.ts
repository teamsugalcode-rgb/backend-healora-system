import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * AES-256-GCM encryption for uploaded files at rest (NFR-1.2).
 * Layout on disk: [12-byte IV][16-byte auth tag][ciphertext].
 */
export function resolveKey(configured: string, fallbackSecret: string): Buffer {
  if (configured) {
    const buf = /^[0-9a-fA-F]{64}$/.test(configured) ? Buffer.from(configured, 'hex') : Buffer.from(configured, 'base64');
    if (buf.length === 32) return buf;
    throw new Error('FILE_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64)');
  }
  // Development fallback only — production must set FILE_ENCRYPTION_KEY.
  return createHash('sha256').update(`healora-file-key:${fallbackSecret}`).digest();
}

export function encryptBuffer(plain: Buffer, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

export function decryptBuffer(payload: Buffer, key: Buffer): Buffer {
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]);
}
