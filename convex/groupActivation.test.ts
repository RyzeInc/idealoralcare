/**
 * GROUP-SITE ACTIVATION, TRACKING AND RETURN FILES
 *
 * AllStaff (assurevantage.com/AllStaff) sends every employee; staff activate
 * with the ID HR assigned plus date of birth; we send back who confirmed.
 * Every way in — group site, vanity URL, ?ref= link — is recorded against the
 * URL and the group the link belongs to.
 */

import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { rxProduct } from "./lib/rxCatalog";
import { ASSUREVANTAGE_PRESET } from "./lib/sitePresets";
import { normalizeDob, ID_FAILURE_LIMIT } from "./groupActivation";
import { RETURN_COLUMNS, returnFileCsv } from "./admin/groupConfirmations";
import { entryLinkKey } from "./insights/entries";

const identity = (id: string, email = `${id}@example.test`) => ({
  tokenIdentifier: `https://clerk.test|${id}`,
  subject: id,
  email,
});

async function world() {
  const t = convexTest(schema);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const rxId = await ctx.db.insert("catalogProducts", rxProduct(now, 1));
    const siteId = await ctx.db.insert("sites", {
      slug: ASSUREVANTAGE_PRESET.slug,
      name: "AssureVantage",
      type: "primary",
      branding: {},
      allowedPlanIds: [rxId],
      enrollmentDefaults: {
        requireGroupCode: false,
        requireEligibilityMatch: false,
        allowSelfEnrollment: true,
        requirePayment: true,
        autoActivate: true,
        collectAddress: false,
        collectPhone: false,
        collectEmployeeId: false,
      },
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    const retailAccount = await ctx.db.insert("accounts", {
      siteId, slug: "individual", name: "Individual Members", accountType: "individual",
      billingModel: "direct", contacts: [], status: "active", createdAt: now, updatedAt: now,
    });
    const retailGroupId = await ctx.db.insert("groups", {
      siteId, accountId: retailAccount, slug: "default", name: "Individual Enrollment",
      groupCode: "RETAIL", status: "active", createdAt: now, updatedAt: now,
    });
    // Chantal Raineri's MMA code, so /MMARX visits carry it.
    const partnerId = await ctx.db.insert("distributionPartners", {
      name: "MMA", type: "agency", contactName: "Chantal Raineri", contactEmail: "chantal@example.test",
      status: "active", createdAt: now, updatedAt: now,
    } as never);
    const leaderId = await ctx.db.insert("partnerLeaders", {
      partnerId, name: "Chantal Raineri", email: "chantal@example.test", isPrimary: true, portalAccess: false,
      createdAt: now, updatedAt: now,
    } as never);
    await ctx.db.insert("brokerTrackingCodes", {
      brokerId: String(leaderId), agencyId: String(partnerId), code: "100701", usageCount: 0,
      status: "active", createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("adminUsers", {
      clerkUserId: "staff", email: "staff@example.test", name: "Staff", role: "owner", createdAt: now,
    });
    return { rxId, siteId, retailGroupId };
  });

  // The live setup for the AllStaff Rx site's group (code ALLSTAFFRX).
  const setup = await t.mutation(internal.admin.launchSites.configureRxSiteGroup, { site: "allstaff" });
  const allstaffGroupId = setup.groupId;

  /** One employee row as AllStaff's flat file would load it. */
  async function employee(over: Record<string, unknown> = {}) {
    return await t.run(async (ctx) => {
      const group = (await ctx.db.get(allstaffGroupId))!;
      const now = Date.now();
      return await ctx.db.insert("memberProfiles", {
        memberId: `MBR-${Math.random().toString(36).slice(2, 8)}`,
        barcode: "x",
        siteId: group.siteId,
        accountId: group.accountId,
        groupId: allstaffGroupId,
        groupMemberId: "AS-1001",
        firstName: "Jordan",
        lastName: "Lee",
        dateOfBirth: "1985-03-07",
        effectiveDate: "2027-01-01",
        memberType: "eligible",
        memberRole: "primary",
        status: "active",
        createdAt: now,
        updatedAt: now,
        ...over,
      } as never);
    });
  }

  return { t, ...ids, allstaffGroupId, employee, staff: t.withIdentity(identity("staff")) };
}

describe("AllStaff activation", () => {
  test("dates of birth are read the way people type them", () => {
    expect(normalizeDob("1985-03-07")).toBe("1985-03-07");
    expect(normalizeDob("3/7/1985")).toBe("1985-03-07");
    expect(normalizeDob("02/30/1985")).toBeNull();
    expect(normalizeDob("yesterday")).toBeNull();
  });

  test("ID + date of birth → login → employer-paid Rx, confirmed and tagged with the URL", async () => {
    const w = await world();
    const memberProfileId = await w.employee();

    const match = await w.t.mutation(api.groupActivation.verify, {
      site: "allstaff", employeeId: " as-1001 ", dateOfBirth: "03/07/1985",
    });
    expect(match).toMatchObject({ ok: true, alreadyActivated: false, firstName: "Jordan" });
    if (!match.ok || match.alreadyActivated) throw new Error("expected a ticket");

    const jordan = w.t.withIdentity(identity("user_jordan", "jordan@example.test"));
    const result = await jordan.mutation(api.groupActivation.activate, {
      site: "allstaff",
      ticket: match.ticket,
      entry: { url: "/AllStaff?utm_source=hr-email", utm: { source: "hr-email" }, at: Date.now() },
    });
    expect(result.alreadyActivated).toBe(false);

    const { profile, bundle, entitlement } = await w.t.run(async (ctx) => {
      const profile = await ctx.db.get(memberProfileId);
      const bundle = await ctx.db.query("subscriptionBundles").withIndex("by_customer", (q) => q.eq("customerId", "user_jordan")).first();
      const entitlement = await ctx.db.query("entitlements").withIndex("by_customer", (q) => q.eq("customerId", "user_jordan")).first();
      return { profile, bundle, entitlement };
    });
    expect(profile).toMatchObject({ customerId: "user_jordan", memberType: "active", email: "jordan@example.test" });
    expect(profile?.eligibilityConfirmedAt).toBeGreaterThan(0);
    expect(profile?.entry).toMatchObject({ url: "/AllStaff?utm_source=hr-email", groupSite: "allstaff", groupId: w.allstaffGroupId });
    expect(bundle?.stripeCustomerId).toBe(`employer_listbill_${w.allstaffGroupId}`);
    expect(bundle?.pricingSnapshot.totalCents).toBe(0);
    expect(entitlement?.productId).toBe(w.rxId);

    // The dashboard knows an employer pays, so it shows no card billing.
    const dashboard = await jordan.query(api.subscriptions.queries.getMyDashboard, {});
    expect(dashboard).toMatchObject({ paidBy: "employer", employerName: "AllStaff" });

    // Activating again with the same login is harmless; checking again says "sign in".
    const again = await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-1001", dateOfBirth: "1985-03-07" });
    expect(again).toMatchObject({ ok: true, alreadyActivated: true });
  });

  test("a wrong date of birth reads the same as an unknown ID, and locks the ID after repeated misses", async () => {
    const w = await world();
    await w.employee();
    const unknown = await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "NOPE", dateOfBirth: "1985-03-07" });
    const wrongDob = await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-1001", dateOfBirth: "1990-01-01" });
    expect(wrongDob).toEqual(unknown);
    for (let i = 1; i < ID_FAILURE_LIMIT; i++) {
      await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-1001", dateOfBirth: "1990-01-01" });
    }
    const locked = await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-1001", dateOfBirth: "1985-03-07" });
    expect(locked).toMatchObject({ ok: false, reason: "locked" });
  });

  test("dependents, ended eligibility and other logins can't take the benefit", async () => {
    const w = await world();
    const primary = await w.employee();
    await w.employee({ groupMemberId: "AS-2002", memberRole: "dependent", primaryMemberId: primary, firstName: "Kid", dateOfBirth: "2015-01-01" });
    expect(
      await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-2002", dateOfBirth: "2015-01-01" }),
    ).toMatchObject({ ok: false, reason: "no_match" });

    await w.employee({ groupMemberId: "AS-3003", terminationDate: "2020-01-01" });
    expect(
      await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-3003", dateOfBirth: "1985-03-07" }),
    ).toMatchObject({ ok: false, reason: "not_eligible" });

    const match = await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-1001", dateOfBirth: "1985-03-07" });
    if (!match.ok || match.alreadyActivated) throw new Error("expected a ticket");
    await w.t.withIdentity(identity("user_a")).mutation(api.groupActivation.activate, { site: "allstaff", ticket: match.ticket });
    const second = await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-1001", dateOfBirth: "1985-03-07" });
    expect(second).toMatchObject({ alreadyActivated: true });
    // A spent ticket can't be replayed by someone else.
    await expect(
      w.t.withIdentity(identity("user_b")).mutation(api.groupActivation.activate, { site: "allstaff", ticket: match.ticket }),
    ).rejects.toThrow(/expired/);
  });

  test("someone who already pays by card can't also activate a payroll benefit on the same login", async () => {
    const w = await world();
    await w.employee();
    await w.t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("subscriptionBundles", {
        customerId: "user_card", cadence: "monthly", paymentMethod: "card", stripeCustomerId: "cus_123",
        status: "active", currentPeriodStart: now, currentPeriodEnd: now + 1, createdAt: now, updatedAt: now,
        pricingSnapshot: { cadence: "monthly", paymentMethod: "card", totalCents: 1995, planCount: 1, capturedAt: now },
      } as never);
    });
    const match = await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: "AS-1001", dateOfBirth: "1985-03-07" });
    if (!match.ok || match.alreadyActivated) throw new Error("expected a ticket");
    await expect(
      w.t.withIdentity(identity("user_card")).mutation(api.groupActivation.activate, { site: "allstaff", ticket: match.ticket }),
    ).rejects.toThrow(/already has an AssureVantage membership/);
  });

  test("/MMARX is a checkout site, not an activation site", async () => {
    const w = await world();
    await expect(
      w.t.mutation(api.groupActivation.verify, { site: "mmarx", employeeId: "AS-1001", dateOfBirth: "1985-03-07" }),
    ).rejects.toThrow(/activation/);
  });
});

