import { RX_BRAND, RX_FORMULARY_COUNT } from "@/convex/lib/rxBrand";

/**
 * AssureVantage Rx site copy. Every claim comes from RxValet's 2026 materials
 * (Notes/RXValet): the "Complete Pharmacy Solution" wheel, the $0 Enhanced
 * Medication Program guide and the GLP-1 flyer. The client asked for
 * "AssureVantage powered by RxValet" — never BestChoice Rx branding.
 */

export const RX_STATS = [
  { value: RX_FORMULARY_COUNT, suffix: "", label: "medications and strengths at $0 on the Enhanced formulary" },
  { value: 70000, suffix: "+", label: "participating retail pharmacies nationwide" },
  { value: 3200, suffix: "+", label: "medications by mail order, 90 days from $14.95" },
  { value: 1, suffix: "", label: "card for everyone in your household" },
] as const;

export type RxProgramKey = "mail-order" | "formulary" | "insulin" | "glp1" | "assistance" | "sourcing";

/** The six programs on RxValet's "Complete Pharmacy Solution" wheel, in wheel order. */
export const RX_PROGRAMS: {
  key: RxProgramKey;
  title: string;
  short: string;
  body: string;
  detail: string[];
  color: string;
}[] = [
  {
    key: "mail-order",
    title: "Low-cost mail order",
    short: "90-day fills from $14.95",
    body: "90-day fills starting at $14.95 on over 3,200 medications, delivered to your door for ultimate convenience and savings.",
    detail: [
      "Medications not on the $0 formulary start at $14.95 per 90-day fill.",
      "Routine $0 medications move to mail order after your first retail fill. RxValet contacts you to transfer the prescription.",
      "No trip to the pharmacy counter for ongoing medications.",
    ],
    color: RX_BRAND.blue,
  },
  {
    key: "formulary",
    title: "$0 formulary program",
    short: `${RX_FORMULARY_COUNT} listings at no cost`,
    body: `Commonly prescribed acute and routine medications at little to no cost, including ${RX_FORMULARY_COUNT} medications and strengths at $0 on the Enhanced formulary.`,
    detail: [
      "Allergy, arthritis and pain, blood pressure and heart, cholesterol, cold and cough, diabetes, men's and women's health, mental health and more.",
      "Listed doses and quantities are covered at $0. Medications not on the list are still discounted.",
      "Print the list and share it with your doctor so prescriptions are written with savings in mind.",
    ],
    color: RX_BRAND.teal,
  },
  {
    key: "insulin",
    title: "Insulin program",
    short: "Direct insulin pricing",
    body: "Direct pricing on the most commonly prescribed insulin medications, plus access to the diabetic supply program.",
    detail: [
      "Flat, direct pricing on the most commonly prescribed insulins.",
      "Diabetic testing supplies, lancets and pen needles appear on the $0 formulary in listed quantities.",
      "Your RxValet care team helps you find the lowest-cost path for each prescription.",
    ],
    color: RX_BRAND.navyMid,
  },
  {
    key: "glp1",
    title: "GLP-1 weight management",
    short: "Compounded from $99/mo",
    body: "Access to many name-brand GLP-1 medications at low or direct cost, including compounded options, with shipping included.",
    detail: [
      "Compounded semaglutide from $99/mo and tirzepatide from $149/mo.",
      "FDA-approved brands through RxValet Direct at one flat monthly price, with pills or pens available.",
      "A prescription is required. RxValet reviews it and finds your best-value option.",
    ],
    color: RX_BRAND.green,
  },
  {
    key: "assistance",
    title: "Prescription assistance",
    short: "Help with medications over $200",
    body: "For certain medications that cost over $200, RxValet helps you apply for assistance programs that can bring the cost down dramatically.",
    detail: [
      "Your care team checks whether your medication qualifies and walks you through the application.",
      "Many members save hundreds, sometimes thousands, each year.",
      "Call RxValet Customer Care to review your options.",
    ],
    color: RX_BRAND.greenDeep,
  },
  {
    key: "sourcing",
    title: "Managed medication sourcing",
    short: "Domestic & international",
    body: "Seamless domestic and international sourcing with fully managed support, so brand-name medications cost less.",
    detail: [
      "International pharmacy access for qualifying brand-name medications.",
      "RxValet manages the ordering details for you.",
      "Ask the care team which option is lowest for your prescription.",
    ],
    color: RX_BRAND.blueDeep,
  },
];

