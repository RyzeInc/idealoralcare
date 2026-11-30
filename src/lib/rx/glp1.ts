/**
 * RxValet GLP-1 Weight-Loss Program — flat monthly member prices by dose,
 * transcribed from "GLP1 Weight Management Flyer with pricing 2027"
 * (Notes/RXValet), prices as of 7/23/2026. Shipping is included on every
 * order. The site no longer prints this date (it read as stale); update the
 * table and GLP1_PRICES_AS_OF together when RxValet sends new pricing.
 */
export const GLP1_PRICES_AS_OF = "July 23, 2026";

export type Glp1Solution = "compounded" | "brand";

export interface Glp1Dose {
  dose: string;
  monthlyUsd: number;
  starter?: boolean;
}

export interface Glp1Medication {
  key: string;
  name: string;
  /** Active ingredient, for the compounded/brand comparison. */
  ingredient: "semaglutide" | "tirzepatide" | "other";
  solution: Glp1Solution;
  form: string;
  supply: string;
  route: "injection" | "oral";
  doses: Glp1Dose[];
  note?: string;
}

export const GLP1_MEDICATIONS: Glp1Medication[] = [
  {
    key: "semaglutide-compounded",
    name: "Semaglutide",
    ingredient: "semaglutide",
    solution: "compounded",
    form: "Compounded vial",
    supply: "Monthly vial, ongoing supply",
    route: "injection",
    doses: [
      { dose: "0.25 mg", monthlyUsd: 99, starter: true },
      { dose: "0.5 mg", monthlyUsd: 110 },
      { dose: "1 mg", monthlyUsd: 130 },
      { dose: "1.7 mg", monthlyUsd: 140 },
      { dose: "2.5 mg", monthlyUsd: 150 },
    ],
    note: "Same active ingredient as Wegovy® and Ozempic®.",
  },
  {
    key: "tirzepatide-compounded",
    name: "Tirzepatide",
    ingredient: "tirzepatide",
    solution: "compounded",
    form: "Compounded vial",
    supply: "Monthly vial, ongoing supply",
    route: "injection",
    doses: [
      { dose: "2.5 mg", monthlyUsd: 149, starter: true },
      { dose: "5 mg", monthlyUsd: 159 },
      { dose: "7.5 mg", monthlyUsd: 169 },
      { dose: "10 mg", monthlyUsd: 189 },
      { dose: "12.5 mg", monthlyUsd: 199 },
      { dose: "15 mg", monthlyUsd: 220 },
      { dose: "17 mg", monthlyUsd: 230 },
    ],
    note: "Same active ingredient as Zepbound® and Mounjaro®.",
  },
  {
    key: "wegovy-pen",
    name: "Wegovy® injection",
    ingredient: "semaglutide",
    solution: "brand",
    form: "Pen",
    supply: "Box of 4 pens",
    route: "injection",
    doses: [
      { dose: "0.25/0.5 mg", monthlyUsd: 510, starter: true },
      { dose: "1 mg", monthlyUsd: 510 },
      { dose: "1.7 mg", monthlyUsd: 510 },
      { dose: "2.4 mg", monthlyUsd: 510 },
      { dose: "7.2 mg HD pen", monthlyUsd: 560 },
    ],
  },
  {
    key: "wegovy-tablet",
    name: "Wegovy® tablet",
    ingredient: "semaglutide",
    solution: "brand",
    form: "Tablet",
    supply: "30 tablets",
    route: "oral",
    doses: [
      { dose: "1.5/4 mg", monthlyUsd: 339, starter: true },
      { dose: "9/25 mg", monthlyUsd: 439 },
    ],
  },
  {
    key: "ozempic-pen",
    name: "Ozempic® injection",
    ingredient: "semaglutide",
    solution: "brand",
    form: "Pen",
    supply: "1 pen (3 mL)",
    route: "injection",
    doses: [
      { dose: "0.25/0.5 mg", monthlyUsd: 510, starter: true },
      { dose: "1 mg", monthlyUsd: 510 },
      { dose: "2 mg", monthlyUsd: 660 },
    ],
  },
  {
    key: "ozempic-tablet",
    name: "Ozempic® tablet",
    ingredient: "semaglutide",
    solution: "brand",
    form: "Tablet",
    supply: "30 tablets",
    route: "oral",
    doses: [
      { dose: "1.5 mg", monthlyUsd: 289, starter: true },
      { dose: "4 mg", monthlyUsd: 339 },
      { dose: "9 mg", monthlyUsd: 439 },
    ],
  },
  {
    key: "zepbound",
    name: "Zepbound®",
    ingredient: "tirzepatide",
    solution: "brand",
    form: "KwikPen or vial",
    supply: "Box of 4",
    route: "injection",
    doses: [
      { dose: "2.5 mg", monthlyUsd: 460, starter: true },
      { dose: "5 mg", monthlyUsd: 560 },
      { dose: "7.5/10 mg", monthlyUsd: 610 },
      { dose: "12.5 mg", monthlyUsd: 610 },
      { dose: "15 mg", monthlyUsd: 610 },
    ],
    note: "Mounjaro® is not currently available; RxValet Direct moves Mounjaro® prescriptions to Zepbound®.",
  },
  {
    key: "foundayo",
    name: "Foundayo®",
    ingredient: "other",
    solution: "brand",
    form: "Oral tablet",
    supply: "30 tablets",
    route: "oral",
    doses: [
      { dose: "0.8 mg", monthlyUsd: 289, starter: true },
      { dose: "2.5 mg", monthlyUsd: 339 },
      { dose: "5.5/9 mg", monthlyUsd: 439 },
      { dose: "14.5/17.2 mg", monthlyUsd: 439 },
    ],
  },
];

/** Other brand medications RxValet Direct offers at a flat monthly price. */
export const RXVALET_DIRECT_ALSO = [
  { name: "Repatha®", monthlyUsd: 400 },
  { name: "Aimovig®", monthlyUsd: 460 },
];

export function lowestPrice(meds: Glp1Medication[]): number {
  return Math.min(...meds.flatMap((m) => m.doses.map((d) => d.monthlyUsd)));
}

export const GLP1_DISCLOSURES = [
  "Prices are flat monthly member costs from RxValet's current price sheet, charged in addition to the AssureVantage Rx membership, and are subject to change. Starter-dose pricing applies to months 1–2; maintenance doses cost more.",
  "A valid prescription is required. Compounded medications are prepared by a licensed pharmacy and are not FDA-approved.",
  "Mounjaro® is not currently available; RxValet Direct moves Mounjaro® prescriptions to Zepbound®.",
  "Wegovy® and Ozempic® are trademarks of Novo Nordisk. Zepbound®, Mounjaro® and Foundayo® are trademarks of Eli Lilly and Company. Other trademarks belong to their respective owners.",
];
