/**
 * INVITATIONS — create accounts for people and let them claim their access.
 *
 * An admin invites someone by email with one or more roles. They get a
 * single-use link (only its SHA-256 is stored) that expires in 14 days.
 * Opening it, they sign in or create a Clerk account; claiming then checks
 * that the Clerk account owns the invited email address — verified through
 * Clerk's API, not taken from the session token alone — before linking the
 * account and turning the roles on.
 *
 * The link is not the only way in. Every path below links an invited person
 * to a Clerk account only when that account has VERIFIED the invited email:
 *   - the emailed link (claimInvitation);
 *   - signing in with the invited email and accepting while the invitation
 *     is still open, for a link that was replaced or lost (claimMyInvitation);
 *   - an admin linking an account the person already created
 *     (linkExistingAccount), which invitePerson also does on its own.
 */

import { action, internalMutation, internalQuery, mutation, query } from "../_generated/server";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import { requireAuthAction, type AuthIdentity } from "../lib/authGuards";
import { assureClerkSecret, clerkSecretForTokenIdentifier } from "../lib/clerkInstance";
import { verifiedClerkUserIdsForEmail } from "../lib/clerkUsers";
import { getAssureBaseUrl } from "../lib/env";
import { sendViaResend } from "../lib/resend";
import { EMAIL_TEMPLATES } from "../lib/emailTemplates";
import { PARTNER_ROLES, ROLE_INFO } from "../lib/access/catalog";
import {
  ensureBuiltInPacks,
  findProfileByEmail,
  importLegacyForProfile,
  normalizeAccessEmail,
  provisionProfile,
  provisionRole,
  upsertProfile,
} from "../lib/access/provision";
import {
  assertCanChange,
  assertCanGrantPacks,
  auditAccess,
  describeRole,
  requireAccessManager,
  sha256Hex,
  validateRoleSpec,
} from "../lib/access/manage";
import { roleSpecValidator } from "./people";

export const INVITE_DAYS = 14;

function newToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Staff, partners and organizations all accept on assurevantage.com: /access
 * is a staff path, and an AssureVantage visitor is never sent to getidealoh.com.
 */
function claimUrlFor(token: string) {
  return `${getAssureBaseUrl()}/access/claim?token=${token}`;
}

async function sendInviteEmail(to: string, name: string, roles: string[], token: string) {
  const claimUrl = claimUrlFor(token);
  const { subject, html } = EMAIL_TEMPLATES["access-invite"].render({
    recipientName: name,
    roles,
    claimUrl,
    expiresInDays: INVITE_DAYS,
  });
  const result = await sendViaResend({ to, subject, html, category: "access-invite" });
  return { sent: result.success, error: result.error, claimUrl };
}

async function roleSummaries(ctx: MutationCtx, profileId: Id<"accessProfiles">) {
  const roles = await ctx.db
    .query("accessRoles")
    .withIndex("by_profile", (q) => q.eq("profileId", profileId))
    .collect();
  return await Promise.all(roles.filter((r) => r.status === "active").map((r) => describeRole(ctx, r)));
}

/**
 * Create (or extend) a person and their roles. Someone who has already
 * signed in gets the roles straight away; anyone else gets an invitation.
 */
