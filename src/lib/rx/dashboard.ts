import { isRxSlug } from "@/convex/lib/productSlugs";

/** What /api/member/benefits returns, as far as the Rx dashboards (/MMARX, /AllStaff) use it. */
export type RxMembership = {
  products: { id: string; slug: string; name: string; status: string }[];
  role: string;
  rxAccess: "rx" | "essentials" | null;
  bundle: { status: string; cadence: string } | null;
  /** "employer": settled by the employer (payroll deduction / list bill), never through Stripe. */
  paidBy?: "member" | "employer";
  /** The employer group, when an employer pays. */
  employerName?: string | null;
  nextRenewalDate: number | null;
  upcomingChargeAmount: number | null;
  profile: {
    memberName: string;
    memberId: string;
    effectiveDate: string;
    planName: string;
    rxMemberNumber?: string | null;
  } | null;
};

/** Which Rx dashboard a member sees, worked out from every membership on the account. */
export function rxDashboardView(data: RxMembership) {
  const rxProduct = data.products.find((p) => isRxSlug(p.slug)) ?? null;
  const others = data.products.filter((p) => !isRxSlug(p.slug));
  const status = data.bundle?.status ?? rxProduct?.status ?? null;
  const employerPaid = data.paidBy === "employer";
  return {
    kind: data.rxAccess ? ("member" as const) : data.products.length || data.profile ? ("other" as const) : ("none" as const),
    viaEssentials: data.rxAccess === "essentials",
    employerPaid,
    rxProduct,
    others,
    /** Billing here only for a directly billed Rx membership held by the primary member. */
    showBilling: data.rxAccess === "rx" && data.role !== "dependent" && !employerPaid,
    pastDue: status === "past_due" || status === "suspended",
    ending: status === "cancel_at_period_end",
  };
}
