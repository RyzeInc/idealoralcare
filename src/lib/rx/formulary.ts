import data from "./formulary.json";
import { BRAND_DISPLAY, BRAND_TO_GENERIC } from "./brands";

/**
 * The RxValet $0 Enhanced Medication Formulary, as supplied for 2026
 * (Notes/RXValet). Each row is one listed drug, strength and form with the
 * quantity covered at a retail pharmacy and by home delivery (mail order).
 *
 * The source PDF lists acute medications, then a preventive group (aspirin,
 * statins, contraceptives, vitamins, smoking cessation…), then routine
 * maintenance medications. Rows repeated between groups appear once.
 */
export type FormularySection = "acute" | "preventive" | "routine";

export interface FormularyEntry {
  id: number;
  /** As printed on the formulary, e.g. "ATORVASTATIN 10MG TABLET". */
  raw: string;
  /** Readable name, e.g. "Atorvastatin 10 mg tablet". */
  name: string;
  /** Leading drug word(s) used for grouping, e.g. "Atorvastatin". */
  drug: string;
  retailQty: number | null;
  homeDeliveryQty: number | null;
  section: FormularySection;
  letter: string;
}

type Row = [string, number | null, number | null, FormularySection];

const KEEP_UPPER = new Set([
  "HCL", "HCTZ", "ER", "SR", "XL", "DR", "EC", "DR/EC", "ODT", "PF", "IR", "CR", "LA", "IU", "PEG", "KCL", "NACL", "D3", "B", "D", "DS", "DM", "FE", "HD", "BD", "NA", "II", "III",
]);

const UNITS = new Set(["MG", "MCG", "ML", "G", "UNIT", "UNITS"]);
const unit = (u: string) => (u.toUpperCase() === "ML" ? "mL" : u.toLowerCase());

function prettyPart(part: string): string {
  if (!part || part === "/" || part === "-") return part;
  if (UNITS.has(part)) return unit(part);
  if (KEEP_UPPER.has(part)) return part;
  if (/\d/.test(part)) {
    // "10MG" → "10 mg", "5MG" → "5 mg"; ratios and percentages stay as printed.
    return part.replace(/^(\d[\d.,]*)(MG|MCG|ML|G|UNIT|IU)$/i, (_, d: string, u: string) => `${d} ${unit(u)}`);
  }
  return part.charAt(0) + part.slice(1).toLowerCase();
}

function prettyToken(token: string): string {
  if (!token) return token;
  if (UNITS.has(token)) return unit(token);
  if (KEEP_UPPER.has(token)) return token;
  return token.split(/([/-])/).map(prettyPart).join("");
}

export function prettyMedicationName(raw: string): string {
  const cleaned = raw.replace(/\sN\/A\s/g, " ").replace(/\s+-\s+GENERIC$/, " (generic)").replace(/\s+/g, " ").trim();
  const words = cleaned.split(" ").map(prettyToken);
  const name = words.join(" ");
  // Keep the first word capitalised and forms lower-case after the strength.
  return name
    .replace(/\b(Tablet|Capsule|Solution|Suspension|Cream|Ointment|Drops|Syrup|Gel|Lotion|Patch|Inhaler|Kit|Liquid|Gum|Lozenge|Spray|Powder|Elixir|Shampoo|Packet|Granules|Strip|Lancets|Needle|Needles|Syringe|Vaccine|Flush|Injection|Mouthwash|Cartridge|Pump|Chewable|Pack|Dose|Month|For|Reconstitution|Recon|Nebulization|Ophth|Eye|Preparations|Aerosol|Metered)\b/g, (w, _m, offset: number) =>
      offset === 0 ? w : w.toLowerCase(),
    )
    .replace(/\(generic\)/, "(generic)");
}

