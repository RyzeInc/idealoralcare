import { action, internalMutation, mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireServiceSecret, serviceSecretArg } from "../lib/serviceAuth";
import { internal } from "../_generated/api";
import { requireAccess, requireAuth, requireCallerAccess, requireStaffAdmin } from "../lib/authGuards";
import { hasAnyPortalPermission, resolveAccess } from "../lib/access/resolve";
import { assertOwnersRemain, reconcileStaffFromAdmin } from "../lib/access/provision";
import { getAssureBaseUrl } from "../lib/env";
import { assureClerkSecret } from "../lib/clerkInstance";
import { autoGrantFreeAccess } from "./grantFreeAccess";
import { recordAdminAction } from "./adminAudit";

// Check if user is internal staff (an active staff role, or an adminUsers row before import)
export const isAdmin = query({
  args: { clerkUserId: v.string() },
  handler: async (ctx, args) => {
    // Internal staff only. Distribution partners used to pass here, which is
    // what let a broker into /admin and every whole-book query behind it.
    // They now belong in /partner — see getMyPortal below for the routing.
    return (await resolveAccess(ctx, args.clerkUserId)).isStaff;
  },
});

/**
 * Which portal this user belongs in.
 *
 * Used by the /admin and /partner layouts to route rather than simply refuse:
 * a broker who bookmarks /admin should land in their own portal, not be
 * bounced to the marketing site with no explanation.
 *
 * Resolves the SIGNED-IN user; it takes no user id, so it cannot be used to
 * probe someone else's role.
 */
export const getMyPortal = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    const clerkUserId = identity.tokenIdentifier.split("|").pop() ?? "";
    const access = await resolveAccess(ctx, clerkUserId);
    if (access.isStaff && hasAnyPortalPermission(access, "admin")) {
      return { portal: "admin" as const, role: access.isOwner ? ("owner" as const) : ("editor" as const) };
    }
    if (hasAnyPortalPermission(access, "partner")) return { portal: "partner" as const, role: null };
    if (hasAnyPortalPermission(access, "employer")) return { portal: "employer" as const, role: null };
    return null;
  },
});

// Get admin user
export const getByClerkId = query({
  args: { clerkUserId: v.string() },
  handler: async (ctx, args) => {
    // Your own staff record, or anyone's if you can view the staff list.
    const identity = await ctx.auth.getUserIdentity();
    if (identity?.subject !== args.clerkUserId) await requireAccess(ctx, ["access.manage", "audit.view"]);
    // Public query - access control at page level (/admin layout verifies admin role)
    return await ctx.db
      .query("adminUsers")
      .withIndex("by_clerk_id", (q) => q.eq("clerkUserId", args.clerkUserId))
      .first();
  },
});

// Get all admin users
// Get all admin users (public query - access control at page level)
export const getAll = query({
  args: {},
  handler: async (ctx) => {
    await requireStaffAdmin(ctx);
    // Public - the /admin layout already verifies admin role
    // This prevents auth dependency issues on client-side component mount
    return await ctx.db.query("adminUsers").collect();
  },
});

// Get current authenticated admin's profile
export const getMyAdminProfile = query({
  args: {},
  handler: async (ctx) => {
    // The sidebar and command palette hide pages using `permissions`. Hiding
    // is a convenience; every function checks its own permission.
    const { identity, access } = await requireCallerAccess(ctx);
    if (!access.isStaff) return null;
    const admin = await ctx.db
      .query("adminUsers")
      .withIndex("by_clerk_id", (q) => q.eq("clerkUserId", identity.clerkUserId))
      .first();
    if (!admin) return null;
    return {
      ...admin,
      role: access.isOwner ? ("owner" as const) : ("editor" as const),
      isOwner: access.isOwner,
      permissions: access.permissions,
    };
  },
});

// Get all brokers (adminUsers with "broker" department)
export const getBrokersByDepartment = query({
  args: {},
  handler: async (ctx) => {
    await requireStaffAdmin(ctx);
    // Public query - fetch all users with broker department
    const allAdmins = await ctx.db.query("adminUsers").collect();
    return allAdmins.filter((admin) =>
      admin.departments?.includes("broker") ?? false
    );
  },
});

