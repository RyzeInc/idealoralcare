import { isRxSitePath } from "./rx/routes";
export const ASSURE_ORIGIN = "https://www.assurevantage.com";
export const LEGACY_ORIGIN = "https://www.getidealoh.com";
/** Clerk's primary domain since November 18, 2026: credentials are entered here. */
export const PRIMARY_AUTH_ORIGIN = ASSURE_ORIGIN;
/** getidealoh.com is the Clerk satellite; its visitors sign in on the primary and return. */
export const SATELLITE_ORIGINS = [LEGACY_ORIGIN, "https://getidealoh.com"];

function normalizeHost(host: string | null | undefined) {
  return host?.toLowerCase().replace(/\.$/, "");
}

/** The AssureVantage brand host. */
export function domainSite(host: string | null | undefined) {
  const hostname = normalizeHost(host);
  if (hostname === "assurevantage.com" || hostname === "www.assurevantage.com") {
    return { slug: "assurevantage", origin: ASSURE_ORIGIN, hostname: "www.assurevantage.com", clerkDomain: "assurevantage.com" };
  }
  return null;
}

/** The legacy Ideal host, served as Clerk's satellite. */
export function isLegacyHost(host: string | null | undefined) {
  const hostname = normalizeHost(host);
  return hostname === "getidealoh.com" || hostname === "www.getidealoh.com";
}

/**
 * NEXT_PUBLIC_CLERK_TOPOLOGY=split: each domain is the primary of its own Clerk
 * app (getidealoh.com = the original instance, assurevantage.com = a second
 * app), so no sign-in ever crosses domains. Unset keeps the November 18 layout
 * (assurevantage.com primary, getidealoh.com satellite) until the cutover.
 * NEXT_PUBLIC_ so server, proxy and browser bundles agree; it is fixed at build.
 */
export function isSplitClerk() {
  return process.env.NEXT_PUBLIC_CLERK_TOPOLOGY === "split";
}

/**
 * Per-host Clerk keys. getidealoh.com and every non-brand host (localhost,
 * *.vercel.app) use the default NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY /
 * CLERK_SECRET_KEY pair; assurevantage.com uses its own app's pair. Dynamic
 * secret keys only reach auth()/currentUser() when CLERK_ENCRYPTION_KEY is set.
 */
export function clerkKeysForHost(host: string | null | undefined) {
  if (!isSplitClerk() || !domainSite(host)) return {};
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY_ASSURE;
  const secretKey = process.env.CLERK_SECRET_KEY_ASSURE;
  if (!publishableKey || !secretKey)
    throw new Error(
      "NEXT_PUBLIC_CLERK_TOPOLOGY=split requires NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY_ASSURE and CLERK_SECRET_KEY_ASSURE for assurevantage.com",
    );
  return { publishableKey, secretKey };
}

export function domainClerkOptions(host: string | null | undefined) {
  if (isLegacyHost(host)) {
    if (isSplitClerk())
      return { signInUrl: "/health/sign-in", signUpUrl: "/health/sign-up" };
    return {
      isSatellite: true,
      domain: "getidealoh.com",
      signInUrl: `${PRIMARY_AUTH_ORIGIN}/assurevantage/sign-in`,
      signUpUrl: `${PRIMARY_AUTH_ORIGIN}/assurevantage/sign-up`,
    };
  }
  const site = domainSite(host);
  if (!site) return {};
  return { signInUrl: `/${site.slug}/sign-in`, signUpUrl: `/${site.slug}/sign-up` };
}

/** Keep visible path-based routes so existing links/cart/site params agree. */
export function domainEntryPath(host: string, pathname: string): string | null {
  const site = domainSite(host);
  if (!site) return null;
  if (pathname === "/assurevantage") return "/";
  if (pathname === "/newideal/checkout") return "/assurevantage/program-checkout";
  if (pathname === "/newideal/success") return "/assurevantage/program-success";
  if (pathname === "/health" || pathname.startsWith("/health/")) return `/${site.slug}${pathname.slice(7)}`;
  return null;
}

/** Staff consoles sign in through the AssureVantage Clerk app; getidealoh.com has no staff accounts. */
export function isStaffPath(pathname: string): boolean {
  return ["/admin", "/partner", "/access"].some(
    (root) => pathname === root || pathname.startsWith(`${root}/`),
  );
}

/** Every AssureVantage page, including sign-in, checkout and the Rx sites (/MMARX, /AllStaff), belongs on assurevantage.com. */
export function marketingRedirectOrigin(host: string, pathname: string): string | null {
  if (!isLegacyHost(host)) return null;
  if (isSplitClerk() && isStaffPath(pathname)) return ASSURE_ORIGIN;
  if (
    pathname !== "/assurevantage" &&
    !pathname.startsWith("/assurevantage/") &&
    !isRxSitePath(pathname)
  )
    return null;
  return ASSURE_ORIGIN;
}
