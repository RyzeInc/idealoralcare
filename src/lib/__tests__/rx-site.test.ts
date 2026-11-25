import { describe, expect, test } from "vitest";
import { FORMULARY, CONDITIONS, matchesCondition, searchFormulary, prettyMedicationName } from "@/lib/rx/formulary";
import { GLP1_MEDICATIONS, lowestPrice } from "@/lib/rx/glp1";
import { canonicalRxPath, isRxSitePath, rxHref } from "@/lib/rx/routes";
import { marketingRedirectOrigin } from "@/lib/site-domains";
import { checkoutReturnUrls } from "@/lib/checkout-urls";
import { RESERVED_PATHS } from "@/lib/rep-routing/reserved";
import { SLUG_RESERVED } from "@/convex/admin/repCodes";
import { normalizeProgramCart } from "@/lib/health-plans/cart-rules";
import { RX_SLUG, BFL_SLUG } from "@/convex/lib/productSlugs";
import type { CartState, CatalogProduct } from "@/lib/health-plans/types";

describe("$0 formulary data", () => {
  test("carries the supplied list, each entry with a readable name and section", () => {
    expect(FORMULARY.length).toBeGreaterThan(800);
    expect(new Set(FORMULARY.map((e) => e.section))).toEqual(new Set(["acute", "preventive", "routine"]));
    for (const entry of FORMULARY) {
      expect(entry.name.length).toBeGreaterThan(3);
      expect(entry.name).not.toMatch(/N\/A/);
    }
  });

  test("search answers the hero's example medications", () => {
    for (const name of ["Atorvastatin", "Lisinopril", "Metformin", "Amoxicillin", "Sertraline"]) {
      expect(searchFormulary(name).length, name).toBeGreaterThan(0);
    }
    expect(searchFormulary("lisinopril 10")[0].name).toBe("Lisinopril 10 mg tablet");
    expect(searchFormulary("zzzz-not-a-drug")).toEqual([]);
  });

  test("every condition shortcut finds medications", () => {
    for (const condition of CONDITIONS) {
      expect(FORMULARY.some((e) => matchesCondition(e, condition.key)), condition.key).toBe(true);
    }
  });

  test("formats printed names for people", () => {
    expect(prettyMedicationName("AMLODIPINE/BENAZEPRIL 10-20MG CAPSULE")).toBe("Amlodipine/Benazepril 10-20 mg capsule");
    expect(prettyMedicationName("LISINOPRIL/HCTZ 10-12.5MG TABLET")).toBe("Lisinopril/HCTZ 10-12.5 mg tablet");
    expect(prettyMedicationName("ALESSE-28 TABLET - GENERIC")).toBe("Alesse-28 tablet (generic)");
  });
});

describe("GLP-1 price sheet", () => {
  test("matches the flyer's headline prices", () => {
    const compounded = GLP1_MEDICATIONS.filter((m) => m.solution === "compounded");
    expect(lowestPrice(compounded)).toBe(99);
    expect(lowestPrice(GLP1_MEDICATIONS.filter((m) => m.key === "tirzepatide-compounded"))).toBe(149);
    expect(lowestPrice(GLP1_MEDICATIONS.filter((m) => m.key === "zepbound"))).toBe(460);
    expect(lowestPrice(GLP1_MEDICATIONS.filter((m) => m.solution === "brand"))).toBe(289);
    for (const med of GLP1_MEDICATIONS) expect(med.doses.filter((d) => d.starter)).toHaveLength(1);
  });
});

describe("Rx routing", () => {
  test("the site lives only at /MMARX", () => {
    expect(rxHref("home")).toBe("/MMARX");
    expect(rxHref("medications")).toBe("/MMARX/medications");
    expect(rxHref("home", "faq")).toBe("/MMARX#faq");
    expect(rxHref("checkout")).toBe("/MMARX/checkout");
  });

  test("other letter cases land on /MMARX; /rx is not the site", () => {
    expect(canonicalRxPath("/mmarx")).toBe("/MMARX");
    expect(canonicalRxPath("/MmaRx/glp-1")).toBe("/MMARX/glp-1");
    expect(canonicalRxPath("/MMARX")).toBeNull();
    expect(canonicalRxPath("/MMARX/checkout")).toBeNull();
    expect(isRxSitePath("/rx")).toBe(false);
    expect(isRxSitePath("/mmarxx")).toBe(false);
  });

  test("the Rx site never renders on getidealoh.com", () => {
    expect(marketingRedirectOrigin("www.getidealoh.com", "/MMARX")).toBe("https://www.assurevantage.com");
    expect(marketingRedirectOrigin("getidealoh.com", "/mmarx/checkout")).toBe("https://www.assurevantage.com");
    expect(marketingRedirectOrigin("www.assurevantage.com", "/MMARX")).toBeNull();
  });

  test("an Rx-only payment returns to the Rx site, never the AssureVantage pages", () => {
    const rx = checkoutReturnUrls("https://www.assurevantage.com/api/stripe/checkout", "https://x.test", "assurevantage", false, true);
    expect(rx.success).toBe("https://www.assurevantage.com/MMARX/success?session_id={CHECKOUT_SESSION_ID}");
    expect(rx.cancel).toBe("https://www.assurevantage.com/MMARX/checkout");
    const other = checkoutReturnUrls("https://www.assurevantage.com/api/stripe/checkout", "https://x.test", "assurevantage");
    expect(other.success).toContain("/assurevantage/program-success");
  });

  test("rep slugs can never shadow the Rx site", () => {
    expect(RESERVED_PATHS.has("mmarx")).toBe(true);
    expect(SLUG_RESERVED.has("mmarx")).toBe(true);
  });
});

describe("shared cart", () => {
  const product = (slug: string, id = slug) => ({ productId: id, addedAt: 0, product: { _id: id, slug, category: "pharmacy" } as unknown as CatalogProduct });
  const cart = (...slugs: string[]): CartState => ({ items: slugs.map((s) => product(s)), cadence: "annual", paymentMethod: "card", compareItems: [] });

  test("Rx bills monthly and combines with Balance for Life", () => {
    const next = normalizeProgramCart(cart(RX_SLUG, BFL_SLUG));
    expect(next.items.map((i) => i.product.slug)).toEqual([RX_SLUG, BFL_SLUG]);
    expect(next.cadence).toBe("monthly");
  });

  test("Essentials replaces standalone Rx in a saved cart", () => {
    const next = normalizeProgramCart(cart("essentials-employee", RX_SLUG, BFL_SLUG));
    expect(next.items.map((i) => i.product.slug)).toEqual(["essentials-employee"]);
  });
});