// Add admin user
export const add = mutation({
  args: {
    clerkUserId: v.string(),
    email: v.string(),
    name: v.string(),
    phone: v.optional(v.string()),
    role: v.union(v.literal("owner"), v.literal("editor")),
    departments: v.array(
      v.union(
        v.literal("program_manager"),
        v.literal("fmo"),
        v.literal("broker"),
        v.literal("sales"),
        v.literal("hr"),
        v.literal("executive"),
        v.literal("admin")
      )
    ),
    commissionRate: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "access.manage");
    if (args.role === "owner") await requireOwnerToGrantOwner(ctx);
    // Check if already exists
    const existing = await ctx.db
      .query("adminUsers")
      .withIndex("by_clerk_id", (q) => q.eq("clerkUserId", args.clerkUserId))
      .first();

    if (existing) {
      return existing._id;
    }

    const id = await ctx.db.insert("adminUsers", {
      clerkUserId: args.clerkUserId,
      email: args.email,
      name: args.name,
      phone: args.phone,
      role: args.role,
      departments: args.departments,
      commissionRate: args.commissionRate,
      createdAt: Date.now(),
    });

    // Automatically grant free platform access to all new team members
    await autoGrantFreeAccess(
      ctx,
      args.clerkUserId,
      `Auto-granted on team member addition (${args.departments.join(", ")})`
    );

    await reconcileStaffFromAdmin(ctx, args.clerkUserId);

    return id;
  },
});

// Update admin role
export const updateRole = mutation({
  args: {
    id: v.id("adminUsers"),
    role: v.union(v.literal("owner"), v.literal("editor")),
  },
  handler: async (ctx, args) => {
    const identity = await requireAccess(ctx, "access.manage");
    const target = await ctx.db.get(args.id);
    if (!target) throw new Error("Admin user not found");
    const oldRole = target.role;
    if (args.role === "owner" || oldRole === "owner") await requireOwnerToGrantOwner(ctx);
    if (oldRole === "owner" && args.role !== "owner") {
      await assertOwnersRemain(ctx, await profileIdFor(ctx, target.clerkUserId), true);
    }
    await ctx.db.patch(args.id, { role: args.role });
    await reconcileStaffFromAdmin(ctx, target.clerkUserId);
    await recordAdminAction(ctx, identity, {
      action: "adminUser.role_change",
      targetType: "adminUsers",
      targetId: String(args.id),
      summary: `Changed role of ${target?.name ?? target?.email ?? args.id} from ${oldRole ?? 'unknown'} → ${args.role}`,
      metadata: { oldRole, newRole: args.role },
    });
  },
});

// Update admin user (name, email, phone, departments, commission rate)
export const updateAdmin = mutation({
  args: {
    id: v.id("adminUsers"),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.optional(v.string()),
    departments: v.optional(
      v.array(
        v.union(
          v.literal("program_manager"),
          v.literal("fmo"),
          v.literal("broker"),
          v.literal("sales"),
          v.literal("hr"),
          v.literal("executive"),
          v.literal("admin")
        )
      )
    ),
    commissionRate: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "access.manage");
    const { id, ...updates } = args;
    await ctx.db.patch(id, updates);
  },
});

// Remove admin user
export const remove = mutation({
  args: { id: v.id("adminUsers") },
  handler: async (ctx, args) => {
    const identity = await requireAccess(ctx, "access.manage");
    const target = await ctx.db.get(args.id);
    if (!target) throw new Error("Admin user not found");
    if (target.clerkUserId === identity.clerkUserId) throw new Error("You cannot remove your own staff access.");
    if (target.role === "owner") {
      await requireOwnerToGrantOwner(ctx);
      await assertOwnersRemain(ctx, await profileIdFor(ctx, target.clerkUserId), true);
    }
    await ctx.db.delete(args.id);
    await reconcileStaffFromAdmin(ctx, target.clerkUserId);
    await recordAdminAction(ctx, identity, {
      action: "adminUser.remove",
      targetType: "adminUsers",
      targetId: String(args.id),
      summary: `Removed admin ${target?.name ?? target?.email ?? args.id}`,
      metadata: { removedRecord: target },
    });
  },
});

