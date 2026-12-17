import { Suspense } from "react";
// The shared inline account form is styled by health.css.
import "@/app/health/health.css";
import { RxFrame } from "@/components/rx/RxFrame";
import { RxActivate } from "@/components/rx/RxActivate";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("activate", "allstaff");

/** Public: the employee ID check and account creation happen on this page, never behind a sign-in redirect. */
export default function AllStaffActivatePage() {
  return (
    <RxFrame checkout>
      <Suspense fallback={<p role="status">Loading activation…</p>}>
        <RxActivate />
      </Suspense>
    </RxFrame>
  );
}
