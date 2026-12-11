import { DEFAULT_RX_SITE, RX_SITES, type RxSiteKey } from "@/convex/lib/rxSites";
import { rxHref } from "./routes";

/**
 * The MMA Rx site's fixed advisor. Enrollments at assurevantage.com/MMARX are
 * credited to this rep code: Chantal Raineri, MMA sub-producer, whose active
 * production tracking code is 100701. Each client site's advisor is set in
 * convex/lib/rxSites.ts.
 */
export const MMARX_REP_CODE = RX_SITES.mmarx.repCode;

/** First coverage date on the MMA site (client email: "effective date of 1/1"). */
export const RX_COVERAGE_STARTS = RX_SITES[DEFAULT_RX_SITE].coverageStarts;

/**
 * The Rx member sign-in wizard and dashboard of a site. Both live on
 * assurevantage.com, the Clerk primary, so credentials are entered in place.
 */
export const rxSignInHref = (site: RxSiteKey = DEFAULT_RX_SITE) => rxHref("sign-in", undefined, site);
export const rxDashboardHref = (site: RxSiteKey = DEFAULT_RX_SITE) => rxHref("dashboard", undefined, site);

export const RX_SIGN_IN_HREF = rxSignInHref();
export const RX_DASHBOARD_HREF = rxDashboardHref();
