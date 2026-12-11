import { Suspense } from "react";
import { RxFrame } from "@/components/rx/RxFrame";
import { FormularyExplorer } from "@/components/rx/FormularyExplorer";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("medications", "allstaff");

export default function RxMedicationsPage() {
  return (
    <RxFrame>
      <Suspense fallback={null}>
        <FormularyExplorer />
      </Suspense>
    </RxFrame>
  );
}
