"use client";

import { useEffect } from "react";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { rxSiteForPath } from "@/convex/lib/rxSites";
import {
  ENTRY_COOKIE,
  ENTRY_MAX_AGE_SECONDS,
  buildEntryTouch,
  decodeEntry,
  encodeEntry,
  shouldReplaceEntry,
} from "@/convex/lib/entryTracking";

const SESSION_KEY = "ideal-visit-session";
const SENT_PREFIX = "ideal-visit-sent:";
/** Staff portals are never an enrollment entry. */
const UNTRACKED = /^\/(admin|partner|employer|access|debug)(\/|$)/;

/** The first page of this tab's visit has been considered for the entry cookie. */
let landingRecorded = false;

function visitSessionId(sentKey: string): string | null {
  try {
    const sessionId = window.sessionStorage.getItem(SESSION_KEY) ?? crypto.randomUUID();
    window.sessionStorage.setItem(SESSION_KEY, sessionId);
    if (window.sessionStorage.getItem(sentKey)) return null;
    window.sessionStorage.setItem(sentKey, "1");
    return sessionId;
  } catch {
    // Private browsing or storage disabled — record the visit anyway rather
    // than losing it; the server dedupes on session id where it can.
    return "";
  }
}

function beacon(payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  try {
    // sendBeacon survives the page being navigated away from; fetch may not.
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/track/rep-visit", new Blob([body], { type: "application/json" }));
    } else {
      void fetch("/api/track/rep-visit", {
        method: "POST",
        body,
        headers: { "Content-Type": "application/json" },
        keepalive: true,
      });
    }
  } catch {
    // Best-effort by design.
  }
}

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? match[1] : null;
}

/**
 * Measures how people arrive, on every page:
 *
 *   - a one-shot visit beacon when a visitor lands on a page carrying a rep
 *     code (`?ref=CODE`). The vanity-URL entry point (`/{slug}`) is recorded
 *     server-side in src/proxy.ts instead;
 *   - a one-shot visit beacon on an Rx site (assurevantage.com/MMARX,
 *     /AllStaff; convex/lib/rxSites.ts), counted against its group and code;
 *   - the entry cookie (`ideal_entry`): the URL, code, referrer and UTM tags
 *     this visitor came in through, which checkout and activation copy onto
 *     the enrollment. See convex/lib/entryTracking.ts for when it is replaced.
 *
 * Visit beacons are deduped per (session, code or site) via sessionStorage, so
 * a visitor clicking around counts as one visit rather than one per page.
 * Client-side dedupe is a courtesy, not a guarantee; `repLinkVisits` also
 * stores the session id so reads can dedupe properly.
 */
export function RepVisitTracker() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const params = useParams();

  // Rep-code visits.
  useEffect(() => {
    if (pathname?.startsWith("/employer") || pathname?.startsWith("/admin/eligibility")) return;
    const code = searchParams?.get("ref");
    if (!code) return;
    const sessionId = visitSessionId(SENT_PREFIX + code);
    if (sessionId === null) return;
    beacon({
      code,
      siteSlug: typeof params?.siteSlug === "string" ? params.siteSlug : undefined,
      path: pathname ?? "/",
      referrer: document.referrer || undefined,
      sessionId: sessionId || undefined,
    });
  }, [searchParams, pathname, params]);

  // Rx site visits (/MMARX, /AllStaff).
  useEffect(() => {
    const site = rxSiteForPath(pathname ?? "");
    if (!site) return;
    const sessionId = visitSessionId(`${SENT_PREFIX}site:${site.key}`);
    if (sessionId === null) return;
    beacon({
      groupSite: site.key,
      path: pathname,
      referrer: document.referrer || undefined,
      sessionId: sessionId || undefined,
    });
  }, [pathname]);

  // Entry cookie: the landing page of each visit, and any later page that
  // carries a code or campaign tags.
  useEffect(() => {
    if (!pathname || UNTRACKED.test(pathname)) return;
    const search = searchParams?.toString() ?? "";
    const tagged = !!searchParams?.get("ref") || [...(searchParams?.keys() ?? [])].some((k) => k.startsWith("utm_"));
    if (landingRecorded && !tagged) return;
    landingRecorded = true;
    try {
      const now = Date.now();
      const next = buildEntryTouch({
        pathname,
        search,
        referrer: document.referrer,
        ownHost: window.location.hostname,
        now,
      });
      if (!shouldReplaceEntry(decodeEntry(readCookie(ENTRY_COOKIE)), next, now)) return;
      const secure = window.location.protocol === "https:" ? ";Secure" : "";
      document.cookie = `${ENTRY_COOKIE}=${encodeEntry(next)};path=/;max-age=${ENTRY_MAX_AGE_SECONDS};SameSite=Lax${secure}`;
    } catch {
      // Best-effort: a missing entry costs a data point, never a sale.
    }
  }, [pathname, searchParams]);

  return null;
}
