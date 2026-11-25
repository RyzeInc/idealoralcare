import data from "./formulary.json";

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

/** Every query word must appear; entries whose drug name starts with the query rank first. */
export function searchFormulary(query: string, entries: FormularyEntry[] = FORMULARY): FormularyEntry[] {
  const q = normalize(query);
  if (!q) return entries;
  const words = q.split(" ");
  const hits = entries.filter((e) => {
    const hay = normalize(e.raw);
    return words.every((w) => hay.includes(w));
  });
  return hits.sort((a, b) => {
    const as = normalize(a.raw).startsWith(q) ? 0 : 1;
    const bs = normalize(b.raw).startsWith(q) ? 0 : 1;
    return as - bs || a.raw.localeCompare(b.raw);
  });
}

/** Distinct drugs (first word group), for the "how many medicines" stat. */
export const FORMULARY_DRUG_COUNT = new Set(FORMULARY.map((e) => e.drug)).size;
