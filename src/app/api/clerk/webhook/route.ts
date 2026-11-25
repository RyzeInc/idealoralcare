import { NextRequest, NextResponse } from "next/server";
import { Webhook } from "svix";
import { convexServiceSecret } from "@/lib/convex-service";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";

/**
 * POST /api/clerk/webhook
 *
 * Receives Clerk webhook events. Currently handles `user.created` to:
 *   - Match the new Clerk user back to a pre-loaded eligibility memberProfile
 *   - Provision an employer-paid bundle + entitlement (no Stripe involved)
 *
 * Configure in Clerk dashboard:
 *   Endpoint URL:  https://<your-app>/api/clerk/webhook
 *   Subscribe to:  user.created   (and optionally user.updated)
 *   Signing key:   set CLERK_WEBHOOK_SECRET in env
 */
export async function POST(req: NextRequest) {
  // Each Clerk app signs with its own endpoint secret: the original (getidealoh.com)
  // app, and the AssureVantage app once the apps are split.
  const secrets = [
    process.env.CLERK_WEBHOOK_SECRET,
    process.env.CLERK_WEBHOOK_SECRET_ASSURE,
  ].filter((value): value is string => Boolean(value));
  if (secrets.length === 0) {
    console.error("[clerk-webhook] CLERK_WEBHOOK_SECRET not set");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  }

  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");
  if (!svixId || !svixTimestamp || !svixSignature) {
    return NextResponse.json({ error: "Missing svix headers" }, { status: 400 });
  }

  const body = await req.text();
  let evt: any;
  let verificationError: unknown;
  for (const secret of secrets) {
    try {
      evt = new Webhook(secret).verify(body, {
        "svix-id": svixId,
        "svix-timestamp": svixTimestamp,
        "svix-signature": svixSignature,
      });
      break;
    } catch (err) {
      verificationError = err;
    }
  }
  if (!evt) {
    console.error("[clerk-webhook] Signature verification failed", verificationError);
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  if (evt.type !== "user.created") {
    return NextResponse.json({ ok: true, ignored: evt.type });
  }

  const data = evt.data ?? {};
  const clerkUserId: string | undefined = data.id;
  const email: string | undefined =
    data.email_addresses?.find((e: any) => e.id === data.primary_email_address_id)?.email_address ??
    data.email_addresses?.[0]?.email_address;

  if (!clerkUserId || !email) {
    return NextResponse.json({ ok: true, skipped: "No id/email" });
  }

  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) {
    console.error("[clerk-webhook] NEXT_PUBLIC_CONVEX_URL not set");
    return NextResponse.json({ error: "Convex URL not configured" }, { status: 500 });
  }

  const client = new ConvexHttpClient(convexUrl);

  // Eager Toothlens registration — fire as close to Clerk-user creation as
  // possible so the Toothlens UID is provisioned simultaneously with the
  // Clerk identity (covers BOTH eligibility-claim and DTC sign-up flows).
  // Best-effort: do not fail the webhook if Toothlens API is unreachable.
  const firstName: string | undefined = data.first_name ?? undefined;
  const lastName: string | undefined = data.last_name ?? undefined;
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim() || undefined;
  try {
    await client.action(api.healthplans.toothlens.provisionForClerkUser, {
          serviceSecret: convexServiceSecret(),
      clerkUserId,
      email,
      name: fullName,
    });
  } catch (err) {
    console.error("[clerk-webhook] Toothlens provisioning failed (non-fatal)", err);
  }

  try {
    const result = await client.mutation(
      api.admin.eligibilityProvisioning.linkInvitedMember,
      {
          serviceSecret: convexServiceSecret(),
        clerkUserId,
        email,
        publicMetadata: data.public_metadata ?? {},
      }
    );
    return NextResponse.json({ ok: true, result });
  } catch (err: any) {
    console.error("[clerk-webhook] linkInvitedMember failed", err);
    return NextResponse.json(
      { ok: false, error: err?.message ?? String(err) },
      { status: 500 }
    );
  }
}