describe("return files", () => {
  async function activate(w: Awaited<ReturnType<typeof world>>, hrId: string, user: string) {
    await w.employee({ groupMemberId: hrId, firstName: hrId });
    const match = await w.t.mutation(api.groupActivation.verify, { site: "allstaff", employeeId: hrId, dateOfBirth: "1985-03-07" });
    if (!match.ok || match.alreadyActivated) throw new Error("expected a ticket");
    await w.t.withIdentity(identity(user)).mutation(api.groupActivation.activate, { site: "allstaff", ticket: match.ticket });
  }

  test("a delta carries each confirmed employee once; a full file carries everyone", async () => {
    const w = await world();
    await w.employee({ groupMemberId: "AS-9", firstName: "Never" }); // on the file, never activates
    await activate(w, "AS-1", "u1");
    await activate(w, "AS-2", "u2");

    const first = await w.staff.action(api.admin.groupConfirmations.generate, { groupId: w.allstaffGroupId, kind: "delta" });
    expect(first.rowCount).toBe(2);
    const empty = await w.staff.action(api.admin.groupConfirmations.generate, { groupId: w.allstaffGroupId, kind: "delta" });
    expect(empty.rowCount).toBe(0);

    await activate(w, "AS-3", "u3");
    const second = await w.staff.action(api.admin.groupConfirmations.generate, { groupId: w.allstaffGroupId, kind: "delta" });
    expect(second.rowCount).toBe(1);
    const full = await w.staff.action(api.admin.groupConfirmations.generate, { groupId: w.allstaffGroupId, kind: "full" });
    expect(full.rowCount).toBe(3);

    const csv = await w.t.run(async (ctx) => {
      const file = await ctx.db.get(second.exportId as Id<"groupConfirmationExports">);
      return await (await ctx.storage.get(file!.storageId))!.text();
    });
    const [header, row] = csv.trim().split("\r\n");
    expect(header).toBe(RETURN_COLUMNS.map((c) => `"${c}"`).join(","));
    expect(row).toMatch(/^"AS-3","Lee","AS-3","03\/07\/1985",/);

    const overview = await w.staff.query(api.admin.groupConfirmations.overview, {});
    expect(overview[0]).toMatchObject({ name: "AllStaff", confirmedCount: 3, unreportedCount: 0, rosterCount: 4 });
  });

  test("names that look like spreadsheet formulas are neutralised", () => {
    const csv = returnFileCsv([
      { groupMemberId: "=1+1", lastName: "Lee", firstName: "@cmd", dateOfBirth: "1985-03-07", eligibilityConfirmedAt: 0, email: undefined, memberId: "M1" },
    ]);
    expect(csv).not.toMatch(/"=1\+1"/);
    expect(csv).not.toMatch(/"@cmd"/);
  });

  test("only staff with eligibility access can build one", async () => {
    const w = await world();
    await expect(
      w.t.withIdentity(identity("stranger")).action(api.admin.groupConfirmations.generate, { groupId: w.allstaffGroupId, kind: "full" }),
    ).rejects.toThrow();
  });
});

