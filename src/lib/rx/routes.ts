import { safeReturnPath } from "@/lib/safe-redirect";

/**
 * AssureVantage Rx site map. The site lives only at assurevantage.com/MMARX —
 * an MMA-specific, standalone site reached by link. It never mentions or links
 * to the other AssureVantage memberships.
 */
export const RX_BASE = "/MMARX" as const;

export type RxPage =
  | "home"
  | "medications"
  | "glp-1"
  | "checkout"
  | "success"
  | "terms"
  | "privacy"
  | "sso-callback"
  | "sign-in"
  | "dashboard";

/** Path to an Rx page, optionally with a section anchor. */
export function rxHref(page: RxPage, hash?: string): string {
  const path = page === "home" ? RX_BASE : `${RX_BASE}/${page}`;
  return hash ? `${path}#${hash}` : path;
}

/** True for /MMARX and anything under it, in any letter case. */
export function isRxSitePath(pathname: string): boolean {
  return /^\/mmarx(?:\/|$)/i.test(pathname);
}

/** The canonical-case path for an /mmarx request typed in another case, or null. */
export function canonicalRxPath(pathname: string): string | null {
  if (!isRxSitePath(pathname) || pathname.startsWith(RX_BASE)) return null;
  return RX_BASE + pathname.slice(RX_BASE.length);
}

/** True for the signed-in Rx member pages, which the proxy sends to /MMARX/sign-in. */
export function isRxMemberPath(pathname: string): boolean {
  return /^\/mmarx\/dashboard(?:\/|$)/i.test(pathname);
}

/**
 * Where the Rx sign-in wizard sends a member afterwards: a path inside the Rx
 * site from ?redirect_url=, never another site or the sign-in page itself, and
 * otherwise the dashboard.
 */
export function rxAuthReturn(raw: string | null | undefined): string {
  const fallback = rxHref("dashboard");
  const path = safeReturnPath(raw, fallback);
  return isRxSitePath(path) && !/^\/mmarx\/(sign-in|sso-callback)(?:[/?#]|$)/i.test(path) ? path : fallback;
}