function drugOf(raw: string): string {
  const head = raw.split(/\s(?=\d)|\s\(/)[0];
  return prettyMedicationName(head);
}

export const FORMULARY: FormularyEntry[] = (data.rows as Row[]).map(([raw, retailQty, homeDeliveryQty, section], id) => {
  const name = prettyMedicationName(raw);
  const letter = /^[A-Z]/.test(raw) ? raw[0] : "#";
  return { id, raw, name, drug: drugOf(raw), retailQty, homeDeliveryQty, section, letter };
});

const NUMBER = /(\d+(?:\.\d+)?)/;

/**
 * A–Z with strengths compared as numbers: "5 mg, 10 mg, 20 mg, 50 mg" rather
 * than the character order "10, 20, 5, 50". Decimals compare by value too, so
 * 0.25 mg comes before 0.5 mg.
 */
export function naturalCompare(a: string, b: string): number {
  const as = a.toLowerCase().split(NUMBER);
  const bs = b.toLowerCase().split(NUMBER);
  for (let i = 0; i < Math.min(as.length, bs.length); i++) {
    if (as[i] === bs[i]) continue;
    // split() with a capture group puts the numbers at odd indexes.
    if (i % 2 === 1) return parseFloat(as[i]) - parseFloat(bs[i]) || as[i].localeCompare(bs[i]);
    return as[i].localeCompare(bs[i]);
  }
  return as.length - bs.length;
}

/** The whole formulary in one A–Z order, across the acute, preventive and routine groups. */
export const FORMULARY_AZ: FormularyEntry[] = [...FORMULARY].sort((a, b) => naturalCompare(a.name, b.name));

export const FORMULARY_SECTIONS: { key: FormularySection; label: string; blurb: string }[] = [
  { key: "acute", label: "Acute", blurb: "Short-term needs like infections, pain and allergies." },
  { key: "preventive", label: "Preventive", blurb: "Everyday prevention such as low-dose statins, contraception and smoking cessation." },
  { key: "routine", label: "Routine", blurb: "Ongoing maintenance medications for chronic conditions." },
];

/**
 * Browse-by-condition shortcuts. Each lists generic ingredients that appear on
 * the formulary for that need; a medication may appear under more than one.
 * These are browsing aids, not treatment guidance.
 */
export const CONDITIONS = [
  { key: "allergy", label: "Allergy", match: /\b(CETIRIZINE|LEVOCETIRIZINE|LORATADINE|MONTELUKAST|FLUTICASONE|DIPHENHYDRAMINE|HYDROXYZINE|CYPROHEPTADINE)\b/ },
  { key: "pain", label: "Arthritis & pain", match: /\b(IBUPROFEN|NAPROXEN|MELOXICAM|CELECOXIB|DICLOFENAC|ACETAMINOPHEN|CYCLOBENZAPRINE|METHOCARBAMOL|BACLOFEN|TIZANIDINE|PREDNISONE|METHYLPREDNISOLONE|ALLOPURINOL|COLCHICINE|ETODOLAC|NABUMETONE|GABAPENTIN)\b/ },
  { key: "heart", label: "Blood pressure & heart", match: /\b(LISINOPRIL|AMLODIPINE|LOSARTAN|METOPROLOL|ATENOLOL|CARVEDILOL|HYDROCHLOROTHIAZIDE|HCTZ|FUROSEMIDE|SPIRONOLACTONE|BENAZEPRIL|ENALAPRIL|CLONIDINE|PROPRANOLOL|DILTIAZEM|VERAPAMIL|IRBESARTAN|WARFARIN|ISOSORBIDE|HYDRALAZINE|DIGOXIN|AMIODARONE|NIFEDIPINE|BISOPROLOL|TRIAMTERENE|RAMIPRIL|QUINAPRIL|LABETALOL|ACEBUTOLOL|AMILORIDE|BUMETANIDE)\b/ },
  { key: "cholesterol", label: "Cholesterol", match: /\b(ATORVASTATIN|ROSUVASTATIN|SIMVASTATIN|PRAVASTATIN|LOVASTATIN|FENOFIBRATE|GEMFIBROZIL)\b/ },
  { key: "cold", label: "Cold & cough", match: /\b(BENZONATATE|GUAIFENESIN|BROMFED|PROMETHAZINE HCL\/CODEINE)\b/ },
  { key: "infection", label: "Infections", match: /\b(AMOXICILLIN|AZITHROMYCIN|CEPHALEXIN|DOXYCYCLINE|CEFDINIR|CIPROFLOXACIN HCL|SULFAMETHOXAZOLE|BACTRIM|METRONIDAZOLE|FLUCONAZOLE|NITROFURANTOIN|OSELTAMIVIR|ACYCLOVIR|VALACYCLOVIR)\b/ },
  { key: "diabetes", label: "Diabetes", match: /\b(METFORMIN|GLIPIZIDE|GLIMEPIRIDE|GLYBURIDE|ACARBOSE|LANCETS|DIABETIC TESTING|PEN NEEDLES)\b/ },
  { key: "womens", label: "Women's health", match: /\b(ESTRADIOL|NORETHINDRONE|LEVONORGESTREL|MEDROXYPROGESTERONE|DESOGESTREL|NORGESTIMATE|DROSPIRENONE|ETHYNODIOL|NORGESTREL|TAMOXIFEN|ANASTROZOLE|ALENDRONATE|FOLIC ACID)\b/ },
  { key: "mens", label: "Men's health", match: /\b(FINASTERIDE|TESTOSTERONE)\b/ },
  { key: "mental", label: "Mental health", match: /\b(SERTRALINE|FLUOXETINE|BUPROPION|HYDROXYZINE)\b/ },
  { key: "eye", label: "Pink eye", match: /\b(OFLOXACIN 0\.3% DROPS|POLYMYXIN B SULF\/TRIMETHOPRIM|CIPROFLOXACIN EYE|ERYTHROMYCIN BASE 5MG\/G OINTMENT|LEVOFLOXACIN 0\.5% DROPS|SULFACETAMIDE)\b/ },
] as const;

export type ConditionKey = (typeof CONDITIONS)[number]["key"];

export function matchesCondition(entry: FormularyEntry, key: ConditionKey): boolean {
  const condition = CONDITIONS.find((c) => c.key === key);
  return !!condition && condition.match.test(entry.raw);
}

const normalize = (s: string) => s.toUpperCase().replace(/[^A-Z0-9%./ ]+/g, " ").replace(/\s+/g, " ").trim();
const HAYSTACK = new Map(FORMULARY.map((e) => [e.id, normalize(e.raw)]));

/** Plain text match: every query word must appear; names that start with the query rank first. */
function textSearch(query: string, entries: FormularyEntry[]): FormularyEntry[] {
  const q = normalize(query);
  if (!q) return entries;
  const words = q.split(" ");
  const hay = (e: FormularyEntry) => HAYSTACK.get(e.id) ?? normalize(e.raw);
  return entries
    .filter((e) => words.every((w) => hay(e).includes(w)))
    .sort((a, b) => Number(!hay(a).startsWith(q)) - Number(!hay(b).startsWith(q)) || naturalCompare(a.name, b.name));
}

/** The brand name at the start of a query ("lipitor 20" → lipitor), if any. */
function brandAtStart(query: string): { brand: string; rest: string } | null {
  const words = query.toLowerCase().trim().split(/\s+/);
  for (let n = Math.min(words.length, 3); n > 0; n--) {
    const brand = words.slice(0, n).join(" ");
    if (BRAND_TO_GENERIC[brand]) return { brand, rest: words.slice(n).join(" ") };
  }
  return null;
}

// Optimal string alignment distance: edits, plus swapping two neighbours
// ("metfromin" is one swap from "metformin").
function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Every word worth suggesting: drug words from the formulary plus one-word brand names. */
const VOCABULARY: string[] = [
  ...new Set([
    ...FORMULARY.flatMap((e) => e.raw.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4)),
    ...Object.keys(BRAND_TO_GENERIC).filter((b) => /^[a-z]+$/.test(b)),
  ]),
];

