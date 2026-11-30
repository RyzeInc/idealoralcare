"use client";

import { useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Check, ClipboardList, Plus, Printer, Search, Trash2, X } from "lucide-react";
import {
  CONDITIONS,
  FORMULARY,
  lookupMedication,
  matchesCondition,
  type ConditionKey,
  type FormularyEntry,
} from "@/lib/rx/formulary";
import { RX_PROGRAM_DETAILS } from "@/lib/rx/content";
import { RX_BRAND, RX_FORMULARY_COUNT } from "@/convex/lib/rxBrand";
import { EnrollButton } from "./EnrollButton";
import { Reveal } from "./Motion";
import { BrandNote, NoListingFound } from "./SearchFeedback";
import { readMyList as readList, writeMyList as writeList } from "@/lib/rx/myList";
import styles from "./rx.module.css";

const PAGE = 60;

/** What each quantity column says, in words where there is no number. */
function quantities(entry: FormularyEntry): { pharmacy: string; mail: string; pharmacyStatus: boolean; mailStatus: boolean } {
  const n = (v: number) => v.toLocaleString("en-US");
  if (entry.retailQty === null && entry.homeDeliveryQty === null) {
    return { pharmacy: "Ask RxValet", mail: "Ask RxValet", pharmacyStatus: true, mailStatus: true };
  }
  return {
    pharmacy: entry.retailQty === null ? "Mail only" : n(entry.retailQty),
    mail: entry.homeDeliveryQty === null ? "Pharmacy only" : n(entry.homeDeliveryQty),
    pharmacyStatus: entry.retailQty === null,
    mailStatus: entry.homeDeliveryQty === null,
  };
}

const isCondition = (value: string | null): value is ConditionKey => CONDITIONS.some((c) => c.key === value);

