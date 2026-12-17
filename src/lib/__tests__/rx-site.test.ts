import { describe, expect, test } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  FORMULARY,
  FORMULARY_AZ,
  CONDITIONS,
  lookupMedication,
  matchesCondition,
  naturalCompare,
  searchFormulary,
  prettyMedicationName,
} from "@/lib/rx/formulary";
import { BRAND_TO_GENERIC } from "@/lib/rx/brands";
import { RX_BRAND, RX_FORMULARY_COUNT } from "@/convex/lib/rxBrand";
import { GLP1_MEDICATIONS, lowestPrice } from "@/lib/rx/glp1";
import { canonicalRxPath, isRxMemberPath, isRxSitePath, rxAuthReturn, rxHref } from "@/lib/rx/routes";
import { rxDashboardView, type RxMembership } from "@/lib/rx/dashboard";
import { MMARX_REP_CODE } from "@/lib/rx/site";
import { RX_SITES, RX_SITE_KEYS, rxSiteByKey, rxSiteForGroupCode, rxSiteForPath } from "@/convex/lib/rxSites";
import { rxMetadata } from "@/lib/rx/metadata";
import { rxFaq, rxSteps } from "@/lib/rx/content";
import { RX_PROGRAM, rxSiteUrl } from "@/lib/essentials-packet-pdf";
import { existsSync } from "node:fs";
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

  test("the advertised count is the number of rows in the searchable list", () => {
    expect(RX_FORMULARY_COUNT).toBe(FORMULARY.length);
  });

  test("brand names find their generic: Lipitor is atorvastatin, $0", () => {
    const lipitor = lookupMedication("Lipitor");
    expect(lipitor.brand).toEqual({ name: "Lipitor", generic: "atorvastatin" });
    expect(lipitor.results.length).toBeGreaterThan(0);
    expect(lipitor.results.every((e) => /^ATORVASTATIN/.test(e.raw))).toBe(true);
    expect(searchFormulary("lipitor 40").map((e) => e.name)).toEqual(["Atorvastatin 40 mg tablet"]);
    expect(lookupMedication("Toprol XL").results.every((e) => /SUCCINATE/.test(e.raw))).toBe(true);
    // A brand whose generic is truly absent says so, by name, rather than "no match".
    expect(lookupMedication("Xanax")).toMatchObject({ brand: { generic: "alprazolam" }, results: [] });
  });

  test("every mapped generic is spelled the way RxValet prints it, when it is on the list", () => {
    const generics = new Set(Object.values(BRAND_TO_GENERIC));
    const listed = [...generics].filter((g) => searchFormulary(g).length > 0);
    // Spot-check that the common ones resolve; a typo here would silently send Lipitor to "not found".
    for (const g of ["atorvastatin", "lisinopril", "metformin", "amoxicillin/potassium clav", "metoprolol succinate", "sertraline"]) {
      expect(listed, g).toContain(g);
    }
  });

  test("a misspelling suggests the right medication instead of a no", () => {
    expect(lookupMedication("metfromin").suggestion).toMatchObject({ query: "metformin" });
    expect(lookupMedication("amoxicilin").suggestion).toMatchObject({ query: "amoxicillin" });
    expect(lookupMedication("lisinoprl 10").suggestion?.query).toBe("lisinopril 10");
    expect(lookupMedication("lipitr").suggestion?.query).toBe("lipitor");
    expect(lookupMedication("qwxzv").suggestion).toBeNull();
  });

  test("the list is one A–Z order with strengths sorted as numbers", () => {
    expect(naturalCompare("Amlodipine 5 mg", "Amlodipine 10 mg")).toBeLessThan(0);
    expect(naturalCompare("Semaglutide 0.25 mg", "Semaglutide 0.5 mg")).toBeLessThan(0);
    const names = FORMULARY_AZ.map((e) => e.name);
    for (let i = 1; i < names.length; i++) expect(naturalCompare(names[i - 1], names[i])).toBeLessThanOrEqual(0);
    expect(names.filter((n) => /^Metformin \d/.test(n))).toEqual([
      "Metformin 500 mg tablet",
      "Metformin 850 mg tablet",
      "Metformin 1000 mg tablet",
    ]);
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
    expect(canonicalRxPath("/allstaff/activate")).toBe("/AllStaff/activate");
    expect(isRxSitePath("/allstaffing")).toBe(false);
  });

  test("the Rx site never renders on getidealoh.com", () => {
    expect(marketingRedirectOrigin("www.getidealoh.com", "/MMARX")).toBe("https://www.assurevantage.com");
    expect(marketingRedirectOrigin("getidealoh.com", "/mmarx/checkout")).toBe("https://www.assurevantage.com");
    expect(marketingRedirectOrigin("www.assurevantage.com", "/MMARX")).toBeNull();
    expect(marketingRedirectOrigin("getidealoh.com", "/allstaff/activate")).toBe("https://www.assurevantage.com");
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
    expect(RESERVED_PATHS.has("allstaff")).toBe(true);
    expect(SLUG_RESERVED.has("allstaff")).toBe(true);
  });
});

