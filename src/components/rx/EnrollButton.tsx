"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { ArrowRight, BellRing, CalendarDays } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { CatalogProduct } from "@/lib/health-plans/types";
import { formatPrice } from "@/lib/health-plans/types";
import { RX_MONTHLY_CENTS, RX_SLUG } from "@/convex/lib/productSlugs";
import { rxSiteMonthlyCents } from "@/convex/lib/rxSites";
import { useRxSite } from "./useRxSite";
import { useOpenNotify } from "./NotifyDialog";
import styles from "./rx.module.css";

/** The Rx membership as the site being viewed prices it, or null until it is configured. */
export function useRxProduct(): {
  product: CatalogProduct | null;
  loading: boolean;
  /** False only once the catalog has answered and the product is not switched on. */
  open: boolean;
  monthly: string;
  monthlyCents: number;
} {
  const product = useQuery(api.catalog.queries.getBySlug, { slug: RX_SLUG }) as CatalogProduct | null | undefined;
  const live = product && product.isVisible !== false ? product : null;
  // A client site may have its own price (AllStaff: $26.95); otherwise the catalog's.
  const { site } = useRxSite();
  const monthlyCents = rxSiteMonthlyCents(site, live?.pricing.monthlyCardCents ?? RX_MONTHLY_CENTS);
  return {
    product: live,
    loading: product === undefined,
    open: product === undefined || !!live,
    monthly: formatPrice(monthlyCents),
    monthlyCents,
  };
}

/**
 * Opens the AssureVantage Rx checkout of the site being viewed. Until the product is
 * switched on in the catalog it becomes "Get notified", which collects an
 * email or phone number instead of leading nowhere.
 */
export function EnrollButton({
  compact = false,
  label,
  variant = "primary",
  tabIndex,
}: {
  compact?: boolean;
  label?: string;
  variant?: "primary" | "light";
  tabIndex?: number;
}) {
  const { open, monthly } = useRxProduct();
  const { href } = useRxSite();
  const openNotify = useOpenNotify();
  const className = `${styles.enroll} ${compact ? styles.enrollCompact : ""} ${variant === "light" ? styles.enrollLight : ""}`;

  if (!open) {
    return (
      <button type="button" className={className} onClick={() => openNotify?.()} tabIndex={tabIndex}>
        <BellRing size={compact ? 16 : 18} aria-hidden />
        {compact ? "Get notified" : "Get notified when enrollment opens"}
      </button>
    );
  }
  return (
    <Link href={href("checkout")} className={className} tabIndex={tabIndex}>
      {label ?? (compact ? "Enroll now" : `Enroll for ${monthly}/mo`)}
      <ArrowRight size={compact ? 16 : 18} aria-hidden />
    </Link>
  );
}

/** "Coverage begins January 1, 2027", shown beside the call to action until enrollment opens. */
export function EnrollmentDate({ tone = "dark" }: { tone?: "dark" | "light" }) {
  const { open } = useRxProduct();
  const { site } = useRxSite();
  if (open) return null;
  return (
    <p className={styles.enrollmentDate} data-tone={tone}>
      <CalendarDays size={16} aria-hidden />
      Enrollment opens soon · coverage begins {site.coverageStarts}
    </p>
  );
}
