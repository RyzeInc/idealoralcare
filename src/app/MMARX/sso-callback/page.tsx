import { rxMetadata } from "@/lib/rx/metadata";

export const metadata = rxMetadata("sso-callback");

// Google sign-in from the Rx checkout completes here, then returns to /MMARX/checkout.
export { default } from "@/app/health/sso-callback/page";