describe("client Rx sites", () => {
  test("AllStaff has its own address, in its own letter case", () => {
    expect(rxHref("home", undefined, "allstaff")).toBe("/AllStaff");
    expect(rxHref("checkout", undefined, "allstaff")).toBe("/AllStaff/checkout");
    expect(rxHref("home", "faq", "allstaff")).toBe("/AllStaff#faq");
    expect(canonicalRxPath("/allstaff")).toBe("/AllStaff");
    expect(canonicalRxPath("/ALLSTAFF/medications")).toBe("/AllStaff/medications");
    expect(canonicalRxPath("/AllStaff/checkout")).toBeNull();
    expect(isRxSitePath("/AllStaff")).toBe(true);
    expect(isRxSitePath("/allstaffing")).toBe(false);
    expect(rxSiteForPath("/AllStaff?ref=1")?.key).toBe("allstaff");
    expect(rxSiteForPath("/MMARX#faq")?.key).toBe("mmarx");
  });

  test("every site has a route folder, a reserved rep slug and a known key", () => {
    for (const key of RX_SITE_KEYS) {
      const site = RX_SITES[key];
      expect(rxSiteByKey(key)).toBe(site);
      for (const page of ["page.tsx", "checkout/page.tsx", "success/page.tsx", "sign-in/page.tsx", "dashboard/page.tsx", "not-found.tsx"]) {
        expect(existsSync(join("src/app", site.path.slice(1), page)), `${site.path}/${page}`).toBe(true);
      }
      expect(RESERVED_PATHS.has(key), key).toBe(true);
      expect(SLUG_RESERVED.has(key), key).toBe(true);
      expect(site.path.slice(1).toLowerCase()).toBe(key);
    }
    expect(rxSiteByKey("constructor")).toBeNull();
    expect(rxSiteByKey("../MMARX")).toBeNull();
  });

  test("AllStaff carries its logo and its own member group code, never a provider code", () => {
    const { partner, group } = RX_SITES.allstaff;
    expect(partner && existsSync(join("public", partner.logo))).toBe(true);
    expect(group?.code).toBe("ALLSTAFFRX");
    expect(group?.code).not.toBe("IDEALDO");
    expect(rxSiteForGroupCode("ALLSTAFFRX").key).toBe("allstaff");
    expect(rxSiteForGroupCode("IDEALDO").key).toBe("mmarx");
    expect(rxSiteForGroupCode(undefined).key).toBe("mmarx");
  });

  test("an AllStaff payment returns to /AllStaff", () => {
    const rx = checkoutReturnUrls("https://www.assurevantage.com/api/stripe/checkout", "https://x.test", "assurevantage", false, true, "allstaff");
    expect(rx.success).toBe("https://www.assurevantage.com/AllStaff/success?session_id={CHECKOUT_SESSION_ID}");
    expect(rx.cancel).toBe("https://www.assurevantage.com/AllStaff/checkout");
  });

  test("AllStaff never renders on getidealoh.com", () => {
    expect(marketingRedirectOrigin("www.getidealoh.com", "/AllStaff")).toBe("https://www.assurevantage.com");
    expect(marketingRedirectOrigin("getidealoh.com", "/allstaff/checkout")).toBe("https://www.assurevantage.com");
    expect(marketingRedirectOrigin("www.assurevantage.com", "/AllStaff")).toBeNull();
  });

  test("sign-in returns only inside the site it was started on", () => {
    expect(rxAuthReturn(null, "allstaff")).toBe("/AllStaff/dashboard");
    expect(rxAuthReturn("/AllStaff/medications", "allstaff")).toBe("/AllStaff/medications");
    expect(rxAuthReturn("/MMARX/dashboard", "allstaff")).toBe("/AllStaff/dashboard");
    expect(rxAuthReturn("/AllStaff/dashboard", "mmarx")).toBe("/MMARX/dashboard");
    expect(rxAuthReturn("/AllStaff/sign-in", "allstaff")).toBe("/AllStaff/dashboard");
    expect(isRxMemberPath("/AllStaff/dashboard")).toBe(true);
    expect(isRxMemberPath("/AllStaff/checkout")).toBe(false);
  });

  test("pages name the client and are canonical at its address; MMARX is unchanged", () => {
    const allstaff = rxMetadata("home", "allstaff");
    expect(String((allstaff.title as { absolute: string }).absolute)).toMatch(/^AssureVantage Rx for AllStaff — /);
    expect(allstaff.alternates?.canonical).toBe("https://www.assurevantage.com/AllStaff");
    const mmarx = rxMetadata("medications");
    expect((mmarx.title as { absolute: string }).absolute).toBe("$0 Medication List — AssureVantage Rx");
    expect(mmarx.alternates?.canonical).toBe("https://www.assurevantage.com/MMARX/medications");
  });

  test("packets and cards print the member's own site", () => {
    expect(rxSiteUrl({ rxSite: "allstaff" }, "medications")).toBe("www.assurevantage.com/AllStaff/medications");
    expect(rxSiteUrl({}, "glp-1")).toBe("www.assurevantage.com/MMARX/glp-1");
    expect(rxSiteUrl({ rxSite: "unknown" })).toBe("www.assurevantage.com/MMARX");
    expect(RX_PROGRAM.name).toBe("AssureVantage Rx");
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

describe("Rx site copy", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.isDirectory() ? files(join(dir, d.name)) : /\.(tsx?|json)$/.test(d.name) && d.name !== "formulary.json" ? [join(dir, d.name)] : [],
    );
  const sources = [
    ...files("src/components/rx"),
    ...files("src/lib/rx"),
    ...RX_SITE_KEYS.flatMap((key) => files(join("src/app", RX_SITES[key].path.slice(1)))),
    "convex/lib/rxCatalog.ts",
    "convex/lib/rxSites.ts",
  ];

  test("never claims more medications than the list holds, and carries no Ideal Health contact", () => {
    for (const file of sources) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/1,000\+?\s*(medications|prescriptions|commonly)|over 1,000/i);
      expect(text, file).not.toMatch(/getidealhealth|getidealoh/i);
    }
  });

  test("billing questions go to AssureVantage Member Services", () => {
    expect(RX_BRAND.memberServicesEmail).toBe("info@assurevantage.com");
  });
});

