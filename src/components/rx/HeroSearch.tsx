"use client";

import Link from "next/link";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { CheckCircle2, Search } from "lucide-react";
import { lookupMedication } from "@/lib/rx/formulary";
import { useRxSite } from "./useRxSite";
import { BrandNote, NoListingFound } from "./SearchFeedback";
import styles from "./rx.module.css";

const EXAMPLES = ["Lipitor", "Lisinopril", "Metformin", "Amoxicillin", "Zoloft"];

/**
 * "Is my medication $0?" — answers from the formulary as the visitor types,
 * by generic or brand name. `inline` is the quieter version used inside the
 * FAQ.
 */
export function HeroSearch({ inline = false }: { inline?: boolean }) {
  const [query, setQuery] = useState("");
  const { href } = useRxSite();
  const deferred = useDeferredValue(query);
  const inputId = useId();
  const searching = deferred.trim().length >= 2;
  const lookup = useMemo(() => (searching ? lookupMedication(deferred) : null), [deferred, searching]);
  const results = lookup?.results ?? [];
  const searchFor = lookup?.brand ? lookup.brand.generic : deferred.trim();
  const allHref = `${href("medications")}?q=${encodeURIComponent(searchFor)}`;

  return (
    <div className={styles.heroSearch} data-inline={inline || undefined}>
      <label htmlFor={inputId} className={styles.heroSearchLabel}>
        {inline ? "Check a medication" : "Is my medication $0? Check now"}
      </label>
      <div className={styles.heroSearchField}>
        <Search size={20} aria-hidden />
        <input
          id={inputId}
          type="search"
          inputMode="search"
          autoComplete="off"
          placeholder="Brand or generic name, e.g. Lipitor"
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
        {lookup
          ? results.length
            ? `${results.length} matching listings on the $0 formulary`
            : lookup.suggestion
              ? `No exact match. Did you mean ${lookup.suggestion.query}?`
              : "No matching listing found"
          : ""}
      </p>
      {lookup && (
        <div className={styles.heroResults}>
          {results.length ? (
            <>
              {lookup.brand && <BrandNote brand={lookup.brand} />}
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
            <NoListingFound lookup={lookup} onSuggest={setQuery} />
          )}
        </div>
      )}
    </div>
  );
}
