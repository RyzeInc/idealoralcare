import { headers } from "next/headers";
import { ClerkProvider } from "@clerk/nextjs";
import type { ReactNode } from "react";
import {
  ASSURE_ORIGIN,
  clerkKeysForHost,
  domainClerkOptions,
  domainSite,
  isSplitClerk,
  SATELLITE_ORIGINS,
} from "@/lib/site-domains";

export async function DomainClerkProvider({ children }: { children: ReactNode }) {
  const host = (await headers()).get("host");
  const site = domainSite(host);
  const options = domainClerkOptions(host);
  // Only the publishable key reaches the browser; the secret key stays in the proxy.
  const { publishableKey } = clerkKeysForHost(host) as { publishableKey?: string };
  const basePath = site ? `${site.origin}/${site.slug}` : "/health";
  return <ClerkProvider dynamic
    signInUrl="/health/sign-in" signUpUrl="/health/sign-up"
    {...options}
    publishableKey={publishableKey}
    // Two apps in split mode: sign-in never crosses domains, so no cross-origin return is trusted.
    allowedRedirectOrigins={isSplitClerk() ? undefined : [ASSURE_ORIGIN, ...SATELLITE_ORIGINS]}
    signInFallbackRedirectUrl={`${basePath}/dashboard`}
    signUpFallbackRedirectUrl={`${basePath}/dashboard`}>
    {children}
  </ClerkProvider>;
}
