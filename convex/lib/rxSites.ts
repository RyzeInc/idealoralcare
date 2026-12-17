/**
 * ASSUREVANTAGE RX SITES
 *
 * The Rx-only membership (AssureVantage Rx, powered by RxValet) is sold on
 * standalone, link-only sites under assurevantage.com, one per client. Each
 * is the same site with the same product, price, formulary and checkout; only
 * the address, the client's co-brand, the credited advisor and (optionally)
 * the member group differ. Shared by Next (routes, pages, checkout) and
 * Convex (welcome email, packet, card, eligibility group) so every surface
 * sends a member back to the site they enrolled on.
 *
 * Add a client here, add its route folder under src/app (a copy of
 * src/app/AllStaff) and reserve its slug in src/lib/rep-routing/reserved.ts and
 * convex/admin/repCodes.ts. Tests in src/lib/__tests__/rx-site.test.ts check
 * that the three stay in step.
 */

export type RxSiteKey = "mmarx" | "allstaff";

export interface RxSitePartner {
  /** The client's name as members know it, e.g. "AllStaff". */
  name: string;
  /** Who the site is offered to, completing "Offered to …". */
  audience: string;
  /** Logo under /public, shown on a white band at the top of every page. */
  logo: string;
  /** The words in the logo, for screen readers. */
  logoAlt: string;
  logoWidth: number;
  logoHeight: number;
}

export interface RxSiteGroup {
  /**
   * Unique group code of the client's member group under AssureVantage. Never a
   * provider code like IDEALDO: group-code signup lookups take the first match.
   */
  code: string;
  name: string;
  /** The employer account the group sits under. */
  accountName: string;
}

/**
 * Payroll-deduction activation for a client's staff (owner decision, December
 * 15, 2026, for AllStaff). The client sends an eligibility file of every
 * employee, each with an ID their HR assigned; staff on it activate at
 * `<path>/activate` with that ID and their date of birth, and we send the
 * client a return file of who confirmed (convex/groupActivation.ts,
 * admin/groupConfirmations.ts). Runs beside the card checkout, which stays
 * open for anyone not on payroll. Needs `group`: the file is imported into it.
 */
export interface RxSiteActivation {
  /** The employer as staff know it, e.g. "AllStaff". */
  employer: string;
  /**
   * Staff may save a card so their membership continues on it, at the site's
   * price, if their payroll coverage ends — Aflac-style portability (owner,
   * December 17, 2026). Optional for the member; see convex/portability.ts.
   */
  keepCoverageOnCard?: boolean;
}

export interface RxSiteConfig {
  key: RxSiteKey;
  /** The only address of the site, in its canonical letter case. */
  path: string;
  /** Advisor rep code credited with every enrollment; "" lets members enter one. */
  repCode: string;
  /**
   * The site's monthly membership price in cents, when it differs from the
   * catalog's AssureVantage Rx price ($19.95). Charged at checkout (a saved
   * Stripe Price at this amount must exist on the Rx product), deducted
   * through payroll, and shown on every page of the site.
   */
  monthlyCents?: number;
  /** Names the fixed advisor at checkout, e.g. "your MMA advisor". */
  advisorLabel: string;
  /** First coverage date, shown beside "Get notified" until enrollment opens. */
  coverageStarts: string;
  /** Co-brand for a client site; MMARX is plain AssureVantage Rx. */
  partner?: RxSitePartner;
  /**
   * The client's own member group. Enrollments join it once
   * admin/launchSites:configureRxSiteGroup has created it; until then they join
   * AssureVantage's direct-enrollment group, so enrollment never waits on setup.
   */
  group?: RxSiteGroup;
  /** Staff on the client's eligibility file may activate through payroll deduction. */
  activation?: RxSiteActivation;
}

export const RX_SITES: Record<RxSiteKey, RxSiteConfig> = {
  /**
   * MMA (client email, November 2026). Enrollments are credited to Chantal
   * Raineri, MMA sub-producer, whose active production tracking code is 100701.
   */
  mmarx: {
    key: "mmarx",
    path: "/MMARX",
    repCode: "100701",
    advisorLabel: "your MMA advisor",
    coverageStarts: "January 1, 2027",
  },
  /**
   * AllStaff Payroll, a PEO offering the Rx-only program to its employees
   * (Ideal Health operations email, December 7, 2026: "an RX only site, using
   * the URL extension AllStaff", with their logo, for a January 1 effective
   * date). No advisor has been named, so members may enter one at checkout.
   */
  allstaff: {
    key: "allstaff",
    path: "/AllStaff",
    repCode: "",
    // AllStaff's price, by card and by payroll deduction (owner, December 17, 2026).
    monthlyCents: 2695,
    advisorLabel: "your AllStaff advisor",
    coverageStarts: "January 1, 2027",
    partner: {
      name: "AllStaff",
      audience: "AllStaff Payroll employees and their households",
      logo: "/rx/partners/allstaff-payroll.png",
      logoAlt: "AllStaff Payroll",
      logoWidth: 325,
      logoHeight: 85,
    },
    group: { code: "ALLSTAFFRX", name: "AllStaff Rx", accountName: "AllStaff Payroll" },
    // Owner, December 15, 2026: AllStaff pays through payroll deduction; staff
    // activate with their HR-assigned ID + date of birth, and the card
    // checkout stays open beside it (owner, December 17, 2026).
    activation: { employer: "AllStaff", keepCoverageOnCard: true },
  },
};

export const RX_SITE_KEYS = Object.keys(RX_SITES) as RxSiteKey[];

/** The original Rx site; members with no client group are sent here. */
export const DEFAULT_RX_SITE: RxSiteKey = "mmarx";

/** The site for a key sent by a browser, or null for anything unknown. */
export function rxSiteByKey(key: unknown): RxSiteConfig | null {
  return typeof key === "string" && (RX_SITE_KEYS as string[]).includes(key) ? RX_SITES[key as RxSiteKey] : null;
}

/**
 * The site a path belongs to (any letter case; a query or anchor may follow),
 * or null when it is not an Rx site path.
 */
export function rxSiteForPath(pathname: string): RxSiteConfig | null {
  const lower = pathname.toLowerCase();
  for (const key of RX_SITE_KEYS) {
    const base = RX_SITES[key].path.toLowerCase();
    if (lower.startsWith(base) && /^(?:[/?#]|$)/.test(lower.slice(base.length))) return RX_SITES[key];
  }
  return null;
}

/** The monthly price on a site: its own price, else the catalog's. */
export function rxSiteMonthlyCents(site: RxSiteConfig | null | undefined, catalogCents: number): number {
  return site?.monthlyCents ?? catalogCents;
}

/** The site whose member group has this code, or null — for tracking, where "no site" matters. */
export function rxSiteWithGroupCode(code: string | null | undefined): RxSiteConfig | null {
  return code ? (RX_SITE_KEYS.map((key) => RX_SITES[key]).find((site) => site.group?.code === code) ?? null) : null;
}

/** The site whose member group has this code; any other member belongs to the default site. */
export function rxSiteForGroupCode(code: string | null | undefined): RxSiteConfig {
  const match = code ? RX_SITE_KEYS.find((key) => RX_SITES[key].group?.code === code) : undefined;
  return RX_SITES[match ?? DEFAULT_RX_SITE];
}
