import { RxFrame } from "@/components/rx/RxFrame";
import { RxDashboard } from "@/components/rx/RxDashboard";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("dashboard", "allstaff");

// Signed-out visitors never reach this page: the proxy sends them to /AllStaff/sign-in.
export default function RxDashboardPage() {
  return (
    <RxFrame account>
      <RxDashboard />
    </RxFrame>
  );
}
