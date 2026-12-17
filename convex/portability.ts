/**
 * KEEP YOUR COVERAGE — saved cards for payroll members (lib/portability.ts).
 *
 *   myKeepCoverage   the signed-in member's offer and saved card, if eligible
 *   recordSavedCard  Stripe webhook: a card was saved through Checkout (setup mode)
 *   removeMyCard     the member removes a saved card (before it is ever used)
 *   continuation*    the switch from payroll to the card, run by portabilityNode.ts
 *
 * Eligible: a primary member of a group whose Rx site has
 * `activation.keepCoverageOnCard` (AllStaff), whose employer pays.
 */

import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireAuth } from "./lib/authGuards";
import { requireServiceSecret, serviceSecretArg } from "./lib/serviceAuth";
import { rxSiteMonthlyCents } from "./lib/rxSites";
import { RX_MONTHLY_CENTS, RX_SLUG } from "./lib/productSlugs";
import {
  KEEP_COVERAGE_CONSENT_VERSION,
  currentPortableCoverage,
  keepCoverageConsent,
  keepCoverageSiteForGroup,
} from "./lib/portability";

const formatCents = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Employer-settled bundles are created with an "employer_listbill_<groupId>" customer. */
const isEmployerBundle = (bundle: Doc<"subscriptionBundles">) => bundle.stripeCustomerId.startsWith("employer_");

/** The member's offer, or null when they can't keep coverage on a card. */
async function offerFor(ctx: QueryCtx, clerkUserId: string) {
  const profiles = await ctx.db
    .query("memberProfiles")
    .withIndex("by_customer", (q) => q.eq("customerId", clerkUserId))
    .collect();
  const member = profiles.find((p) => p.memberRole !== "dependent");
  if (!member) return null;
  const group = await ctx.db.get(member.groupId);
  const site = keepCoverageSiteForGroup(group);
  if (!site?.activation) return null;
  const row = await currentPortableCoverage(ctx, member._id);
  const bundles = await ctx.db
    .query("subscriptionBundles")
    .withIndex("by_customer", (q) => q.eq("customerId", clerkUserId))
    .collect();
  const employerPaid = bundles.some((b) => isEmployerBundle(b) && b.status === "active");
  // Only payroll members are offered a card; anyone already continuing keeps seeing their status.
  if (!employerPaid && !row) return null;
  const monthlyCents = rxSiteMonthlyCents(site, RX_MONTHLY_CENTS);
  return { member, site, row, monthlyCents, employer: site.activation.employer };
}

/** For the member account and activation page: the offer, the consent text, and the saved card. */
export const myKeepCoverage = query({
  args: {},
  handler: async (ctx) => {
    const identity = await requireAuth(ctx);
    const offer = await offerFor(ctx, identity.clerkUserId);
    if (!offer) return null;
    const { member, site, row, monthlyCents, employer } = offer;
    return {
      memberProfileId: member._id,
      site: site.key,
      employer,
      monthlyCents,
      consentVersion: KEEP_COVERAGE_CONSENT_VERSION,
      consentText: keepCoverageConsent(employer, formatCents(monthlyCents)),
      card: row
        ? { brand: row.cardBrand ?? null, last4: row.cardLast4 ?? null, expMonth: row.cardExpMonth ?? null, expYear: row.cardExpYear ?? null }
        : null,
      status: row?.status ?? null,
      employerCoverageEndedOn: row?.employerCoverageEndedOn ?? null,
      firstChargeAt: row?.firstChargeAt ?? null,
    };
  },
});

/**
 * Stripe webhook (checkout.session.completed, mode "setup"): record the card
 * the member saved. Price and consent wording are recomputed here from the
 * registry, never taken from the browser. Returns the payment method it
 * replaces, so the webhook can detach it from Stripe.
 */
