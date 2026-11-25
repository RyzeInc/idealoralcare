import type { Metadata } from "next";
import { ASSURE_URL } from "@/lib/assure-content";
import { rxHref, type RxPage } from "./routes";

const PAGES: Partial<Record<RxPage, { title: string; description: string; noindex?: boolean }>> = {
  home: {
    title: "AssureVantage Rx — 1,000+ medications at $0 for your household",
    description:
      "AssureVantage Rx, powered by RxValet: over 1,000 prescriptions at $0, 90-day mail order from $14.95, insulin and GLP-1 member pricing — one $19.95/month membership for your whole household.",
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
  "sso-callback": {
    title: "Secure sign-in — AssureVantage Rx",
    description: "Completing your secure sign-in.",
    noindex: true,
  },
};

export function rxMetadata(page: RxPage): Metadata {
  const data = PAGES[page]!;
  const url = new URL(rxHref(page), ASSURE_URL).href;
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
      siteName: "AssureVantage Rx",
      url,
      images: [{ url: "/rx/glp1-consult.jpg", width: 1350, height: 860, alt: "AssureVantage Rx, powered by RxValet" }],
    },
    twitter: { card: "summary_large_image", title: data.title, description: data.description },
  };
}