/** How it works, with the site's monthly price (e.g. "$19.95"). */
export const rxSteps = (monthly: string) => [
  {
    title: "Enroll in minutes",
    body: `One ${monthly} monthly membership covers you and your household. Sign your agreement and pay securely online.`,
  },
  {
    title: "Get your card",
    body: "Your welcome email includes your member card with the BIN, PCN and Rx Group the pharmacy needs.",
  },
  {
    title: "Fill for $0",
    body: "Show your card at any of 70,000+ pharmacies. If your medication is on the formulary, you pay nothing.",
  },
  {
    title: "Refill by mail",
    body: "After your first retail fill, routine medications ship to your door. RxValet handles the transfer.",
  },
];

export const RX_PROGRAM_DETAILS = [
  `Your $0 Enhanced Medication Program lists ${RX_FORMULARY_COUNT} commonly prescribed acute, preventive and routine medications and strengths at no cost to you, plus thousands of other medications at a fraction of the retail price.`,
  "Pick up your prescription at the participating retail pharmacy of your choice. There are more than 70,000 in the network.",
  "Only certain doses and quantities of each medication are offered through the program.",
  "After your first retail purchase, all routine medications must be filled through the mail-order service. RxValet will contact you and transfer your prescription.",
  "Men's health: generic Viagra® and Cialis® are available exclusively by mail order, limited to 72 generic Viagra 50/100 mg pills or 48 generic Cialis 5/20 mg pills per year.",
  "Thousands of medications not on the formulary start at $14.95 per fill for a 90-day supply.",
  "Members can use the diabetic supply, international pharmacy and Prescription Assistance programs.",
] as const;

/**
 * Home-page FAQ, with the site's monthly price (e.g. "$19.95"). The first two
 * open by default; `checker` embeds the medication search in the answer.
 */
export const rxFaq = (monthly: string): { q: string; a: string; checker?: true }[] => [
  {
    q: "What does AssureVantage Rx cost?",
    a: `${monthly} a month for the member and everyone in the household. There is no separate charge per person, and one card works for the whole household.`,
  },
  {
    q: "Is this insurance?",
    a: "No. AssureVantage Rx is a prescription savings membership powered by RxValet. It is not insurance and does not satisfy the Affordable Care Act's minimum essential coverage requirement.",
  },
  {
    q: "Which medications are free?",
    a: `${RX_FORMULARY_COUNT} commonly prescribed acute, preventive and routine medications and strengths on the $0 Enhanced formulary, in the doses and quantities listed. Check yours below by brand or generic name, then share the full list with your doctor.`,
    checker: true,
  },
  {
    q: "What if my medication isn't on the list?",
    a: "You still get a discounted price. Thousands of other medications start at $14.95 for a 90-day supply by mail order. For certain medications that cost more than $200, RxValet's Prescription Assistance Program may lower the cost further.",
  },
  {
    q: "Where do I fill my prescriptions?",
    a: "Your first fill can be at any of 70,000+ participating retail pharmacies. After that, routine medications are filled through mail order and shipped to you. RxValet contacts you to transfer the prescription.",
  },
  {
    q: "How do I get my card?",
    a: "Right after enrollment you receive a welcome email with your member card, welcome packet and agreement. The card shows the BIN, PCN and Rx Group your pharmacist needs.",
  },
  {
    q: "When does my membership start?",
    a: "Your effective date appears on your member card and welcome packet. Memberships take effect on the first day of the month after the billing cycle in which you enroll and pay.",
  },
  {
    q: "How does GLP-1 weight management work?",
    a: "Talk to an RxValet Customer Care Specialist. They review your prescription, confirm your address, obtain the prescription and ship your medication, usually within two days, with refills managed for you. Compounded and FDA-approved brand options are available at flat monthly member prices.",
  },
  {
    q: "How do I cancel?",
    a: `Email Member Services at ${RX_BRAND.memberServicesEmail} or call ${RX_BRAND.memberServicesPhone} at least 30 days before your next billing date to avoid the following month's charge. You'll receive a confirmation when your request is processed.`,
  },
];

export const RX_DISCLAIMER =
  "AssureVantage Rx is a prescription savings membership and is NOT insurance. It does not satisfy the Affordable Care Act minimum essential coverage requirement. Pharmacy programs are provided by RxValet, a third-party organization. Only the doses and quantities listed on the formulary are offered at $0; formulary, prices and program availability are set by RxValet and may change. Compounded medications are not FDA-approved.";

/** AssureVantage Member Services: membership, billing and cancellation. */
export const RX_MEMBER_SERVICES = {
  phone: RX_BRAND.memberServicesPhone,
  email: RX_BRAND.memberServicesEmail,
  hours: RX_BRAND.memberServicesHours,
} as const;
