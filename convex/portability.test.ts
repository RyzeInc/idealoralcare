/**
 * KEEP YOUR COVERAGE — payroll members who save a card keep their AssureVantage
 * Rx membership when their employer coverage ends (owner, December 17, 2026:
 * optional, continue automatically with an email first, AllStaff first).
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { rxProduct } from "./lib/rxCatalog";
import { ASSUREVANTAGE_PRESET } from "./lib/sitePresets";
import { RX_SITES, rxSiteMonthlyCents } from "./lib/rxSites";
import { RX_MONTHLY_CENTS } from "./lib/productSlugs";
import {
  CONTINUATION_NOTICE_DAYS,
  KEEP_COVERAGE_CONSENT_VERSION,
  continuationFirstChargeAt,
  keepCoverageConsent,
} from "./lib/portability";
import { EMAIL_TEMPLATES } from "./lib/emailTemplates";

const DAY = 24 * 60 * 60 * 1000;
const identity = (id: string) => ({ tokenIdentifier: `https://clerk.test|${id}`, subject: id, email: `${id}@example.test` });
const secret = () => process.env.CONVEX_SERVICE_SECRET;

afterEach(() => vi.useRealTimers());

async function world() {
  const t = convexTest(schema);
  const { rxId, siteId } = await t.run(async (ctx) => {
    const now = Date.now();
    const rxId = await ctx.db.insert("catalogProducts", {
      ...rxProduct(now, 1),
      stripeProducts: { monthlyCardId: "prod_rx", monthlyACHId: "prod_rx" },
    } as never);
    const siteId = await ctx.db.insert("sites", {
      slug: ASSUREVANTAGE_PRESET.slug, name: "AssureVantage", type: "primary", branding: {}, allowedPlanIds: [rxId],
      enrollmentDefaults: {
        requireGroupCode: false, requireEligibilityMatch: false, allowSelfEnrollment: true, requirePayment: true,
        autoActivate: true, collectAddress: false, collectPhone: false, collectEmployeeId: false,
      },
      status: "active", createdAt: now, updatedAt: now,
    });
    return { rxId, siteId };
  });
  const { groupId } = await t.mutation(internal.admin.launchSites.configureRxSiteGroup, { site: "allstaff" });

  /** An AllStaff employee on the file who has activated through payroll. */
  async function payrollMember(hrId = "AS-1", user = "user_payroll") {
    await t.run(async (ctx) => {
      const group = (await ctx.db.get(groupId))!;
      const now = Date.now();
      await ctx.db.insert("memberProfiles", {
        memberId: `MBR-${hrId}`, barcode: "x", siteId: group.siteId, accountId: group.accountId, groupId,
        groupMemberId: hrId, firstName: "Jordan", lastName: "Lee", dateOfBirth: "1985-03-07",
        memberType: "eligible", memberRole: "primary", status: "active", createdAt: now, updatedAt: now,
      } as never);
    });
    const match = await t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: hrId, dateOfBirth: "1985-03-07" });
    if (!match.ok || match.alreadyActivated) throw new Error("expected a ticket");
    const member = t.withIdentity(identity(user));
    await member.mutation(api.groupActivation.activate, { site: "allstaff", ticket: match.ticket });
    const profileId = await t.run(async (ctx) =>
      (await ctx.db.query("memberProfiles").withIndex("by_customer", (q) => q.eq("customerId", user)).first())!._id,
    );
    return { member, profileId, user };
  }

  async function saveCard(user: string, profileId: Id<"memberProfiles">, pm = "pm_1", last4 = "4242") {
    return await t.mutation(api.portability.recordSavedCard, {
      serviceSecret: secret(),
      clerkUserId: user,
      memberProfileId: profileId,
      stripeCustomerId: "cus_1",
      stripePaymentMethodId: pm,
      cardBrand: "visa",
      cardLast4: last4,
      cardExpMonth: 12,
      cardExpYear: 2030,
      consentVersion: KEEP_COVERAGE_CONSENT_VERSION,
      consentedAt: Date.now(),
    });
  }

  return { t, rxId, siteId, groupId, payrollMember, saveCard };
}

describe("AllStaff pricing", () => {
  test("AllStaff is $26.95 a month by card and payroll; MMARX stays $19.95", () => {
    expect(rxSiteMonthlyCents(RX_SITES.allstaff, RX_MONTHLY_CENTS)).toBe(2695);
    expect(rxSiteMonthlyCents(RX_SITES.mmarx, RX_MONTHLY_CENTS)).toBe(1995);
  });
});

