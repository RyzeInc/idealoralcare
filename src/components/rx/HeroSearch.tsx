"use client";

import Link from "next/link";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { CheckCircle2, Search, Truck } from "lucide-react";
import { searchFormulary } from "@/lib/rx/formulary";
import { rxHref } from "@/lib/rx/routes";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import styles from "./rx.module.css";

const EXAMPLES = ["Atorvastatin", "Lisinopril", "Metformin", "Amoxicillin", "Sertraline"];

/** "Is my medication free?" — answers from the formulary as the visitor types. */
export function HeroSearch() {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const inputId = useId();
  const results = useMemo(
    () => (deferred.trim().length >= 2 ? searchFormulary(deferred) : []),
    [deferred],
  );
  const searching = deferred.trim().length >= 2;
  const allHref = `${rxHref("medications")}?q=${encodeURIComponent(deferred.trim())}`;

  return (
    <div className={styles.heroSearch}>
      <label htmlFor={inputId} className={styles.heroSearchLabel}>
        Is my medication $0? Check now
      </label>
      <div className={styles.heroSearchField}>
        <Search size={20} aria-hidden />
        <input
          id={inputId}
          type="search"
          inputMode="search"
          autoComplete="off"
          placeholder="Type a medication, e.g. atorvastatin"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-describedby={`${inputId}-status`}
        />
      </div>
      {!searching && (
        <div className={styles.heroExamples}>
          <span>Try</span>
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => setQuery(ex)}>
              {ex}
            </button>
          ))}
        </div>
      )}
      <p id={`${inputId}-status`} className="sr-only" aria-live="polite">
        {searching ? `${results.length} matching medications on the $0 formulary` : ""}
      </p>
      {searching && (
        <div className={styles.heroResults}>
          {results.length ? (
            <>
              <ul>
                {results.slice(0, 5).map((entry) => (
                  <li key={entry.id}>
                    <CheckCircle2 size={18} aria-hidden className={styles.okIcon} />
                    <span className={styles.heroResultName}>{entry.name}</span>
                    <span className={styles.zero}>$0</span>
                  </li>
                ))}
              </ul>
              <Link href={allHref} className={styles.heroResultsAll}>
                {results.length > 5
                  ? `See all ${results.length} matches with quantities →`
                  : "See quantities and details →"}
              </Link>
            </>
          ) : (
            <div className={styles.heroNoMatch}>
              <Truck size={20} aria-hidden />
              <p>
                <strong>Not on the $0 list?</strong> You still get a discounted price, and thousands of
                medications ship 90 days from $14.95. Call RxValet care at{" "}
                <a href={`tel:${RX_BRAND.carePhone.replace(/\D/g, "")}`}>{RX_BRAND.carePhone}</a> for your
                lowest-cost option.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
