// Backup encryption (docs/backups.md, "Encryption"). Format `sbk1`, Web
// Crypto only, no dependency:
//
//   file = "SBK1" (4 bytes) | ephemeral X25519 public key (32) | IV (12) | AES-256-GCM ciphertext and tag
//
// Each file gets a fresh ephemeral X25519 key pair. The AES key is
// HKDF-SHA256(ikm = X25519(ephemeral private, recipient public),
// salt = ephemeral public | recipient public, info = "septena-backup-v1").
// The GCM additional data is the first 36 bytes ("SBK1" | ephemeral public).
//
// The Worker holds only the public key (`BACKUP_PUBLIC_KEY`, a var). The
// secret key lives in mz's Keychain; scripts/backup.mjs sends it with a
// restore request, and the Worker never stores it.
//
// Key strings: `sbk1-public:<x>` and `sbk1-secret:<d>:<x>`, with x and d the
// base64url fields of the X25519 JWK.

/// Bytes on a plain ArrayBuffer (what Web Crypto accepts).
export type Bytes = Uint8Array<ArrayBuffer>;

const MAGIC = new Uint8Array([0x53, 0x42, 0x4b, 0x31]); // "SBK1"
const INFO = new TextEncoder().encode("septena-backup-v1");
const HEADER = 4 + 32;
const IV_BYTES = 12;

const B64URL = /^[A-Za-z0-9_-]{43}$/u;

export function isEncrypted(data: Bytes): boolean {
  return data.length > HEADER + IV_BYTES && MAGIC.every((b, i) => data[i] === b);
}

function fromBase64Url(text: string): Bytes {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function parsePublic(key: string): Bytes {
  const match = /^sbk1-public:([A-Za-z0-9_-]+)$/u.exec(key.trim());
  if (!match || !B64URL.test(match[1]!)) throw new Error("BACKUP_PUBLIC_KEY is not an sbk1 public key.");
  return fromBase64Url(match[1]!);
}

function parseSecret(key: string): { d: string; x: string } {
  const match = /^sbk1-secret:([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/u.exec(key.trim());
  if (!match || !B64URL.test(match[1]!) || !B64URL.test(match[2]!)) throw new Error("The backup key is not an sbk1 secret key.");
  return { d: match[1]!, x: match[2]! };
}

/// A check for the admin routes: the string has the secret key's shape.
export function looksLikeSecretKey(key: string): boolean {
  try {
    parseSecret(key);
    return true;
  } catch {
    return false;
  }
}

function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function aesKey(shared: ArrayBuffer, ephemeral: Bytes, recipient: Bytes): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: concat(ephemeral, recipient), info: INFO },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/// X25519 deriveBits. The workers-types and DOM typings name only ECDH.
function x25519(privateKey: CryptoKey, publicKey: CryptoKey): Promise<ArrayBuffer> {
  return crypto.subtle.deriveBits({ name: "X25519", public: publicKey } as unknown as EcdhKeyDeriveParams, privateKey, 256);
}

export async function encryptBackup(publicKey: string, plaintext: Bytes): Promise<Bytes> {
  const recipient = parsePublic(publicKey);
  const recipientKey = await crypto.subtle.importKey("raw", recipient, { name: "X25519" }, false, []);
  const pair = await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]) as CryptoKeyPair;
  const ephemeral = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey) as ArrayBuffer);
  const key = await aesKey(await x25519(pair.privateKey, recipientKey), ephemeral, recipient);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const header = concat(MAGIC, ephemeral);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header }, key, plaintext));
  return concat(header, iv, ct);
}