export const _createInvitation = internalMutation({
  args: {
    email: v.string(),
    name: v.string(),
    phone: v.optional(v.string()),
    roles: v.array(roleSpecValidator),
    tokenHash: v.string(),
  },
  handler: async (ctx, args) => {
    const { identity, access } = await requireAccessManager(ctx);
    if (!args.roles.length) throw new ConvexError("Give this person at least one role.");
    await ensureBuiltInPacks(ctx);
    const email = normalizeAccessEmail(args.email);
    const existing = await ctx.db
      .query("accessProfiles")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (existing) await assertCanChange(ctx, access, existing);
    if (existing?.status === "suspended") throw new ConvexError("This person is suspended. Reactivate them before adding roles.");

    const profileId = existing?._id ?? (await upsertProfile(ctx, { email, name: args.name, phone: args.phone, status: "invited", actor: identity.clerkUserId }));
    const profile = (await ctx.db.get(profileId))!;
    const roles = [...(await ctx.db.query("accessRoles").withIndex("by_profile", (q) => q.eq("profileId", profileId)).collect())];
    const now = Date.now();
    const created: Id<"accessRoles">[] = [];
    for (const spec of args.roles) {
      const packs = await validateRoleSpec(ctx, spec, profile, roles);
      assertCanGrantPacks(access, packs);
      const roleId = await ctx.db.insert("accessRoles", {
        profileId,
        role: spec.role,
        partnerId: spec.partnerId,
        leaderId: spec.leaderId,
        groupId: spec.groupId,
        label: spec.label?.trim() || undefined,
        title: spec.title?.trim() || undefined,
        packIds: packs.map((p) => p._id),
        status: "active",
        createdBy: identity.clerkUserId,
        createdAt: now,
        updatedAt: now,
      });
      roles.push((await ctx.db.get(roleId))!);
      created.push(roleId);
    }

    const warnings: string[] = [];
    const needsInvite = profile.status === "invited";
    if (!needsInvite) {
      for (const roleId of created) {
        const warning = await provisionRole(ctx, roleId, identity.clerkUserId);
        if (warning) warnings.push(warning);
      }
    } else {
      await ctx.db.patch(profileId, {
        inviteTokenHash: args.tokenHash,
        inviteExpiry: now + INVITE_DAYS * 24 * 60 * 60 * 1000,
        invitedAt: now,
        invitedBy: identity.clerkUserId,
        updatedAt: now,
      });
    }
    const summaries = await Promise.all(created.map(async (id) => describeRole(ctx, (await ctx.db.get(id))!)));
    await auditAccess(ctx, identity, needsInvite ? "invite.create" : "role.add", `${needsInvite ? "Invited" : "Added roles for"} ${email}: ${summaries.join("; ")}`, { type: "accessProfiles", id: String(profileId) });
    return { profileId, needsInvite, name: profile.name, email, roles: await roleSummaries(ctx, profileId), warnings };
  },
});

export const invitePerson = action({
  args: {
    email: v.string(),
    name: v.string(),
    phone: v.optional(v.string()),
    roles: v.array(roleSpecValidator),
    sendEmail: v.boolean(),
  },
  handler: async (ctx, args): Promise<{
    profileId: Id<"accessProfiles">;
    invited: boolean;
    /** True when an account they had already created was linked instead of inviting them. */
    linked: boolean;
    emailSent: boolean;
    emailError?: string;
    claimUrl?: string;
    warnings: string[];
  }> => {
    const token = newToken();
    const result = await ctx.runMutation(internal.access.invites._createInvitation, {
      email: args.email,
      name: args.name,
      phone: args.phone,
      roles: args.roles,
      tokenHash: await sha256Hex(token),
    });
    if (!result.needsInvite) {
      return { profileId: result.profileId, invited: false, linked: false, emailSent: false, warnings: result.warnings };
    }
    // They may already have an account with this email (they signed up first,
    // or an earlier link went astray). Link it now rather than send a link.
    const link = await tryLinkExistingAccount(ctx, result.profileId, result.email);
    if (link.linked) {
      return { profileId: result.profileId, invited: false, linked: true, emailSent: false, warnings: [...result.warnings, ...link.warnings] };
    }
    const warnings = [...result.warnings, ...link.warnings];
    if (!args.sendEmail) {
      return { profileId: result.profileId, invited: true, linked: false, emailSent: false, claimUrl: claimUrlFor(token), warnings };
    }
    const email = await sendInviteEmail(result.email, result.name, result.roles, token);
    return {
      profileId: result.profileId,
      invited: true,
      linked: false,
      emailSent: email.sent,
      emailError: email.error,
      // Only shown when the email did not go out, so the admin can pass it on.
      claimUrl: email.sent ? undefined : email.claimUrl,
      warnings,
    };
  },
});

export const _refreshInvitation = internalMutation({
  args: { profileId: v.id("accessProfiles"), tokenHash: v.string() },
  handler: async (ctx, args) => {
    const { identity, access } = await requireAccessManager(ctx);
    const profile = await ctx.db.get(args.profileId);
    if (!profile) throw new ConvexError("Person not found");
    if (profile.status !== "invited") throw new ConvexError("This person has already accepted their invitation.");
    await assertCanChange(ctx, access, profile);
    const now = Date.now();
    await ctx.db.patch(profile._id, {
      inviteTokenHash: args.tokenHash,
      inviteExpiry: now + INVITE_DAYS * 24 * 60 * 60 * 1000,
      invitedAt: now,
      invitedBy: identity.clerkUserId,
      updatedAt: now,
    });
    await auditAccess(ctx, identity, "invite.resend", `Sent a new invitation link to ${profile.email}`, { type: "accessProfiles", id: String(profile._id) });
    return { email: profile.email, name: profile.name, roles: await roleSummaries(ctx, profile._id) };
  },
});

