import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./secrets";

const key = () => randomBytes(32).toString("base64");

describe("secrets", () => {
  it("round-trips, with a different ciphertext each time and no plain text inside", () => {
    const k = key();
    const a = encryptSecret("EAAB-token-123", k);
    const b = encryptSecret("EAAB-token-123", k);
    expect(a).not.toBe(b);
    expect(a).not.toContain("EAAB");
    expect(decryptSecret(a, k)).toBe("EAAB-token-123");
    expect(decryptSecret(b, k)).toBe("EAAB-token-123");
  });

  it("refuses the wrong key, a changed value and a bad key length", () => {
    const k = key();
    const stored = encryptSecret("secret", k);
    expect(() => decryptSecret(stored, key())).toThrow();
    const [v, n, t, d] = stored.split(".");
    expect(() =>
      decryptSecret([v, n, t, d.slice(0, -2) + (d.endsWith("AA") ? "BB" : "AA")].join("."), k),
    ).toThrow();
    expect(() => decryptSecret("nonsense", k)).toThrow();
    expect(() => encryptSecret("x", "c2hvcnQ=")).toThrow();
  });
});

describe("whatsappKey", () => {
  it("uses an explicit key when set, else derives a stable 32-byte key from the auth secret", async () => {
    const { whatsappKey } = await import("./secrets");
    const explicit = Buffer.alloc(32, 5).toString("base64");
    expect(whatsappKey({ WHATSAPP_TOKEN_KEY: explicit, BETTER_AUTH_SECRET: "x".repeat(40) })).toBe(explicit);
    const a = whatsappKey({ BETTER_AUTH_SECRET: "a".repeat(40) });
    expect(Buffer.from(a, "base64")).toHaveLength(32);
    expect(whatsappKey({ BETTER_AUTH_SECRET: "a".repeat(40) })).toBe(a);
    expect(whatsappKey({ BETTER_AUTH_SECRET: "b".repeat(40) })).not.toBe(a);
  });
});
