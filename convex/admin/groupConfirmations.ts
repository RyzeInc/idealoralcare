/**
 * ELIGIBILITY CONFIRMATION RETURN FILES — what we send back to an employer.
 *
 * An activation employer (AllStaff) sends us every employee; staff confirm
 * online (convex/groupActivation.ts) and this module produces the file that
 * tells the employer which of them did:
 *
 *   - "delta": everyone who confirmed since the last return file — the file
 *     the employer asked for (owner, December 15, 2026). Each person appears
 *     in exactly one delta file.
 *   - "full":  everyone who has confirmed so far, for reconciliation. Does not
 *     change what the next delta holds, except to include people not yet
 *     reported in any file.
 *
 * Every file is stored (groupConfirmationExports) so what was sent can be
 * downloaded again and audited. Column layout is provisional until the
 * employer's template arrives; change RETURN_COLUMNS to match it.
 */

import { ConvexError, v } from "convex/values";
import { action, internalMutation, internalQuery, query, type QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { requireAccess, requireAccessAction } from "../lib/authGuards";
import { RX_SITE_KEYS, RX_SITES } from "../lib/rxSites";
import { groupByCode } from "../lib/entryRecords";
import { keepCoverageCounts } from "../portability";
import { toCsvRow } from "../lib/sanitize";
import { sha256 } from "../lib/eligibilityIntake";

/** Provisional return-file layout. Replace with the employer's template columns. */
export const RETURN_COLUMNS = [
  "Employee ID",
  "Last Name",
  "First Name",
  "Date of Birth",
  "Eligibility Confirmed",
  "Email",
  "AssureVantage Member ID",
  "Status",
] as const;

/** "1985-03-07" → "03/07/1985". */
function usDate(iso: string | undefined): string {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : "";
}

/** Milliseconds → "12/15/2026" in US Eastern, the business's working day. */
function usDay(ms: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  }).format(new Date(ms));
}

export function returnFileRow(member: Pick<Doc<"memberProfiles">, "groupMemberId" | "lastName" | "firstName" | "dateOfBirth" | "eligibilityConfirmedAt" | "email" | "memberId">): string[] {
  return [
    member.groupMemberId ?? "",
    member.lastName,
    member.firstName,
    usDate(member.dateOfBirth),
    member.eligibilityConfirmedAt ? usDay(member.eligibilityConfirmedAt) : "",
    member.email ?? "",
    member.memberId,
    "Confirmed",
  ];
}

export function returnFileCsv(members: Parameters<typeof returnFileRow>[0][]): string {
  return [toCsvRow([...RETURN_COLUMNS]), ...members.map((m) => toCsvRow(returnFileRow(m)))].join("\r\n") + "\r\n";
}

/** Confirmed primaries in a group, oldest confirmation first. */
async function confirmedMembers(ctx: QueryCtx, groupId: Id<"groups">): Promise<Doc<"memberProfiles">[]> {
  const rows = await ctx.db
    .query("memberProfiles")
    .withIndex("by_group_confirmed", (q) => q.eq("groupId", groupId).gt("eligibilityConfirmedAt", 0))
    .collect();
  return rows.filter((m) => m.memberRole !== "dependent" && !m.isDemo);
}

