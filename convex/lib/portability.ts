/**
 * KEEP YOUR COVERAGE — Aflac-style portability for payroll members.
 *
 * A member whose employer pays through payroll deduction may save a card. It
 * is never charged while the employer pays. When the employer's eligibility
 * file (or its daily term-date check) ends their coverage, the membership
 * continues on the card at the price they agreed to instead of ending, and
 * the first charge comes no sooner than CONTINUATION_NOTICE_DAYS after we
 * email them (owner, December 17, 2026: optional for the member, continue
 * automatically, AllStaff first — see `keepCoverageOnCard` in lib/rxSites.ts).
 *
 * The hook below is called by admin/eligibility.ts before it terminates a
 * primary member; the Stripe work happens in portabilityNode.ts.
 */

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { rxSiteWithGroupCode, type RxSiteConfig } from "./rxSites";

/** Days between the continuation email and the first charge to the card. */
export const CONTINUATION_NOTICE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Bump when the wording below changes; each saved card records the version it was agreed under. */
export const KEEP_COVERAGE_CONSENT_VERSION = "keep-coverage-2026-12-17";

/** Exactly what the member agrees to when they save a card. */
export function keepCoverageConsent(employer: string, monthly: string): string {
  return (
    `Save this card for my AssureVantage Rx membership. It will not be charged while ${employer} pays through ` +
    `payroll deduction. If my ${employer} payroll coverage ends, my membership continues and this card is charged ` +
    `${monthly} a month until I cancel. AssureVantage will email me at least ${CONTINUATION_NOTICE_DAYS} days before ` +
    `the first charge, and I can cancel any time before then, or later, by contacting Member Services.`
  );
}

/**
 * When the card is first charged: the day after employer coverage ends, but
 * never sooner than CONTINUATION_NOTICE_DAYS from now (the notice goes out now).
 */
export function continuationFirstChargeAt(employerCoverageEndedOn: string | undefined, now: number): number {
  const ended = employerCoverageEndedOn ? Date.parse(`${employerCoverageEndedOn}T00:00:00Z`) : NaN;
  const dayAfter = Number.isFinite(ended) ? ended + DAY_MS : now;
  return Math.max(dayAfter, now + CONTINUATION_NOTICE_DAYS * DAY_MS);
}

type ReadCtx = QueryCtx | MutationCtx;

/** The Rx site whose members may keep their coverage on a card, for a group, or null. */
export function keepCoverageSiteForGroup(group: Pick<Doc<"groups">, "groupCode"> | null): RxSiteConfig | null {
  const site = rxSiteWithGroupCode(group?.groupCode);
  return site?.activation?.keepCoverageOnCard ? site : null;
}

/** The member's current saved-card record (anything but removed), newest first. */
export async function currentPortableCoverage(ctx: ReadCtx, memberProfileId: Doc<"memberProfiles">["_id"]) {
  const rows = await ctx.db
    .query("portableCoverage")
    .withIndex("by_member", (q) => q.eq("memberProfileId", memberProfileId))
    .collect();
  return rows.filter((r) => r.status !== "removed").sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}

/**
 * Called before an eligibility termination of a primary member. Returns true
 * when the member keeps their coverage on their saved card instead — the
 * caller must then not terminate them (or their household).
 */
export async function continueCoverageInsteadOfTermination(
  ctx: MutationCtx,
  member: Doc<"memberProfiles">,
  terminationDate: string,
  now: number,
): Promise<boolean> {
  if (member.memberRole === "dependent") return false;
  const row = await currentPortableCoverage(ctx, member._id);
  if (!row || row.status === "failed") return false;

  if (row.status === "saved") {
    await ctx.db.patch(row._id, { status: "continuing", employerCoverageEndedOn: terminationDate, updatedAt: now });
    await ctx.db.insert("memberActivities", {
      memberProfileId: member._id,
      siteId: member.siteId,
      groupId: member.groupId,
      activityType: "status_changed",
      title: "Employer coverage ended — continuing on saved card",
      description: `Employer coverage ended ${terminationDate}. Membership continues on the saved card ending ${row.cardLast4 ?? "????"}; the member is emailed before the first charge.`,
      actorType: "system",
      createdAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.portabilityNode.startContinuation, { portableCoverageId: row._id });
  }

  // Continuing or continued: the member is not terminated. The employer's end
  // date lives on the saved-card record; clearing it here keeps the daily
  // term-date check and vendor files from treating them as ended.
  if (member.terminationDate) await ctx.db.patch(member._id, { terminationDate: undefined, updatedAt: now });
  return true;
}
