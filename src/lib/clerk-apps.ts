import { domainSite } from "./site-domains";

/**
 * getidealoh.com members live in the original Clerk app ("legacy"); staff,
 * brokers and AssureVantage members live in the AssureVantage app. Until the
 * apps are split CLERK_SECRET_KEY_ASSURE is unset and both names resolve to
 * the one original secret.
 */
export type ClerkApp = "legacy" | "assure";

/** The app whose users sign in on this host. */
export function clerkAppForHost(host: string | null | undefined): ClerkApp {
  return domainSite(host) ? "assure" : "legacy";
}

export function clerkSecretForApp(app: ClerkApp): string | undefined {
  return app === "assure"
    ? process.env.CLERK_SECRET_KEY_ASSURE || process.env.CLERK_SECRET_KEY
    : process.env.CLERK_SECRET_KEY;
}

export function otherClerkApp(app: ClerkApp): ClerkApp {
  return app === "assure" ? "legacy" : "assure";
}

/** Apps to try for a lookup: the host's own first, then the other when it is a distinct app. */
export function clerkSecretsForHost(
  host: string | null | undefined,
): Array<{ app: ClerkApp; secret: string }> {
  const first = clerkAppForHost(host);
  const apps = [first, otherClerkApp(first)];
  const seen = new Set<string>();
  const result: Array<{ app: ClerkApp; secret: string }> = [];
  for (const app of apps) {
    const secret = clerkSecretForApp(app);
    if (secret && !seen.has(secret)) {
      seen.add(secret);
      result.push({ app, secret });
    }
  }
  return result;
}
