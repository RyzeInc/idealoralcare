import { FORMULARY } from "./formulary";

/**
 * "My list" on the $0 medication page, kept in the visitor's browser only.
 * Saved by printed name so a refreshed formulary keeps each visitor's list.
 * The member dashboard reads the same list.
 */
const LIST_KEY = "assurevantage-rx-my-list";
const ID_BY_RAW = new Map(FORMULARY.map((e) => [e.raw, e.id]));

export function readMyList(): number[] {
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

export function writeMyList(ids: number[]) {
  try {
    window.localStorage.setItem(LIST_KEY, JSON.stringify(ids.map((id) => FORMULARY[id].raw)));
  } catch {
    // Private mode or blocked storage: the list still works for this visit.
  }
}
