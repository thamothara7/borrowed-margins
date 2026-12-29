// Optional authenticated encryption (AES-256-GCM) for portable packets & share links.
// Uses standard Web Crypto (works identically in browsers and Node 22+, zero dependencies).
// Existing plaintext `bm1` and `bm-book-1` formats remain readable and unchanged.

export const ENCRYPTED_FORMAT = 'bm-enc-1';
const PBKDF2_ITERATIONS = 310_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_BYTES = 32;
const MAX_ENVELOPE_BYTES = 45_000_000;
const MAX_DECOMPRESSED_BYTES = 45_000_000;

const enc = new TextEncoder();
const dec = new TextDecoder();

async function gzipCompress(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gzipDecompress(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw Error('This browser cannot decompress this encrypted share link.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_DECOMPRESSED_BYTES) {
        await reader.cancel();
        throw Error('Decompressed packet exceeds size limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input) {
  if (typeof input !== 'string' || !input || !/^[A-Za-z0-9_-]+$/.test(input)) {
    throw Error('Invalid base64url value.');
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function importRawKey(keyBytes) {
  return crypto.subtle.importKey('raw', keyBytes, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
}

async function derivePassphraseKey(passphrase, salt) {
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256'},
    baseKey,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt']
  );
}

export function isEncryptedPacket(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_ENVELOPE_BYTES) return false;
  try {
    const data = JSON.parse(raw);
    return Boolean(data && data.format === ENCRYPTED_FORMAT && typeof data.ct === 'string' && typeof data.iv === 'string');
  } catch {
    return false;
  }
}

export async function encryptPacket(plaintext, {passphrase} = {}) {
  if (typeof plaintext !== 'string' || !plaintext) throw Error('Nothing to encrypt.');
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const usePassphrase = typeof passphrase === 'string' && passphrase.length > 0;

  let key;
  let exportKey;
  let kdf;
  if (usePassphrase) {
    if (passphrase.length < 6) throw Error('Passphrase must be at least 6 characters.');
    const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    key = await derivePassphraseKey(passphrase, salt);
    kdf = {name: 'PBKDF2-SHA256', iterations: PBKDF2_ITERATIONS, salt: bytesToBase64Url(salt)};
  } else {
    const rawKey = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
    key = await importRawKey(rawKey);
    exportKey = bytesToBase64Url(rawKey);
  }

  const rawPlain = enc.encode(plaintext);
  let payloadBytes = rawPlain;
  let cmp;
  const compressed = await gzipCompress(rawPlain).catch(() => null);
  if (compressed && compressed.byteLength < rawPlain.byteLength) {
    payloadBytes = compressed;
    cmp = 'gzip';
  }
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, payloadBytes));
  const envelope = JSON.stringify({
    format: ENCRYPTED_FORMAT,
    alg: 'AES-256-GCM',
    ...(cmp ? {cmp} : {}),
    iv: bytesToBase64Url(iv),
    ...(kdf ? {kdf} : {}),
    ct: bytesToBase64Url(ciphertext)
  });
  return exportKey ? {envelope, key: exportKey} : {envelope};
}

export async function decryptPacket(rawEnvelope, {key, passphrase} = {}) {
  if (typeof rawEnvelope !== 'string' || rawEnvelope.length > MAX_ENVELOPE_BYTES) {
    throw Error('Encrypted packet is invalid or too large.');
  }
  let data;
  try {
    data = JSON.parse(rawEnvelope);
  } catch {
    throw Error('Encrypted packet is not valid JSON.');
  }
  if (!data || data.format !== ENCRYPTED_FORMAT || data.alg !== 'AES-256-GCM') {
    throw Error('Unsupported encrypted packet format.');
  }

  const iv = base64UrlToBytes(data.iv);
  if (iv.length !== IV_BYTES) throw Error('Invalid encryption nonce.');
  const ct = base64UrlToBytes(data.ct);

  let cryptoKey;
  if (data.kdf) {
    if (data.kdf.name !== 'PBKDF2-SHA256' || typeof passphrase !== 'string' || !passphrase) {
      throw Error('Passphrase required to open this sealed packet.');
    }
    const iterations = Number(data.kdf.iterations);
    if (!Number.isInteger(iterations) || iterations < 100_000 || iterations > 2_000_000) {
      throw Error('Unsupported passphrase parameters.');
    }
    const salt = base64UrlToBytes(data.kdf.salt);
    if (salt.length < 16) throw Error('Invalid encryption salt.');
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    cryptoKey = await crypto.subtle.deriveKey(
      {name: 'PBKDF2', salt, iterations, hash: 'SHA-256'},
      baseKey,
      {name: 'AES-GCM', length: 256},
      false,
      ['decrypt']
    );
  } else {
    if (typeof key !== 'string' || !key) {
      throw Error('Decryption key required to open this sealed packet.');
    }
    const rawKey = base64UrlToBytes(key);
    if (rawKey.length !== KEY_BYTES) throw Error('Invalid decryption key.');
    cryptoKey = await importRawKey(rawKey);
  }

  if (data.cmp !== undefined && data.cmp !== 'gzip') {
    throw Error('Unsupported encrypted packet compression.');
  }
  let plainBytes;
  try {
    plainBytes = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv}, cryptoKey, ct));
  } catch {
    throw Error('Could not decrypt packet. Check the key or passphrase and try again.');
  }
  if (data.cmp === 'gzip') {
    plainBytes = await gzipDecompress(plainBytes);
  }
  return dec.decode(plainBytes);
}
