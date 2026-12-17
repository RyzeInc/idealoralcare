/**
 * WHERE MEMBERS CAME IN — visits, enrollments and activations per link.
 *
 * A "link" is how someone arrived, keyed the same way for visits and for
 * enrollments so the two line up:
 *   - an Rx site                  → its path        ("/AllStaff", "/MMARX")
 *   - a rep vanity URL            → its path        ("/allenjackson")
 *   - a shared ?ref= link         → "?ref=CODE"
 *   - campaign tags only          → "utm: source / campaign"
 *   - anything else               → the landing path
 *
 * Enrollments come from completed enrollment sessions (every paid checkout,
 * lib/entryTracking.ts) and from group-site activations (groupActivation.ts),
 * which have no session (an /AllStaff card enrollment is a session; a payroll
 * activation is not). Admin only: a partner's own production is on /partner.
 */

import { v } from "convex/values";
import { query } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { requireAccess } from "../lib/authGuards";
import { RX_SITE_KEYS, RX_SITES, rxSiteByKey, rxSiteForPath } from "../lib/rxSites";
import { groupByCode } from "../lib/entryRecords";

type EntryLike = { url: string; code?: string; utm?: { source?: string; campaign?: string } };

/** The link key for an entry record. Exported for tests. */
export function entryLinkKey(entry: EntryLike): string {
  const site = rxSiteForPath(entry.url);
  if (site) return site.path;
  const path = entry.url.split(/[?#]/)[0] || "/";
  const segments = path.split("/").filter(Boolean);
  // A single-segment landing carrying a code is a rep vanity URL (/allenjackson).
  if (segments.length === 1 && entry.code) return path;
  if (entry.code) return `?ref=${entry.code.toUpperCase()}`;
  if (entry.utm?.source || entry.utm?.campaign) {
    return `utm: ${[entry.utm.source, entry.utm.campaign].filter(Boolean).join(" / ")}`;
  }
  return path;
}

type Row = {
  link: string;
  code: string | null;
  groupId: Id<"groups"> | null;
  visits: number;
  enrollments: number;
  activations: number;
};

export const byEntry = query({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "insights.view");
    const days = Math.min(Math.max(args.days ?? 30, 1), 365);
    const since = Date.now() - days * 24 * 60 * 60 * 1000;
    const LIMIT = 5000;
    const rows = new Map<string, Row>();
    const row = (link: string): Row => {
      let r = rows.get(link);
      if (!r) {
        r = { link, code: null, groupId: null, visits: 0, enrollments: 0, activations: 0 };
        rows.set(link, r);
      }
      return r;
    };

    // Visits (humans only).
    const visits = await ctx.db
      .query("repLinkVisits")
      .withIndex("by_created", (q) => q.gte("createdAt", since))
      .take(LIMIT);
    for (const visit of visits) {
      if (visit.isBot) continue;
      const site = rxSiteByKey(visit.groupSite);
      const link = site
        ? site.path
        : visit.source === "vanity_url" && visit.slug
          ? `/${visit.slug}`
          : visit.code
            ? `?ref=${visit.code.toUpperCase()}`
            : visit.path;
      const r = row(link);
      r.visits++;
      r.code ??= visit.code ?? null;
      r.groupId ??= visit.groupId ?? null;
    }

    // Paid enrollments.
    const sessions = await ctx.db
      .query("enrollmentSessions")
      .withIndex("by_created", (q) => q.gte("createdAt", since))
      .take(LIMIT);
    let untracked = 0;
    for (const session of sessions) {
      if (session.status !== "completed") continue;
      if (!session.entry) {
        untracked++;
        continue;
      }
      const r = row(entryLinkKey(session.entry));
      r.enrollments++;
      r.code ??= session.entry.code ?? null;
      r.groupId ??= session.entry.groupId ?? null;
    }

    // Online activations at employer group sites.
    for (const site of RX_SITE_KEYS.map((key) => RX_SITES[key])) {
      if (!site.activation || !site.group) continue;
      const group = await groupByCode(ctx, site.group.code);
      if (!group) continue;
      const confirmed = await ctx.db
        .query("memberProfiles")
        .withIndex("by_group_confirmed", (q) => q.eq("groupId", group._id).gte("eligibilityConfirmedAt", since))
        .take(LIMIT);
      const r = row(site.path);
      r.activations += confirmed.filter((m) => m.memberRole !== "dependent" && !m.isDemo).length;
      r.groupId ??= group._id;
    }

    const groupNames = new Map<string, string>();
    for (const r of rows.values()) {
      if (r.groupId && !groupNames.has(r.groupId)) groupNames.set(r.groupId, (await ctx.db.get(r.groupId))?.name ?? "");
    }

    return {
      windowDays: days,
      untrackedEnrollments: untracked,
      truncated: visits.length === LIMIT || sessions.length === LIMIT,
      rows: [...rows.values()]
        .map((r) => ({ ...r, groupName: r.groupId ? groupNames.get(r.groupId) || null : null }))
        .sort((a, b) => b.enrollments + b.activations - (a.enrollments + a.activations) || b.visits - a.visits),
    };
  },
});