describe("Rx member account", () => {
  const product = (slug: string, name = slug, status = "active") => ({ id: slug, slug, name, status });
  const membership = (over: Partial<RxMembership>): RxMembership => ({
    products: [],
    role: "primary",
    rxAccess: null,
    bundle: { status: "active", cadence: "monthly" },
    nextRenewalDate: null,
    upcomingChargeAmount: 1995,
    profile: { memberName: "Jordan Lee", memberId: "1", effectiveDate: "Jan 1, 2027", planName: "Rx", rxMemberNumber: "841716653" },
    ...over,
  });

  test("an Rx-only member gets the Rx dashboard with billing and nothing else", () => {
    const view = rxDashboardView(membership({ products: [product(RX_SLUG)], rxAccess: "rx" }));
    expect(view.kind).toBe("member");
    expect(view.showBilling).toBe(true);
    expect(view.others).toEqual([]);
  });

  test("an Rx member with other memberships also sees them, with a way to the full portal", () => {
    const view = rxDashboardView(
      membership({ products: [product(RX_SLUG), product("oralcare-family", "Ideal Oral Family")], rxAccess: "rx" }),
    );
    expect(view.kind).toBe("member");
    expect(view.rxProduct?.slug).toBe(RX_SLUG);
    expect(view.others.map((p) => p.slug)).toEqual(["oralcare-family"]);
  });

  test("Essentials members get the Rx card through Essentials, billed in the portal", () => {
    const view = rxDashboardView(membership({ products: [product("essentials-family")], rxAccess: "essentials" }));
    expect(view.kind).toBe("member");
    expect(view.viaEssentials).toBe(true);
    expect(view.showBilling).toBe(false);
    expect(view.others).toHaveLength(1);
  });

  test("a dependent sees the card but not the household's billing", () => {
    const view = rxDashboardView(membership({ products: [product(RX_SLUG)], rxAccess: "rx", role: "dependent" }));
    expect(view.showBilling).toBe(false);
  });

  test("accounts without Rx are told so instead of shown an empty card", () => {
    expect(rxDashboardView(membership({ products: [product("oralcare-individual")] })).kind).toBe("other");
    expect(rxDashboardView(membership({ profile: null, bundle: null })).kind).toBe("none");
  });

  test("payment problems and scheduled cancellations are flagged", () => {
    expect(rxDashboardView(membership({ rxAccess: "rx", bundle: { status: "past_due", cadence: "monthly" } })).pastDue).toBe(true);
    expect(
      rxDashboardView(membership({ rxAccess: "rx", bundle: { status: "cancel_at_period_end", cadence: "monthly" } })).ending,
    ).toBe(true);
  });

  test("sign-in only ever returns inside the Rx site", () => {
    expect(rxAuthReturn(null)).toBe("/MMARX/dashboard");
    expect(rxAuthReturn("/MMARX/medications?q=lipitor")).toBe("/MMARX/medications?q=lipitor");
    expect(rxAuthReturn("/assurevantage/dashboard")).toBe("/MMARX/dashboard");
    expect(rxAuthReturn("//evil.example/MMARX")).toBe("/MMARX/dashboard");
    expect(rxAuthReturn("https://evil.example/MMARX/dashboard")).toBe("/MMARX/dashboard");
    expect(rxAuthReturn("/MMARX/sign-in?redirect_url=/MMARX/sign-in")).toBe("/MMARX/dashboard");
    expect(isRxMemberPath("/MMARX/dashboard")).toBe(true);
    expect(isRxMemberPath("/MMARX/sign-in")).toBe(false);
  });

  test("each Rx site keeps sign-in inside itself", () => {
    expect(rxAuthReturn(null, "allstaff")).toBe("/AllStaff/dashboard");
    expect(rxAuthReturn("/AllStaff/medications", "allstaff")).toBe("/AllStaff/medications");
    expect(rxAuthReturn("/MMARX/dashboard", "allstaff")).toBe("/AllStaff/dashboard");
    expect(isRxMemberPath("/AllStaff/dashboard")).toBe(true);
    expect(rxHref("activate", undefined, "allstaff")).toBe("/AllStaff/activate");
  });

  test("the fixed MMA advisor is Chantal Raineri's production rep code", () => {
    expect(MMARX_REP_CODE).toBe("100701");
  });
});

describe("AllStaff pricing", () => {
  test("AllStaff's pages say $26.95; MMARX's say $19.95", () => {
    expect(rxMetadata("home", "allstaff").description).toMatch(/\$26\.95\/month/);
    expect(rxMetadata("home", "mmarx").description).toMatch(/\$19\.95\/month/);
    expect(rxSteps("$26.95")[0].body).toMatch(/\$26\.95/);
    expect(rxFaq("$26.95")[0].a).toMatch(/^\$26\.95 a month/);
  });

  test("no Rx page hard-codes the MMARX price", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory() ? files(join(dir, d.name)) : /\.tsx?$/.test(d.name) ? [join(dir, d.name)] : [],
      );
    for (const file of [...files("src/components/rx"), ...files("src/lib/rx"), ...files("src/app/AllStaff")]) {
      // What visitors see, not comments.
      const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(code, file).not.toMatch(/\$19\.95/);
    }
  });
});
