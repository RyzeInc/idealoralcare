// @vitest-environment node

/**
 * Which URL a member came in through is recorded on every enrollment
 * (convex/lib/entryTracking.ts). The deliberate link wins; browsing, returning
 * from Stripe or sign-in never erases it.
 */

import { describe, expect, test } from "vitest";
import {
  buildEntryTouch,
  decodeEntry,
  encodeEntry,
  entryForStripe,
  externalReferrer,
  isTrackedTouch,
  shouldReplaceEntry,
  ENTRY_MAX_AGE_SECONDS,
} from "@/convex/lib/entryTracking";

const NOW = Date.UTC(2026, 11, 15);
const touch = (pathname: string, search = "", referrer?: string) =>
  buildEntryTouch({ pathname, search, referrer, ownHost: "www.assurevantage.com", now: NOW });

describe("building an entry", () => {
  test("captures the landing URL, its code, campaign tags and the outside referrer", () => {
    expect(touch("/", "?ref=100001&utm_source=fb&utm_campaign=spring", "https://l.facebook.com/x?q=private")).toEqual({
      url: "/?ref=100001&utm_source=fb&utm_campaign=spring",
      code: "100001",
      referrer: "l.facebook.com/x",
      utm: { source: "fb", campaign: "spring" },
      at: NOW,
    });
  });

  test("a group site carries its own code; one without a code is still tracked", () => {
    expect(touch("/MMARX/medications").code).toBe("100701");
    expect(touch("/AllStaff").code).toBeUndefined();
    expect(isTrackedTouch(touch("/AllStaff"))).toBe(true);
    expect(isTrackedTouch(touch("/assurevantage/plans"))).toBe(false);
  });

  test("our own pages are never recorded as the referrer, and query strings never are", () => {
    expect(externalReferrer("https://assurevantage.com/AllStaff", "www.assurevantage.com")).toBeUndefined();
    expect(externalReferrer("https://www.google.com/search?q=my+medication", "www.assurevantage.com")).toBe("google.com/search");
    expect(externalReferrer("javascript:alert(1)", "www.assurevantage.com")).toBeUndefined();
  });
});

describe("which entry is kept", () => {
  const link = touch("/AllStaff");
  test("the first landing is recorded", () => {
    expect(shouldReplaceEntry(null, touch("/"), NOW)).toBe(true);
  });
  test("coming back by typing the address, or from Stripe or sign-in, keeps the link they came through", () => {
    expect(shouldReplaceEntry(link, touch("/", "", "https://checkout.stripe.com/"), NOW)).toBe(false);
    expect(shouldReplaceEntry(link, touch("/AllStaff/activate"), NOW)).toBe(false);
  });
  test("a different deliberate link replaces it", () => {
    expect(shouldReplaceEntry(link, touch("/", "?ref=100001"), NOW)).toBe(true);
    expect(shouldReplaceEntry(touch("/", "?utm_source=fb"), touch("/", "?utm_source=email"), NOW)).toBe(true);
  });
  test("after 90 days anything replaces it", () => {
    const old = { ...link, at: NOW - ENTRY_MAX_AGE_SECONDS * 1000 - 1 };
    expect(shouldReplaceEntry(old, touch("/"), NOW)).toBe(true);
  });
});

describe("carrying an entry", () => {
  test("round-trips through the cookie and refuses junk", () => {
    const t = touch("/", "?ref=ABC&utm_source=x");
    expect(decodeEntry(encodeEntry(t))).toEqual(t);
    expect(decodeEntry("not json")).toBeNull();
    expect(decodeEntry(JSON.stringify({ url: "https://evil.example", at: NOW }))).toBeNull();
    expect(decodeEntry(JSON.stringify({ url: "//evil.example", at: NOW }))).toBeNull();
    expect(decodeEntry(JSON.stringify({ url: "/", at: "yesterday" }))).toBeNull();
  });

  test("always fits one Stripe metadata value", () => {
    const long = touch(
      "/" + "x".repeat(280),
      "?utm_source=" + "s".repeat(200) + "&utm_campaign=" + "c".repeat(200) + "&utm_term=" + "t".repeat(200),
      "https://example.com/" + "p".repeat(300),
    );
    const meta = entryForStripe(long);
    expect(meta.length).toBeLessThanOrEqual(500);
    expect(decodeEntry(meta)?.url.startsWith("/x")).toBe(true);
    expect(entryForStripe(null)).toBe("");
  });
});