// Initialize first admin (call this after first Clerk signup)
export const initializeFirstAdmin = mutation({
  args: {
    clerkUserId: v.string(),
    email: v.string(),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAuth(ctx);
    // Check if any admins exist
    const existingAdmins = await ctx.db.query("adminUsers").first();
    if (existingAdmins) {
      // If admins exist, this should be called through add() instead
      return null;
    }

    // First user becomes owner with admin department
    return await ctx.db.insert("adminUsers", {
      clerkUserId: args.clerkUserId,
      email: args.email,
      name: args.name,
      role: "owner",
      departments: ["admin"],
      createdAt: Date.now(),
    });
  },
});

// Bootstrap first admin without auth (CLI/one-time use only)
// Safe: only runs when zero admins exist in the database
export const bootstrapFirstAdmin = internalMutation({
  args: {
    clerkUserId: v.string(),
    email: v.string(),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const existingAdmins = await ctx.db.query("adminUsers").first();
    if (existingAdmins) {
      return { status: "already_exists" };
    }
    const id = await ctx.db.insert("adminUsers", {
      clerkUserId: args.clerkUserId,
      email: args.email,
      name: args.name,
      role: "owner",
      departments: ["admin"],
      createdAt: Date.now(),
    });
    return { status: "created", id };
  },
});

// ============================================
// ADMIN INVITATIONS
// ============================================

const departmentValidator = v.union(
  v.literal("program_manager"),
  v.literal("fmo"),
  v.literal("broker"),
  v.literal("sales"),
  v.literal("hr"),
  v.literal("executive"),
  v.literal("admin")
);

/** Get all admin invites */
export const getAllInvites = query({
  args: {},
  handler: async (ctx) => {
    await requireAccess(ctx, "access.manage");
    return await ctx.db.query("adminInvites").collect();
  },
});

/** Look up an admin invite by token (public — used on claim page) */
export const getInviteByToken = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("adminInvites")
      .withIndex("by_token", (q) => q.eq("inviteToken", args.token))
      .first();
  },
});

/** Internal: create the adminInvites record */
export const _createAdminInvite = internalMutation({
  args: {
    email: v.string(),
    name: v.string(),
    role: v.union(v.literal("owner"), v.literal("editor")),
    departments: v.array(departmentValidator),
    commissionRate: v.optional(v.number()),
    inviteToken: v.string(),
    inviteExpiry: v.number(),
    invitedBy: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("adminInvites", {
      email: args.email,
      name: args.name,
      role: args.role,
      departments: args.departments,
      commissionRate: args.commissionRate,
      inviteToken: args.inviteToken,
      inviteStatus: "pending",
      inviteExpiry: args.inviteExpiry,
      invitedBy: args.invitedBy,
      createdAt: Date.now(),
    });
  },
});

/** Internal: update invite token (for resend) */
export const _updateAdminInviteToken = internalMutation({
  args: {
    inviteId: v.id("adminInvites"),
    token: v.string(),
    expiry: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.inviteId, {
      inviteToken: args.token,
      inviteStatus: "pending",
      inviteExpiry: args.expiry,
    });
  },
});

/** Internal: verify admin (used by actions) */
export const _verifyAdminForInvite = internalMutation({
  args: { role: v.optional(v.union(v.literal("owner"), v.literal("editor"))) },
  handler: async (ctx, args) => {
    const identity = await requireAccess(ctx, "access.manage");
    if (args.role === "owner") await requireOwnerToGrantOwner(ctx);
    return identity;
  },
});

/**
 * Create a Clerk invitation so Clerk sends the invite email directly.
 * The redirect_url is where Clerk sends the user after they complete sign-up.
 */
