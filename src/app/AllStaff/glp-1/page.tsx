import { RxFrame } from "@/components/rx/RxFrame";
import { Glp1Page } from "@/components/rx/Glp1Page";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("glp-1", "allstaff");

export default function RxGlp1Page() {
  return (
    <RxFrame>
      <Glp1Page />
    </RxFrame>
  );
}