/** The closest known word to a misspelling, or null when nothing is close enough. */
function closestWord(word: string): string | null {
  if (word.length < 4 || /\d/.test(word)) return null;
  const allowed = word.length <= 5 ? 1 : word.length <= 9 ? 2 : 3;
  let best: { word: string; score: number } | null = null;
  for (const candidate of VOCABULARY) {
    if (Math.abs(candidate.length - word.length) > allowed && candidate.length < word.length) continue;
    // A half-typed word ("metfr") is compared with the start of each candidate too.
    const whole = editDistance(word, candidate);
    const prefix = candidate.length > word.length ? editDistance(word, candidate.slice(0, word.length)) : Infinity;
    const distance = Math.min(whole, prefix);
    if (distance > allowed) continue;
    // Prefer whole-word matches, then the same first letter: people rarely mistype the first letter.
    const score = distance + (whole <= prefix ? 0 : 0.25) + (candidate[0] === word[0] ? 0 : 0.75);
    if (!best || score < best.score) best = { word: candidate, score };
  }
  return best?.word ?? null;
}

export interface MedicationLookup {
  /** The search as typed, trimmed. */
  query: string;
  /** Matching $0 listings, A–Z; for a brand name, the listings for its generic. */
  results: FormularyEntry[];
  /** Set when the query was a brand name: "Lipitor" is atorvastatin. */
  brand: { name: string; generic: string } | null;
  /** When nothing matched, a close spelling that does match ("metformin" for "metfromin"). */
  suggestion: { query: string; count: number } | null;
}

function resolve(query: string, entries: FormularyEntry[]): Omit<MedicationLookup, "suggestion"> {
  const direct = textSearch(query, entries);
  const found = brandAtStart(query);
  if (direct.length || !found) return { query: query.trim(), results: direct, brand: null };
  const generic = BRAND_TO_GENERIC[found.brand];
  return {
    query: query.trim(),
    results: textSearch(`${generic} ${found.rest}`, entries),
    brand: { name: BRAND_DISPLAY[found.brand], generic },
  };
}

/**
 * Answers "is my medication $0?" the way a person asks it: by generic name,
 * by the brand name on the box, or misspelled. Only a real lookup produces an
 * empty result; a misspelling returns a suggestion instead.
 */
export function lookupMedication(query: string, entries: FormularyEntry[] = FORMULARY_AZ): MedicationLookup {
  const hit = resolve(query, entries);
  if (hit.results.length || hit.brand || !hit.query) return { ...hit, suggestion: null };
  const words = hit.query.toLowerCase().split(/\s+/);
  const corrected = words.map((w) => (VOCABULARY.includes(w) || /\d/.test(w) ? w : (closestWord(w) ?? w))).join(" ");
  if (corrected === words.join(" ")) return { ...hit, suggestion: null };
  const count = resolve(corrected, entries).results.length;
  return { ...hit, suggestion: count ? { query: corrected, count } : null };
}

/** The matching $0 listings for a query, including brand names, A–Z. */
export function searchFormulary(query: string, entries: FormularyEntry[] = FORMULARY_AZ): FormularyEntry[] {
  return resolve(query, entries).results;
}

/** Distinct drugs (first word group), for the "how many medicines" stat. */
export const FORMULARY_DRUG_COUNT = new Set(FORMULARY.map((e) => e.drug)).size;