async function createClerkInvitation(opts: {
  recipientEmail: string;
  redirectUrl: string;
}): Promise<{ ok: boolean; clerkInvitationId?: string; error?: string }> {
  // Staff, brokers and partners sign in on assurevantage.com (its own Clerk app).
  const secret = assureClerkSecret();
  if (!secret) {
    return { ok: false, error: "CLERK_SECRET_KEY not configured" };
  }

  const response = await fetch("https://api.clerk.com/v1/invitations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify({
      email_address: opts.recipientEmail,
      redirect_url: opts.redirectUrl,
      notify: true,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    return { ok: false, error: `Clerk invitation error (${response.status}): ${errText}` };
  }

  const data = await response.json();
  return { ok: true, clerkInvitationId: data.id };
}

/**
 * Revoke all pending Clerk invitations for an email so a new one can be created.
 */
async function revokeClerkInvitationsForEmail(email: string): Promise<void> {
  const secret = assureClerkSecret();
  if (!secret) return;

  const listRes = await fetch(
    `https://api.clerk.com/v1/invitations?email_address=${encodeURIComponent(email)}&status=pending`,
    { headers: { Authorization: `Bearer ${secret}` } }
  );
  if (!listRes.ok) return;

  const { data: invitations } = await listRes.json();
  if (!Array.isArray(invitations)) return;

  await Promise.all(
    invitations.map((inv: { id: string }) =>
      fetch(`https://api.clerk.com/v1/invitations/${inv.id}/revoke`, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}` },
      })
    )
  );
}

// Get pending admin invite by email (for ticket signup flow)
export const getPendingInviteByEmail = query({
  args: {
    serviceSecret: serviceSecretArg, email: v.string() },
  handler: async (ctx, args) => {
    requireServiceSecret(args.serviceSecret);
    const invites = await ctx.db
      .query("adminInvites")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .filter((q) => q.eq(q.field("inviteStatus"), "pending"))
      .collect();
    
    if (invites.length === 0) return null;
    
    // Return the most recent invite
    const sorted = invites.sort((a, b) => b.createdAt - a.createdAt);
    const latest = sorted[0];
    
    // Check if not expired
    if (latest.inviteExpiry < Date.now()) return null;
    
    return { token: latest.inviteToken };
  },
});

/**
 * Invite a new admin user.
 * Creates an invite record and sends the invite email.
 */
export const inviteAdmin = action({
  args: {
    email: v.string(),
    name: v.string(),
    role: v.union(v.literal("owner"), v.literal("editor")),
    departments: v.array(departmentValidator),
    commissionRate: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{
    inviteId: string;
    inviteSent: boolean;
    inviteError?: string;
  }> => {
    const identity = await ctx.runMutation(internal.admin.adminUsers._verifyAdminForInvite, { role: args.role });

    const token = `adm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const expiry = Date.now() + 30 * 24 * 60 * 60 * 1000; // 30 days
    const signUpUrl = `${getAssureBaseUrl()}/assurevantage/sign-up`;

    const inviteId = await ctx.runMutation(
      internal.admin.adminUsers._createAdminInvite,
      {
        email: args.email,
        name: args.name,
        role: args.role,
        departments: args.departments.length > 0 ? args.departments : ["admin"],
        commissionRate: args.commissionRate,
        inviteToken: token,
        inviteExpiry: expiry,
        invitedBy: identity.clerkUserId,
      }
    );

    // Revoke any existing Clerk invitations for this email, then create a fresh one
    await revokeClerkInvitationsForEmail(args.email);
    
    // Send Clerk invitation - Clerk will add __clerk_ticket automatically
    const emailResult = await createClerkInvitation({
      recipientEmail: args.email,
      redirectUrl: signUpUrl,
    });

    return {
      inviteId,
      inviteSent: emailResult.ok,
      inviteError: emailResult.error,
    };
  },
});

/**
 * Resend an admin invite (generates a new token).
 */
