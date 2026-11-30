/**
 * Which Clerk app a user, token or invitation belongs to.
 *
 * Once getidealoh.com and assurevantage.com run separate Clerk apps, each app
 * has its own secret key. Before the cutover both issuers belong to the one
 * original app, so CLERK_SECRET_KEY_ASSURE is unset and everything falls back to
 * CLERK_SECRET_KEY. Setting CLERK_SECRET_KEY_ASSURE on the Convex deployment is
 * what switches AssureVantage calls to the second app.
 */

const ASSURE_ISSUER_HOSTS = new Set([
  "clerk.assurevantage.com",
  "clerk.www.assurevantage.com",
]);

function issuerHost(issuer: string | null | undefined): string | null {
  if (!issuer) return null;
  try {
    return new URL(issuer).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Secret for the AssureVantage Clerk app (staff, brokers, AssureVantage members). */
export function assureClerkSecret(): string | undefined {
  return process.env.CLERK_SECRET_KEY_ASSURE || process.env.CLERK_SECRET_KEY;
}

/** Secret for the original Clerk app (getidealoh.com members and legacy employers). */
export function legacyClerkSecret(): string | undefined {
  return process.env.CLERK_SECRET_KEY;
}

/** Secret for the app that issued a token: the issuer part of a Clerk issuer URL. */
export function clerkSecretForIssuer(
  issuer: string | null | undefined,
): string | undefined {
  const host = issuerHost(issuer);
  return host && ASSURE_ISSUER_HOSTS.has(host)
    ? assureClerkSecret()
    : legacyClerkSecret();
}

/** Whether a Convex tokenIdentifier was issued by the AssureVantage Clerk app's domain. */
export function isAssureTokenIdentifier(tokenIdentifier: string): boolean {
  const separator = tokenIdentifier.lastIndexOf("|");
  const host = separator < 0 ? null : issuerHost(tokenIdentifier.slice(0, separator));
  return !!host && ASSURE_ISSUER_HOSTS.has(host);
}

/** Convex tokenIdentifier is "<issuer>|<clerk user id>". */
export function clerkSecretForTokenIdentifier(
  tokenIdentifier: string,
): string | undefined {
  const separator = tokenIdentifier.lastIndexOf("|");
  return clerkSecretForIssuer(
    separator < 0 ? null : tokenIdentifier.slice(0, separator),
  );
}
