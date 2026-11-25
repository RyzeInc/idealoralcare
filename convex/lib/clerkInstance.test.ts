import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  assureClerkSecret,
  clerkSecretForIssuer,
  clerkSecretForTokenIdentifier,
  legacyClerkSecret,
} from "./clerkInstance";

beforeEach(() => {
  vi.stubEnv("CLERK_SECRET_KEY", "sk_legacy");
});
afterEach(() => vi.unstubAllEnvs());

describe("before the Clerk apps are split", () => {
  test("every issuer uses the one original secret", () => {
    expect(clerkSecretForIssuer("https://clerk.getidealoh.com")).toBe("sk_legacy");
    expect(clerkSecretForIssuer("https://clerk.assurevantage.com")).toBe("sk_legacy");
    expect(assureClerkSecret()).toBe("sk_legacy");
  });
});

describe("with a separate AssureVantage Clerk app", () => {
  beforeEach(() => vi.stubEnv("CLERK_SECRET_KEY_ASSURE", "sk_assure"));

  test("AssureVantage issuers use the AssureVantage secret", () => {
    expect(clerkSecretForIssuer("https://clerk.assurevantage.com")).toBe("sk_assure");
    expect(clerkSecretForIssuer("https://clerk.www.assurevantage.com")).toBe("sk_assure");
    expect(assureClerkSecret()).toBe("sk_assure");
  });
  test("getidealoh.com, dev and unknown issuers keep the original secret", () => {
    for (const issuer of [
      "https://clerk.getidealoh.com",
      "https://fast-molly-5.clerk.accounts.dev",
      "https://clerk.assurevantage.com.evil.test",
      "not a url",
      "",
      null,
      undefined,
    ])
      expect(clerkSecretForIssuer(issuer)).toBe("sk_legacy");
    expect(legacyClerkSecret()).toBe("sk_legacy");
  });
  test("a Convex tokenIdentifier selects the secret by its issuer", () => {
    expect(clerkSecretForTokenIdentifier("https://clerk.assurevantage.com|user_a")).toBe("sk_assure");
    expect(clerkSecretForTokenIdentifier("https://clerk.getidealoh.com|user_b")).toBe("sk_legacy");
    expect(clerkSecretForTokenIdentifier("user_c")).toBe("sk_legacy");
  });
});
