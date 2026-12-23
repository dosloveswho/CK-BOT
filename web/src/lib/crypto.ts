import crypto from "node:crypto";

const SESSION_KEY_INFO = Buffer.from("faction-portal:session:v1", "utf8");
const OAUTH_STATE_KEY_INFO = Buffer.from("faction-portal:oauth-state:v1", "utf8");
const HKDF_SALT = Buffer.from("faction-portal:hkdf-salt:v1", "utf8");
const CIPHER_VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

function deriveKey(secret: string, info: Buffer): Buffer {
  const derived = crypto.hkdfSync(
    "sha256",
    Buffer.from(secret, "utf8"),
    HKDF_SALT,
    info,
    32,
  );
  return Buffer.from(derived);
}

export function randomNonce(bytes = 24): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

/**
 * Encrypts a JSON-serializable payload with AES-256-GCM using an HKDF-derived key.
 * Output format: `v1.<iv>.<tag>.<ciphertext>` (all base64url).
 */
export function encryptJson(payload: unknown, secret: string): string {
  const key = deriveKey(secret, SESSION_KEY_INFO);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    CIPHER_VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/**
 * Decrypts and parses a token produced by `encryptJson`.
 * Returns `null` on malformed, wrong-version, or tampered inputs.
 */
export function decryptJson<T>(token: string, secret: string): T | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 4) return null;
    const [version, ivB64, tagB64, dataB64] = parts;
    if (version !== CIPHER_VERSION || !ivB64 || !tagB64 || !dataB64) return null;

    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const ciphertext = Buffer.from(dataB64, "base64url");
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length === 0) {
      return null;
    }

    const key = deriveKey(secret, SESSION_KEY_INFO);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Signs an OAuth state token using HMAC-SHA256 with a dedicated HKDF-derived key.
 * Format: `<payloadB64>.<signatureB64>`
 */
export function signOAuthState(payload: { nonce: string; next: string; exp: number }, secret: string): string {
  const key = deriveKey(secret, OAUTH_STATE_KEY_INFO);
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

/**
 * Verifies an HMAC-signed OAuth state token and checks expiration.
 */
export function verifyOAuthState(
  token: string,
  secret: string,
): { nonce: string; next: string; exp: number } | null {
  try {
    const dotIndex = token.indexOf(".");
    if (dotIndex <= 0 || dotIndex !== token.lastIndexOf(".")) return null;
    const encoded = token.slice(0, dotIndex);
    const providedSig = token.slice(dotIndex + 1);
    if (!encoded || !providedSig) return null;

    const key = deriveKey(secret, OAUTH_STATE_KEY_INFO);
    const expectedSig = crypto.createHmac("sha256", key).update(encoded).digest("base64url");
    if (!timingSafeStringEqual(providedSig, expectedSig)) return null;

    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof (parsed as { nonce?: unknown }).nonce !== "string" ||
      typeof (parsed as { next?: unknown }).next !== "string" ||
      typeof (parsed as { exp?: unknown }).exp !== "number"
    ) {
      return null;
    }

    const typed = parsed as { nonce: string; next: string; exp: number };
    if (!Number.isFinite(typed.exp) || typed.exp <= Date.now()) return null;
    if (typed.nonce.length < 16) return null;
    return typed;
  } catch {
    return null;
  }
}
