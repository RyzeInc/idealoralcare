import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "@/convex/_generated/api";
import { convexServiceSecret } from "@/lib/convex-service";
import { isEssentialsSlug, isBflSlug, isRxSlug } from "@/convex/lib/productSlugs";
import { ESSENTIALS_VENDOR_CODES } from "@/lib/essentials-packet-pdf";
import { rxSiteByKey } from "@/convex/lib/rxSites";
import { rxHref } from "@/lib/rx/routes";
export async function GET() {
  const { userId, getToken } = await auth();
  if (!userId)
    return NextResponse.json(
      { error: "Sign in to view your benefits." },
      { status: 401 },
    );
  try {
    const token = await getToken({ template: "convex" });
    if (!token)
      return NextResponse.json(
        { error: "Your secure session is still connecting. Please try again." },
        { status: 503 },
      );
    const client = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
    client.setAuth(token);
    const [dashboard, entitlements, profile] = await Promise.all([
      client.query(api.subscriptions.queries.getMyDashboard, {}),
      client.query(api.subscriptions.queries.getMyEntitlements, {}),
      client.query(api.subscriptions.queries.getMemberCardDataPublic, {
        customerId: userId,
        serviceSecret: convexServiceSecret(),
      }),
    ]);
    const products = entitlements.map((e) => ({
      id: String(e.productId),
      slug: e.product?.slug ?? "",
      name: e.product?.name ?? "Membership",
      status: e.status,
    }));
    const slugs = products.map((p) => p.slug);
    // Employer-billed members may have a profile without a direct-billing bundle.
    if (!slugs.length && profile?.productSlug) slugs.push(profile.productSlug);
    const essentials = slugs.some(isEssentialsSlug),
      bfl = essentials || slugs.some(isBflSlug),
      hasRx = slugs.some(isRxSlug),
      rxOnly = !essentials && hasRx,
      oral = slugs.some(
        (s) => s.startsWith("oralcare-") || s.startsWith("oral-health-"),
      );
    // The Rx site the member's group belongs to (/MMARX, /AllStaff).
    const rxSite = rxSiteByKey(profile?.rxSite)?.key;
    const benefits = [
      ...(essentials
        ? [
            {
              key: "virtual-care",
              title: "Recuro virtual care",
              url: `https://${ESSENTIALS_VENDOR_CODES.recuro.url}`,
              phone: ESSENTIALS_VENDOR_CODES.recuro.phone,
            },
            {
              key: "labs",
              title: "QuestSelect labs",
              url: "https://www.questdiagnostics.com/",
              phone: ESSENTIALS_VENDOR_CODES.questSelect.labLine,
            },
            {
              key: "pharmacy",
              title: "RxValet prescription savings",
              url: `https://${ESSENTIALS_VENDOR_CODES.rxValet.url.replace(/^https?:\/\//, "")}`,
              phone: ESSENTIALS_VENDOR_CODES.rxValet.phone,
            },
          ]
        : []),
      ...(rxOnly
        ? [
            {
              key: "pharmacy",
              title: "AssureVantage Rx (RxValet)",
              url: `https://${ESSENTIALS_VENDOR_CODES.rxValet.url.replace(/^https?:\/\//, "")}`,
              phone: ESSENTIALS_VENDOR_CODES.rxValet.phone,
              guide: rxHref("home", "programs", rxSite),
            },
            {
              key: "rx-medications",
              title: "$0 medication list",
              url: rxHref("medications", undefined, rxSite),
              guide: rxHref("home", "how-it-works", rxSite),
            },
          ]
        : []),
      ...(bfl
        ? [
            {
              key: "balance-for-life",
              title: "Balance for Life",
              url: `https://${ESSENTIALS_VENDOR_CODES.balanceForLife.url.replace(/^https?:\/\//, "")}`,
              phone: ESSENTIALS_VENDOR_CODES.balanceForLife.phone,
            },
          ]
        : []),
      ...(oral
        ? [
            {
              key: "oral-health-scan",
              title: "Oral scan",
              url: "/assurevantage/dashboard?tab=oral-scan",
            },
            {
              key: "teledentistry",
              title: "Teledentistry",
              url: "/assurevantage/dashboard?tab=teledentistry",
            },
            {
              key: "discount",
              title: "Provider search",
              url: "/assurevantage/dashboard?tab=provider-search",
            },
          ]
        : []),
    ];
    return NextResponse.json(
      {
        products,
        benefits,
        role: dashboard.role,
        // "employer": payroll deduction / list bill — the Rx dashboard shows no card billing.
        paidBy: "paidBy" in dashboard ? dashboard.paidBy : "member",
        employerName: "employerName" in dashboard ? dashboard.employerName : null,
        bundle: dashboard.bundle
          ? {
              status: dashboard.bundle.status,
              cadence: dashboard.bundle.cadence,
            }
          : null,
        // How this member gets RxValet: the AssureVantage Rx membership, the
        // pharmacy piece of Essentials, or not at all. The Rx dashboards read it.
        rxAccess: hasRx ? "rx" : essentials ? "essentials" : null,
        // The member's own Rx dashboard, for the AssureVantage portal's link.
        rxDashboard: rxHref("dashboard", undefined, rxSite),
        nextRenewalDate: dashboard.nextRenewalDate,
        upcomingChargeAmount: dashboard.upcomingChargeAmount,
        profile: profile
          ? {
              memberName: profile.memberName,
              memberId: profile.memberId,
              effectiveDate: profile.effectiveDate,
              planName: profile.planName,
              essentialsMemberNumber: essentials
                ? profile.essentialsMemberNumber
                : null,
              essentialsGroupNumber: essentials
                ? profile.essentialsGroupNumber
                : null,
              bflMemberCode: bfl ? profile.bflMemberCode : null,
              // RxValet's member number is the Essentials member number.
              rxMemberNumber:
                hasRx || essentials ? profile.essentialsMemberNumber : null,
            }
          : null,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    // The member sees a generic message; the log carries the real cause
    // (rejected token issuer, missing service secret, undeployed function).
    console.error(
      `[member-benefits] Failed to load membership for ${userId}:`,
      err,
    );
    return NextResponse.json(
      {
        error:
          "We couldn’t load your membership information. Please try again or contact member support.",
      },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