describe("saving a card", () => {
  test("a payroll member is offered it at AllStaff's price, with the exact consent", async () => {
    const w = await world();
    const { member } = await w.payrollMember();
    const offer = await member.query(api.portability.myKeepCoverage, {});
    expect(offer).toMatchObject({ site: "allstaff", employer: "AllStaff", monthlyCents: 2695, card: null, status: null });
    expect(offer?.consentText).toBe(keepCoverageConsent("AllStaff", "$26.95"));
    expect(offer?.consentText).toMatch(/not be charged while AllStaff pays/);
    expect(offer?.consentText).toMatch(new RegExp(`at least ${CONTINUATION_NOTICE_DAYS} days before`));
  });

  test("members who already pay by card, or anyone outside AllStaff, are not offered it", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      const group = (await ctx.db.get(w.groupId))!;
      const now = Date.now();
      await ctx.db.insert("memberProfiles", {
        memberId: "MBR-CARD", barcode: "x", siteId: group.siteId, accountId: group.accountId, groupId: w.groupId,
        firstName: "Card", lastName: "Payer", customerId: "user_card", memberType: "active", memberRole: "primary",
        status: "active", createdAt: now, updatedAt: now,
      } as never);
      await ctx.db.insert("subscriptionBundles", {
        customerId: "user_card", cadence: "monthly", paymentMethod: "card", stripeCustomerId: "cus_card", status: "active",
        currentPeriodStart: now, currentPeriodEnd: now + DAY, createdAt: now, updatedAt: now,
        pricingSnapshot: { cadence: "monthly", paymentMethod: "card", totalCents: 2695, planCount: 1, capturedAt: now },
      } as never);
    });
    expect(await w.t.withIdentity(identity("user_card")).query(api.portability.myKeepCoverage, {})).toBeNull();
    expect(await w.t.withIdentity(identity("nobody")).query(api.portability.myKeepCoverage, {})).toBeNull();
  });

  test("the webhook records the card; a new card replaces it; the member can remove it", async () => {
    const w = await world();
    const { member, profileId, user } = await w.payrollMember();
    expect(await w.saveCard(user, profileId, "pm_1", "4242")).toEqual({ replacedPaymentMethodId: null });
    expect(await member.query(api.portability.myKeepCoverage, {})).toMatchObject({
      status: "saved",
      card: { brand: "visa", last4: "4242" },
    });
    expect(await w.saveCard(user, profileId, "pm_2", "1111")).toEqual({ replacedPaymentMethodId: "pm_1" });
    expect((await member.query(api.portability.myKeepCoverage, {}))?.card?.last4).toBe("1111");

    expect(await member.mutation(api.portability.removeMyCard, {})).toEqual({ stripePaymentMethodId: "pm_2" });
    expect((await member.query(api.portability.myKeepCoverage, {}))?.card).toBeNull();
  });

  test("only Stripe's webhook can record a card, and only for that member", async () => {
    const w = await world();
    const { profileId } = await w.payrollMember();
    const other = await w.payrollMember("AS-2", "user_other");
    await expect(
      w.t.mutation(api.portability.recordSavedCard, {
        serviceSecret: "wrong", clerkUserId: "user_payroll", memberProfileId: profileId, stripeCustomerId: "cus",
        stripePaymentMethodId: "pm", consentVersion: KEEP_COVERAGE_CONSENT_VERSION, consentedAt: 0,
      }),
    ).rejects.toThrow(/Unauthorized/);
    await expect(w.saveCard("user_payroll", other.profileId)).rejects.toThrow(/can't save a card/);
  });
});

