import { RxFrame } from "@/components/rx/RxFrame";
import { RxTerms } from "@/components/rx/RxTerms";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("terms", "allstaff");

export default function RxTermsPage() {
  return (
    <RxFrame>
      <RxTerms site="allstaff" />
    </RxFrame>
  );
}
