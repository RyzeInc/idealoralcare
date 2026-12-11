import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { requireAccess } from "./lib/authGuards";
import { normalizeWaitlistContact } from "./lib/waitlistContact";
import { rxSiteForPath } from "./lib/rxSites";

/**
 * "Get notified when enrollment opens" on the AssureVantage Rx sites
 * (assurevantage.com/MMARX, /AllStaff). Public, so it stores only the contact
 * and the page, which names the client site; signing up twice is not an error.
 */
export const joinRxWaitlist = mutation({
  args: { contact: v.string(), source: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const parsed = normalizeWaitlistContact(args.contact);
    if (!parsed) throw new ConvexError("Enter an email address or a 10-digit phone number.");
    const existing = await ctx.db
      .query("rxWaitlist")
      .withIndex("by_contact", (q) => q.eq("contact", parsed.contact))
      .first();
    if (!existing) {
      const source = args.source?.startsWith("/") && rxSiteForPath(args.source) ? args.source.slice(0, 120) : undefined;
      await ctx.db.insert("rxWaitlist", { ...parsed, source, createdAt: Date.now() });
    }
    return { channel: parsed.channel };
  },
});

/** Everyone waiting to hear that Rx enrollment is open: `npx convex run newsletter:listRxWaitlist`. */
export const listRxWaitlist = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("rxWaitlist").collect();
    return rows.map(({ contact, channel, source, createdAt, notifiedAt }) => ({
      contact,
      channel,
      source,
      signedUp: new Date(createdAt).toISOString(),
      notified: notifiedAt ? new Date(notifiedAt).toISOString() : null,
    }));
  },
});

// Subscribe to newsletter
export const subscribe = internalMutation({
  args: {
    email: v.string(),
  },
  handler: async (ctx, args) => {
    // Check if email already exists
    const existing = await ctx.db
      .query("newsletterSubscriptions")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .first();

    if (existing) {
      // If previously unsubscribed, reactivate
      if (existing.status === "unsubscribed") {
        await ctx.db.patch(existing._id, {
          status: "active",
          subscribedAt: Date.now(),
        });
        return { success: true, message: "Subscription reactivated" };
      }
      return { success: false, message: "Email already subscribed" };
    }

    // Create new subscription
    await ctx.db.insert("newsletterSubscriptions", {
      email: args.email,
      subscribedAt: Date.now(),
      status: "active",
    });

    return { success: true, message: "Successfully subscribed" };
  },
});

// Unsubscribe from newsletter
export const unsubscribe = internalMutation({
  args: {
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const subscription = await ctx.db
      .query("newsletterSubscriptions")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .first();

    if (!subscription) {
      return { success: false, message: "Email not found" };
    }

    await ctx.db.patch(subscription._id, { status: "unsubscribed" });
    return { success: true, message: "Successfully unsubscribed" };
  },
});

// Get all active subscribers (for admin)
export const getActiveSubscribers = query({
  args: {},
  handler: async (ctx) => {
    // Admin-only access
    await requireAccess(ctx, "crm.use");
    
    return await ctx.db
      .query("newsletterSubscriptions")
      .filter((q) => q.eq(q.field("status"), "active"))
      .order("desc")
      .collect();
  },
});

// Get subscriber count
export const getSubscriberCount = query({
  args: {},
  handler: async (ctx) => {
    // Admin-only access
    await requireAccess(ctx, "crm.use");
    
    const subscribers = await ctx.db
      .query("newsletterSubscriptions")
      .filter((q) => q.eq(q.field("status"), "active"))
      .collect();
    return subscribers.length;
  },
});