export const recordSavedCard = mutation({
  args: {
    serviceSecret: serviceSecretArg,
    clerkUserId: v.string(),
    memberProfileId: v.id("memberProfiles"),
    stripeCustomerId: v.string(),
    stripePaymentMethodId: v.string(),
    cardBrand: v.optional(v.string()),
    cardLast4: v.optional(v.string()),
    cardExpMonth: v.optional(v.number()),
    cardExpYear: v.optional(v.number()),
    consentVersion: v.string(),
    consentedAt: v.number(),
  },
  handler: async (ctx, args) => {
    requireServiceSecret(args.serviceSecret);
    const offer = await offerFor(ctx, args.clerkUserId);
    if (!offer || offer.member._id !== args.memberProfileId) {
      throw new ConvexError("This member can't save a card for coverage.");
    }
    const { member, site, row, monthlyCents, employer } = offer;
    const now = Date.now();
    const card = {
      stripeCustomerId: args.stripeCustomerId,
      stripePaymentMethodId: args.stripePaymentMethodId,
      cardBrand: args.cardBrand,
      cardLast4: args.cardLast4,
      cardExpMonth: args.cardExpMonth,
      cardExpYear: args.cardExpYear,
    };

    let replaced: string | null = null;
    if (row && (row.status === "continuing" || row.status === "continued")) {
      // Already continuing on a card: a new card replaces it on the same record.
      replaced = row.stripePaymentMethodId !== args.stripePaymentMethodId ? row.stripePaymentMethodId : null;
      await ctx.db.patch(row._id, { ...card, updatedAt: now });
    } else {
      if (row) {
        replaced = row.stripePaymentMethodId !== args.stripePaymentMethodId ? row.stripePaymentMethodId : null;
        await ctx.db.patch(row._id, { status: "removed", updatedAt: now });
      }
      await ctx.db.insert("portableCoverage", {
        memberProfileId: member._id,
        customerId: args.clerkUserId,
        groupId: member.groupId,
        rxSite: site.key,
        ...card,
        monthlyCents,
        consentVersion: args.consentVersion,
        consentText: keepCoverageConsent(employer, formatCents(monthlyCents)),
        consentedAt: args.consentedAt,
        status: "saved",
        createdAt: now,
        updatedAt: now,
      });
    }
    await ctx.db.insert("memberActivities", {
      memberProfileId: member._id,
      siteId: member.siteId,
      groupId: member.groupId,
      activityType: "payment_method_updated",
      title: "Saved a card to keep coverage",
      description: `${args.cardBrand ?? "Card"} ending ${args.cardLast4 ?? "????"} saved. Not charged while ${employer} pays; continues at ${formatCents(monthlyCents)}/mo if employer coverage ends.`,
      actorType: "member",
      actorId: args.clerkUserId,
      createdAt: now,
    });
    return { replacedPaymentMethodId: replaced };
  },
});

/** The member removes a saved card. Once coverage is continuing on it, billing changes go through Member Services. */
export const removeMyCard = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await requireAuth(ctx);
    const offer = await offerFor(ctx, identity.clerkUserId);
    const row = offer?.row;
    if (!offer || !row) throw new ConvexError("There's no saved card to remove.");
    if (row.status !== "saved") {
      throw new ConvexError("Your membership is already continuing on this card. Call Member Services to make changes.");
    }
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "removed", updatedAt: now });
    await ctx.db.insert("memberActivities", {
      memberProfileId: offer.member._id,
      siteId: offer.member.siteId,
      groupId: offer.member.groupId,
      activityType: "payment_method_updated",
      title: "Removed saved card",
      description: `${row.cardBrand ?? "Card"} ending ${row.cardLast4 ?? "????"} removed; coverage will end with employer coverage.`,
      actorType: "member",
      actorId: identity.clerkUserId,
      createdAt: now,
    });
    return { stripePaymentMethodId: row.stripePaymentMethodId };
  },
});

/** Everything portabilityNode.startContinuation needs, in one read. */
export const continuationContext = internalQuery({
  args: { portableCoverageId: v.id("portableCoverage") },
  handler: async (ctx, { portableCoverageId }) => {
    const row = await ctx.db.get(portableCoverageId);
    if (!row) return null;
    const member = await ctx.db.get(row.memberProfileId);
    const group = member ? await ctx.db.get(member.groupId) : null;
    const site = keepCoverageSiteForGroup(group);
    const product = await ctx.db
      .query("catalogProducts")
      .withIndex("by_slug", (q) => q.eq("slug", RX_SLUG))
      .first();
    return {
      row,
      member: member ? { firstName: member.firstName, email: member.email ?? null } : null,
      rxSite: site?.key ?? row.rxSite ?? null,
      employer: site?.activation?.employer ?? group?.name ?? "your employer",
      stripeProductId: product?.stripeProducts?.monthlyCardId ?? null,
      productId: product?._id ?? null,
    };
  },
});

/**
 * The card is set up in Stripe: move the member from the employer's bundle to
 * a card-billed one, carrying their Rx entitlement across.
 */
