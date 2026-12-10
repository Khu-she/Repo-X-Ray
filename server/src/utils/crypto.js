import crypto from 'node:crypto';
import { assertEnvVars, env } from '../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // Standard 96-bit nonce for AES-GCM

/**
 * Derives a 32-byte encryption key from TOKEN_ENCRYPTION_KEY.
 * Accepts a 64-character hex string directly or hashes any other non-empty secret with SHA-256.
 * @returns {Buffer}
 */
function getEncryptionKey() {
  assertEnvVars(['tokenEncryptionKey']);
  const raw = env.tokenEncryptionKey.trim();

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }

  return crypto.createHash('sha256').update(raw).digest();
}

/**
 * Encrypts a plaintext GitHub access token using AES-256-GCM.
 * Stored format: `<ivHex>:<authTagHex>:<ciphertextHex>`.
 * @param {string} plaintext
 * @returns {string}
 */
export function encryptToken(plaintext) {
  if (!plaintext || typeof plaintext !== 'string') {
    throw new Error('Cannot encrypt an empty token');
  }

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts an AES-256-GCM encrypted token stored in MongoDB.
 * Throws if the payload is malformed or has been tampered with.
 * @param {string} payload
 * @returns {string}
 */
export function decryptToken(payload) {
  if (!payload || typeof payload !== 'string') {
    throw new Error('Encrypted token payload is required');
  }

  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted token format');
  }

  const [ivHex, authTagHex, cipherHex] = parts;
  const key = getEncryptionKey();
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(cipherHex, 'hex');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
