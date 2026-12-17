/**
 * ENTRY TRACKING — which URL a person came in through.
 *
 * Every enrollment records its "entry": the landing URL, the tracking code
 * that link carried, the external referrer and any UTM tags. With the group
 * the link belongs to (resolved in Convex, see lib/entryRecords.ts) this is
 * what lets the business answer "which URL did this member come through, for
 * which group, credited to whom" for every sale on every site.
 *
 * The touch lives in a 90-day first-party cookie (`ideal_entry`) written by
 * the browser on landing (src/components/providers/RepVisitTracker.tsx) and by
 * the proxy on a rep vanity redirect (whose original path the browser never
 * sees). Checkout reads the cookie and carries it through Stripe metadata to
 * the enrollment session and member record.
 *
 * Replacement rule — the deliberate link wins, browsing never erases it:
 *   - no entry yet, or the old one is past 90 days  → record this landing;
 *   - a tracked landing (code, UTM tags or an Rx site) with a different
 *     code/site/campaign than the stored one        → replace it;
 *   - anything else (typing the address, a search
 *     result, returning from Stripe or sign-in)      → keep the stored entry.
 *
 * Pure functions only: imported by the edge proxy, the browser and Convex.
 */

import { rxSiteForPath } from "./rxSites";

export const ENTRY_COOKIE = "ideal_entry";
export const ENTRY_MAX_AGE_SECONDS = 60 * 60 * 24 * 90; // same window as the ideal_ref cookie

export interface EntryUtm {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
}

export interface EntryTouch {
  /** Path and query they landed on: "/AllStaff", "/?ref=100001&utm_source=fb". */
  url: string;
  /** Tracking code the link carried (vanity URL, ?ref=, or the group site's code). */
  code?: string;
  /** External referrer, host and path only (never its query string). */
  referrer?: string;
  utm?: EntryUtm;
  /** When this entry was recorded, ms since epoch. */
  at: number;
}

const LIMIT = { url: 300, code: 40, referrer: 200, utm: 100 } as const;
const UTM_KEYS = ["source", "medium", "campaign", "term", "content"] as const;

const clip = (value: unknown, max: number): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};

/** Host + path of an external referrer, or undefined when it is this site (or unparseable). */
export function externalReferrer(referrer: string | null | undefined, ownHost: string | null | undefined): string | undefined {
  if (!referrer) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(referrer);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const own = (ownHost ?? "").toLowerCase().replace(/^www\./, "");
  if (own && host === own) return undefined;
  // The query string can hold search terms or personal data; keep host and path.
  return clip(`${host}${parsed.pathname === "/" ? "" : parsed.pathname}`, LIMIT.referrer);
}

/** Build the touch for a landing. `search` may include or omit the leading "?". */
export function buildEntryTouch(input: {
  pathname: string;
  search?: string | null;
  referrer?: string | null;
  ownHost?: string | null;
  code?: string | null;
  now: number;
}): EntryTouch {
  const search = input.search ? (input.search.startsWith("?") ? input.search : `?${input.search}`) : "";
  const params = new URLSearchParams(search);
  const utm: EntryUtm = {};
  for (const key of UTM_KEYS) {
    const value = clip(params.get(`utm_${key}`), LIMIT.utm);
    if (value) utm[key] = value;
  }
  const code =
    clip(input.code, LIMIT.code) ??
    clip(params.get("ref"), LIMIT.code) ??
    (rxSiteForPath(input.pathname)?.repCode || undefined);
  const referrer = externalReferrer(input.referrer, input.ownHost);
  const touch: EntryTouch = { url: clip(`${input.pathname || "/"}${search}`, LIMIT.url) ?? "/", at: input.now };
  if (code) touch.code = code;
  if (referrer) touch.referrer = referrer;
  if (Object.keys(utm).length) touch.utm = utm;
  return touch;
}

/** True when the landing came through something deliberate: a code, UTM tags or an Rx client site. */
export function isTrackedTouch(touch: EntryTouch): boolean {
  return Boolean(touch.code || touch.utm || rxSiteForPath(touch.url));
}

function entryKey(touch: EntryTouch): string {
  return [
    (touch.code ?? "").toUpperCase(),
    rxSiteForPath(touch.url)?.key ?? "",
    touch.utm?.source ?? "",
    touch.utm?.campaign ?? "",
  ].join("|");
}

export function isEntryExpired(touch: EntryTouch, now: number): boolean {
  return now - touch.at > ENTRY_MAX_AGE_SECONDS * 1000;
}

/** Whether `next` should replace the stored entry. See the rule at the top of this file. */
export function shouldReplaceEntry(existing: EntryTouch | null, next: EntryTouch, now: number): boolean {
  if (!existing || isEntryExpired(existing, now)) return true;
  if (!isTrackedTouch(next)) return false;
  return entryKey(existing) !== entryKey(next);
}

/** Validate and clip anything claiming to be a touch. Returns null for junk. */
export function sanitizeEntry(value: unknown): EntryTouch | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const url = clip(raw.url, LIMIT.url);
  if (!url || !url.startsWith("/") || url.startsWith("//")) return null;
  const at = typeof raw.at === "number" && Number.isFinite(raw.at) && raw.at > 0 ? Math.floor(raw.at) : null;
  if (at === null) return null;
  const touch: EntryTouch = { url, at };
  const code = clip(raw.code, LIMIT.code);
  if (code) touch.code = code;
  const referrer = clip(raw.referrer, LIMIT.referrer);
  if (referrer) touch.referrer = referrer;
  if (raw.utm && typeof raw.utm === "object") {
    const utm: EntryUtm = {};
    for (const key of UTM_KEYS) {
      const v = clip((raw.utm as Record<string, unknown>)[key], LIMIT.utm);
      if (v) utm[key] = v;
    }
    if (Object.keys(utm).length) touch.utm = utm;
  }
  return touch;
}

/** Cookie value for a touch. */
export function encodeEntry(touch: EntryTouch): string {
  return encodeURIComponent(JSON.stringify(touch));
}

/** Read a cookie value (or Stripe metadata JSON) back into a touch, or null. */
export function decodeEntry(raw: string | null | undefined): EntryTouch | null {
  if (!raw) return null;
  try {
    const text = raw.startsWith("%7B") || raw.startsWith("%7b") ? decodeURIComponent(raw) : raw;
    return sanitizeEntry(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * The touch as one Stripe metadata value (Stripe caps each at 500 characters).
 * Drops the least useful detail first: referrer path, then UTM term/content,
 * then shortens the URL.
 */
export function entryForStripe(touch: EntryTouch | null): string {
  if (!touch) return "";
  let t: EntryTouch = { ...touch, utm: touch.utm ? { ...touch.utm } : undefined };
  const fits = () => JSON.stringify(t).length <= 500;
  if (!fits() && t.referrer) t = { ...t, referrer: t.referrer.split("/")[0] };
  if (!fits() && t.utm) {
    const rest: EntryUtm = { source: t.utm.source, medium: t.utm.medium, campaign: t.utm.campaign };
    for (const key of UTM_KEYS) if (rest[key] === undefined) delete rest[key];
    t = { ...t, utm: Object.keys(rest).length ? rest : undefined };
  }
  if (!fits()) t = { ...t, url: t.url.slice(0, Math.max(1, 500 - (JSON.stringify(t).length - t.url.length))) };
  if (!t.utm) delete t.utm;
  return fits() ? JSON.stringify(t) : JSON.stringify({ url: t.url.split("?")[0].slice(0, 200), code: t.code, at: t.at });
}