describe("every way in is measured against its group", () => {
  test("Rx site visits count against the site's group, with the site's code when it has one", async () => {
    const w = await world();
    const ua = "Mozilla/5.0 (Macintosh)";
    await w.t.mutation(api.insights.visits.recordGroupSiteVisit, { site: "allstaff", path: "/AllStaff/activate", userAgent: ua });
    await w.t.mutation(api.insights.visits.recordGroupSiteVisit, { site: "mmarx", path: "/somewhere-else", userAgent: ua });
    await w.t.mutation(api.insights.visits.recordGroupSiteVisit, { site: "not-a-site", userAgent: ua });
    const visits = await w.t.run(async (ctx) => await ctx.db.query("repLinkVisits").collect());
    expect(visits).toHaveLength(2);
    expect(visits[0]).toMatchObject({ groupSite: "allstaff", groupId: w.allstaffGroupId, path: "/AllStaff/activate", source: "group_site" });
    expect(visits[0].code).toBeUndefined();
    // A path outside the site is not believed; the site itself is recorded.
    expect(visits[1]).toMatchObject({ groupSite: "mmarx", code: "100701", path: "/MMARX" });
    const code = await w.t.run(async (ctx) => await ctx.db.query("brokerTrackingCodes").withIndex("by_code", (q) => q.eq("code", "100701")).first());
    expect(code?.usageCount).toBe(1);
  });

  test("a paid /MMARX enrollment records its URL and code but stays filed under retail", async () => {
    const w = await world();
    const session = await w.t.mutation(api.enrollment.sessions.webhookEnsureEnrollmentSession, {
      serviceSecret: process.env.CONVEX_SERVICE_SECRET,
      stripeCheckoutSessionId: "cs_test_1",
      siteId: w.siteId,
      accountId: (await w.t.run(async (ctx) => (await ctx.db.get(w.retailGroupId))!.accountId)),
      groupId: w.retailGroupId,
      brokerValue: "100701",
      entry: { url: "/MMARX", code: "100701", referrer: "mail.google.com", at: Date.now() },
    });
    const row = await w.t.run(async (ctx) => await ctx.db.get(session._id));
    expect(row?.groupId).toBe(w.retailGroupId);
    expect(row?.entry).toMatchObject({ url: "/MMARX", code: "100701", groupSite: "mmarx", referrer: "mail.google.com" });
    expect(row?.entry?.groupId).toBeUndefined();
  });

  test("an /AllStaff card enrollment is tagged with the AllStaff group", async () => {
    const w = await world();
    const accountId = await w.t.run(async (ctx) => (await ctx.db.get(w.allstaffGroupId))!.accountId);
    const session = await w.t.mutation(api.enrollment.sessions.webhookEnsureEnrollmentSession, {
      serviceSecret: process.env.CONVEX_SERVICE_SECRET,
      stripeCheckoutSessionId: "cs_test_allstaff",
      siteId: w.siteId,
      accountId,
      groupId: w.allstaffGroupId,
      entry: { url: "/AllStaff/checkout", at: Date.now() },
    });
    const row = await w.t.run(async (ctx) => await ctx.db.get(session._id));
    expect(row?.entry).toMatchObject({ groupSite: "allstaff", groupId: w.allstaffGroupId });
  });

  test("links are keyed the same way for visits and enrollments", () => {
    expect(entryLinkKey({ url: "/AllStaff/activate" })).toBe("/AllStaff");
    expect(entryLinkKey({ url: "/allenjackson", code: "100001" })).toBe("/allenjackson");
    expect(entryLinkKey({ url: "/?ref=100001", code: "100001" })).toBe("?ref=100001");
    expect(entryLinkKey({ url: "/?utm_source=fb", utm: { source: "fb", campaign: "spring" } })).toBe("utm: fb / spring");
    expect(entryLinkKey({ url: "/assurevantage/plans?x=1" })).toBe("/assurevantage/plans");
  });
});