/** Issue a fresh link (the old one stops working) and email it, or return it to copy. */
export const resendInvite = action({
  args: { profileId: v.id("accessProfiles"), sendEmail: v.boolean() },
  handler: async (ctx, args): Promise<{ emailSent: boolean; emailError?: string; claimUrl?: string }> => {
    const token = newToken();
    const result = await ctx.runMutation(internal.access.invites._refreshInvitation, {
      profileId: args.profileId,
      tokenHash: await sha256Hex(token),
    });
    if (!args.sendEmail) return { emailSent: false, claimUrl: claimUrlFor(token) };
    const email = await sendInviteEmail(result.email, result.name, result.roles, token);
    return { emailSent: email.sent, emailError: email.error, claimUrl: email.sent ? undefined : email.claimUrl };
  },
});

export const revokeInvite = mutation({
  args: { profileId: v.id("accessProfiles") },
  handler: async (ctx, args) => {
    const { identity, access } = await requireAccessManager(ctx);
    const profile = await ctx.db.get(args.profileId);
    if (!profile || profile.status !== "invited") throw new ConvexError("No pending invitation for this person.");
    await assertCanChange(ctx, access, profile);
    await ctx.db.patch(profile._id, { inviteTokenHash: undefined, inviteExpiry: undefined, updatedAt: Date.now() });
    await auditAccess(ctx, identity, "invite.revoke", `Cancelled the invitation link for ${profile.email}`, { type: "accessProfiles", id: String(profile._id) });
    return null;
  },
});

async function profileForToken(ctx: { db: QueryCtx["db"] }, token: string): Promise<Doc<"accessProfiles"> | null> {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = await sha256Hex(token);
  return await ctx.db
    .query("accessProfiles")
    .withIndex("by_invite_token", (q) => q.eq("inviteTokenHash", hash))
    .first();
}

