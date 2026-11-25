"use client";

import Link from "next/link";
import { useQuery } from "convex/react";
import { ArrowRight } from "lucide-react";
import { api } from "@/convex/_generated/api";
import type { CatalogProduct } from "@/lib/health-plans/types";
import { formatPrice } from "@/lib/health-plans/types";
import { RX_MONTHLY_CENTS, RX_SLUG } from "@/convex/lib/productSlugs";
import { rxHref } from "@/lib/rx/routes";
import styles from "./rx.module.css";

/** The Rx membership as the catalog prices it, or null until it is configured. */
export function useRxProduct(): { product: CatalogProduct | null; loading: boolean; monthly: string } {
  const product = useQuery(api.catalog.queries.getBySlug, { slug: RX_SLUG }) as CatalogProduct | null | undefined;
  const live = product && product.isVisible !== false ? product : null;
  return {
    product: live,
    loading: product === undefined,
    monthly: formatPrice(live?.pricing.monthlyCardCents ?? RX_MONTHLY_CENTS),
  };
}

/** Opens the AssureVantage Rx checkout (/MMARX/checkout). */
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
  const { product, loading, monthly } = useRxProduct();
  const className = `${styles.enroll} ${compact ? styles.enrollCompact : ""} ${variant === "light" ? styles.enrollLight : ""}`;

  if (!loading && !product) {
    return (
      <button type="button" className={className} disabled tabIndex={tabIndex}>
        Enrollment opens soon
      </button>
    );
  }
  return (
    <Link href={rxHref("checkout")} className={className} tabIndex={tabIndex}>
      {label ?? (compact ? "Enroll now" : `Enroll for ${monthly}/mo`)}
      <ArrowRight size={compact ? 16 : 18} aria-hidden />
    </Link>
  );
}
