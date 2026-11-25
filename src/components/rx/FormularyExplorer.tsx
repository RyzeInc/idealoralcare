"use client";

import { useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { ClipboardList, Minus, Plus, Printer, Search, Trash2, X } from "lucide-react";
import {
  CONDITIONS,
  FORMULARY,
  FORMULARY_SECTIONS,
  matchesCondition,
  searchFormulary,
  type ConditionKey,
  type FormularyEntry,
  type FormularySection,
} from "@/lib/rx/formulary";
import { RX_PROGRAM_DETAILS } from "@/lib/rx/content";
import { RX_BRAND } from "@/convex/lib/rxBrand";
import { EnrollButton } from "./EnrollButton";
import { Reveal } from "./Motion";
import styles from "./rx.module.css";

const PAGE = 60;
const LIST_KEY = "assurevantage-rx-my-list";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

// Saved by printed name so a refreshed formulary keeps each visitor's list.
const ID_BY_RAW = new Map(FORMULARY.map((e) => [e.raw, e.id]));

function readList(): number[] {
  try {
    const raw = window.localStorage.getItem(LIST_KEY);
    const names = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(names)
      ? names.flatMap((name) => {
          const id = typeof name === "string" ? ID_BY_RAW.get(name) : undefined;
          return id === undefined ? [] : [id];
        })
      : [];
  } catch {
    return [];
  }
}

function writeList(ids: number[]) {
  try {
    window.localStorage.setItem(LIST_KEY, JSON.stringify(ids.map((id) => FORMULARY[id].raw)));
  } catch {
    // Private mode or blocked storage: the list still works for this visit.
  }
}

function qty(value: number | null) {
  return value === null ? "—" : value.toLocaleString("en-US");
}

const SECTION_LABEL: Record<FormularySection, string> = {
  acute: "Acute",
  preventive: "Preventive",
  routine: "Routine",
};

export function FormularyExplorer() {
  const params = useSearchParams();
  const initialCondition = params.get("c");
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [section, setSection] = useState<FormularySection | "all">("all");
  const [condition, setCondition] = useState<ConditionKey | null>(
    CONDITIONS.some((c) => c.key === initialCondition) ? (initialCondition as ConditionKey) : null,
  );
  const [letter, setLetter] = useState<string | null>(null);
  const [myList, setMyList] = useState<number[]>([]);
  const deferred = useDeferredValue(query);
  // Paging restarts whenever the filters change.
  const filterKey = JSON.stringify([deferred, section, condition, letter]);
  const [paging, setPaging] = useState({ key: filterKey, limit: PAGE });
  const limit = paging.key === filterKey ? paging.limit : PAGE;

  // The saved list lives in this browser only; read it after hydration.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMyList(readList()));
    return () => cancelAnimationFrame(frame);
  }, []);

  const results = useMemo(() => {
    let rows: FormularyEntry[] = searchFormulary(deferred);
    if (section !== "all") rows = rows.filter((e) => e.section === section);
    if (condition) rows = rows.filter((e) => matchesCondition(e, condition));
    if (letter && !deferred.trim()) rows = rows.filter((e) => e.letter === letter);
    return rows;
  }, [deferred, section, condition, letter]);

  const lettersPresent = useMemo(() => new Set(FORMULARY.map((e) => e.letter)), []);
  const saved = new Set(myList);
  const toggle = (id: number) => {
    setMyList((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      writeList(next);
      return next;
    });
  };
  const clearAll = () => {
    setQuery("");
    setSection("all");
    setCondition(null);
    setLetter(null);
  };
  const filtered = !!(deferred.trim() || section !== "all" || condition || letter);

  return (
    <>
      <section className={styles.pageHero}>
        <div className={styles.container}>
          <p className={styles.heroEyebrow}>$0 Enhanced Medication Formulary</p>
          <h1 className={styles.pageTitle}>Find your medications. See what&apos;s $0.</h1>
          <p className={styles.heroLead}>
            Over 1,000 commonly prescribed acute, preventive and routine medications at no cost to AssureVantage
            Rx members, in the doses and quantities listed. Save the ones you take and print the list for your
            doctor.
          </p>
          <div className={`${styles.heroSearchField} ${styles.pageSearch}`}>
            <Search size={20} aria-hidden />
            <input
              type="search"
              aria-label="Search the $0 medication list"
              placeholder="Search by medication name or strength"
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
            <div className={`${styles.filters} ${styles.noPrint}`}>
              <div className={styles.segmented} role="group" aria-label="Medication group">
                {[{ key: "all" as const, label: "All" }, ...FORMULARY_SECTIONS].map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={section === s.key}
                    onClick={() => setSection(s.key)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <div className={styles.chips} role="group" aria-label="Browse by condition">
                {CONDITIONS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    aria-pressed={condition === c.key}
                    onClick={() => setCondition((cur) => (cur === c.key ? null : c.key))}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              {!deferred.trim() && (
                <div className={styles.letters} role="group" aria-label="Jump to letter">
                  {LETTERS.map((l) => (
                    <button
                      key={l}
                      type="button"
                      disabled={!lettersPresent.has(l)}
                      aria-pressed={letter === l}
                      onClick={() => setLetter((cur) => (cur === l ? null : l))}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              )}
              {section !== "all" && (
                <p className={styles.fine}>{FORMULARY_SECTIONS.find((s) => s.key === section)?.blurb}</p>
              )}
            </div>

            <div className={`${styles.resultsBar} ${styles.noPrint}`}>
              <p aria-live="polite">
                <strong>{results.length.toLocaleString("en-US")}</strong>{" "}
                {results.length === 1 ? "listing" : "listings"}
                {filtered ? " match" : " on the formulary"}
              </p>
              {filtered && (
                <button type="button" onClick={clearAll} className={styles.textButton}>
                  Clear filters
                </button>
              )}
            </div>

            {results.length ? (
              <div className={`${styles.medTable} ${styles.noPrint}`} role="table" aria-label="$0 medications">
                <div className={styles.medHead} role="row">
                  <span role="columnheader">Medication</span>
                  <span role="columnheader">Retail qty</span>
                  <span role="columnheader">Mail-order qty</span>
                  <span role="columnheader">You pay</span>
                  <span role="columnheader">
                    <span className="sr-only">My list</span>
                  </span>
                </div>
                {results.slice(0, limit).map((entry) => (
                  <div key={entry.id} className={styles.medRow} role="row">
                    <span role="cell" className={styles.medName}>
                      {entry.name}
                      <em data-section={entry.section}>{SECTION_LABEL[entry.section]}</em>
                    </span>
                    <span role="cell" data-label="Retail">
                      {qty(entry.retailQty)}
                    </span>
                    <span role="cell" data-label="Mail order">
                      {qty(entry.homeDeliveryQty)}
                    </span>
                    <span role="cell" className={styles.zero}>
                      $0
                    </span>
                    <span role="cell">
                      <button
                        type="button"
                        className={styles.saveButton}
                        aria-pressed={saved.has(entry.id)}
                        aria-label={`${saved.has(entry.id) ? "Remove" : "Add"} ${entry.name} ${saved.has(entry.id) ? "from" : "to"} my list`}
                        onClick={() => toggle(entry.id)}
                      >
                        {saved.has(entry.id) ? <Minus size={16} /> : <Plus size={16} />}
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className={`${styles.noMatch} ${styles.noPrint}`}>
                <h2>Not on the $0 list</h2>
                <p>
                  You still receive a discounted price with AssureVantage Rx, and thousands of medications ship
                  90 days from $14.95. For medications over $200, ask about Prescription Assistance. Call RxValet
                  Customer Care at{" "}
                  <a href={`tel:${RX_BRAND.carePhone.replace(/\D/g, "")}`}>{RX_BRAND.carePhone}</a>.
                </p>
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

          <aside className={styles.myList} aria-label="My medication list">
            <div className={styles.myListHead}>
              <ClipboardList size={20} aria-hidden />
              <h2>My medication list</h2>
              <span>{myList.length}</span>
            </div>
            {myList.length ? (
              <ul>
                {myList.map((id) => {
                  const entry = FORMULARY[id];
                  return (
                    <li key={id}>
                      <span>
                        {entry.name}
                        <small>
                          $0 · retail {qty(entry.retailQty)} · mail order {qty(entry.homeDeliveryQty)}
                        </small>
                      </span>
                      <button
                        type="button"
                        className={styles.noPrint}
                        onClick={() => toggle(id)}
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
                Tap <Plus size={13} aria-hidden className={styles.inlineIcon} /> beside a medication to save it here, then print the list to
                share with your doctor.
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
    </>
  );
}