function maskEmail(email: string) {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 2)}${"•".repeat(Math.max(1, local.length - 2))}@${domain}`;
}

/** An invitation an admin has sent and not cancelled, still inside its window. */
function invitationIsOpen(profile: Doc<"accessProfiles">) {
  return profile.status === "invited" && !!profile.inviteTokenHash && !!profile.inviteExpiry && profile.inviteExpiry > Date.now();
}

/** What an invitation link is for, shown on the claim page before sign-in. */
export const getInvitation = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const profile = await profileForToken(ctx, args.token);
    if (!profile || profile.status !== "invited") return { state: "invalid" as const };
    if (!profile.inviteExpiry || profile.inviteExpiry < Date.now()) return { state: "expired" as const };
    const roles = await ctx.db
      .query("accessRoles")
      .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
      .collect();
    return {
      state: "valid" as const,
      name: profile.name,
      email: maskEmail(profile.email),
      roles: await Promise.all(roles.filter((r) => r.status === "active").map((r) => describeRole(ctx, r))),
    };
  },
});

/** Where a newly claimed person should land first. */
function homeFor(roles: Doc<"accessRoles">[]): string {
  const active = roles.filter((r) => r.status === "active");
  if (active.some((r) => r.role === "staff")) return "/admin";
  if (active.some((r) => PARTNER_ROLES.includes(r.role))) return "/partner";
  if (active.some((r) => r.role === "organization")) return "/employer/upload";
  return "/access";
}

/**
 * Link an invited person to the Clerk account that proved it owns their
 * email, and turn their roles on. Every way of accepting ends here.
 */
async function activateInvitedProfile(
  ctx: MutationCtx,
  profile: Doc<"accessProfiles">,
  clerkUserId: string,
  audit: { actor: { clerkUserId: string }; action: string; summary: string; conflict: string },
) {
  const linked = await ctx.db
    .query("accessProfiles")
    .withIndex("by_clerk_id", (q) => q.eq("clerkUserId", clerkUserId))
    .first();
  if (linked && linked._id !== profile._id) throw new ConvexError(audit.conflict);
  const now = Date.now();
  await ctx.db.patch(profile._id, {
    clerkUserId,
    status: "active",
    claimedAt: now,
    inviteTokenHash: undefined,
    inviteExpiry: undefined,
    updatedAt: now,
  });
  // Bring along anything this account already had (staff, partner, uploads).
  await importLegacyForProfile(ctx, profile._id);
  const warnings = await provisionProfile(ctx, profile._id, audit.actor.clerkUserId);
  await auditAccess(ctx, audit.actor, audit.action, audit.summary, { type: "accessProfiles", id: String(profile._id) });
  const roles = await ctx.db
    .query("accessRoles")
    .withIndex("by_profile", (q) => q.eq("profileId", profile._id))
    .collect();
  return { home: homeFor(roles), warnings, roles: roles.filter((r) => r.status === "active").map((r) => ROLE_INFO[r.role].label) };
}

const SELF_CONFLICT = "Your account already has access under another email. Ask an admin to add these roles to it.";

export const _claim = internalMutation({
  args: { token: v.string(), clerkUserId: v.string(), verifiedEmails: v.array(v.string()) },
  handler: async (ctx, args) => {
    const profile = await profileForToken(ctx, args.token);
    if (!profile || profile.status !== "invited") throw new ConvexError("This invitation link is not valid. Ask for a new one.");
    if (!profile.inviteExpiry || profile.inviteExpiry < Date.now()) throw new ConvexError("This invitation has expired. Ask for a new one.");
    if (!args.verifiedEmails.includes(profile.email)) {
      throw new ConvexError(`Sign in with ${maskEmail(profile.email)} (verified) to accept this invitation.`);
    }
    return await activateInvitedProfile(ctx, profile, args.clerkUserId, {
      actor: { clerkUserId: args.clerkUserId },
      action: "invite.claim",
      summary: `${profile.email} accepted their invitation`,
      conflict: SELF_CONFLICT,
    });
  },
});

/** Accept the open invitation sent to one of the caller's verified addresses. */
export const _claimByEmail = internalMutation({
  args: { clerkUserId: v.string(), verifiedEmails: v.array(v.string()) },
  handler: async (ctx, args) => {
    if (!args.verifiedEmails.length) throw new ConvexError("Verify your email address, then try again.");
    let closed: Doc<"accessProfiles"> | null = null;
    for (const email of new Set(args.verifiedEmails)) {
      const profile = await findProfileByEmail(ctx, email);
      if (!profile || profile.status !== "invited") continue;
      if (!invitationIsOpen(profile)) {
        closed = profile;
        continue;
      }
      return await activateInvitedProfile(ctx, profile, args.clerkUserId, {
        actor: { clerkUserId: args.clerkUserId },
        action: "invite.claim",
        summary: `${profile.email} accepted their invitation after signing in`,
        conflict: SELF_CONFLICT,
      });
    }
    if (closed) throw new ConvexError(`The invitation for ${closed.email} expired or was cancelled. Ask the person who invited you for a new one.`);
    throw new ConvexError(`There's no invitation for ${args.verifiedEmails.join(", ")}. Ask the person who invited you to send one to this address.`);
  },
});

/**
 * The caller's verified email addresses. Checked against Clerk's record when
 * the Clerk secret is configured; otherwise the session's verified email.
 */
async function verifiedEmailsForCaller(ctx: ActionCtx, identity: AuthIdentity): Promise<string[]> {
  const verified = await verifiedEmailsFor(identity.clerkUserId, identity.tokenIdentifier);
  if (verified) return verified;
  const fallback = await ctx.auth.getUserIdentity();
  return fallback?.email && fallback.emailVerified !== false ? [fallback.email.trim().toLowerCase()] : [];
}

/** Accept an invitation as the signed-in user. */
export const claimInvitation = action({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<{ home: string; warnings: string[]; roles: string[] }> => {
    const identity = await requireAuthAction(ctx);
    return await ctx.runMutation(internal.access.invites._claim, {
      token: args.token,
      clerkUserId: identity.clerkUserId,
      verifiedEmails: await verifiedEmailsForCaller(ctx, identity),
    });
  },
});

/**
 * Accept without the link: for someone whose link was replaced by a newer one
 * or lost. The invitation must still be open and addressed to an email the
 * signed-in account has verified — the same proof the link asks for.
 */
export const claimMyInvitation = action({
  args: {},
  handler: async (ctx): Promise<{ home: string; warnings: string[]; roles: string[] }> => {
    const identity = await requireAuthAction(ctx);
    return await ctx.runMutation(internal.access.invites._claimByEmail, {
      clerkUserId: identity.clerkUserId,
      verifiedEmails: await verifiedEmailsForCaller(ctx, identity),
    });
  },
});

