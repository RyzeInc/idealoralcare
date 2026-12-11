import { Suspense } from "react";
// The shared inline account and member-details forms are styled by health.css.
import "@/app/health/health.css";
import { RxFrame } from "@/components/rx/RxFrame";
import { RxCheckout } from "@/components/rx/RxCheckout";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("checkout", "allstaff");

/** Public: account creation happens inline on this page, never behind a sign-in redirect. */
export default function RxCheckoutPage() {
  return (
    <RxFrame checkout>
      <Suspense fallback={<p role="status">Loading enrollment…</p>}>
        <RxCheckout />
      </Suspense>
    </RxFrame>
  );
}
