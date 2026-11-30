/**
 * MOVING ACCESS TO AN ASSUREVANTAGE LOGIN
 *
 * Since the Clerk split, the admin console, partner portal and /access sign
 * in through the AssureVantage Clerk app (clerk.assurevantage.com). Access
 * granted before then still points at the person's login in the original
 * app, which cannot sign in there, so they arrive with no access at all.
 *
 * Two ways move it, each making the same move as the command-line tool
 * admin/staffRelink:relinkStaffByEmail:
 *   - claimMyAccess: the person signs in to assurevantage.com; the /admin and
 *     /partner layouts and the access pages call it when they have no access.
 *   - moveToAssureLogin: an admin, from the person's drawer in Access & Roles.
 *
 * The rules, so this can never take over anyone's working access:
 *   - the new login must have VERIFIED the email on the access record;
 *   - the old login must not exist in the AssureVantage app — it cannot sign
 *     in to the staff consoles, so nothing that works is moved;
 *   - the new login must not hold access records already (no merging).
 */

import { action, internalMutation, internalQuery } from "../_generated/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { requireAuthAction } from "../lib/authGuards";
import { assureClerkSecret, isAssureTokenIdentifier } from "../lib/clerkInstance";
import { verifiedClerkUserIdsForEmail } from "../lib/clerkUsers";
import { getAssureBaseUrl } from "../lib/env";
import { assertCanChange, requireAccessManager } from "../lib/access/manage";
import { recordAdminAction } from "../admin/adminAudit";
import { relinkClerkIdInDb } from "../admin/staffRelink";

type ClerkUser = { id: string; email_addresses?: Array<{ email_address: string; verification?: { status?: string } }> };

/** A user in the AssureVantage Clerk app, or null when that app has no such user. */
async function assureUser(secret: string, clerkUserId: string): Promise<ClerkUser | null> {
  const response = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new ConvexError(`Clerk lookup failed (${response.status})`);
  return (await response.json()) as ClerkUser;
}

function verifiedEmails(user: ClerkUser): string[] {
  return (user.email_addresses ?? [])
    .filter((e) => e.verification?.status === "verified")
    .map((e) => e.email_address.trim().toLowerCase());
}

export const _moveForSelf = internalMutation({
  args: { oldClerkUserId: v.string(), newClerkUserId: v.string(), email: v.string() },
  handler: async (ctx, args) => {
    const moved = await relinkClerkIdInDb(ctx, args.oldClerkUserId, args.newClerkUserId);
    await recordAdminAction(ctx, { clerkUserId: args.newClerkUserId }, {
      action: "access.login.move",
      summary: `${args.email} signed in to assurevantage.com; their access moved from their old login to this one`,
      metadata: { from: args.oldClerkUserId, to: args.newClerkUserId, moved },
    });
    return moved;
  },
});

/**
 * Move the signed-in person's own access, if it is stuck on their old login.
 * Returns whether anything moved. Safe to call on every visit without access.
 */
export const claimMyAccess = action({
  args: {},
  handler: async (ctx): Promise<{ moved: boolean }> => {
    const identity = await requireAuthAction(ctx);
    if (!isAssureTokenIdentifier(identity.tokenIdentifier)) return { moved: false };
    const secret = assureClerkSecret();
    if (!secret) return { moved: false };
    const access = await ctx.runQuery(internal.access.checks.accessById, { clerkUserId: identity.clerkUserId });
    if (access.isStaff) return { moved: false };
    const me = await assureUser(secret, identity.clerkUserId);
    if (!me || me.id !== identity.clerkUserId) return { moved: false };
    for (const email of verifiedEmails(me)) {
      const old: string | null = await ctx.runQuery(internal.admin.staffRelink.findStaffClerkId, { email });
      if (!old || old === identity.clerkUserId) continue;
      // Still a working AssureVantage login: never take it over.
      if (await assureUser(secret, old)) continue;
      try {
        await ctx.runMutation(internal.access.relink._moveForSelf, { oldClerkUserId: old, newClerkUserId: identity.clerkUserId, email });
        return { moved: true };
      } catch {
        // This login already holds access records; an admin has to sort it out.
        return { moved: false };
      }
    }
    return { moved: false };
  },
});

export const _profileLogin = internalQuery({
  args: { profileId: v.id("accessProfiles") },
  handler: async (ctx, args) => {
    await requireAccessManager(ctx);
    const profile = await ctx.db.get(args.profileId);
    if (!profile) throw new ConvexError("Person not found");
    if (!profile.clerkUserId || profile.status === "invited") {
      throw new ConvexError("This person hasn't accepted their invitation yet. Use “Link their existing account” instead.");
    }
    return { email: profile.email, clerkUserId: profile.clerkUserId };
  },
});

export const _moveForAdmin = internalMutation({
  args: { profileId: v.id("accessProfiles"), oldClerkUserId: v.string(), newClerkUserId: v.string() },
  handler: async (ctx, args) => {
    const { identity, access } = await requireAccessManager(ctx);
    const profile = await ctx.db.get(args.profileId);
    if (!profile || profile.clerkUserId !== args.oldClerkUserId) throw new ConvexError("This person's login changed meanwhile. Try again.");
    await assertCanChange(ctx, access, profile);
    let moved: Record<string, number>;
    try {
      moved = await relinkClerkIdInDb(ctx, args.oldClerkUserId, args.newClerkUserId);
    } catch {
      throw new ConvexError(
        `The AssureVantage login for ${profile.email} already has access of its own, so nothing was moved. Find that person in Access & Roles and remove their separate access first.`,
      );
    }
    await recordAdminAction(ctx, identity, {
      action: "access.login.move",
      targetType: "accessProfiles",
      targetId: String(profile._id),
      summary: `Moved ${profile.email}'s access to their AssureVantage login`,
      metadata: { from: args.oldClerkUserId, to: args.newClerkUserId, moved },
    });
    return moved;
  },
});

/**
 * Move a person's access from their old login to the AssureVantage login
 * that has verified their email. For people who can't get in since the split.
 */
export const moveToAssureLogin = action({
  args: { profileId: v.id("accessProfiles") },
  handler: async (ctx, args): Promise<{ moved: boolean }> => {
    const { email, clerkUserId } = await ctx.runQuery(internal.access.relink._profileLogin, { profileId: args.profileId });
    const secret = assureClerkSecret();
    if (!secret) throw new ConvexError("Account lookup isn't set up on this deployment.");
    const ids = await verifiedClerkUserIdsForEmail(secret, email);
    if (!ids.length) {
      throw new ConvexError(
        `No AssureVantage login has verified ${email} yet. Ask them to create one at ${getAssureBaseUrl()}/assurevantage/sign-up with that email and enter the code Clerk sends, then try again.`,
      );
    }
    if (ids.length > 1) throw new ConvexError(`More than one AssureVantage login has verified ${email}. Contact support to merge them.`);
    if (ids[0] === clerkUserId) {
      throw new ConvexError("They're already on their AssureVantage login. If they still can't get in, have them sign out and sign back in at assurevantage.com.");
    }
    if (await assureUser(secret, clerkUserId)) {
      throw new ConvexError("Their current login still signs in to assurevantage.com, so it was left alone.");
    }
    await ctx.runMutation(internal.access.relink._moveForAdmin, { profileId: args.profileId, oldClerkUserId: clerkUserId, newClerkUserId: ids[0] });
    return { moved: true };
  },
});
