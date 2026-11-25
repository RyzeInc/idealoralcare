/**
 * PRODUCT FAMILIES, by catalog slug prefix.
 *
 *   essentials-*  Essentials Plan (Recuro, RxValet, QuestSelect, Balance for Life)
 *   bfl-*         Balance for Life on its own — the behavioral-health piece of
 *                 Essentials sold standalone at $19.95/mo
 *   rx-*          AssureVantage Rx, powered by RxValet — the pharmacy piece of
 *                 Essentials sold standalone at $19.95/mo for the household
 *   oralcare-*    Oral Care add-on sold on the /newideal site
 *
 * Essentials already includes Balance for Life and RxValet, so neither
 * standalone program is ever bought alongside it. Shared by Convex and Next
 * code so both sides agree on what a slug is.
 */

export const BFL_SLUG = "bfl-individual" as const;
export const BFL_MONTHLY_CENTS = 1995;

/** One membership covers the member and everyone in their household. */
export const RX_SLUG = "rx-household" as const;
export const RX_MONTHLY_CENTS = 1995;

export function isEssentialsSlug(slug?: string | null): boolean {
  return typeof slug === "string" && slug.startsWith("essentials-");
}

export function isBflSlug(slug?: string | null): boolean {
  return typeof slug === "string" && slug.startsWith("bfl-");
}

export function isRxSlug(slug?: string | null): boolean {
  return typeof slug === "string" && slug.startsWith("rx-");
}

/** Programs sold under the Essentials-style membership agreement. */
export function isMembershipProgramSlug(slug?: string | null): boolean {
  return isEssentialsSlug(slug) || isBflSlug(slug) || isRxSlug(slug);
}

export type MembershipProgram = "essentials" | "bfl" | "rx";

/** Which membership packet, agreement and email a slug receives. */
export function membershipProgram(slug?: string | null): MembershipProgram | null {
  if (isEssentialsSlug(slug)) return "essentials";
  if (isBflSlug(slug)) return "bfl";
  if (isRxSlug(slug)) return "rx";
  return null;
}

/** Member-facing name of a membership program. */
export const MEMBERSHIP_PROGRAM_LABEL: Record<MembershipProgram, string> = {
  essentials: "Essentials",
  bfl: "Balance for Life",
  rx: "AssureVantage Rx",
};

/** Essentials + a standalone piece of it in one order is a double charge. */
export function hasConflictingPrograms(slugs: Array<string | null | undefined>): boolean {
  return slugs.some(isEssentialsSlug) && (slugs.some(isBflSlug) || slugs.some(isRxSlug));
}

/** Explains a conflicting order in the member's terms. */
export function programConflictMessage(slugs: Array<string | null | undefined>): string {
  const pieces = [
    slugs.some(isBflSlug) ? "Balance for Life" : null,
    slugs.some(isRxSlug) ? "AssureVantage Rx prescription savings" : null,
  ].filter(Boolean);
  return `${pieces.join(" and ") || "That program"} ${pieces.length > 1 ? "are" : "is"} already included in the Essentials Plan. Remove one of them to continue.`;
}

/** Coverage line printed on packets and emails for a membership program slug. */
export function essentialsCoverageForSlug(slug?: string | null): string {
  if (isBflSlug(slug)) return "Individual";
  if (isRxSlug(slug)) return "Member + Household";
  const suffix = isEssentialsSlug(slug) ? slug!.slice("essentials-".length) : "employee";
  return ({
    employee: "Employee",
    "employee-spouse": "Employee + Spouse",
    "employee-child": "Employee + Child",
    "employee-family": "Employee + Family",
  } as Record<string, string>)[suffix] ?? "Employee";
}
