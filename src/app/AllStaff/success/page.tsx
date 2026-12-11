import { RxFrame } from "@/components/rx/RxFrame";
import { RxSuccess } from "@/components/rx/RxSuccess";
import { checkoutConfirmation } from "@/lib/checkout-confirmation";
import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("success", "allstaff");

export default async function RxSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string }>;
}) {
  const state = await checkoutConfirmation((await searchParams).session_id);
  return (
    <RxFrame checkout>
      <RxSuccess state={state} site="allstaff" />
    </RxFrame>
  );
}
