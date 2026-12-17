import { NextRequest, NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import Stripe from "stripe";
import { api } from "@/convex/_generated/api";
import { rxSiteByKey } from "@/convex/lib/rxSites";
import { errorText } from "@/lib/convex-error-text";
import { rxHref } from "@/lib/rx/routes";
import { PRIMARY_AUTH_ORIGIN } from "@/lib/site-domains";

if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error("STRIPE_SECRET_KEY environment variable is required");
}
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

/**
 * KEEP YOUR COVERAGE — save a card for a payroll member (convex/portability.ts).
 *
 * POST   opens Stripe Checkout in setup mode: the card is saved, never charged.
 *        The member must send the consent version they agreed to on the page.
 *        Stripe's webhook (checkout.session.completed, mode "setup") records it.
 * DELETE removes a saved card that has not started billing, and detaches it.
 *
 * Eligibility, price and the consent wording all come from Convex for the
 * signed-in member; nothing about them is taken from the browser.
 */

async function memberClient() {
  const { userId, getToken } = await auth();
  if (!userId) return { error: NextResponse.json({ error: "Sign in to save a card." }, { status: 401 }) };
  const token = await getToken({ template: "convex" });
  if (!token) {
    return { error: NextResponse.json({ error: "Your account is still connecting. Please try again." }, { status: 401 }) };
  }
  const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || "");
  convex.setAuth(token);
  return { userId, convex };
}

/** Return to the member's own Rx site, on assurevantage.com (or this preview/local host). */
function returnOrigin(req: NextRequest): string {
  const host = req.nextUrl.hostname;
  return ["localhost", "127.0.0.1"].includes(host) || host.endsWith(".vercel.app") ? req.nextUrl.origin : PRIMARY_AUTH_ORIGIN;
}

export async function POST(req: NextRequest) {
  const client = await memberClient();
  if ("error" in client) return client.error;
  const { userId, convex } = client;
  try {
    const body = (await req.json().catch(() => ({}))) as { consent?: unknown; consentVersion?: unknown };
    const offer = await convex.query(api.portability.myKeepCoverage, {});
    if (!offer) {
      return NextResponse.json({ error: "Saving a card to keep your coverage isn't available for this account." }, { status: 400 });
    }
    if (body.consent !== true || body.consentVersion !== offer.consentVersion) {
      return NextResponse.json({ error: "Please confirm you agree before saving your card." }, { status: 400 });
    }
    const site = rxSiteByKey(offer.site);
    if (!site) return NextResponse.json({ error: "Unknown site." }, { status: 400 });

    const user = await currentUser();
    const email = user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses[0]?.emailAddress;
    if (!email) return NextResponse.json({ error: "Your account has no email address." }, { status: 400 });
    const existing = await stripe.customers.list({ email, limit: 1 });
    const customerId =
      existing.data[0]?.id ?? (await stripe.customers.create({ email, metadata: { clerkUserId: userId } })).id;

    const dashboard = `${returnOrigin(req)}${rxHref("dashboard", undefined, site.key)}`;
    const metadata = {
      purpose: "keep_coverage",
      clerkUserId: userId,
      memberProfileId: String(offer.memberProfileId),
      consentVersion: offer.consentVersion,
      consentedAt: String(Date.now()),
      rxSite: site.key,
    };
    const session = await stripe.checkout.sessions.create({
      mode: "setup",
      currency: "usd",
      customer: customerId,
      payment_method_types: ["card"],
      metadata,
      setup_intent_data: { metadata },
      success_url: `${dashboard}?card=saved`,
      cancel_url: `${dashboard}?card=cancelled`,
    });
    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error("[save-card] Could not start card setup:", error);
    return NextResponse.json({ error: errorText(error) || "We couldn't open the secure card form. Please try again." }, { status: 500 });
  }
}

export async function DELETE() {
  const client = await memberClient();
  if ("error" in client) return client.error;
  try {
    const { stripePaymentMethodId } = await client.convex.mutation(api.portability.removeMyCard, {});
    try {
      await stripe.paymentMethods.detach(stripePaymentMethodId);
    } catch (detachError) {
      // Already detached in Stripe; Convex no longer uses it either way.
      console.warn("[save-card] Could not detach removed card:", detachError);
    }
    return NextResponse.json({ removed: true });
  } catch (error) {
    return NextResponse.json({ error: errorText(error) || "We couldn't remove your card. Please try again." }, { status: 400 });
  }
}
