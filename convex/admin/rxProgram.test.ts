/**
 * ASSUREVANTAGE RX — the RxValet piece of Essentials sold on its own for the
 * household. Never bought alongside Essentials (which already includes
 * RxValet), combinable with Balance for Life and Oral Care, and sent to the
 * RxValet roster only — never to ARK (Recuro / QuestSelect).
 */

import { describe, test, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import {
  BFL_SLUG,
  RX_SLUG,
  essentialsCoverageForSlug,
  hasConflictingPrograms,
  isMembershipProgramSlug,
  membershipProgram,
  programConflictMessage,
} from "../lib/productSlugs";
import { EMAIL_TEMPLATES } from "../lib/emailTemplates";
import { rxProduct } from "../lib/rxCatalog";

const ADMIN = { tokenIdentifier: "https://test.clerk.dev|rx_admin", subject: "rx_admin" };

describe("AssureVantage Rx product family", () => {
  test("conflicts with Essentials only; combines with BFL and Oral Care", () => {
    expect(hasConflictingPrograms(["essentials-employee", RX_SLUG])).toBe(true);
    expect(hasConflictingPrograms([RX_SLUG, BFL_SLUG])).toBe(false);
    expect(hasConflictingPrograms([RX_SLUG, "oralcare-employee"])).toBe(false);
    expect(isMembershipProgramSlug(RX_SLUG)).toBe(true);
    expect(membershipProgram(RX_SLUG)).toBe("rx");
    expect(membershipProgram(BFL_SLUG)).toBe("bfl");
    expect(membershipProgram("essentials-employee-family")).toBe("essentials");
    expect(membershipProgram("oralcare-employee")).toBeNull();
  });

  test("explains a conflicting order in the member's terms", () => {
    expect(programConflictMessage(["essentials-employee", RX_SLUG])).toMatch(/AssureVantage Rx .* is already included in the Essentials Plan/);
    expect(programConflictMessage(["essentials-employee", BFL_SLUG])).toMatch(/^Balance for Life is already included/);
    expect(programConflictMessage(["essentials-employee", BFL_SLUG, RX_SLUG])).toMatch(/Balance for Life and .* are already included/);
  });

  test("covers the household at $19.95 a month, monthly only, outside the legacy catalog", () => {
    const product = rxProduct(0, 1);
    expect(product.pricing.monthlyCardCents).toBe(1995);
    expect(product.pricing.monthlyACHCents).toBe(1995);
    expect(product.category).toBe("pharmacy");
    expect(product.name).not.toMatch(/BestChoice/i);
    expect(essentialsCoverageForSlug(RX_SLUG)).toBe("Member + Household");
    expect(essentialsCoverageForSlug(BFL_SLUG)).toBe("Individual");
    expect(essentialsCoverageForSlug("essentials-employee-spouse")).toBe("Employee + Spouse");
  });

  test("the welcome email is AssureVantage powered by RxValet, with the pharmacy identifiers", () => {
    const { subject, html } = EMAIL_TEMPLATES["rx-fulfillment-packet"].render({
      memberFirstName: "Jordan", essentialsMemberNumber: "841716653", planName: "AssureVantage Rx — Household",
      effectiveDate: "Jan 1, 2027", memberServicesPhone: "844-433-2502", portalUrl: "https://www.assurevantage.com",
    });
    expect(subject).toMatch(/AssureVantage Rx/);
    expect(html).toContain("powered by RxValet");
    expect(html).toContain("006053");
    expect(html).toContain("GIH1000");
    expect(html).toContain("https://www.assurevantage.com/MMARX/medications");
    expect(html).toContain("https://www.assurevantage.com/MMARX/sign-in");
    expect(html).not.toMatch(/BestChoice/i);
    expect(html).not.toMatch(/getidealoh\.com/);
  });

  test("an AllStaff member's welcome email links to /AllStaff, never /MMARX", () => {
    const { html } = EMAIL_TEMPLATES["rx-fulfillment-packet"].render({
      memberFirstName: "Jordan", essentialsMemberNumber: "841716653", planName: "AssureVantage Rx — Household",
      effectiveDate: "Jan 1, 2027", memberServicesPhone: "844-433-2502", portalUrl: "https://www.assurevantage.com",
      rxSite: "allstaff",
    });
    expect(html).toContain("https://www.assurevantage.com/AllStaff/medications");
    expect(html).toContain("https://www.assurevantage.com/AllStaff/sign-in");
    expect(html).toContain("https://www.assurevantage.com/AllStaff/glp-1");
    expect(html).not.toContain("/MMARX");
  });
});

describe("eligibility files", () => {
  test("Rx-only members go to RxValet (marked Rx only), never to ARK", async () => {
    const t = convexTest(schema);
    const groupId = await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("adminUsers", { clerkUserId: "rx_admin", email: "a@t.dev", name: "A", role: "owner", createdAt: now });
      const siteId = await ctx.db.insert("sites", {
        slug: "newideal", name: "New Ideal Health", type: "whitelabel", branding: {}, allowedPlanIds: [],
        enrollmentDefaults: {
          requireGroupCode: false, requireEligibilityMatch: false, allowSelfEnrollment: true, requirePayment: true,
          autoActivate: true, collectAddress: false, collectPhone: false, collectEmployeeId: false,
        },
        status: "active", createdAt: now, updatedAt: now,
      });
      const accountId = await ctx.db.insert("accounts", {
        siteId, slug: "individual", name: "Individual", accountType: "individual", billingModel: "direct",
        contacts: [], status: "active", createdAt: now, updatedAt: now,
      });
      const groupId = await ctx.db.insert("groups", {
        siteId, accountId, slug: "newideal-dtc", name: "DTC", groupCode: "IDEALDO", status: "active", createdAt: now, updatedAt: now,
      });
      const product = (slug: string) =>
        ctx.db.insert("catalogProducts", {
          slug, name: slug, category: "newideal", description: "", inclusions: [], exclusions: [],
          eligibilityRules: { requiresVerification: false, disclosureText: "" }, activationBehavior: "immediate",
          pricing: { monthlyCardCents: 1, monthlyACHCents: 1, annualCardCents: 1, annualACHCents: 1 },
          isVisible: true, isFeatured: false, order: 0, createdAt: now, updatedAt: now,
        });
      const essentials = await product("essentials-employee");
      const bfl = await product(BFL_SLUG);
      const rx = await product(RX_SLUG);
      const bundleId = await ctx.db.insert("subscriptionBundles", {
        customerId: "x", cadence: "monthly", paymentMethod: "card", stripeCustomerId: "cus_x", status: "active",
        currentPeriodStart: now, currentPeriodEnd: now + 1, createdAt: now, updatedAt: now,
        pricingSnapshot: { cadence: "monthly", paymentMethod: "card", totalCents: 1, planCount: 1, capturedAt: now },
      });
      const member = async (customerId: string | undefined, productId?: typeof bfl) => {
        await ctx.db.insert("memberProfiles", {
          memberId: `M-${customerId ?? "roster"}`, barcode: "b", customerId, siteId, accountId, groupId,
          firstName: customerId ?? "Roster", lastName: "Test", memberType: "active", memberRole: "primary",
          status: "active", createdAt: now, updatedAt: now,
        });
        if (customerId && productId) {
          await ctx.db.insert("entitlements", {
            customerId, bundleId, productId, periodStart: now, periodEnd: now + 1, expiresAt: now + 1, activatedAt: now, status: "active",
            endCondition: "renew", createdAt: now, createdVia: "initial_purchase",
          });
        }
      };
      await member("essentials_buyer", essentials);
      await member("rx_buyer", rx);
      await member("bfl_buyer", bfl);
      return groupId;
    });

    const rxvalet = await t.withIdentity(ADMIN).action(api.admin.essentialsEligibility.generateEssentialsEligibilityFile, {
      format: "rxvalet", groupId,
    });
    expect(rxvalet.content).toContain("essentials_buyer");
    expect(rxvalet.content).toMatch(/rx_buyer.*Rx only/);
    expect(rxvalet.content).not.toContain("bfl_buyer");

    const ark = await t.withIdentity(ADMIN).action(api.admin.essentialsEligibility.generateEssentialsEligibilityFile, {
      format: "ark", groupId,
    });
    expect(ark.content).toContain("essentials_buyer");
    expect(ark.content).not.toContain("rx_buyer");

    const combined = await t.withIdentity(ADMIN).action(api.admin.essentialsEligibility.generateEssentialsEligibilityFile, {
      format: "combined", groupId,
    });
    expect(combined.content).toMatch(/rx_buyer.*Rx only/);
    expect(combined.memberCount).toBe(2);
  });
});

