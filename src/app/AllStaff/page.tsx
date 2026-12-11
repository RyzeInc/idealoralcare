import { RxFrame } from "@/components/rx/RxFrame";
import { RxHome } from "@/components/rx/RxHome";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("home", "allstaff");

export default function RxHomePage() {
  return (
    <RxFrame>
      <RxHome />
    </RxFrame>
  );
}
