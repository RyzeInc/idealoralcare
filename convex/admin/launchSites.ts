import { internalMutation, type MutationCtx } from "../_generated/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { ASSUREVANTAGE_PRESET } from "../lib/sitePresets";
import { PROVIDER_GROUP_CODE } from "../lib/constants";
import { isMembershipProgramSlug } from "../lib/productSlugs";
import { ensureBalanceForLifeProduct } from "../lib/bflCatalog";
import { ensureRxProduct } from "../lib/rxCatalog";
import { rxSiteByKey } from "../lib/rxSites";

async function ensureDtcHierarchy(ctx: MutationCtx, siteId: Id<"sites">) {
  const accounts = await ctx.db.query("accounts").withIndex("by_site", q => q.eq("siteId", siteId)).collect();
  const individual = accounts.find(account => account.accountType === "individual");
  if (individual && individual.status !== "active") throw new Error("Review the inactive direct-enrollment account before launch");
  const now = Date.now();
  const accountId = individual?._id ?? await ctx.db.insert("accounts", {
    siteId, slug: "individual", name: "Individual Members", accountType: "individual", billingModel: "direct",
    contacts: [{ name: "Member Support", email: "support@getidealoh.com", role: "primary" }],
    status: "active", createdAt: now, updatedAt: now, activatedAt: now,
  });
  const groups = await ctx.db.query("groups").withIndex("by_account", q => q.eq("accountId", accountId)).collect();
  const activeGroup = groups.find(group => group.status === "active");
  if (groups.length && !activeGroup) throw new Error("Review the inactive direct-enrollment group before launch");
  const groupId = activeGroup?._id ?? await ctx.db.insert("groups", {
    siteId, accountId, slug: "default", name: "Individual Enrollment",
    description: "Direct-to-consumer oral membership enrollment",
    groupCode: PROVIDER_GROUP_CODE, status: "active", createdAt: now, updatedAt: now,
  });
  return { accountId, groupId };
}

/** Deployment-console setup only. Never moves existing groups, accounts or members. */
export const configureAssureVantage = internalMutation({
  args: { activate: v.optional(v.boolean()), enableMemberBranding: v.optional(v.boolean()), promoteToPrimary: v.optional(v.boolean()), bflStripeProductId: v.optional(v.string()) },
  handler: async (ctx, { activate = false, enableMemberBranding, promoteToPrimary = false, bflStripeProductId }) => {
    const preset = ASSUREVANTAGE_PRESET;
    const existing = await ctx.db.query("sites").withIndex("by_slug", q => q.eq("slug", preset.slug)).unique();
    if (existing) {
      if (activate && ["suspended", "terminated"].includes(existing.status)) throw new Error("This site has been suspended or terminated; review it before reactivation");
      if (existing.domain && !["assurevantage.com", "www.assurevantage.com"].includes(existing.domain)) throw new Error("AssureVantage already has a different domain; review the assignment");
      const bflId = await ensureBalanceForLifeProduct(ctx, bflStripeProductId);
      const hierarchy = await ensureDtcHierarchy(ctx, existing._id);
      const programs = promoteToPrimary ? (await ctx.db.query("catalogProducts").withIndex("by_visible", q => q.eq("isVisible", true)).collect()).filter(product => product.category === "dental" || isMembershipProgramSlug(product.slug) || product.slug.startsWith("oralcare-")) : [];
      await ctx.db.patch(existing._id, {
        domain: "www.assurevantage.com",
        ...(promoteToPrimary ? { type: "primary" as const } : {}),
        allowedPlanIds: [...new Set([...existing.allowedPlanIds, ...programs.map(product => product._id), bflId])],
        ...(enableMemberBranding !== undefined ? { memberBrandingEnabled: enableMemberBranding } : {}),
        ...(activate ? { status: "active" as const, activatedAt: existing.activatedAt ?? Date.now() } : {}),
        updatedAt: Date.now(),
      });
      return { siteId: existing._id, ...hierarchy, created: false, status: activate ? "active" : existing.status };
    }
    // Historical imports can repeat the Ideal slug. Read the oldest active
    // template without changing any of those legacy sites or their hierarchy.
    const primary = await ctx.db.query("sites")
      .withIndex("by_slug", q => q.eq("slug", "ideal-health"))
      .filter(q => q.eq(q.field("status"), "active"))
      .first();
    if (!primary) throw new Error("An active Ideal site is required as the existing oral-program template");
    const visible = await ctx.db.query("catalogProducts").withIndex("by_visible", q => q.eq("isVisible", true)).collect();
    const plans = visible.filter(product => product.category === "dental" || isMembershipProgramSlug(product.slug) || product.slug.startsWith("oralcare-"));
    if (!plans.length) throw new Error("No visible oral plans found; configure the intended offering before launch");
    const bflId = await ensureBalanceForLifeProduct(ctx, bflStripeProductId);
    const now = Date.now();
    const siteId = await ctx.db.insert("sites", {
      ...preset,
      branding: { ...preset.branding, heroSubtext: "AI oral scanning, 24/7 teledentistry and nationwide dental discount network access." },
      domain: "www.assurevantage.com",
      basePath: "/assurevantage",
      allowedPlanIds: [...new Set([...plans.map(product => product._id), bflId])],
      defaultCadence: primary.defaultCadence,
      defaultPaymentMethod: primary.defaultPaymentMethod,
      enrollmentDefaults: {
        ...primary.enrollmentDefaults,
        welcomeMessage: "Welcome to AssureVantage.",
        supportEmail: "support@getidealoh.com",
        supportPhone: "(844) 679-9367",
      },
      shopEnabled: false,
      memberBrandingEnabled: enableMemberBranding ?? false,
      status: activate ? "active" : "onboarding",
      ...(activate ? { activatedAt: now } : {}),
      createdAt: now, updatedAt: now,
    });
    const hierarchy = await ensureDtcHierarchy(ctx, siteId);
    return { siteId, ...hierarchy, created: true, status: activate ? "active" : "onboarding" };
  },
});

