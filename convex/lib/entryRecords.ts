/**
 * Turn a browser touch (lib/entryTracking.ts) into the entry record stored on
 * an enrollment session and member: validate it and resolve the group the
 * link belongs to.
 *
 * Group resolution, most specific first:
 *   1. the URL is an Rx site with its own group (/AllStaff) → that group;
 *   2. the tracking code is pinned to a group         → that group.
 * Neither → no group; the URL and code are still recorded.
 */

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { rxSiteForPath } from "./rxSites";
import { sanitizeEntry, type EntryTouch } from "./entryTracking";

export type EntryRecord = EntryTouch & { groupSite?: string; groupId?: Id<"groups"> };

type ReadCtx = QueryCtx | MutationCtx;

/** The group whose `groupCode` matches, preferring an active one. */
export async function groupByCode(ctx: ReadCtx, groupCode: string): Promise<Doc<"groups"> | null> {
  const rows = await ctx.db
    .query("groups")
    .withIndex("by_group_code", (q) => q.eq("groupCode", groupCode))
    .collect();
  return rows.find((g) => g.status === "active") ?? rows[0] ?? null;
}

export async function resolveEntryRecord(ctx: ReadCtx, raw: unknown): Promise<EntryRecord | undefined> {
  const touch = sanitizeEntry(raw);
  if (!touch) return undefined;
  const record: EntryRecord = { ...touch };
  const site = rxSiteForPath(touch.url);
  if (site) {
    record.groupSite = site.key;
    const group = site.group ? await groupByCode(ctx, site.group.code) : null;
    if (group) record.groupId = group._id;
  }
  if (!record.groupId && touch.code) {
    const code =
      (await ctx.db
        .query("brokerTrackingCodes")
        .withIndex("by_code", (q) => q.eq("code", touch.code!.toUpperCase()))
        .first()) ??
      (await ctx.db
        .query("brokerTrackingCodes")
        .withIndex("by_code", (q) => q.eq("code", touch.code!))
        .first());
    if (code?.groupId) record.groupId = code.groupId;
  }
  return record;
}