export const resendAdminInvite = action({
  args: { inviteId: v.id("adminInvites") },
  handler: async (ctx, args): Promise<{ success: boolean; error?: string }> => {
    await ctx.runMutation(internal.admin.adminUsers._verifyAdminForInvite, {});

    const invite = await ctx.runMutation(internal.admin.adminUsers._getInviteById, {
      inviteId: args.inviteId,
    });
    if (!invite || invite.inviteStatus !== "pending") {
      return { success: false, error: "Invite not found or already claimed" };
    }

    const token = `adm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    const expiry = Date.now() + 30 * 24 * 60 * 60 * 1000;
    const signUpUrl = `${getAssureBaseUrl()}/assurevantage/sign-up`;

    await ctx.runMutation(internal.admin.adminUsers._updateAdminInviteToken, {
      inviteId: args.inviteId,
      token,
      expiry,
    });

    // Revoke any existing Clerk invitation for this email, then create a fresh one
    await revokeClerkInvitationsForEmail(invite.email);
    const emailResult = await createClerkInvitation({
      recipientEmail: invite.email,
      redirectUrl: signUpUrl,
    });

    return { success: emailResult.ok, error: emailResult.error };
  },
});

/** Internal query: get invite by ID (for actions) */
export const _getInviteById = internalMutation({
  args: { inviteId: v.id("adminInvites") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.inviteId);
  },
});

/** Cancel a pending invite */
export const cancelAdminInvite = mutation({
  args: { inviteId: v.id("adminInvites") },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "access.manage");
    const invite = await ctx.db.get(args.inviteId);
    if (!invite) throw new Error("Invite not found");
    if (invite.inviteStatus === "claimed") throw new Error("Cannot cancel a claimed invite");
    await ctx.db.patch(args.inviteId, { inviteStatus: "cancelled" });
  },
});

/**
 * Claim an admin invite.
 * Called after the invited user creates a Clerk account and signs in.
 * Creates the adminUsers record and grants free access.
 */
export const claimAdminInvite = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const identity = await requireAuth(ctx);

    const invite = await ctx.db
      .query("adminInvites")
      .withIndex("by_token", (q) => q.eq("inviteToken", args.token))
      .first();

    if (!invite) throw new Error("Invalid or expired invite token");
    if (invite.inviteStatus === "claimed") throw new Error("This invite has already been claimed");
    if (invite.inviteStatus === "cancelled") throw new Error("This invite has been cancelled");
    if (invite.inviteExpiry < Date.now()) {
      throw new Error("This invite link has expired. Please ask for a new one.");
    }

    // Check if this clerkUserId already has an adminUsers record
    const existing = await ctx.db
      .query("adminUsers")
      .withIndex("by_clerk_id", (q) => q.eq("clerkUserId", identity.clerkUserId))
      .first();

    if (!existing) {
      await ctx.db.insert("adminUsers", {
        clerkUserId: identity.clerkUserId,
        email: invite.email,
        name: invite.name,
        role: invite.role,
        departments: invite.departments,
        commissionRate: invite.commissionRate,
        createdAt: Date.now(),
      });
    }

    // Mark invite as claimed
    await ctx.db.patch(invite._id, {
      inviteStatus: "claimed",
      clerkUserId: identity.clerkUserId,
    });

    // Grant free platform access
    await autoGrantFreeAccess(
      ctx,
      identity.clerkUserId,
      `Auto-granted on admin invite claim (${invite.role} — ${invite.departments?.join(", ") ?? "admin"})`
    );

    await reconcileStaffFromAdmin(ctx, identity.clerkUserId);

    return { name: invite.name, role: invite.role };
  },
});
/** Only owners can create owners, demote them, or remove them. */
async function requireOwnerToGrantOwner(ctx: Parameters<typeof requireCallerAccess>[0]) {
  const { access } = await requireCallerAccess(ctx);
  if (!access.isOwner) throw new Error("Only an owner can grant or remove owner access.");
}

async function profileIdFor(ctx: Parameters<typeof requireCallerAccess>[0], clerkUserId: string) {
  const profile = await ctx.db
    .query("accessProfiles")
    .withIndex("by_clerk_id", (q) => q.eq("clerkUserId", clerkUserId))
    .first();
  return profile?._id ?? null;
}
