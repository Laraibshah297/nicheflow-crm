import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, looksLikeRecoveryCode, newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUri, stepAt, totpAt, verifyTotp } from "@/lib/totp";

// RFC 6238 Appendix B, SHA-1 seed "12345678901234567890" (8-digit vectors truncated to 6).
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("totp", () => {
  it("base32 round-trips", () => {
    const b = Buffer.from([0, 1, 2, 250, 255, 7, 99]);
    expect(base32Decode(base32Encode(b))).toEqual(b);
    expect(base32Encode(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
  });

  it("matches the RFC 6238 test vectors", () => {
    expect(totpAt(RFC_SECRET, stepAt(59_000))).toBe("287082");
    expect(totpAt(RFC_SECRET, stepAt(1111111109_000))).toBe("081804");
    expect(totpAt(RFC_SECRET, stepAt(1234567890_000))).toBe("005924");
    expect(totpAt(RFC_SECRET, stepAt(2000000000_000))).toBe("279037");
  });

  it("accepts ±1 step of drift, refuses replays and junk", () => {
    const secret = newTotpSecret();
    const now = 1_800_000_000_000;
    const step = stepAt(now);
    expect(verifyTotp(secret, totpAt(secret, step), now)).toBe(step);
    expect(verifyTotp(secret, totpAt(secret, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(secret, totpAt(secret, step - 3), now)).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, step), now, step)).toBeNull();
    expect(verifyTotp(secret, "12345", now)).toBeNull();
    expect(verifyTotp(secret, "abcdef", now)).toBeNull();
  });

  it("builds an otpauth URI authenticator apps read", () => {
    const uri = otpauthUri("JBSWY3DPEHPK3PXP", "ana@example.com");
    expect(uri).toMatch(/^otpauth:\/\/totp\/NicheFlow%3Aana%40example\.com\?/);
    expect(uri).toContain("secret=JBSWY3DPEHPK3PXP");
    expect(uri).toContain("issuer=NicheFlow");
  });

  it("recovery codes are unique, readable and normalise", () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(normalizeRecoveryCode(" AbCd-EfGh ")).toBe("abcdefgh");
    expect(looksLikeRecoveryCode("abcd-efgh")).toBe(true);
    expect(looksLikeRecoveryCode("123456")).toBe(false);
  });
});
