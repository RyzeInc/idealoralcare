import type { ReactNode } from "react";
import { Figtree, Montserrat } from "next/font/google";
import { SiteThemeProvider } from "@/components/providers/SiteThemeProvider";

const display = Montserrat({ subsets: ["latin"], weight: ["700", "800", "900"], variable: "--font-rx-display", display: "swap" });
const body = Figtree({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-rx-body", display: "swap" });

/**
 * AssureVantage Rx for AllStaff — assurevantage.com/AllStaff. The Rx-only
 * membership, powered by RxValet, co-branded for AllStaff Payroll, a PEO
 * offering it to its employees. The same site as /MMARX (src/components/rx
 * reads which site from the address): its own checkout, and it never mentions
 * the other AssureVantage memberships or another client's site.
 */
export default function RxLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${display.variable} ${body.variable}`}>
      <SiteThemeProvider defaultSlug="assurevantage">{children}</SiteThemeProvider>
    </div>
  );
}