async function verifiedEmailsFor(
  clerkUserId: string,
  tokenIdentifier: string,
): Promise<string[] | null> {
  // The user lives in whichever Clerk app issued their token.
  const secret = clerkSecretForTokenIdentifier(tokenIdentifier);
  if (!secret) return null;
  const response = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`, {
    headers: { Authorization: `Bearer ${secret}` },
  });
  if (!response.ok) throw new ConvexError("Could not verify your account. Try again.");
  const user = await response.json();
  if (user.id !== clerkUserId) throw new ConvexError("Could not verify your account.");
  return (user.email_addresses ?? [])
    .filter((e: { verification?: { status?: string } }) => e.verification?.status === "verified")
    .map((e: { email_address: string }) => e.email_address.trim().toLowerCase());
}

// ---------------------------------------------------------------------------
// Linking an account the person already created
// ---------------------------------------------------------------------------

/**
 * The AssureVantage Clerk account that has verified this email. Staff,
 * partners and organizations all sign in there (see claimUrlFor).
 */
async function findAccountForEmail(
  email: string,
): Promise<{ kind: "found"; clerkUserId: string } | { kind: "none" | "several" | "unconfigured" }> {
  const secret = assureClerkSecret();
  if (!secret) return { kind: "unconfigured" };
  const ids = await verifiedClerkUserIdsForEmail(secret, email);
  if (ids.length === 1) return { kind: "found", clerkUserId: ids[0] };
  return { kind: ids.length ? "several" : "none" };
}

export const _profileToLink = internalQuery({
  args: { profileId: v.id("accessProfiles") },
  handler: async (ctx, args) => {
    await requireAccessManager(ctx);
    const profile = await ctx.db.get(args.profileId);
    if (!profile) throw new ConvexError("Person not found");
    if (profile.status !== "invited") throw new ConvexError("This person is already linked to an account.");
    return { email: profile.email };
  },
});

export const _linkAccount = internalMutation({
  args: { profileId: v.id("accessProfiles"), clerkUserId: v.string() },
  handler: async (ctx, args) => {
    const { identity, access } = await requireAccessManager(ctx);
    const profile = await ctx.db.get(args.profileId);
    if (!profile) throw new ConvexError("Person not found");
    if (profile.status !== "invited") throw new ConvexError("This person is already linked to an account.");
    await assertCanChange(ctx, access, profile);
    if (args.clerkUserId === identity.clerkUserId) throw new ConvexError("That's your own account. Another admin has to change your access.");
    return await activateInvitedProfile(ctx, profile, args.clerkUserId, {
      actor: identity,
      action: "invite.link",
      summary: `Linked ${profile.email} to the account they already created`,
      conflict: `The account for ${profile.email} already has access under another email. Add these roles to that person instead.`,
    });
  },
});

/**
 * Called by invitePerson after the caller's access was checked: link an
 * existing account when there is exactly one, otherwise leave the invitation
 * to go out as usual. Never fails the invitation itself.
 */
async function tryLinkExistingAccount(
  ctx: ActionCtx,
  profileId: Id<"accessProfiles">,
  email: string,
): Promise<{ linked: boolean; warnings: string[] }> {
  try {
    const match = await findAccountForEmail(email);
    if (match.kind !== "found") return { linked: false, warnings: [] };
    const result = await ctx.runMutation(internal.access.invites._linkAccount, { profileId, clerkUserId: match.clerkUserId });
    return { linked: true, warnings: result.warnings };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { linked: false, warnings: [`Couldn't link an existing account, so an invitation was created instead: ${message}`] };
  }
}

/**
 * Link an invited person to the account they already created with the
 * invited email, without the link. Only an account that has VERIFIED that
 * email is used.
 */
export const linkExistingAccount = action({
  args: { profileId: v.id("accessProfiles") },
  handler: async (ctx, args): Promise<{ warnings: string[] }> => {
    const { email } = await ctx.runQuery(internal.access.invites._profileToLink, { profileId: args.profileId });
    const match = await findAccountForEmail(email);
    if (match.kind !== "found") {
      throw new ConvexError(
        match.kind === "unconfigured"
          ? "Account lookup isn't set up on this deployment. Send them a new link instead."
          : match.kind === "none"
            ? `No account has verified ${email} yet. Ask them to create one at ${getAssureBaseUrl()}/assurevantage/sign-up with that email and confirm the code Clerk sends, then try again.`
            : `More than one account has verified ${email}. Send them a new link so they can accept from the right one.`,
      );
    }
    const result = await ctx.runMutation(internal.access.invites._linkAccount, { profileId: args.profileId, clerkUserId: match.clerkUserId });
    return { warnings: result.warnings };
  },
});