export function FormularyExplorer() {
  const params = useSearchParams();
  const initialCondition = params.get("c");
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [condition, setCondition] = useState<ConditionKey | "">(isCondition(initialCondition) ? initialCondition : "");
  const [myList, setMyList] = useState<number[]>([]);
  const [toast, setToast] = useState<{ key: number; count: number } | null>(null);
  const [listInView, setListInView] = useState(false);
  const listRef = useRef<HTMLElement>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const toastSeq = useRef(0);
  const deferred = useDeferredValue(query);
  // Paging restarts whenever the search or condition changes.
  const filterKey = JSON.stringify([deferred, condition]);
  const [paging, setPaging] = useState({ key: filterKey, limit: PAGE });
  const limit = paging.key === filterKey ? paging.limit : PAGE;

  // The saved list lives in this browser only; read it after hydration.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMyList(readList()));
    return () => cancelAnimationFrame(frame);
  }, []);

  // The "My list" pill only shows while the list itself is off screen.
  useEffect(() => {
    const node = listRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setListInView(entry.isIntersecting), { threshold: 0.15 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Search always covers every medication; the condition narrows what is shown.
  const lookup = useMemo(() => lookupMedication(deferred), [deferred]);
  const results = useMemo(
    () => (condition ? lookup.results.filter((e) => matchesCondition(e, condition)) : lookup.results),
    [lookup, condition],
  );
  const searching = !!deferred.trim();
  const conditionLabel = CONDITIONS.find((c) => c.key === condition)?.label;
  const outsideCondition = condition && searching ? lookup.results.length - results.length : 0;

  const saved = new Set(myList);
  const toggle = (entry: FormularyEntry) => {
    const adding = !saved.has(entry.id);
    const next = adding ? [...myList, entry.id] : myList.filter((x) => x !== entry.id);
    setMyList(next);
    writeList(next);
    toastSeq.current += 1;
    setToast(adding ? { key: toastSeq.current, count: next.length } : null);
  };
  const showList = () => {
    listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    listHeadingRef.current?.focus({ preventScroll: true });
    setToast(null);
  };

  return (
    <>
      <section className={styles.pageHero}>
        <div className={styles.container}>
          <p className={styles.heroEyebrow}>$0 Enhanced Medication Formulary</p>
          <h1 className={styles.pageTitle}>Find your medications. See what&apos;s $0.</h1>
          <p className={styles.heroLead}>
            {RX_FORMULARY_COUNT} commonly prescribed acute, preventive and routine medications and strengths at no
            cost to AssureVantage Rx members, in the quantities listed. Search by the brand or generic name, save
            the ones you take and print the list for your doctor.
          </p>
          <div className={`${styles.heroSearchField} ${styles.pageSearch}`}>
            <Search size={20} aria-hidden />
            <input
              type="search"
              aria-label="Search the $0 medication list"
              placeholder="Brand or generic name, e.g. Lipitor or atorvastatin"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus={!!params.get("q")}
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} aria-label="Clear search">
                <X size={18} />
              </button>
            )}
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <div className={`${styles.container} ${styles.formularyLayout}`}>
          <div>
            <div className={`${styles.resultsBar} ${styles.noPrint}`}>
              <p aria-live="polite">
                <strong>{results.length.toLocaleString("en-US")}</strong>{" "}
                {searching || condition
                  ? `${results.length === 1 ? "match" : "matches"}${conditionLabel ? ` in ${conditionLabel}` : ""}`
                  : "medications and strengths, A–Z"}
              </p>
              <label className={styles.conditionSelect}>
                <span>Browse by condition</span>
                <select value={condition} onChange={(e) => setCondition(e.target.value as ConditionKey | "")}>
                  <option value="">All medications</option>
                  {CONDITIONS.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {outsideCondition > 0 && (
              <p className={`${styles.searchNotice} ${styles.noPrint}`} data-kind="scope">
                <span>
                  {results.length} in {conditionLabel}, {lookup.results.length} in all medications.{" "}
                  <button type="button" className={styles.suggestButton} onClick={() => setCondition("")}>
                    Show all {lookup.results.length}
                  </button>
                </span>
              </p>
            )}
            {lookup.brand && results.length > 0 && <BrandNote brand={lookup.brand} />}

            {results.length ? (
              <div className={`${styles.medTable} ${styles.noPrint}`} role="table" aria-label="$0 medications">
                <div className={styles.medHead} role="row">
                  <span role="columnheader">Medication</span>
                  <span role="columnheader">At the pharmacy</span>
                  <span role="columnheader">By mail (90 days)</span>
                  <span role="columnheader">You pay</span>
                  <span role="columnheader">
                    <span className="sr-only">My list</span>
                  </span>
                </div>
                {results.slice(0, limit).map((entry) => {
                  const q = quantities(entry);
                  const isSaved = saved.has(entry.id);
                  return (
                    <div key={entry.id} className={styles.medRow} role="row">
                      <span role="cell" className={styles.medName}>
                        {entry.name}
                      </span>
                      <span role="cell" data-label="At the pharmacy" data-status={q.pharmacyStatus || undefined}>
                        {q.pharmacy}
                      </span>
                      <span role="cell" data-label="By mail (90 days)" data-status={q.mailStatus || undefined}>
                        {q.mail}
                      </span>
                      <span role="cell" className={styles.zero}>
                        $0
                      </span>
                      <span role="cell">
                        <button
                          type="button"
                          className={styles.saveButton}
                          aria-pressed={isSaved}
                          aria-label={`${isSaved ? "Remove" : "Save"} ${entry.name} ${isSaved ? "from" : "to"} my list`}
                          onClick={() => toggle(entry)}
                        >
                          {isSaved ? <Check size={15} aria-hidden /> : <Plus size={15} aria-hidden />}
                          {isSaved ? "Saved" : "Save"}
                        </button>
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : outsideCondition > 0 ? null : (
              <div className={styles.noPrint}>
                <NoListingFound lookup={lookup} onSuggest={setQuery} />
              </div>
            )}
            {results.length > limit && (
              <button
                type="button"
                className={`${styles.loadMore} ${styles.noPrint}`}
                onClick={() => setPaging({ key: filterKey, limit: limit + PAGE })}
              >
                Show more ({(results.length - limit).toLocaleString("en-US")} remaining)
              </button>
            )}

            <Reveal className={`${styles.detailsCard} ${styles.noPrint}`}>
              <h2>Program details</h2>
              <ol>
                {RX_PROGRAM_DETAILS.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ol>
            </Reveal>
          </div>

          <aside ref={listRef} id="my-list" className={styles.myList} aria-label="My medication list">
            <div className={styles.myListHead}>
              <ClipboardList size={20} aria-hidden />
              <h2 ref={listHeadingRef} tabIndex={-1}>
                My medication list
              </h2>
              <span>{myList.length}</span>
            </div>
            {myList.length ? (
              <ul>
                {myList.map((id) => {
                  const entry = FORMULARY[id];
                  const q = quantities(entry);
                  return (
                    <li key={id}>
                      <span>
                        {entry.name}
                        <small>
                          $0 · at the pharmacy {q.pharmacy.toLowerCase()} · by mail {q.mail.toLowerCase()}
                        </small>
                      </span>
                      <button
                        type="button"
                        className={styles.noPrint}
                        onClick={() => toggle(entry)}
                        aria-label={`Remove ${entry.name}`}
                      >
                        <X size={16} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={styles.fine}>
                Tap <strong>Save</strong> beside a medication to keep it here, then print the list to share with your
                doctor.
              </p>
            )}
            {myList.length > 0 && (
              <div className={`${styles.myListActions} ${styles.noPrint}`}>
                <button type="button" onClick={() => window.print()} className={styles.button}>
                  <Printer size={17} aria-hidden /> Print for my doctor
                </button>
                <button
                  type="button"
                  className={styles.textButton}
                  onClick={() => {
                    setMyList([]);
                    writeList([]);
                  }}
                >
                  <Trash2 size={15} aria-hidden /> Clear
                </button>
              </div>
            )}
            <p className={`${styles.fine} ${styles.printOnly}`}>
              AssureVantage Rx, powered by RxValet — $0 Enhanced Medication Formulary. Listed doses and quantities
              only. Pharmacy questions: {RX_BRAND.carePhone}.
            </p>
            <div className={`${styles.myListCta} ${styles.noPrint}`}>
              <p>
                <strong>All of these, $0</strong> for your household with one membership.
              </p>
              <EnrollButton />
            </div>
          </aside>
        </div>
      </section>

      <div className={`${styles.listDock} ${styles.noPrint}`}>
        {toast && (
          <p key={toast.key} className={styles.listToast} role="status">
            <Check size={16} aria-hidden />
            <span>Saved to your list ({toast.count})</span>
            <button type="button" onClick={showList}>
              View
            </button>
          </p>
        )}
        {myList.length > 0 && !listInView && !toast && (
          <button type="button" className={styles.listPill} onClick={showList}>
            <ClipboardList size={17} aria-hidden /> My list ({myList.length})
          </button>
        )}
      </div>
    </>
  );
}
