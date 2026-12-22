import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Encrypts a small secret (a clinic's WhatsApp token) before it is stored. AES-256-GCM with a fresh random nonce per
 * value; `key` is 32 random bytes as base64 (`openssl rand -base64 32`), held only in the environment
 * (see `whatsappKey`), never in the database. Output: `v1.<nonce>.<tag>.<data>`, all base64url.
 * A wrong key or a changed value fails to decrypt (the tag is checked); nothing is logged.
 */
/**
 * The key for clinics' WhatsApp keys. `WHATSAPP_TOKEN_KEY` if one is set (an explicit key wins and keeps old values
 * readable); otherwise derived with HKDF from `BETTER_AUTH_SECRET`, which every deployment already has, so there is
 * nothing extra to set up. Rotating `BETTER_AUTH_SECRET` without `WHATSAPP_TOKEN_KEY` makes saved keys unreadable
 * (the clinic shows a connection error and the key is typed again).
 */
export function whatsappKey(env: { WHATSAPP_TOKEN_KEY?: string; BETTER_AUTH_SECRET: string }): string {
  if (env.WHATSAPP_TOKEN_KEY) return env.WHATSAPP_TOKEN_KEY;
  return Buffer.from(
    hkdfSync("sha256", env.BETTER_AUTH_SECRET, "tebbdesk", "whatsapp-secrets-v1", 32),
  ).toString("base64");
}

function keyBytes(key: string): Buffer {
  const bytes = Buffer.from(key, "base64");
  if (bytes.length !== 32) throw new Error("the secrets key must be 32 bytes of base64");
  return bytes;
}

export function encryptSecret(plain: string, key: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(key), nonce);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", nonce, cipher.getAuthTag(), data]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

export function decryptSecret(stored: string, key: string): string {
  const [version, nonce, tag, data] = stored.split(".");
  if (version !== "v1" || !nonce || !tag || !data) throw new Error("unrecognised secret format");
  const decipher = createDecipheriv("aes-256-gcm", keyBytes(key), Buffer.from(nonce, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
