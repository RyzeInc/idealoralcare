"use client";

import { usePathname } from "next/navigation";
import { DEFAULT_RX_SITE, RX_SITES, rxSiteForPath, type RxSiteConfig } from "@/convex/lib/rxSites";
import { rxHref, type RxPage } from "@/lib/rx/routes";

/**
 * The Rx site being viewed (/MMARX, /AllStaff, …), read from the address, and
 * a link builder that keeps every link inside it.
 */
export function useRxSite(): {
  site: RxSiteConfig;
  href: (page: RxPage, hash?: string) => string;
} {
  const site = rxSiteForPath(usePathname() ?? "") ?? RX_SITES[DEFAULT_RX_SITE];
  return { site, href: (page, hash) => rxHref(page, hash, site.key) };
}
