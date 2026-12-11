import { Suspense } from "react";
import { RxFrame } from "@/components/rx/RxFrame";
import { RxSignIn } from "@/components/rx/RxSignIn";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("sign-in", "allstaff");

export default function RxSignInPage() {
  return (
    <RxFrame account>
      <Suspense fallback={null}>
        <RxSignIn />
      </Suspense>
    </RxFrame>
  );
}
