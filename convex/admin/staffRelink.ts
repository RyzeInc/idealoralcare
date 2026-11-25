/**
 * One-off tools for the Clerk app split (getidealoh.com and assurevantage.com
 * running separate Clerk apps). Staff, brokers and partners sign in on
 * assurevantage.com, so after the cutover each person gets a NEW Clerk user in
 * the AssureVantage app. Their access records still hold the old Clerk ID, so
 * `relinkStaffByEmail` swaps it once they have signed up and verified their
 * email in the new app. Run from the Convex dashboard / `npx convex run`.
 * Member rows (`customerId`) are never touched: members stay in the original app.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction, internalMutation, internalQuery } from "../_generated/server";
import { assureClerkSecret } from "../lib/clerkInstance";

/** The Clerk ID currently recorded for a staff email, if any. */
export const findStaffClerkId = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    const profile = await ctx.db
      .query("accessProfiles")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (profile?.clerkUserId) return profile.clerkUserId;
    const admin = (await ctx.db.query("adminUsers").collect()).find(
      (row) => row.email.trim().toLowerCase() === email,
    );
    return admin?.clerkUserId ?? null;
  },
});

/** Replace one Clerk ID with another across the staff tables. Refuses to merge into existing rows. */
export const relinkClerkId = internalMutation({
  args: { oldClerkUserId: v.string(), newClerkUserId: v.string() },
  handler: async (ctx, args) => {
    const { oldClerkUserId, newClerkUserId } = args;
    if (oldClerkUserId === newClerkUserId)
      throw new Error("Old and new Clerk IDs are the same");

    const tables = [
      ["adminUsers", async (id: string) => ctx.db.query("adminUsers").withIndex("by_clerk_id", (q) => q.eq("clerkUserId", id)).collect()],
      ["accessProfiles", async (id: string) => ctx.db.query("accessProfiles").withIndex("by_clerk_id", (q) => q.eq("clerkUserId", id)).collect()],
      ["distributionPartners", async (id: string) => ctx.db.query("distributionPartners").withIndex("by_clerk_id", (q) => q.eq("clerkUserId", id)).collect()],
      ["partnerLeaders", async (id: string) => ctx.db.query("partnerLeaders").withIndex("by_clerk_id", (q) => q.eq("clerkUserId", id)).collect()],
    ] as const;

    // Everything is checked before anything is written.
    for (const [name, rowsFor] of tables) {
      const existing = await rowsFor(newClerkUserId);
      if (existing.length > 0)
        throw new Error(
          `${name} already has ${existing.length} row(s) for the new Clerk ID; resolve the duplicate before relinking`,
        );
    }

    const relinked: Record<string, number> = {};
    for (const [name, rowsFor] of tables) {
      const rows = await rowsFor(oldClerkUserId);
      for (const row of rows)
        await ctx.db.patch(row._id as never, { clerkUserId: newClerkUserId } as never);
      relinked[name] = rows.length;
    }
    return relinked;
  },
});

/**
 * Find the person's new user in the AssureVantage Clerk app by email and move
 * their staff records to it. Only a VERIFIED email in the new app is accepted,
 * so signing up with someone else's address cannot take over their access.
 */
export const relinkStaffByEmail = internalAction({
  args: { email: v.string() },
  handler: async (ctx, args): Promise<Record<string, number>> => {
    const email = args.email.trim().toLowerCase();
    const secret = assureClerkSecret();
    if (!secret) throw new Error("CLERK_SECRET_KEY_ASSURE is not set on this deployment");

    const oldClerkUserId: string | null = await ctx.runQuery(
      internal.admin.staffRelink.findStaffClerkId,
      { email },
    );
    if (!oldClerkUserId) throw new Error(`No staff record with a Clerk ID for ${email}`);

    const response = await fetch(
      `https://api.clerk.com/v1/users?email_address=${encodeURIComponent(email)}`,
      { headers: { Authorization: `Bearer ${secret}` } },
    );
    if (!response.ok) throw new Error(`Clerk lookup failed (${response.status})`);
    const body: unknown = await response.json();
    const users: Array<{
      id: string;
      email_addresses?: Array<{ email_address: string; verification?: { status?: string } }>;
    }> = Array.isArray(body) ? body : ((body as { data?: never[] }).data ?? []);
    const matches = users.filter((user) =>
      (user.email_addresses ?? []).some(
        (e) =>
          e.email_address.trim().toLowerCase() === email &&
          e.verification?.status === "verified",
      ),
    );
    if (matches.length !== 1)
      throw new Error(
        `Expected exactly one verified AssureVantage Clerk user for ${email}, found ${matches.length}`,
      );

    return await ctx.runMutation(internal.admin.staffRelink.relinkClerkId, {
      oldClerkUserId,
      newClerkUserId: matches[0].id,
    });
  },
});