/** Activation employers, with how many staff have confirmed and the files sent so far. */
export const overview = query({
  args: {},
  handler: async (ctx) => {
    await requireAccess(ctx, "eligibility.view");
    const sites = RX_SITE_KEYS.map((key) => RX_SITES[key]).flatMap((site) =>
      site.activation && site.group ? [{ ...site, name: site.activation.employer, groupCode: site.group.code }] : [],
    );
    return await Promise.all(
      sites.map(async (site) => {
        const group = await groupByCode(ctx, site.groupCode);
        if (!group) return { site: site.key, path: site.path, name: site.name, group: null };
        // A large roster can exceed one query's read budget; count up to a cap.
        const CAP = 8000;
        const roster = await ctx.db
          .query("memberProfiles")
          .withIndex("by_group", (q) => q.eq("groupId", group._id))
          .take(CAP + 1);
        const confirmed = await confirmedMembers(ctx, group._id);
        const exports = await ctx.db
          .query("groupConfirmationExports")
          .withIndex("by_group_created", (q) => q.eq("groupId", group._id))
          .order("desc")
          .take(20);
        return {
          site: site.key,
          path: site.path,
          name: site.name,
          group: { _id: group._id, name: group.name, status: group.status, hasBroker: !!(group.brokerId || group.brokerTrackingCode) },
          rosterCount: Math.min(roster.filter((m) => m.memberRole !== "dependent").length, CAP),
          rosterCapped: roster.length > CAP,
          confirmedCount: confirmed.length,
          unreportedCount: confirmed.filter((m) => !m.confirmationExportId).length,
          lastConfirmedAt: confirmed.reduce((max, m) => Math.max(max, m.eligibilityConfirmedAt ?? 0), 0) || null,
          // Saved cards for keeping coverage after leaving (convex/portability.ts).
          keepCoverage: site.activation?.keepCoverageOnCard ? await keepCoverageCounts(ctx, group._id) : null,
          exports: await Promise.all(
            exports.map(async (e) => ({
              _id: e._id,
              kind: e.kind,
              fileName: e.fileName,
              rowCount: e.rowCount,
              createdAt: e.createdAt,
              url: await ctx.storage.getUrl(e.storageId),
            })),
          ),
        };
      }),
    );
  },
});

export const rowsForExport = internalQuery({
  args: { groupId: v.id("groups"), kind: v.union(v.literal("delta"), v.literal("full")) },
  handler: async (ctx, { groupId, kind }) => {
    const group = await ctx.db.get(groupId);
    if (!group) throw new ConvexError("Group not found.");
    const confirmed = await confirmedMembers(ctx, groupId);
    const rows = kind === "delta" ? confirmed.filter((m) => !m.confirmationExportId) : confirmed;
    rows.sort((a, b) => (a.eligibilityConfirmedAt ?? 0) - (b.eligibilityConfirmedAt ?? 0));
    return { groupCode: group.groupCode, rows };
  },
});

export const recordExport = internalMutation({
  args: {
    groupId: v.id("groups"),
    kind: v.union(v.literal("delta"), v.literal("full")),
    fileName: v.string(),
    storageId: v.id("_storage"),
    rowCount: v.number(),
    sha256: v.string(),
    createdBy: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("groupConfirmationExports", { ...args, createdAt: Date.now() });
  },
});

/** Mark members as reported in a file. Only the first file that carries a person counts. */
export const markReported = internalMutation({
  args: { exportId: v.id("groupConfirmationExports"), memberIds: v.array(v.id("memberProfiles")) },
  handler: async (ctx, { exportId, memberIds }) => {
    let marked = 0;
    for (const id of memberIds) {
      const member = await ctx.db.get(id);
      if (member && !member.confirmationExportId) {
        await ctx.db.patch(id, { confirmationExportId: exportId });
        marked++;
      }
    }
    return marked;
  },
});

/**
 * Build, store and record a return file. A delta with nobody new returns
 * `{ rowCount: 0 }` and stores nothing.
 */
export const generate = action({
  args: { groupId: v.id("groups"), kind: v.union(v.literal("delta"), v.literal("full")) },
  handler: async (
    ctx,
    { groupId, kind },
  ): Promise<{ rowCount: number; exportId?: Id<"groupConfirmationExports">; fileName?: string; url?: string | null }> => {
    const identity = await requireAccessAction(ctx, "eligibility.manage");
    const { groupCode, rows } = await ctx.runQuery(internal.admin.groupConfirmations.rowsForExport, { groupId, kind });
    if (kind === "delta" && rows.length === 0) return { rowCount: 0 };

    const csv = returnFileCsv(rows);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const fileName = `${groupCode}_eligibility_confirmations_${kind}_${stamp}.csv`;
    const storageId = await ctx.storage.store(new Blob([csv], { type: "text/csv" }));
    const exportId = await ctx.runMutation(internal.admin.groupConfirmations.recordExport, {
      groupId,
      kind,
      fileName,
      storageId,
      rowCount: rows.length,
      sha256: await sha256(csv),
      createdBy: identity.clerkUserId,
    });
    const ids = rows.map((r) => r._id);
    for (let i = 0; i < ids.length; i += 500) {
      await ctx.runMutation(internal.admin.groupConfirmations.markReported, { exportId, memberIds: ids.slice(i, i + 500) });
    }
    return { rowCount: rows.length, exportId, fileName, url: await ctx.storage.getUrl(storageId) };
  },
});
