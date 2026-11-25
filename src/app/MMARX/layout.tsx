import type { ReactNode } from "react";
import { Figtree, Montserrat } from "next/font/google";
import { SiteThemeProvider } from "@/components/providers/SiteThemeProvider";

const display = Montserrat({ subsets: ["latin"], weight: ["700", "800", "900"], variable: "--font-rx-display", display: "swap" });
const body = Figtree({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-rx-body", display: "swap" });

/**
 * AssureVantage Rx — assurevantage.com/MMARX. A standalone site for the
 * Rx-only membership, powered by RxValet, reached by link. It has its own
 * checkout and never mentions the other AssureVantage memberships.
 */
export default function RxLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${display.variable} ${body.variable}`}>
      <SiteThemeProvider defaultSlug="assurevantage">{children}</SiteThemeProvider>
    </div>
  );
}
