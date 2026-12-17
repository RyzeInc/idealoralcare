/**
 * GROUP-SITE ACTIVATION — staff activate an employer benefit online.
 *
 * The employer (e.g. AllStaff, assurevantage.com/AllStaff; the `activation`
 * entry in lib/rxSites.ts) sends a flat file of
 * every employee; each row carries the ID their HR assigned. That file becomes
 * `memberProfiles` in the employer's group (memberType "eligible",
 * groupMemberId = the HR ID) through the normal eligibility pipeline. Then:
 *
 *   1. `verify` — the employee enters their HR ID and date of birth. A match
 *      returns a short-lived ticket. Failures are throttled per ID and per
 *      group, and every failure reads the same, so the form cannot be used to
 *      learn which IDs exist.
 *   2. The employee creates their AssureVantage login (or signs in) inline on
 *      assurevantage.com.
 *   3. `activate` — redeems the ticket for that login: links the eligibility
 *      record, grants the employer-paid Rx membership, and stamps
 *      `eligibilityConfirmedAt`, which the return file
 *      (admin/groupConfirmations.ts) reports back to the employer.
 *
 * The employer pays through payroll deduction (owner, December 15, 2026), so
 * the member pays nothing online; the bundle is marked employer-settled like
 * eligibility-file provisioning (admin/eligibilityProvisioning.ts). The site's
 * card checkout stays open beside it for anyone not on payroll.
 */

import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireAuth } from "./lib/authGuards";
import { rxSiteByKey, type RxSiteConfig } from "./lib/rxSites";
import { groupByCode, resolveEntryRecord } from "./lib/entryRecords";
import { entryTouchValidator } from "./lib/entryValidator";
import { secretToken, sha256 } from "./lib/eligibilityIntake";
import { isRxSlug, RX_SLUG } from "./lib/productSlugs";
import { restampMemberAttribution } from "./lib/repAttribution";

export const TICKET_TTL_MS = 30 * 60 * 1000;
/** Wrong ID/date-of-birth pairs allowed per employee ID before it locks. */
export const ID_FAILURE_LIMIT = 5;
export const ID_LOCK_MS = 15 * 60 * 1000;
/** Failures across a whole group in an hour before the form pauses for everyone. */
export const GROUP_HOURLY_FAILURE_LIMIT = 300;
const HOUR_MS = 60 * 60 * 1000;

/** HR IDs are matched without surrounding spaces and without regard to letter case. */
export function normalizeEmployeeId(raw: string): string {
  return raw.trim().replace(/\s+/g, "");
}

