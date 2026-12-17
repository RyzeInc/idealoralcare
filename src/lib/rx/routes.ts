import { safeReturnPath } from "@/lib/safe-redirect";
import {
  DEFAULT_RX_SITE,
  RX_SITES,
  rxSiteForPath,
  type RxSiteKey,
} from "@/convex/lib/rxSites";

/**
 * AssureVantage Rx site map. Each client's site lives only at its own address
 * on assurevantage.com (/MMARX, /AllStaff; see convex/lib/rxSites.ts) — a
 * standalone site reached by link. It never mentions or links to the other
 * AssureVantage memberships, or to another client's Rx site.
 */
export const RX_BASE = RX_SITES[DEFAULT_RX_SITE].path;

export type RxPage =
  | "home"
  | "medications"
  | "glp-1"
  | "checkout"
  | "activate"
  | "success"
  | "terms"
  | "privacy"
  | "sso-callback"
  | "sign-in"
  | "dashboard";

/** Path to an Rx page on a site (the MMA site unless named), optionally with a section anchor. */
export function rxHref(page: RxPage, hash?: string, site: RxSiteKey = DEFAULT_RX_SITE): string {
  const base = RX_SITES[site].path;
  const path = page === "home" ? base : `${base}/${page}`;
  return hash ? `${path}#${hash}` : path;
}

/** True for any Rx site (/MMARX, /AllStaff, …) and anything under it, in any letter case. */
export function isRxSitePath(pathname: string): boolean {
  return rxSiteForPath(pathname) !== null;
}

/** The canonical-case path for an Rx site request typed in another case, or null. */
export function canonicalRxPath(pathname: string): string | null {
  const site = rxSiteForPath(pathname);
  if (!site || pathname.startsWith(site.path)) return null;
  return site.path + pathname.slice(site.path.length);
}

/** True for the signed-in Rx member pages, which the proxy sends to that site's sign-in. */
export function isRxMemberPath(pathname: string): boolean {
  const site = rxSiteForPath(pathname);
  return !!site && /^\/dashboard(?:\/|$)/i.test(pathname.slice(site.path.length));
}

/**
 * Where the Rx sign-in wizard sends a member afterwards: a path inside the
 * same Rx site from ?redirect_url=, never another site or the sign-in page
 * itself, and otherwise that site's dashboard.
 */
export function rxAuthReturn(raw: string | null | undefined, site: RxSiteKey = DEFAULT_RX_SITE): string {
  const fallback = rxHref("dashboard", undefined, site);
  const path = safeReturnPath(raw, fallback);
  if (rxSiteForPath(path)?.key !== site) return fallback;
  const rest = path.slice(RX_SITES[site].path.length);
  return /^\/(sign-in|sso-callback)(?:[/?#]|$)/i.test(rest) ? fallback : path;
}