export const recordContinuation = internalMutation({
  args: {
    portableCoverageId: v.id("portableCoverage"),
    stripeSubscriptionId: v.string(),
    firstChargeAt: v.number(),
    noticeSent: v.boolean(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.portableCoverageId);
    if (!row || row.status !== "continuing") return { recorded: false };
    const member = await ctx.db.get(row.memberProfileId);
    if (!member?.customerId) return { recorded: false };
    const now = Date.now();

    const bundleId = await ctx.db.insert("subscriptionBundles", {
      customerId: member.customerId,
      cadence: "monthly",
      paymentMethod: "card",
      stripeCustomerId: row.stripeCustomerId,
      stripeSubscriptionId: args.stripeSubscriptionId,
      status: "active",
      currentPeriodStart: now,
      currentPeriodEnd: args.firstChargeAt,
      pricingSnapshot: { cadence: "monthly", paymentMethod: "card", totalCents: row.monthlyCents, planCount: 1, capturedAt: now },
      createdAt: now,
      updatedAt: now,
      activatedAt: now,
    });

    const bundles = await ctx.db
      .query("subscriptionBundles")
      .withIndex("by_customer", (q) => q.eq("customerId", member.customerId!))
      .collect();
    for (const old of bundles) {
      if (old._id === bundleId || !isEmployerBundle(old) || old.status === "cancelled") continue;
      await ctx.db.patch(old._id, { status: "cancelled", cancelledAt: now, updatedAt: now });
      const entitlements = await ctx.db
        .query("entitlements")
        .withIndex("by_bundle", (q) => q.eq("bundleId", old._id))
        .collect();
      for (const e of entitlements) {
        if (e.status === "active") {
          await ctx.db.patch(e._id, { bundleId, endCondition: "renew", notes: `Continued on the member's card (${args.stripeSubscriptionId}) after employer coverage ended` });
        }
      }
    }

    await ctx.db.patch(member._id, { listBillStatus: "converted", memberType: "active", status: "active", updatedAt: now });
    await ctx.db.patch(row._id, {
      status: "continued",
      stripeSubscriptionId: args.stripeSubscriptionId,
      bundleId,
      firstChargeAt: args.firstChargeAt,
      noticeSentAt: args.noticeSent ? now : undefined,
      updatedAt: now,
    });
    await ctx.db.insert("memberActivities", {
      memberProfileId: member._id,
      siteId: member.siteId,
      groupId: member.groupId,
      activityType: "plan_reactivated",
      title: "Coverage continues on saved card",
      description: `Billed ${formatCents(row.monthlyCents)}/mo to ${row.cardBrand ?? "card"} ending ${row.cardLast4 ?? "????"}; first charge ${new Date(args.firstChargeAt).toISOString().slice(0, 10)}.${args.noticeSent ? " Notice emailed." : " Notice email could not be sent."}`,
      actorType: "system",
      createdAt: now,
    });
    return { recorded: true, bundleId };
  },
});

/**
 * Continuing on the card failed (e.g. no saved Stripe Price, card removed in
 * Stripe). Coverage then ends as it would have: the employer's end date goes
 * back on the member, and the daily term-date check ends their coverage.
 */
export const failContinuation = internalMutation({
  args: { portableCoverageId: v.id("portableCoverage"), reason: v.string() },
  handler: async (ctx, { portableCoverageId, reason }) => {
    const row = await ctx.db.get(portableCoverageId);
    if (!row || row.status !== "continuing") return;
    const member = await ctx.db.get(row.memberProfileId);
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "failed", failureReason: reason.slice(0, 500), updatedAt: now });
    if (!member) return;
    if (row.employerCoverageEndedOn) {
      await ctx.db.patch(member._id, { terminationDate: row.employerCoverageEndedOn, updatedAt: now });
    }
    await ctx.db.insert("memberActivities", {
      memberProfileId: member._id,
      siteId: member.siteId,
      groupId: member.groupId,
      activityType: "status_changed",
      title: "Could not continue coverage on saved card",
      description: `${reason.slice(0, 300)}. Coverage ends with employer coverage; contact the member.`,
      actorType: "system",
      createdAt: now,
    });
  },
});

/** Counts for the admin Eligibility Confirmations page. */
export async function keepCoverageCounts(ctx: QueryCtx, groupId: Id<"groups">) {
  const count = async (status: Doc<"portableCoverage">["status"]) =>
    (
      await ctx.db
        .query("portableCoverage")
        .withIndex("by_group_status", (q) => q.eq("groupId", groupId).eq("status", status))
        .collect()
    ).length;
  return {
    saved: await count("saved"),
    continuing: (await count("continuing")) + (await count("continued")),
    failed: await count("failed"),
  };
}
