/**
 * ASSUREVANTAGE RX BRAND TOKENS — "AssureVantage, powered by RxValet"
 *
 * Sampled from RxValet's own 2026 collateral (Notes/RXValet): the Rx Valet
 * mortar-and-pestle mark's lime green and sky blue, the deep navy of the
 * wordmark, and the blue-to-navy wash of the GLP-1 program header. Shared by
 * Convex (email HTML) and Next (the /rx site) so every surface reads the same.
 *
 * Never present this program as "BestChoice Rx" — the client asked for
 * AssureVantage branding powered by RxValet (owner email, Nov 2026).
 */
export const RX_BRAND = {
  name: "AssureVantage Rx",
  poweredBy: "powered by RxValet",
  tagline: "Feel better.",
  green: "#4CC417", // pestle / formulary accents
  greenDeep: "#2E9A0C", // green text on white (AA)
  greenSoft: "#EAF8E1",
  blue: "#0B95EE", // bowl / primary actions
  blueDeep: "#0670C9", // blue text on white (AA)
  blueSoft: "#E4F3FD",
  teal: "#13A89E",
  navy: "#020A2E", // wordmark / headings
  navyMid: "#0A2A6B",
  ink: "#0F172A",
  inkMuted: "#475569",
  canvas: "#F6FAFD",
  hairline: "#DCE7F1",
  orange: "#F28C1B", // GLP-1 "brand tirzepatide" column on the price sheet
  /** The GLP-1 program header wash. */
  heroGradient: "linear-gradient(120deg, #020A2E 0%, #0A2A6B 45%, #0670C9 80%, #0B95EE 100%)",
  /** The wheel flyer's green-to-blue edge wash. */
  wheelGradient: "linear-gradient(135deg, #4CC417 0%, #13A89E 50%, #0B95EE 100%)",
  logo: "/rx/rxvalet-logo.png",
  logoWhite: "/rx/rxvalet-logo-white.png",
  mark: "/rx/rxvalet-mark.png",
  /** RxValet Customer Care — pharmacy questions. */
  carePhone: "(855) 798-2538",
  careEmail: "info@MyRxValet.com",
  /** AssureVantage Member Services — membership, billing and cancellation. */
  memberServicesPhone: "844-433-2502",
  memberServicesEmail: "info@assurevantage.com",
  memberServicesHours: "Mon–Fri 9am–6pm",
  careUrl: "https://www.myrxvalet.com",
} as const;

/**
 * Listings on the $0 Enhanced formulary RxValet supplied for 2026 — one per
 * drug, strength and form. Every page, email and packet quotes this number,
 * and a test pins it to the rows in src/lib/rx/formulary.json so the copy can
 * never claim more than the searchable list shows.
 */
export const RX_FORMULARY_COUNT = 835;
