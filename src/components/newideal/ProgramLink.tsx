"use client";

import Link from "next/link";
import { assureProductName } from "@/lib/assure-content";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";
import { MAIN_BRAND, programLink } from "@/lib/program-brand";
import { isRxSitePath, rxHref } from "@/lib/rx/routes";

export function useProgramBrand() {
  const pathname = usePathname();
  // The standalone Rx site (/MMARX) is sold under AssureVantage too, but keeps
  // every link inside itself.
  const rxSite = isRxSitePath(pathname);
  const mainBrand =
    rxSite || pathname === "/assurevantage" || pathname.startsWith("/assurevantage/");
  return {
    mainBrand,
    rxSite,
    name: mainBrand ? MAIN_BRAND.name : "Ideal Health",
    logo: mainBrand ? MAIN_BRAND.branding.logoUrl : "/newideal/logo.png",
    siteSlug: mainBrand ? MAIN_BRAND.slug : "newideal",
    productName: (name: string) => (mainBrand ? assureProductName(name) : name),
    link: (href: string) =>
      rxSite
        ? /^\/newideal\/checkout(?:\?|$)/.test(href)
          ? rxHref("checkout")
          : rxHref("home")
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
