import type { Metadata } from "next";
import { ASSURE_URL } from "@/lib/assure-content";
import { rxHref, type RxPage } from "./routes";
import { DEFAULT_RX_SITE, RX_SITES, rxSiteMonthlyCents, type RxSiteKey } from "@/convex/lib/rxSites";
import { RX_MONTHLY_CENTS } from "@/convex/lib/productSlugs";
import { formatPrice } from "@/lib/health-plans/types";
import { RX_FORMULARY_COUNT } from "@/convex/lib/rxBrand";

/** Stands in for the site's monthly price in page copy below. */
const MONTHLY = "{monthly}";

const PAGES: Partial<Record<RxPage, { title: string; description: string; noindex?: boolean }>> = {
  home: {
    title: `AssureVantage Rx — ${RX_FORMULARY_COUNT} medications at $0 for your household`,
    description:
      `AssureVantage Rx, powered by RxValet: ${RX_FORMULARY_COUNT} medications and strengths at $0, 90-day mail order from $14.95, insulin and GLP-1 member pricing — one ${MONTHLY}/month membership for your whole household.`,
  },
  medications: {
    title: "$0 Medication List — AssureVantage Rx",
    description:
      "Search the AssureVantage Rx $0 Enhanced Medication Formulary: acute, preventive and routine medications at no cost, with retail and mail-order quantities.",
  },
  "glp-1": {
    title: "GLP-1 Weight-Loss Program Prices — AssureVantage Rx",
    description:
      "Compare GLP-1 member prices by dose: compounded semaglutide from $99/mo and tirzepatide from $149/mo, plus FDA-approved brands at one flat monthly price, shipping included.",
  },
  checkout: {
    title: "Enroll — AssureVantage Rx",
    description: "Enroll your household in AssureVantage Rx, powered by RxValet.",
    noindex: true,
  },
  activate: {
    title: "Activate through payroll — AssureVantage Rx",
    description: "Activate your AssureVantage Rx membership with the employee ID your HR department assigned. Paid through payroll deduction.",
    noindex: true,
  },
  success: {
    title: "Welcome — AssureVantage Rx",
    description: "Your AssureVantage Rx enrollment.",
    noindex: true,
  },
  terms: {
    title: "Membership Terms — AssureVantage Rx",
    description: "AssureVantage Rx membership terms and non-insurance disclosure.",
  },
  privacy: {
    title: "Privacy Policy — AssureVantage Rx",
    description: "How information is used to operate and support AssureVantage Rx membership.",
  },
  "sign-in": {
    title: "Member sign in — AssureVantage Rx",
    description: "Sign in to your AssureVantage Rx member account: your pharmacy card, medication checker and billing.",
    noindex: true,
  },
  dashboard: {
    title: "My account — AssureVantage Rx",
    description: "Your AssureVantage Rx member card, medications and billing.",
    noindex: true,
  },
  "sso-callback": {
    title: "Secure sign-in — AssureVantage Rx",
    description: "Completing your secure sign-in.",
    noindex: true,
  },
};

/**
 * Page metadata for an Rx site. A client site names its client after the
 * program ("AssureVantage Rx for AllStaff") and is canonical at its own address.
 */
export function rxMetadata(page: RxPage, site: RxSiteKey = DEFAULT_RX_SITE): Metadata {
  const partner = RX_SITES[site].partner;
  const named = (text: string) =>
    partner ? text.replace("AssureVantage Rx", `AssureVantage Rx for ${partner.name}`) : text;
  const monthly = formatPrice(rxSiteMonthlyCents(RX_SITES[site], RX_MONTHLY_CENTS));
  const data = {
    ...PAGES[page]!,
    title: named(PAGES[page]!.title),
    description: PAGES[page]!.description.replaceAll(MONTHLY, monthly),
  };
  const url = new URL(rxHref(page, undefined, site), ASSURE_URL).href;
  return {
    title: { absolute: data.title },
    description: data.description,
    metadataBase: new URL(ASSURE_URL),
    alternates: { canonical: url },
    icons: { icon: "/rx/rxvalet-mark.png", apple: "/rx/rxvalet-mark.png" },
    robots: data.noindex ? { index: false, follow: false } : undefined,
    openGraph: {
      title: data.title,
      description: data.description,
      siteName: named("AssureVantage Rx"),
      url,
      images: [{ url: "/rx/glp1-consult.jpg", width: 1350, height: 860, alt: "AssureVantage Rx, powered by RxValet" }],
    },
    twitter: { card: "summary_large_image", title: data.title, description: data.description },
  };
}
