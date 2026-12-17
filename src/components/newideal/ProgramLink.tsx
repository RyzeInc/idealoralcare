"use client";

import Link from "next/link";
import { assureProductName } from "@/lib/assure-content";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";
import { MAIN_BRAND, programLink } from "@/lib/program-brand";
import { rxHref } from "@/lib/rx/routes";
import { rxSiteForPath } from "@/convex/lib/rxSites";

export function useProgramBrand() {
  const pathname = usePathname();
  // The standalone Rx sites (/MMARX, /AllStaff) are sold under AssureVantage
  // too, but each keeps every link inside itself.
  const rx = rxSiteForPath(pathname);
  const rxSite = rx !== null;
  // Signing in on a payroll activation page (/AllStaff/activate) returns there,
  // not to the site's card checkout.
  const rxCheckoutPage =
    rx && /^\/activate(?:[/?#]|$)/i.test(pathname.slice(rx.path.length)) ? "activate" : "checkout";
  const mainBrand =
    rxSite || pathname === "/assurevantage" || pathname.startsWith("/assurevantage/");
  return {
    mainBrand,
    rxSite,
    /** The Rx site being viewed, when it is one. */
    rxSiteKey: rx?.key,
    name: mainBrand ? MAIN_BRAND.name : "Ideal Health",
    logo: mainBrand ? MAIN_BRAND.branding.logoUrl : "/newideal/logo.png",
    siteSlug: mainBrand ? MAIN_BRAND.slug : "newideal",
    productName: (name: string) => (mainBrand ? assureProductName(name) : name),
    link: (href: string) =>
      rxSite
        ? /^\/newideal\/checkout(?:\?|$)/.test(href)
          ? rxHref(rxCheckoutPage, undefined, rx?.key)
          : rxHref("home", undefined, rx?.key)
        : programLink(href, mainBrand),
  };
}

export function ProgramLink({ href, ...props }: ComponentProps<typeof Link>) {
  const brand = useProgramBrand();
  return (
    <Link
      {...props}
      href={typeof href === "string" ? brand.link(href) : href}
    />
  );
}
