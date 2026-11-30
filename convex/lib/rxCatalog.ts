import type { MutationCtx } from "../_generated/server";
import { RX_MONTHLY_CENTS, RX_SLUG } from "./productSlugs";
import { RX_FORMULARY_COUNT } from "./rxBrand";

/**
 * AssureVantage Rx, powered by RxValet — the pharmacy piece of Essentials sold
 * on its own. One membership covers the member and their household.
 *
 * Category "pharmacy" keeps it out of the legacy /newideal catalog, whose
 * maintenance scripts sweep every "newideal" product into that site.
 */
export const RX_INCLUSIONS = [
  `${RX_FORMULARY_COUNT} commonly prescribed acute, preventive and routine medications and strengths at $0 on the Enhanced formulary`,
  "Thousands of other medications from $14.95 for a 90-day mail-order fill",
  "One membership card for everyone in your household",
  "70,000+ participating retail pharmacies nationwide",
  "Prescription Assistance Program help for medications over $200",
  "Insulin, diabetic supply and international pharmacy programs",
  "Member pricing on GLP-1 weight management medications",
];

export function rxProduct(now: number, order: number) {
  return {
    slug: RX_SLUG,
    name: "AssureVantage Rx — Household",
    category: "pharmacy",
    description:
      "Prescription savings powered by RxValet: $0 Enhanced formulary, low-cost mail order and assistance programs for your whole household.",
    inclusions: RX_INCLUSIONS,
    exclusions: [
      "Not insurance",
      "Medications not on the $0 formulary are discounted, not free",
      "Only listed doses and quantities qualify for $0 pricing",
    ],
    eligibilityRules: {
      requiresVerification: false,
      disclosureText:
        "This is a prescription savings membership and is NOT insurance. Formulary, dose, quantity and mail-order requirements apply.",
    },
    activationBehavior: "immediate" as const,
    pricing: {
      monthlyCardCents: RX_MONTHLY_CENTS,
      monthlyACHCents: RX_MONTHLY_CENTS,
      annualCardCents: RX_MONTHLY_CENTS * 12,
      annualACHCents: RX_MONTHLY_CENTS * 12,
    },
    metadata: { icon: "Pill", bestFor: ["Individual", "Family"], color: "green" },
    isVisible: true,
    isFeatured: false,
    order,
    createdAt: now,
    updatedAt: now,
  };
}

/** Creates only the missing Rx product; existing catalog settings stay intact. */
export async function ensureRxProduct(ctx: MutationCtx, stripeProductId?: string) {
  let product = await ctx.db.query("catalogProducts")
    .withIndex("by_slug", q => q.eq("slug", RX_SLUG))
    .unique();
  if (!product) {
    if (!stripeProductId || !/^prod_[a-zA-Z0-9]+$/.test(stripeProductId)) {
      throw new Error("AssureVantage Rx is missing from the catalog. Supply rxStripeProductId with a Stripe product from this deployment's payment environment.");
    }
    const id = await ctx.db.insert("catalogProducts", {
      ...rxProduct(Date.now(), 107),
      stripeProducts: {
        monthlyCardId: stripeProductId,
        monthlyACHId: stripeProductId,
        annualCardId: stripeProductId,
        annualACHId: stripeProductId,
      },
    });
    product = await ctx.db.get(id);
  }
  if (!product?.isVisible) {
    throw new Error("AssureVantage Rx is hidden in the catalog. Review its visibility before configuring AssureVantage.");
  }
  if (!product.stripeProducts?.monthlyCardId || !product.stripeProducts?.monthlyACHId ||
      product.pricing.monthlyCardCents <= 0 || product.pricing.monthlyACHCents <= 0) {
    throw new Error("AssureVantage Rx needs monthly card and ACH pricing and Stripe product mappings before configuring AssureVantage.");
  }
  return product._id;
}