/** "1985-03-07", "3/7/1985" or "03/07/1985" → "1985-03-07"; anything else → null. */
export function normalizeDob(raw: string): string | null {
  const value = raw.trim();
  let y: number, m: number, d: number;
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const us = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (us) [y, m, d] = [Number(us[3]), Number(us[1]), Number(us[2])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** An Rx site whose client's staff activate through payroll (convex/lib/rxSites.ts). */
type ActivationSite = RxSiteConfig & { group: NonNullable<RxSiteConfig["group"]>; name: string };

function asActivationSite(site: RxSiteConfig | null): ActivationSite | null {
  return site?.activation && site.group ? { ...site, group: site.group, name: site.activation.employer } : null;
}

function activationSite(key: string): ActivationSite {
  const site = asActivationSite(rxSiteByKey(key));
  if (!site) throw new ConvexError("This page doesn't offer activation.");
  return site;
}

/** Eligibility rows for an HR ID in a group: exact, then upper-case, then lower-case spelling. */
async function profilesForEmployeeId(ctx: MutationCtx, groupId: Id<"groups">, employeeId: string) {
  const spellings = [...new Set([employeeId, employeeId.toUpperCase(), employeeId.toLowerCase()])];
  const rows: Doc<"memberProfiles">[] = [];
  for (const spelling of spellings) {
    rows.push(
      ...(await ctx.db
        .query("memberProfiles")
        .withIndex("by_group_member_id", (q) => q.eq("groupId", groupId).eq("groupMemberId", spelling))
        .collect()),
    );
  }
  // The employee themself, never a dependent row that shares their HR ID.
  return rows.filter((p) => p.memberRole !== "dependent");
}

function isTerminated(profile: Doc<"memberProfiles">, today: string): boolean {
  return (
    profile.status === "terminated" ||
    profile.memberType === "terminated" ||
    (!!profile.terminationDate && profile.terminationDate < today)
  );
}

async function throttleRow(ctx: MutationCtx, key: string) {
  return await ctx.db
    .query("groupActivationThrottle")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
}

async function recordFailure(ctx: MutationCtx, key: string, now: number, limit: number, lockMs: number) {
  const row = await throttleRow(ctx, key);
  if (!row || now - row.windowStart > HOUR_MS) {
    if (row) await ctx.db.delete(row._id);
    await ctx.db.insert("groupActivationThrottle", { key, failures: 1, windowStart: now });
    return;
  }
  const failures = row.failures + 1;
  await ctx.db.patch(row._id, { failures, ...(failures >= limit ? { lockedUntil: now + lockMs } : {}) });
}

/** What the activation page needs before the form: whether the site's group is set up. */
export const siteStatus = query({
  args: { site: v.string() },
  handler: async (ctx, { site: key }) => {
    const site = asActivationSite(rxSiteByKey(key));
    if (!site) return null;
    const group = await groupByCode(ctx, site.group.code);
    return { name: site.name, open: group?.status === "active" };
  },
});

const NO_MATCH = {
  ok: false as const,
  reason: "no_match" as const,
  message: "We couldn't match that employee ID and date of birth. Check both against what your HR department gave you and try again.",
};

/**
 * Step 1: match an HR-assigned employee ID and date of birth to the
 * employer's eligibility file. Public — the visitor has no account yet.
 */
export const verify = mutation({
  args: { site: v.string(), employeeId: v.string(), dateOfBirth: v.string() },
  handler: async (ctx, args) => {
    const site = activationSite(args.site);
    const group = await groupByCode(ctx, site.group.code);
    if (!group || group.status !== "active") {
      return { ok: false as const, reason: "closed" as const, message: `${site.name} activation isn't open yet. Please check back soon.` };
    }
    const employeeId = normalizeEmployeeId(args.employeeId);
    const dob = normalizeDob(args.dateOfBirth);
    if (!employeeId || employeeId.length > 64 || !dob) return NO_MATCH;

    const now = Date.now();
    const groupKey = `group:${group._id}`;
    const idKey = `id:${group._id}:${await sha256(employeeId.toUpperCase())}`;
    const [groupRow, idRow] = [await throttleRow(ctx, groupKey), await throttleRow(ctx, idKey)];
    if (idRow?.lockedUntil && idRow.lockedUntil > now) {
      return {
        ok: false as const,
        reason: "locked" as const,
        message: "Too many attempts for this employee ID. Wait 15 minutes and try again, or call Member Services.",
      };
    }
    if (groupRow && now - groupRow.windowStart <= HOUR_MS && groupRow.failures >= GROUP_HOURLY_FAILURE_LIMIT) {
      return {
        ok: false as const,
        reason: "busy" as const,
        message: "Activation is paused for a few minutes. Please try again shortly, or call Member Services.",
      };
    }

    const today = new Date(now).toISOString().slice(0, 10);
    const match = (await profilesForEmployeeId(ctx, group._id, employeeId)).find((p) => p.dateOfBirth === dob);
    if (!match) {
      await recordFailure(ctx, idKey, now, ID_FAILURE_LIMIT, ID_LOCK_MS);
      await recordFailure(ctx, groupKey, now, Number.POSITIVE_INFINITY, 0);
      return NO_MATCH;
    }
    if (idRow) await ctx.db.delete(idRow._id);

    if (isTerminated(match, today)) {
      return {
        ok: false as const,
        reason: "not_eligible" as const,
        message: `Your ${site.name} eligibility has ended, so this benefit can't be activated. Questions go to your HR department.`,
      };
    }
    if (match.customerId) {
      return { ok: true as const, alreadyActivated: true as const, firstName: match.firstName };
    }

    const ticket = secretToken("act_");
    await ctx.db.insert("groupActivationTickets", {
      tokenHash: await sha256(ticket),
      memberProfileId: match._id,
      groupId: group._id,
      expiresAt: now + TICKET_TTL_MS,
      createdAt: now,
    });
    return { ok: true as const, alreadyActivated: false as const, ticket, firstName: match.firstName };
  },
});

/** The employer-settled Rx product for a group: its allowed Rx plan, else the catalog's Rx membership. */
async function rxProductFor(ctx: MutationCtx, group: Doc<"groups">) {
  for (const id of group.allowedPlanIds ?? []) {
    const product = await ctx.db.get(id);
    if (product && isRxSlug(product.slug)) return product;
  }
  return await ctx.db
    .query("catalogProducts")
    .withIndex("by_slug", (q) => q.eq("slug", RX_SLUG))
    .first();
}

/**
 * Step 3: redeem a ticket for the signed-in login. Idempotent for the same
 * login: activating twice returns the same membership.
 */
export const activate = mutation({
  args: {
    site: v.string(),
    ticket: v.string(),
    /** The entry cookie (convex/lib/entryTracking.ts): which URL they came in through. */
    entry: v.optional(entryTouchValidator),
  },
  handler: async (ctx, args) => {
    const identity = await requireAuth(ctx);
    const site = activationSite(args.site);
    const now = Date.now();
    return await activateWithTicket(ctx, {
      clerkUserId: identity.clerkUserId,
      email: identity.email,
      site,
      ticketHash: await sha256(args.ticket),
      entry: args.entry,
      now,
    });
  },
});

/** Shared by `activate` and tests: everything after the login is known. */
export async function activateWithTicket(
  ctx: MutationCtx,
  input: {
    clerkUserId: string;
    email?: string;
    site: ActivationSite;
    ticketHash: string;
    entry?: unknown;
    now: number;
  },
) {
  const { clerkUserId, site, now } = input;
  const ticket = await ctx.db
    .query("groupActivationTickets")
    .withIndex("by_hash", (q) => q.eq("tokenHash", input.ticketHash))
    .first();
  if (!ticket || ticket.expiresAt < now) {
    throw new ConvexError("Your employee ID check has expired. Enter your employee ID and date of birth again.");
  }
  const group = await ctx.db.get(ticket.groupId);
  if (!group || group.groupCode !== site.group.code || group.status !== "active") {
    throw new ConvexError(`${site.name} activation isn't open right now.`);
  }
  const profile = await ctx.db.get(ticket.memberProfileId);
  if (!profile || profile.groupId !== group._id) throw new ConvexError("We couldn't find your eligibility record. Call Member Services.");

  // Already activated: by this login it's done; by another, it's not theirs to take.
  if (profile.customerId) {
    if (profile.customerId !== clerkUserId) {
      throw new ConvexError(
        "This benefit was already activated with a different login. Sign in with that email, or call Member Services.",
      );
    }
    await ctx.db.delete(ticket._id);
    return { memberId: profile.memberId, alreadyActivated: true };
  }

  // One person, one login: a login that already holds another membership
  // would show the wrong card on the dashboard.
  const otherProfile = await ctx.db
    .query("memberProfiles")
    .withIndex("by_customer", (q) => q.eq("customerId", clerkUserId))
    .first();
  if (otherProfile) {
    throw new ConvexError(
      "This login already belongs to another AssureVantage membership. Sign out and create a login with a different email, or call Member Services.",
    );
  }
  const existingBundle = await ctx.db
    .query("subscriptionBundles")
    .withIndex("by_customer", (q) => q.eq("customerId", clerkUserId))
    .filter((q) => q.neq(q.field("status"), "cancelled"))
    .first();
  if (existingBundle) {
    throw new ConvexError(
      "This login already has an AssureVantage membership. Sign out and create a login with a different email, or call Member Services.",
    );
  }

  const product = await rxProductFor(ctx, group);
  if (!product) throw new ConvexError("AssureVantage Rx isn't set up yet. Call Member Services.");

  const effective = profile.effectiveDate ? Date.parse(`${profile.effectiveDate}T00:00:00Z`) : NaN;
  const periodStart = Number.isFinite(effective) ? effective : now;
  const periodEnd = periodStart + 365 * 24 * 60 * 60 * 1000;
  const entry = await resolveEntryRecord(ctx, input.entry);

  await ctx.db.patch(profile._id, {
    customerId: clerkUserId,
    memberType: "active",
    status: "active",
    enrolledAt: profile.enrolledAt ?? now,
    eligibilityConfirmedAt: now,
    email: profile.email ?? input.email,
    ...(entry && !profile.entry ? { entry } : {}),
    updatedAt: now,
    lastActivityAt: now,
  });

  // Employer-settled: no Stripe customer, the member pays $0 online.
  const bundleId = await ctx.db.insert("subscriptionBundles", {
    customerId: clerkUserId,
    cadence: "monthly",
    paymentMethod: "ach",
    stripeCustomerId: `employer_listbill_${group._id}`,
    status: "active",
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    pricingSnapshot: { cadence: "monthly", paymentMethod: "ach", totalCents: 0, planCount: 1, capturedAt: now },
    createdAt: now,
    updatedAt: now,
    activatedAt: now,
  });
  await ctx.db.insert("entitlements", {
    customerId: clerkUserId,
    bundleId,
    productId: product._id,
    periodStart,
    periodEnd,
    status: "active",
    endCondition: "renew",
    createdAt: now,
    activatedAt: now,
    expiresAt: periodEnd,
    createdVia: "admin_action",
    notes: `Employer-paid (payroll deduction) — activated by the employee at assurevantage.com${site.path}`,
  });

  await ctx.db.insert("memberActivities", {
    memberProfileId: profile._id,
    siteId: profile.siteId,
    groupId: profile.groupId,
    activityType: "eligibility_verified",
    title: `Confirmed eligibility at ${site.path}`,
    description: `Matched employee ID and date of birth from the ${site.name} eligibility file; ${product.name} activated, paid through payroll deduction.`,
    actorType: "member",
    actorId: clerkUserId,
    createdAt: now,
  });

  // Dependents on the employer's file share the employee's login and card.
  const dependents = await ctx.db
    .query("memberProfiles")
    .withIndex("by_primary_member", (q) => q.eq("primaryMemberId", profile._id))
    .collect();
  for (const dep of dependents) {
    if (!dep.customerId) {
      await ctx.db.patch(dep._id, { customerId: clerkUserId, memberType: "active", updatedAt: now });
    }
  }

  await restampMemberAttribution(ctx, profile._id);
  await ctx.db.delete(ticket._id);
  return { memberId: profile.memberId, alreadyActivated: false };
}

/** Hourly: drop expired tickets and stale throttle rows. */
export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const tickets = await ctx.db
      .query("groupActivationTickets")
      .withIndex("by_expiry", (q) => q.lt("expiresAt", now))
      .take(500);
    for (const t of tickets) await ctx.db.delete(t._id);
    const throttles = await ctx.db.query("groupActivationThrottle").take(1000);
    for (const row of throttles) {
      if (now - row.windowStart > HOUR_MS && !(row.lockedUntil && row.lockedUntil > now)) await ctx.db.delete(row._id);
    }
    return { tickets: tickets.length };
  },
});
