import { notFound } from "next/navigation";

/**
 * Any /AllStaff address without a page renders the Rx site's own not-found page
 * (src/app/AllStaff/not-found.tsx) instead of the bare framework 404.
 */
export default function RxMissingPage() {
  notFound();
}
