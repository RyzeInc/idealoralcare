"use node";

/**
 * Continue a payroll member's AssureVantage Rx membership on their saved card
 * when their employer coverage ends (lib/portability.ts schedules this).
 *
 * Creates a Stripe subscription on the saved card at the agreed price with its
 * first charge deferred until continuationFirstChargeAt (at least a week after
 * the notice email), records it, and emails the member the date, amount and
 * how to cancel. Any failure ends coverage as it would have ended without a
 * card, and is logged on the member.
 */

import Stripe from "stripe";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { continuationFirstChargeAt } from "./lib/portability";
import { EMAIL_TEMPLATES } from "./lib/emailTemplates";
import { sendViaResend } from "./lib/resend";
import { RX_BRAND } from "./lib/rxBrand";
import { getAssureBaseUrl } from "./lib/env";

const longDate = (ms: number) =>
  new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** A saved, active monthly Price on the product at exactly this amount. */
async function monthlyPrice(stripe: Stripe, productId: string, amountCents: number): Promise<string | null> {
  for await (const price of stripe.prices.list({ product: productId, active: true, limit: 100 })) {
    if (
      price.currency === "usd" &&
      price.unit_amount === amountCents &&
      price.recurring?.interval === "month" &&
      price.recurring?.interval_count === 1 &&
      price.billing_scheme === "per_unit"
    ) {
      return price.id;
    }
  }
  return null;
}

type ContinuationContext = {
  row: Doc<"portableCoverage">;
  member: { firstName: string; email: string | null } | null;
  rxSite: string | null;
  employer: string;
  stripeProductId: string | null;
};

export const startContinuation = internalAction({
  args: { portableCoverageId: v.id("portableCoverage") },
  handler: async (ctx, { portableCoverageId }): Promise<{ started: boolean; stripeSubscriptionId?: string }> => {
    const context: ContinuationContext | null = await ctx.runQuery(internal.portability.continuationContext, {
      portableCoverageId,
    });
    if (!context || context.row.status !== "continuing") return { started: false };
    const { row, member } = context;
    const fail = async (reason: string): Promise<{ started: false }> => {
      await ctx.runMutation(internal.portability.failContinuation, { portableCoverageId, reason });
      return { started: false };
    };

    try {
      const secretKey = process.env.STRIPE_SECRET_KEY;
      if (!secretKey) return await fail("STRIPE_SECRET_KEY is not set on this deployment");
      if (!context.stripeProductId) return await fail("AssureVantage Rx has no Stripe product");
      const stripe = new Stripe(secretKey);

      const priceId = await monthlyPrice(stripe, context.stripeProductId, row.monthlyCents);
      if (!priceId) return await fail(`No saved Stripe Price at ${row.monthlyCents} cents a month on the Rx product`);

      const firstChargeAt = continuationFirstChargeAt(row.employerCoverageEndedOn, Date.now());
      const subscription = await stripe.subscriptions.create(
        {
          customer: row.stripeCustomerId,
          items: [{ price: priceId }],
          default_payment_method: row.stripePaymentMethodId,
          // Nothing is charged until the member has had the notice.
          trial_end: Math.floor(firstChargeAt / 1000),
          metadata: {
            purpose: "coverage_continuation",
            portableCoverageId: String(portableCoverageId),
            memberProfileId: String(row.memberProfileId),
            clerkUserId: row.customerId,
            rxSite: context.rxSite ?? "",
          },
        },
        { idempotencyKey: `coverage-continuation-${portableCoverageId}` },
      );

      let noticeSent = false;
      if (member?.email) {
        const { subject, html } = EMAIL_TEMPLATES["coverage-continuation"].render({
          memberFirstName: member.firstName,
          employer: context.employer,
          employerCoverageEndedOn: row.employerCoverageEndedOn
            ? longDate(Date.parse(`${row.employerCoverageEndedOn}T00:00:00Z`))
            : "recently",
          monthly: `$${(row.monthlyCents / 100).toFixed(2)}`,
          cardLabel: `${row.cardBrand ? row.cardBrand[0].toUpperCase() + row.cardBrand.slice(1) : "Card"} ending ${row.cardLast4 ?? "????"}`,
          firstChargeDate: longDate(firstChargeAt),
          memberServicesPhone: RX_BRAND.memberServicesPhone,
          portalUrl: getAssureBaseUrl(),
          rxSite: context.rxSite ?? undefined,
        });
        const sent = await sendViaResend({
          to: member.email,
          subject,
          html,
          tags: [{ name: "category", value: "coverage-continuation" }],
        });
        noticeSent = sent.success;
      }

      await ctx.runMutation(internal.portability.recordContinuation, {
        portableCoverageId,
        stripeSubscriptionId: subscription.id,
        firstChargeAt,
        noticeSent,
      });
      return { started: true, stripeSubscriptionId: subscription.id };
    } catch (error) {
      await fail(error instanceof Error ? error.message : "Stripe could not set up the subscription");
      return { started: false };
    }
  },
});
