import { v } from "convex/values";

/** UTM tags as recorded on an entry (lib/entryTracking.ts clips each to 100 characters). */
export const entryUtmValidator = v.object({
  source: v.optional(v.string()),
  medium: v.optional(v.string()),
  campaign: v.optional(v.string()),
  term: v.optional(v.string()),
  content: v.optional(v.string()),
});

/** A browser touch as it arrives from checkout or activation (see lib/entryTracking.ts). */
export const entryTouchValidator = v.object({
  url: v.string(),
  code: v.optional(v.string()),
  referrer: v.optional(v.string()),
  utm: v.optional(entryUtmValidator),
  at: v.number(),
});

/**
 * Where an enrollment came in, stored on enrollmentSessions and memberProfiles.
 * The touch plus what the server resolved from it: the group site and the
 * group the link belongs to. The group is a TAG — it does not move the member
 * out of the group they are filed under.
 */
export const entryRecordValidator = v.object({
  url: v.string(),
  code: v.optional(v.string()),
  referrer: v.optional(v.string()),
  utm: v.optional(entryUtmValidator),
  at: v.number(),
  /** Rx site key ("mmarx", "allstaff"; convex/lib/rxSites.ts) when the URL is on one. */
  groupSite: v.optional(v.string()),
  /** The group the link belongs to: the Rx site's client group, else the code's pinned group. */
  groupId: v.optional(v.id("groups")),
});