export async function decryptBackup(secretKey: string, data: Bytes): Promise<Bytes> {
  if (!isEncrypted(data)) throw new Error("The file is not an sbk1 backup.");
  const { d, x } = parseSecret(secretKey);
  const privateKey = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "X25519", d, x }, { name: "X25519" }, false, ["deriveBits"]);
  const header = data.subarray(0, HEADER);
  const ephemeral = data.subarray(4, HEADER);
  const iv = data.subarray(HEADER, HEADER + IV_BYTES);
  const ephemeralKey = await crypto.subtle.importKey("raw", ephemeral, { name: "X25519" }, false, []);
  const key = await aesKey(await x25519(privateKey, ephemeralKey), ephemeral, fromBase64Url(x));
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: header }, key, data.subarray(HEADER + IV_BYTES)));
  } catch {
    throw new Error("The backup does not decrypt with this key, or it was changed.");
  }
}

/// Read a stored backup file as text: decrypt an sbk1 file, pass a plain one
/// (written before encryption, 2026-12-03) through.
export async function readBackupText(data: Bytes, secretKey: string | undefined): Promise<string> {
  if (!isEncrypted(data)) return new TextDecoder().decode(data);
  if (!secretKey) throw new Error("The backup is encrypted: the restore needs the secret key.");
  return new TextDecoder().decode(await decryptBackup(secretKey, data));
}

export async function sha256Hex(data: Bytes | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- Symmetric AES-256-GCM encryption at rest (e.g. calendar source URLs) ----
//
// Format `sgcm1:<base64url>`:
//   payload = "SGCM1" (5 bytes) | salt (16 bytes) | IV (12 bytes) | AES-256-GCM ciphertext and tag
//
// A fresh 16-byte random salt and 12-byte random IV are generated per write.
// The AES-256-GCM key is HKDF-SHA256(ikm = secretBytes, salt, info = "septena-sgcm-v1").
// The GCM additional data binds `"SGCM1" | salt | utf8(context)` so ciphertext
// cannot be moved across rows or users.

const SGCM_PREFIX = "sgcm1:";
const SGCM_MAGIC = new Uint8Array([0x53, 0x47, 0x43, 0x4d, 0x31]); // "SGCM1"
const SGCM_INFO = new TextEncoder().encode("septena-sgcm-v1");
const SGCM_SALT_BYTES = 16;
const SGCM_HEADER = SGCM_MAGIC.length + SGCM_SALT_BYTES;

function toBase64Url(data: Bytes): string {
  let binary = "";
  for (let i = 0; i < data.length; i += 1) binary += String.fromCharCode(data[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function decodeBase64Any(secret: string): Bytes {
  const normalized = secret.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function deriveSymmetricAesKey(secret: string, salt: Bytes): Promise<CryptoKey> {
  const raw = decodeBase64Any(secret);
  if (raw.length < 32) {
    throw new Error("Encryption secret must decode to at least 32 bytes.");
  }
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: SGCM_INFO },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptSecretText(secret: string, plaintext: string, context = ""): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SGCM_SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveSymmetricAesKey(secret, salt);
  const header = concat(SGCM_MAGIC, salt);
  const aad = context ? concat(header, new TextEncoder().encode(context)) : header;
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      key,
      new TextEncoder().encode(plaintext),
    ),
  );
  return SGCM_PREFIX + toBase64Url(concat(header, iv, ct));
}

export async function decryptSecretText(secret: string, encoded: string, context = ""): Promise<string> {
  if (!encoded.startsWith(SGCM_PREFIX)) {
    throw new Error("Ciphertext does not have the sgcm1 prefix.");
  }
  const data = fromBase64Url(encoded.slice(SGCM_PREFIX.length));
  if (data.length <= SGCM_HEADER + IV_BYTES || !SGCM_MAGIC.every((b, i) => data[i] === b)) {
    throw new Error("Malformed sgcm1 ciphertext.");
  }
  const header = data.subarray(0, SGCM_HEADER);
  const salt = data.subarray(SGCM_MAGIC.length, SGCM_HEADER);
  const iv = data.subarray(SGCM_HEADER, SGCM_HEADER + IV_BYTES);
  const ct = data.subarray(SGCM_HEADER + IV_BYTES);
  const key = await deriveSymmetricAesKey(secret, salt);
  const aad = context ? concat(header, new TextEncoder().encode(context)) : header;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, key, ct);
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error("The ciphertext does not decrypt with this key or context.");
  }
}
