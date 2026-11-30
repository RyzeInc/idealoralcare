"use client";

import { CheckCircle2, Info, SearchX, Sparkles } from "lucide-react";
import type { MedicationLookup } from "@/lib/rx/formulary";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import styles from "./rx.module.css";

const tel = (phone: string) => `tel:${phone.replace(/\D/g, "")}`;
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function CareLine() {
  return (
    <>
      Still stuck? Call RxValet Customer Care at <a href={tel(RX_BRAND.carePhone)}>{RX_BRAND.carePhone}</a>.
    </>
  );
}

/** "Lipitor is atorvastatin: $0" — shown above the results of a brand-name search. */
export function BrandNote({ brand }: { brand: NonNullable<MedicationLookup["brand"]> }) {
  return (
    <p className={styles.brandNote}>
      <CheckCircle2 size={18} aria-hidden />
      <span>
        <strong>
          {brand.name} is {brand.generic}: $0
        </strong>{" "}
        in the strengths listed. Pharmacies fill the generic.
      </span>
    </p>
  );
}

/**
 * What to say when a search finds no listing. A close spelling is offered
 * first; "not on the list" is only said when a brand name was resolved to its
 * generic and that generic really is absent.
 */
export function NoListingFound({
  lookup,
  onSuggest,
}: {
  lookup: MedicationLookup;
  onSuggest: (query: string) => void;
}) {
  if (lookup.suggestion) {
    const { query, count } = lookup.suggestion;
    return (
      <div className={styles.searchNotice} data-kind="suggest">
        <Sparkles size={20} aria-hidden />
        <p>
          Did you mean{" "}
          <button type="button" className={styles.suggestButton} onClick={() => onSuggest(query)}>
            {query}
          </button>
          ? {count} {count === 1 ? "listing" : "listings"} at $0.
        </p>
      </div>
    );
  }
  if (lookup.brand) {
    return (
      <div className={styles.searchNotice}>
        <Info size={20} aria-hidden />
        <p>
          <strong>
            {lookup.brand.name} is {lookup.brand.generic}.
          </strong>{" "}
          {capitalize(lookup.brand.generic)} isn&apos;t on the $0 list, but members still get a discounted price,
          and thousands of medications ship 90 days from $14.95. <CareLine />
        </p>
      </div>
    );
  }
  return (
    <div className={styles.searchNotice}>
      <SearchX size={20} aria-hidden />
      <p>
        <strong>We couldn&apos;t find &ldquo;{lookup.query}&rdquo;.</strong> Check the spelling or try the generic name
        on your bottle. <CareLine />
      </p>
    </div>
  );
}