describe("leaving the employer", () => {
  async function leave(w: Awaited<ReturnType<typeof world>>, profileId: Id<"memberProfiles">, on = "2026-01-15") {
    await w.t.run(async (ctx) => ctx.db.patch(profileId, { terminationDate: on }));
    await w.t.mutation(internal.admin.eligibility.applyDueEligibilityTerminations, {});
    return await w.t.run(async (ctx) => ({
      member: await ctx.db.get(profileId),
      row: (await ctx.db.query("portableCoverage").withIndex("by_member", (q) => q.eq("memberProfileId", profileId)).first()) ?? null,
      scheduled: await ctx.db.system.query("_scheduled_functions").collect(),
    }));
  }

  test("without a saved card, coverage ends as before", async () => {
    vi.useFakeTimers();
    const w = await world();
    const { profileId } = await w.payrollMember();
    const { member, row } = await leave(w, profileId);
    expect(member?.memberType).toBe("terminated");
    expect(row).toBeNull();
  });

  test("with a saved card, coverage is kept and the switch to the card is started", async () => {
    vi.useFakeTimers();
    const w = await world();
    const { profileId, user } = await w.payrollMember();
    await w.saveCard(user, profileId);
    const { member, row, scheduled } = await leave(w, profileId);
    expect(member?.memberType).toBe("active");
    expect(member?.terminationDate).toBeUndefined();
    expect(row).toMatchObject({ status: "continuing", employerCoverageEndedOn: "2026-01-15" });
    expect(scheduled.some((s) => s.name.includes("portabilityNode") && s.name.includes("startContinuation"))).toBe(true);

    // Running the daily check again (or AllStaff re-sending the term) changes nothing.
    const again = await leave(w, profileId);
    expect(again.member?.memberType).toBe("active");
    expect(again.row?.status).toBe("continuing");
  });

  test("once Stripe is set up, the member is billed to the card and keeps the same Rx benefit", async () => {
    vi.useFakeTimers();
    const w = await world();
    const { member, profileId, user } = await w.payrollMember();
    await w.saveCard(user, profileId);
    const { row } = await leave(w, profileId);
    const firstChargeAt = Date.now() + 7 * DAY;
    await w.t.mutation(internal.portability.recordContinuation, {
      portableCoverageId: row!._id, stripeSubscriptionId: "sub_cont", firstChargeAt, noticeSent: true,
    });

    const state = await w.t.run(async (ctx) => ({
      bundles: await ctx.db.query("subscriptionBundles").withIndex("by_customer", (q) => q.eq("customerId", user)).collect(),
      entitlements: await ctx.db.query("entitlements").withIndex("by_customer", (q) => q.eq("customerId", user)).collect(),
      member: await ctx.db.get(profileId),
      row: await ctx.db.get(row!._id),
    }));
    const card = state.bundles.find((b) => b.stripeSubscriptionId === "sub_cont");
    const employer = state.bundles.find((b) => b.stripeCustomerId.startsWith("employer_"));
    expect(card).toMatchObject({ status: "active", stripeCustomerId: "cus_1", pricingSnapshot: { totalCents: 2695 } });
    expect(employer?.status).toBe("cancelled");
    expect(state.entitlements).toHaveLength(1);
    expect(state.entitlements[0]).toMatchObject({ bundleId: card!._id, productId: w.rxId, status: "active" });
    expect(state.member).toMatchObject({ listBillStatus: "converted", memberType: "active" });
    expect(state.row).toMatchObject({ status: "continued", stripeSubscriptionId: "sub_cont", firstChargeAt });

    // The dashboard now shows card billing, and the offer shows they're continuing.
    expect(await member.query(api.subscriptions.queries.getMyDashboard, {})).toMatchObject({ paidBy: "member" });
    expect(await member.query(api.portability.myKeepCoverage, {})).toMatchObject({ status: "continued" });
  });

  test("if the card can't be set up, coverage ends the way it would have", async () => {
    vi.useFakeTimers();
    const w = await world();
    const { profileId, user } = await w.payrollMember();
    await w.saveCard(user, profileId);
    const { row } = await leave(w, profileId);
    await w.t.mutation(internal.portability.failContinuation, { portableCoverageId: row!._id, reason: "No saved Stripe Price" });
    const after = await leave(w, profileId);
    expect(after.row).toMatchObject({ status: "failed", failureReason: "No saved Stripe Price" });
    expect(after.member?.memberType).toBe("terminated");
  });
});

describe("when the card is first charged", () => {
  const now = Date.UTC(2027, 0, 10);
  test("never sooner than a week after the notice", () => {
    expect(continuationFirstChargeAt("2027-01-09", now)).toBe(now + CONTINUATION_NOTICE_DAYS * DAY);
  });
  test("the day after employer coverage ends, when that is later", () => {
    expect(continuationFirstChargeAt("2027-02-28", now)).toBe(Date.UTC(2027, 2, 1));
  });
  test("the notice email names the amount, card, date and how to cancel", () => {
    const { subject, html } = EMAIL_TEMPLATES["coverage-continuation"].renderSample({ firstName: "Jordan", lastName: "Lee" } as never);
    expect(subject).toMatch(/continues/);
    expect(html).toMatch(/\$26\.95/);
    expect(html).toMatch(/Visa ending 4242/);
    expect(html).toMatch(/won&rsquo;t be charged/);
    expect(html).toMatch(/\/AllStaff\/sign-in/);
  });
});