describe("Get notified when enrollment opens", () => {
  test("stores an email or US phone once, normalized; rejects anything else", async () => {
    const t = convexTest(schema);
    expect(await t.mutation(api.newsletter.joinRxWaitlist, { contact: " Pat@Example.com ", source: "/MMARX" })).toEqual({
      channel: "email",
    });
    await t.mutation(api.newsletter.joinRxWaitlist, { contact: "pat@example.com", source: "/MMARX/glp-1" });
    expect(await t.mutation(api.newsletter.joinRxWaitlist, { contact: "+1 (614) 555-0182" })).toEqual({
      channel: "phone",
    });
    await expect(t.mutation(api.newsletter.joinRxWaitlist, { contact: "call me" })).rejects.toThrow();
    await expect(t.mutation(api.newsletter.joinRxWaitlist, { contact: "555-0182" })).rejects.toThrow();

    const rows = await t.run((ctx) => ctx.db.query("rxWaitlist").collect());
    expect(rows.map((r) => [r.contact, r.channel, r.source])).toEqual([
      ["pat@example.com", "email", "/MMARX"],
      ["6145550182", "phone", undefined],
    ]);
  });

  test("only Rx site pages are recorded as the source", async () => {
    const t = convexTest(schema);
    await t.mutation(api.newsletter.joinRxWaitlist, { contact: "a@b.co", source: "https://evil.test" });
    await t.mutation(api.newsletter.joinRxWaitlist, { contact: "c@d.co", source: "/AllStaff/medications" });
    await t.mutation(api.newsletter.joinRxWaitlist, { contact: "e@f.co", source: "/assurevantage" });
    const rows = await t.run((ctx) => ctx.db.query("rxWaitlist").collect());
    expect(rows.map((r) => r.source)).toEqual([undefined, "/AllStaff/medications", undefined]);
  });
});
