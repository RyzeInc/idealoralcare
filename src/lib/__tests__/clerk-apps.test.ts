import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  clerkAppForHost,
  clerkSecretForApp,
  clerkSecretsForHost,
} from "../clerk-apps";

beforeEach(() => vi.stubEnv("CLERK_SECRET_KEY", "sk_legacy"));
afterEach(() => vi.unstubAllEnvs());

test("hosts map to the Clerk app their users sign in on", () => {
  expect(clerkAppForHost("www.assurevantage.com")).toBe("assure");
  expect(clerkAppForHost("assurevantage.com")).toBe("assure");
  for (const host of ["www.getidealoh.com", "localhost", "x.vercel.app", null])
    expect(clerkAppForHost(host)).toBe("legacy");
});

test("before the split there is one secret and one lookup", () => {
  expect(clerkSecretForApp("assure")).toBe("sk_legacy");
  expect(clerkSecretsForHost("www.assurevantage.com")).toEqual([
    { app: "assure", secret: "sk_legacy" },
  ]);
});

test("after the split each host tries its own app first, then the other", () => {
  vi.stubEnv("CLERK_SECRET_KEY_ASSURE", "sk_assure");
  expect(clerkSecretsForHost("www.assurevantage.com")).toEqual([
    { app: "assure", secret: "sk_assure" },
    { app: "legacy", secret: "sk_legacy" },
  ]);
  expect(clerkSecretsForHost("www.getidealoh.com")).toEqual([
    { app: "legacy", secret: "sk_legacy" },
    { app: "assure", secret: "sk_assure" },
  ]);
});