/**
 * Deployment-console setup for AssureVantage Rx (assurevantage.com/rx). Adds the
 * product to the catalog if missing and offers it on AssureVantage only — never
 * on the legacy Ideal sites.
 *
 *   npx convex run admin/launchSites:configureRxProgram '{"rxStripeProductId":"prod_..."}'
 */
export const configureRxProgram = internalMutation({
  args: { rxStripeProductId: v.optional(v.string()) },
  handler: async (ctx, { rxStripeProductId }) => {
    const site = await ctx.db.query("sites").withIndex("by_slug", q => q.eq("slug", ASSUREVANTAGE_PRESET.slug)).unique();
    if (!site) throw new Error("Configure AssureVantage before adding AssureVantage Rx");
    const rxId = await ensureRxProduct(ctx, rxStripeProductId);
    if (!site.allowedPlanIds.includes(rxId)) {
      await ctx.db.patch(site._id, { allowedPlanIds: [...site.allowedPlanIds, rxId], updatedAt: Date.now() });
    }
    return { siteId: site._id, productId: rxId };
  },
});

/**
 * Deployment-console setup for a client's AssureVantage Rx site (e.g.
 * assurevantage.com/AllStaff; convex/lib/rxSites.ts). Creates the client's
 * employer account and member group under AssureVantage so its Rx enrollments
 * can be found and exported on their own; until this runs they join
 * AssureVantage's direct-enrollment group. Members pay for themselves
 * ("direct" billing). Idempotent: existing records are returned unchanged, and
 * no other site, group, member or price is touched.
 *
 *   npx convex run admin/launchSites:configureRxSiteGroup '{"site":"allstaff"}'
 */
export const configureRxSiteGroup = internalMutation({
  args: { site: v.string() },
  handler: async (ctx, args) => {
    const rxSite = rxSiteByKey(args.site);
    const config = rxSite?.group;
    if (!rxSite || !config) throw new Error(`"${args.site}" is not an Rx site with its own group`);
    const site = await ctx.db.query("sites").withIndex("by_slug", q => q.eq("slug", ASSUREVANTAGE_PRESET.slug)).unique();
    if (!site) throw new Error("Configure AssureVantage before adding a client Rx site");

    const existing = await ctx.db.query("groups").withIndex("by_group_code", q => q.eq("groupCode", config.code)).collect();
    if (existing.some(group => group.siteId !== site._id)) throw new Error(`Group code ${config.code} is already used outside AssureVantage; review it before setup`);
    if (existing.length) {
      const group = existing[0];
      return { siteId: site._id, accountId: group.accountId, groupId: group._id, groupCode: config.code, status: group.status, created: false };
    }

    const now = Date.now();
    const accounts = await ctx.db.query("accounts").withIndex("by_site", q => q.eq("siteId", site._id)).collect();
    const accountId = accounts.find(account => account.slug === rxSite.key)?._id ?? await ctx.db.insert("accounts", {
      siteId: site._id, slug: rxSite.key, name: config.accountName, accountType: "employer", billingModel: "direct",
      contacts: [{ name: "AssureVantage Member Services", email: "info@assurevantage.com", role: "primary" }],
      status: "active", createdAt: now, updatedAt: now, activatedAt: now,
    });
    const groupId = await ctx.db.insert("groups", {
      siteId: site._id, accountId, slug: rxSite.key, name: config.name,
      description: `AssureVantage Rx members enrolled at assurevantage.com${rxSite.path}`,
      groupCode: config.code, status: "active", createdAt: now, updatedAt: now,
    });
    return { siteId: site._id, accountId, groupId, groupCode: config.code, status: "active" as const, created: true };
  },
});
