import { mutation, query, action, internalMutation, type MutationCtx } from "../_generated/server";
import { continueCoverageInsteadOfTermination } from "../lib/portability";
import { v } from "convex/values";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { requireAccess, requireAccessAction } from "../lib/authGuards";
import { createMemberProfile } from "../lib/memberCreation";
import { hasExited, lifecyclePatchFor } from "../lib/memberLifecycle";
import * as XLSX from "xlsx";
import { isPipeEligibility, normalizePipeEligibility, validatePipeEligibility, type EligibilityIssue } from "../lib/careingtonEligibility";

/**
 * ELIGIBILITY FILE PROCESSING — PRODUCTION PIPELINE
 *
 * Supports:
 *   - Careington pipe-delimited (.txt) files
 *   - Standard CSV files (via papaparse)
 *   - JSON files
 *
 * Pipeline:
 *   1. Admin uploads → creates eligibilityFiles record
 *   2. processEligibilityFile action fetches from _storage, parses, validates
 *   3. Rows are chunked (BATCH_SIZE) and dispatched via ctx.scheduler
 *      to internalBatchCreateMembers mutations (avoids 10s mutation timeout)
 *   4. Each batch writes member records + updates file counters atomically
 *   5. After all batches, file is marked completed/completed_with_errors
 *
 * Member ID generation uses an atomic counter in the `counters` table.
 */

const BATCH_SIZE = 100; // Max records per mutation to stay within Convex limits
const MAX_PRIMARY_RECORDS = 10000; // Hard cap on primaries per upload (Tivity-style limit)

// ─── Field map for Careington pipe-delimited format ──────────────────────
// Column positions per sample: CAREGRPS040120_full.txt
// Title(0)|FirstName(1)|MiddleInit(2)|LastName(3)|Suffix(4)|UniqueID(5)|SeqNum(6)|
// Filler(7)|Addr1(8)|Addr2(9)|City(10)|State(11)|Zip(12)|Plus4(13)|
// HomePhone(14)|WorkPhone(15)|Coverage(16)|GroupCode(17)|TermDate(18)|
// EffDate(19)|DOB(20)|Relation(21)|StudentStatus(22)|Filler(23)|
// Gender(24)|Email(25)|ReportingSegment(26)|Guardian(27)
const CAREINGTON_FIELD_MAP = {
  title: 0,
  firstName: 1,
  middleInitial: 2,
  lastName: 3,
  suffix: 4,
  uniqueId: 5,
  seqNum: 6,
  // 7 = filler (SSN placeholder per CI007)
  addr1: 8,
  addr2: 9,
  city: 10,
  state: 11,
  zip: 12,
  // 13 = plus4
  homePhone: 14,
  workPhone: 15,
  coverage: 16,
  groupCode: 17,
  termDate: 18,
  effDate: 19,
  dob: 20,
  relation: 21,      // C=Child, S=Spouse, O=Other; blank for primary (seqNum 00)
  studentStatus: 22, // Y/N for dependents; blank for primary
  // 23 = filler (per CI007)
  gender: 24,
  email: 25,
  reportingSegment: 26,
  guardian: 27,
} as const;

/**
 * Generate a short-lived upload URL for Convex file storage
 */
export const generateUploadUrl = mutation({
  handler: async (ctx) => {
    await requireAccess(ctx, "eligibility.manage");
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Get all eligibility files across all groups
 */
export const getAllEligibilityFiles = query({
  handler: async (ctx) => {
    await requireAccess(ctx, "eligibility.view");
    return await ctx.db.query("eligibilityFiles").order("desc").collect();
  },
});

/**
 * Create eligibility file record on upload
 */
export const uploadEligibilityFile = mutation({
  args: {
    groupId: v.id("groups"),
    accountId: v.optional(v.id("accounts")),
    siteId: v.id("sites"),
    fileName: v.string(),
    storageId: v.string(), // ID from Convex _storage
    fileType: v.union(v.literal("csv"), v.literal("xlsx"), v.literal("json"), v.literal("txt")),
    fileAction: v.union(v.literal("full_replace"), v.literal("additions"), v.literal("terminations"), v.literal("delta")),
    sourceDate: v.optional(v.string()), // Source/as-of date parsed from the file name (e.g. "20260625")
    uploadedBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.manage");
    const fileId = await ctx.db.insert("eligibilityFiles", {
      siteId: args.siteId,
      accountId: args.accountId,
      groupId: args.groupId,
      sourceDate: args.sourceDate,
      fileName: args.fileName,
      storageId: args.storageId,
      fileType: args.fileType,
      status: "uploaded",
      totalRecords: 0,
      processedRecords: 0,
      errorRecords: 0,
      newMembers: 0,
      updatedMembers: 0,
      terminatedMembers: 0,
      errors: [],
      fileAction: args.fileAction,
      uploadedBy: args.uploadedBy,
      uploadedAt: Date.now(),
      processedAt: undefined,
      completedAt: undefined,
    });

    return await ctx.db.get(fileId);
  },
});

/**
 * Get eligibility files for a group (paginated)
 */
export const getEligibilityFiles = query({
  args: {
    groupId: v.id("groups"),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.view");
    const limit = args.limit ?? 25;
    const offset = args.offset ?? 0;

    const all = await ctx.db
      .query("eligibilityFiles")
      .filter((q) => q.eq(q.field("groupId"), args.groupId))
      .order("desc")
      .collect();

    const files = all.slice(offset, offset + limit);

    return {
      groupId: args.groupId,
      total: all.length,
      limit,
      offset,
      files,
    };
  },
});

/**
 * Get single eligibility file detail
 */
export const getEligibilityFileDetail = query({
  args: { fileId: v.id("eligibilityFiles") },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.view");
    const file = await ctx.db.get(args.fileId);
    if (!file) throw new Error("File not found");

    return {
      file,
      errorCount: file.errors?.length ?? 0,
      successRate: file.totalRecords > 0 ? (file.processedRecords / file.totalRecords) * 100 : 0,
    };
  },
});

/**
 * Find duplicate values in a record array by a specified field
 */
function getDuplicates(records: any[], field: string): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const record of records) {
    const value = record[field];
    if (value) {
      if (seen.has(value)) {
        duplicates.add(value);
      } else {
        seen.add(value);
      }
    }
  }

  return duplicates;
}

/**
 * Parse a Careington pipe-delimited row into a normalized record
 */
function parseCareingtonRow(line: string): {
  title: string | undefined;
  firstName: string;
  middleName: string | undefined;
  lastName: string;
  suffix: string | undefined;
  email: string | undefined;
  phone: string | undefined;
  workPhone: string | undefined;
  dateOfBirth: string | undefined;
  effectiveDate: string | undefined;
  termDate: string | undefined;
  gender: string | undefined;
  uniqueId: string;
  seqNum: string;
  address?: { line1: string; line2?: string; city: string; state: string; postalCode: string; country: string };
  relationship?: string;
  groupCode: string;
  coverage: string;
  studentStatus: string | undefined;
} | null {
  const fields = line.split("|");
  if (fields.length !== 28) return null;

  const f = CAREINGTON_FIELD_MAP;
  const firstName = (fields[f.firstName] ?? "").trim();
  const lastName = (fields[f.lastName] ?? "").trim();
  if (!firstName || !lastName) return null;

  const title = (fields[f.title] ?? "").trim() || undefined;
  const middleName = (fields[f.middleInitial] ?? "").trim() || undefined;
  const suffix = (fields[f.suffix] ?? "").trim() || undefined;

  // Parse DOB from MMDDYYYY → ISO YYYY-MM-DD
  const rawDob = (fields[f.dob] ?? "").trim();
  let dateOfBirth: string | undefined;
  if (rawDob.length === 8) {
    const mm = rawDob.slice(0, 2);
    const dd = rawDob.slice(2, 4);
    const yyyy = rawDob.slice(4, 8);
    dateOfBirth = `${yyyy}-${mm}-${dd}`;
  }

  // Parse effective date from MMDDYYYY → ISO YYYY-MM-DD
  const rawEff = (fields[f.effDate] ?? "").trim();
  let effectiveDate: string | undefined;
  if (rawEff.length === 8) {
    const mm = rawEff.slice(0, 2);
    const dd = rawEff.slice(2, 4);
    const yyyy = rawEff.slice(4, 8);
    effectiveDate = `${yyyy}-${mm}-${dd}`;
  }

  // Parse term date from MMDDYYYY → ISO YYYY-MM-DD
  const rawTerm = (fields[f.termDate] ?? "").trim();
  const termDate = rawTerm.length === 8
    ? `${rawTerm.slice(4, 8)}-${rawTerm.slice(0, 2)}-${rawTerm.slice(2, 4)}`
    : undefined;

  const rawGender = (fields[f.gender] ?? "").trim().toUpperCase();
  const gender = rawGender === "M" ? "male" : rawGender === "F" ? "female" : undefined;

  const email = (fields[f.email] ?? "").trim() || undefined;
  const phone = (fields[f.homePhone] ?? "").trim().replace(/\D/g, "") || undefined;
  const workPhone = (fields[f.workPhone] ?? "").trim().replace(/\D/g, "") || undefined;

  const addr1 = (fields[f.addr1] ?? "").trim();
  const addr2 = (fields[f.addr2] ?? "").trim();
  const city = (fields[f.city] ?? "").trim();
  const state = (fields[f.state] ?? "").trim();
  const zip = (fields[f.zip] ?? "").trim();
  const address = addr1 ? {
    line1: addr1,
    line2: addr2 || undefined,
    city,
    state,
    postalCode: zip,
    country: "US",
  } : undefined;

  const seqNum = (fields[f.seqNum] ?? "00").trim();
  const uniqueId = (fields[f.uniqueId] ?? "").trim();
  const groupCode = (fields[f.groupCode] ?? "").trim();
  const coverage = (fields[f.coverage] ?? "").trim();
  const studentStatus = (fields[f.studentStatus] ?? "").trim() || undefined;

  // Determine relationship for dependents:
  // Prefer the explicit Relation field (21): C=Child, S=Spouse, O=Other
  // Fall back to Coverage field interpretation (MS=Spouse, MD=Child)
  let relationship: string | undefined;
  if (seqNum !== "00") {
    const relation = (fields[f.relation] ?? "").trim().toUpperCase();
    const coverage = (fields[f.coverage] ?? "").trim().toUpperCase();
    if (relation === "S") relationship = "spouse";
    else if (relation === "C") relationship = "child";
    else if (relation === "O") relationship = "other";
    else if (coverage === "MS") relationship = "spouse";
    else if (coverage === "MD") relationship = "child";
    else relationship = "other";
  }

  return {
    title,
    firstName,
    middleName,
    lastName,
    suffix,
    email,
    phone,
    workPhone,
    dateOfBirth,
    effectiveDate,
    termDate,
    gender,
    uniqueId,
    seqNum,
    address,
    relationship,
    groupCode,
    coverage,
    studentStatus,
  };
}

/**
 * Robust RFC-4180-style CSV parser. Handles quoted fields, escaped quotes
 * ("") and commas/newlines inside quotes. Returns an array of row objects
 * keyed by the (trimmed) header names from the first row.
 */
function parseDelimitedRows(content: string): {
  headers: string[];
  rows: Array<Record<string, string>>;
} {
  const matrix: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      matrix.push(row);
      row = [];
      field = "";
    } else if (ch === "\r") {
      // ignore — handled on \n
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    matrix.push(row);
  }

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h) => h.trim());
  const rows: Array<Record<string, string>> = [];
  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    if (cells.every((c) => (c ?? "").trim() === "")) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (cells[idx] ?? "").trim();
    });
    rows.push(obj);
  }
  return { headers, rows };
}

const _normHeader = (k: string) => k.toLowerCase().replace(/[\s_/-]/g, "");

/** Pick the first non-empty value among candidate header names (header-agnostic). */
function pickCol(row: Record<string, string>, ...candidates: string[]): string {
  for (const cand of candidates) {
    const target = _normHeader(cand);
    for (const k of Object.keys(row)) {
      if (_normHeader(k) === target) {
        const v = row[k];
        if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
      }
    }
  }
  return "";
}

/** Convert MM/DD/YYYY, M/D/YYYY, MMDDYYYY, or ISO to ISO YYYY-MM-DD. */
function csvToIsoDate(s: string): string | undefined {
  if (!s) return undefined;
  const trimmed = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{8}$/.test(trimmed)) {
    return `${trimmed.slice(4, 8)}-${trimmed.slice(0, 2)}-${trimmed.slice(2, 4)}`;
  }
  const slash = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (slash) {
    let year = slash[3];
    if (year.length === 2) {
      const yy = parseInt(year, 10);
      year = String(yy <= 50 ? 2000 + yy : 1900 + yy);
    }
    return `${year}-${slash[1].padStart(2, "0")}-${slash[2].padStart(2, "0")}`;
  }
  return undefined;
}

/** Parse a dollar string ("14.99", "$24.99") into integer cents. */
function dollarsToCents(s: string): number | undefined {
  if (!s) return undefined;
  const n = parseFloat(String(s).replace(/[^0-9.\-]/g, ""));
  if (!isFinite(n)) return undefined;
  return Math.round(n * 100);
}

const _normalizeGender = (raw: string): string | undefined => {
  const g = (raw || "").trim().toUpperCase();
  if (g.startsWith("M")) return "male";
  if (g.startsWith("F")) return "female";
  return undefined;
};

const _normalizeRelationship = (raw: string): "spouse" | "child" | "domestic_partner" | "other" => {
  const r = (raw || "").trim().toLowerCase();
  if (r.startsWith("spouse") || r === "s") return "spouse";
  if (r.startsWith("child") || r === "c" || r.startsWith("dependent")) return "child";
  if (r.includes("domestic")) return "domestic_partner";
  return "other";
};

/**
 * Whether an employment/coverage status column marks the person as no longer
 * eligible (e.g. Soar's "Employee Status: Terminated"). Employers do not
 * always send a Term Date with it, so the status alone must end coverage.
 */
const _isTerminatedStatus = (raw: string): boolean =>
  /^(t|term|termed|terminated|terminate|inactive|cancel+ed|canceled|deceased)$/i.test((raw || "").trim());

/** Employment/coverage status column, under the names employers use. */
const _terminatedFrom = (row: Record<string, string>): boolean =>
  _isTerminatedStatus(pickCol(row, "Employee Status", "Employment Status", "Coverage Status", "Member Status", "Status"));

const _addressFrom = (row: Record<string, string>) => {
  const line1 = pickCol(row, "Address 1", "Address1", "ADDRESS1", "Address Line 1", "addr1");
  if (!line1) return undefined;
  return {
    line1,
    line2: pickCol(row, "Address 2", "Address2", "ADDRESS2", "Address Line 2") || undefined,
    city: pickCol(row, "City", "CITY"),
    state: pickCol(row, "State", "STATE"),
    postalCode: pickCol(row, "Zip Code", "Zip", "ZIP", "Postal Code"),
    country: "US",
  };
};

/**
 * Detect whether a CSV is an employer "census / eligibility" layout where each
 * row is a covered member (Employee / Spouse / Child) — e.g. the Soar
 * Restaurants format. We key on the presence of a relationship column plus a
 * tier or employee-SSN column.
 */
function isCensusCsv(headers: string[]): boolean {
  const norm = headers.map(_normHeader);
  const has = (...names: string[]) => names.some((n) => norm.includes(_normHeader(n)));
  return (
    has("Covered Member Relationship", "Relationship", "Relation", "Member Relationship") &&
    has("Employee SSN", "Tier", "Covered Member Last Name", "Covered Member First Name")
  );
}

/**
 * Parse an employer census CSV (one row per covered member) into primary
 * records with embedded dependents. Family grouping is keyed by the employee's
 * identity (Employee SSN, falling back to Employee name). The row whose
 * relationship is "Employee" becomes the primary; Spouse/Child rows attach as
 * dependents. Captures SSN, monthly premium (Approved EE Cost), location, and
 * tier for list-bill invoicing.
 */
function parseCensusCsv(rows: Array<Record<string, string>>): Array<any> {
  type Family = { primary: any | null; dependents: any[]; order: number };
  const families = new Map<string, Family>();
  let order = 0;

  for (const row of rows) {
    const relRaw = pickCol(row, "Covered Member Relationship", "Member Relationship", "Relationship", "Relation");
    const isPrimary =
      relRaw === "" ||
      /^(employee|self|subscriber|primary|ee)$/i.test(relRaw.trim());

    const employeeSsn = pickCol(row, "Employee SSN").replace(/\D/g, "");
    const employeeLast = pickCol(row, "Employee Last Name");
    const employeeFirst = pickCol(row, "Employee First Name");
    const employeeDob = csvToIsoDate(pickCol(row, "Employee DOB"));
    const familyKey =
      employeeSsn ||
      `${employeeLast}|${employeeFirst}|${employeeDob ?? ""}`.toLowerCase();
    if (!familyKey.trim()) continue;

    let family = families.get(familyKey);
    if (!family) {
      family = { primary: null, dependents: [], order: order++ };
      families.set(familyKey, family);
    }

    const coveredLast = pickCol(row, "Covered Member Last Name", "Last Name") || employeeLast;
    const coveredFirst = pickCol(row, "Covered Member First Name", "First Name") || employeeFirst;
    const coveredDob = csvToIsoDate(pickCol(row, "Covered Member DOB", "Date of Birth", "DOB")) || employeeDob;
    const coveredSsn = pickCol(row, "Covered Member SSN").replace(/\D/g, "");
    const email = pickCol(row, "Email", "Email Address") || pickCol(row, "Alternate Email") || undefined;
    const phone = pickCol(row, "Home Phone", "Phone").replace(/\D/g, "") || undefined;
    const workPhone = pickCol(row, "Work Phone").replace(/\D/g, "") || undefined;
    const gender = _normalizeGender(pickCol(row, "Gender"));
    const address = _addressFrom(row);
    const effectiveDate = csvToIsoDate(pickCol(row, "Effective Date", "EFFECTIVEDATE"));
    const termDate = csvToIsoDate(pickCol(row, "Term Date", "Termination Date", "TERMDATE"));

    if (isPrimary) {
      const premiumCents = dollarsToCents(pickCol(row, "Approved EE Cost", "EE Cost", "Employee Cost", "Premium"));
      const location = pickCol(row, "Division", "Location", "Sub-Location") || undefined;
      const department = pickCol(row, "Job Title", "Department") || undefined;
      const tierCode = pickCol(row, "Tier") || undefined;
      const groupMemberId = pickCol(row, "Employee ID", "Employee Number", "Group Number") || undefined;
      const primaryRecord = {
        title: undefined,
        firstName: coveredFirst,
        middleName: undefined,
        lastName: coveredLast,
        suffix: undefined,
        email,
        phone,
        workPhone,
        dateOfBirth: coveredDob,
        effectiveDate,
        termDate,
        terminated: _terminatedFrom(row),
        gender,
        address,
        ssn: (coveredSsn || employeeSsn) || undefined,
        monthlyPremiumCents: premiumCents,
        location,
        department,
        tierCode,
        groupMemberId,
        uniqueId: undefined,
        dependents: undefined as any[] | undefined,
      };
      // If a placeholder family was created by a dependent row first, merge.
      if (family.primary) {
        // Duplicate employee row — keep the one with a premium.
        if (premiumCents != null && family.primary.monthlyPremiumCents == null) {
          family.primary = { ...primaryRecord, dependents: family.dependents.length ? family.dependents : undefined };
        }
      } else {
        family.primary = primaryRecord;
      }
    } else {
      family.dependents.push({
        firstName: coveredFirst,
        lastName: coveredLast,
        dateOfBirth: coveredDob,
        relationship: _normalizeRelationship(relRaw),
        ssn: coveredSsn || undefined,
        gender,
        email,
        phone,
        address,
        // Employee Status describes the employee, so a dependent ends only on
        // its own Term Date (or with the employee).
        termDate,
      });
    }
  }

  const ordered = Array.from(families.values()).sort((a, b) => a.order - b.order);
  const out: any[] = [];
  for (const fam of ordered) {
    // If a family had only dependent rows (no explicit Employee row), promote
    // the first dependent to primary so the record is still ingestible.
    let primary = fam.primary;
    let deps = fam.dependents;
    if (!primary) {
      if (deps.length === 0) continue;
      const [first, ...rest] = deps;
      primary = {
        firstName: first.firstName,
        lastName: first.lastName,
        dateOfBirth: first.dateOfBirth,
        gender: first.gender,
        email: first.email,
        phone: first.phone,
        address: first.address,
        ssn: first.ssn,
        termDate: first.termDate,
      };
      deps = rest;
    }
    primary.dependents = deps.length > 0
      ? deps.map((d, di) => ({ ...d, seqNum: String(di + 1).padStart(2, "0") }))
      : undefined;
    out.push(primary);
  }
  return out;
}

/**
 * Detect the HR/benefits-admin employer census CSV layout where each row is a
 * covered person with a per-row Member ID and "Home Address"-prefixed address
 * columns — e.g. the "IDEAL Oral Health" (MAFGA) enrollment export. Distinct
 * from the Soar-style isCensusCsv layout (which needs Employee SSN / Tier /
 * Covered Member Name columns) by keying on Member ID + Home Address/Elected
 * Plan instead.
 */
function isHrCensusCsv(headers: string[]): boolean {
  const norm = headers.map(_normHeader);
  const has = (...names: string[]) => names.some((n) => norm.includes(_normHeader(n)));
  return (
    has("Relationship", "Covered Member Relationship") &&
    has("Member ID", "Employee ID") &&
    has("Home Address", "Elected Plan")
  );
}

/**
 * Parse the HR/benefits-admin employer census CSV layout (see
 * isHrCensusCsv) into primary records with embedded dependents. This format
 * has no shared family/SSN key, so rows are grouped by order: an
 * "Employee"-relationship row starts a new family, and any Spouse/Child/
 * Domestic Partner rows immediately following it attach as dependents
 * (mirrors the Careington .txt convention).
 */
function parseHrCensusCsv(rows: Array<Record<string, string>>): Array<any> {
  type Family = { primary: any; dependents: any[] };
  const families: Family[] = [];
  let current: Family | null = null;

  for (const row of rows) {
    const relRaw = pickCol(row, "Relationship", "Covered Member Relationship");
    const isPrimary = relRaw === "" || /^(employee|self|subscriber|primary|ee)$/i.test(relRaw.trim());

    const firstName = pickCol(row, "First Name");
    const lastName = pickCol(row, "Last Name");
    const middleName = pickCol(row, "MI", "Middle Name") || undefined;
    const gender = _normalizeGender(pickCol(row, "Gender"));
    const dateOfBirth = csvToIsoDate(pickCol(row, "Date Of Birth", "DOB", "Date of Birth"));
    const email = pickCol(row, "Email", "Email Address") || undefined;
    const line1 = pickCol(row, "Home Address", "Address 1", "Address Line 1");
    const address = line1
      ? {
          line1,
          line2: pickCol(row, "Home Address 2", "Address 2") || undefined,
          city: pickCol(row, "Home City", "City"),
          state: pickCol(row, "Home State", "State"),
          postalCode: pickCol(row, "Home Zip", "Zip"),
          country: pickCol(row, "Home Country") || "US",
        }
      : undefined;
    const effectiveDate = csvToIsoDate(pickCol(row, "Effective Date"));
    const termDate = csvToIsoDate(pickCol(row, "Termination Date"));
    const coverage = pickCol(row, "Elected Plan") || undefined;
    const uniqueId = pickCol(row, "Member ID", "Employee ID") || undefined;
    const location = pickCol(row, "Billing Work Location", "Division") || undefined;
    const department = pickCol(row, "Class") || undefined;

    if (isPrimary) {
      current = {
        primary: {
          firstName,
          middleName,
          lastName,
          gender,
          dateOfBirth,
          email,
          address,
          effectiveDate,
          termDate,
          terminated: _terminatedFrom(row),
          coverage,
          uniqueId,
          location,
          department,
          seqNum: "00",
        },
        dependents: [],
      };
      families.push(current);
    } else if (current) {
      current.dependents.push({
        firstName,
        lastName,
        dateOfBirth,
        gender,
        email,
        address,
        relationship: _normalizeRelationship(relRaw),
        termDate,
      });
    }
  }

  return families.map((fam) => ({
    ...fam.primary,
    dependents:
      fam.dependents.length > 0
        ? fam.dependents.map((d, di) => ({ ...d, seqNum: String(di + 1).padStart(2, "0") }))
        : undefined,
  }));
}

/**
 * Parse CSV content (comma-separated with header row).
 *
 * Three layouts are supported automatically:
 *   1. Employer census / eligibility files where each row is a covered member
 *      (Employee / Spouse / Child) — e.g. the Soar Restaurants format. Rows are
 *      grouped into families by Employee SSN, and SSN / monthly premium /
 *      location / tier are captured for list-bill invoicing.
 *   2. HR/benefits-admin census exports with a per-row Member ID and
 *      "Home Address"-prefixed columns — e.g. the "IDEAL Oral Health" (MAFGA)
 *      format. See isHrCensusCsv/parseHrCensusCsv.
 *   3. Simple flat files with one row per primary (headers: firstName,
 *      lastName, email, phone, dateOfBirth, gender).
 */
export function parseCsvContent(content: string): Array<any> {
  const { headers, rows } = parseDelimitedRows(content);
  if (rows.length === 0) return [];

  if (isCensusCsv(headers)) {
    return parseCensusCsv(rows);
  }
  if (isHrCensusCsv(headers)) {
    return parseHrCensusCsv(rows);
  }

  // ── Simple flat layout ──
  const records: Array<any> = [];
  for (const row of rows) {
    const firstName = pickCol(row, "firstName", "first name", "first");
    const lastName = pickCol(row, "lastName", "last name", "last");
    if (!firstName) continue;
    records.push({
      firstName,
      lastName,
      email: pickCol(row, "email", "email address") || undefined,
      phone: pickCol(row, "phone", "home phone").replace(/\D/g, "") || undefined,
      dateOfBirth: csvToIsoDate(pickCol(row, "dateOfBirth", "dob", "date of birth")),
      gender: _normalizeGender(pickCol(row, "gender")),
      ssn: pickCol(row, "ssn", "social security number").replace(/\D/g, "") || undefined,
      monthlyPremiumCents: dollarsToCents(pickCol(row, "premium", "monthly premium", "approved ee cost")),
      location: pickCol(row, "location", "division") || undefined,
      department: pickCol(row, "department", "job title") || undefined,
      effectiveDate: csvToIsoDate(pickCol(row, "effectiveDate", "effective date")),
      termDate: csvToIsoDate(pickCol(row, "termDate", "term date", "termination date")),
      terminated: _terminatedFrom(row),
    });
  }
  return records;
}

/**
 * Detect the "wide" employer census/enrollment layout where each row is one
 * covered person for ONE employee (repeated on every row) with a single
 * embedded dependent's fields inline (Dep Name / Relationship / Date Of Birth)
 * rather than the dependent living on its own row. Distinguished by having
 * BOTH "EEID" and "Dep Name" columns, plus duplicate "Relationship" and
 * "Date Of Birth" columns (once for the employee, once for the dependent) —
 * e.g. the "IDEAL Dental Enrollment" format:
 *   Company | EEID | Last Name | First Name | Relationship | Gender | SSN |
 *   Date Of Birth | Dep Name | Relationship | Date Of Birth | Address | City |
 *   State | Zip | Last Hire Date | Job Title | Stub Description |
 *   Benefit Option | Benefit Start Date
 */
function isWideCensusHeaderRow(headerRow: any[]): boolean {
  const norm = (headerRow ?? []).map((h) => String(h ?? "").toLowerCase().replace(/[\s_-]/g, ""));
  const has = (n: string) => norm.includes(n);
  const relationshipCount = norm.filter((h) => h === "relationship").length;
  return has("eeid") && has("depname") && relationshipCount >= 2;
}

/**
 * Parse the wide employer census layout (see isWideCensusHeaderRow) into
 * primary records with embedded dependents.
 *
 * Because the "Relationship" and "Date Of Birth" headers repeat (once for the
 * employee, once for the dependent), columns are resolved by POSITION (first
 * occurrence = employee, second = dependent) rather than by name — a named
 * lookup would silently collide on duplicate headers and clobber the
 * employee's values with the dependent's.
 *
 * Families are grouped by EEID. Each row contributes at most one dependent
 * (Dep Name), so an employee with N dependents appears on N rows with
 * identical employee columns — only the first row per EEID is used to build
 * the primary; every row is scanned for a dependent to attach.
 */
function parseWideCensusXlsx(aoa: any[][]): Array<any> {
  if (aoa.length === 0) return [];
  const headerRow = (aoa[0] ?? []).map((h) => String(h ?? ""));
  const norm = headerRow.map((h) => h.toLowerCase().replace(/[\s_-]/g, ""));

  const indicesOf = (name: string): number[] => {
    const out: number[] = [];
    norm.forEach((h, i) => { if (h === name) out.push(i); });
    return out;
  };
  const nthOf = (name: string, n: number): number => indicesOf(name)[n] ?? -1;

  const col = {
    company: nthOf("company", 0),
    eeid: nthOf("eeid", 0),
    lastName: nthOf("lastname", 0),
    firstName: nthOf("firstname", 0),
    gender: nthOf("gender", 0),
    ssn: nthOf("ssn", 0),
    dobEmployee: nthOf("dateofbirth", 0),
    depName: nthOf("depname", 0),
    relDependent: nthOf("relationship", 1),
    dobDependent: nthOf("dateofbirth", 1),
    address: nthOf("address", 0),
    city: nthOf("city", 0),
    state: nthOf("state", 0),
    zip: nthOf("zip", 0),
    jobTitle: nthOf("jobtitle", 0),
    benefitOption: nthOf("benefitoption", 0),
    benefitStartDate: nthOf("benefitstartdate", 0),
  };

  const get = (row: any[], idx: number): string => (idx < 0 ? "" : String(row[idx] ?? "").trim());

  const toIsoDate = (s: string): string | undefined => {
    if (!s) return undefined;
    const trimmed = s.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{8}$/.test(trimmed)) return `${trimmed.slice(4, 8)}-${trimmed.slice(0, 2)}-${trimmed.slice(2, 4)}`;
    const slash = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slash) return `${slash[3]}-${slash[1].padStart(2, "0")}-${slash[2].padStart(2, "0")}`;
    return undefined;
  };

  const normalizeGender = (raw: string): string | undefined => {
    const g = raw.trim().toUpperCase();
    if (g.startsWith("M")) return "male";
    if (g.startsWith("F")) return "female";
    return undefined;
  };

  const normalizeRelationship = (raw: string): "spouse" | "child" | "domestic_partner" | "other" => {
    const r = raw.trim().toLowerCase();
    if (r.includes("spouse")) return "spouse";
    if (r.includes("child")) return "child";
    if (r.includes("domestic")) return "domestic_partner";
    return "other";
  };

  type Family = { primary: any; dependents: any[]; order: number };
  const families = new Map<string, Family>();
  let order = 0;

  for (let r = 1; r < aoa.length; r++) {
    const row = aoa[r];
    if (!row || row.every((c) => String(c ?? "").trim() === "")) continue;

    const eeid = get(row, col.eeid);
    const lastName = get(row, col.lastName);
    const firstName = get(row, col.firstName);
    if (!eeid && !firstName && !lastName) continue;

    const familyKey = eeid || `${lastName}|${firstName}`.toLowerCase();

    let family = families.get(familyKey);
    if (!family) {
      // Some source spreadsheets bleed "City, ST ZIP" into the City column
      // (a data-entry error) even though State/Zip already have their own
      // columns — strip that back down to just the city name when detected.
      const rawCity = get(row, col.city);
      const cityMatch = rawCity.match(/^([^,]+),\s*[A-Za-z]{2}\s+\d{5}(-\d{4})?$/);
      const city = cityMatch ? cityMatch[1].trim() : rawCity;

      family = {
        primary: {
          firstName,
          lastName,
          gender: normalizeGender(get(row, col.gender)),
          ssn: get(row, col.ssn).replace(/\D/g, "") || undefined,
          dateOfBirth: toIsoDate(get(row, col.dobEmployee)),
          effectiveDate: toIsoDate(get(row, col.benefitStartDate)),
          address: get(row, col.address) ? {
            line1: get(row, col.address),
            city,
            state: get(row, col.state),
            postalCode: get(row, col.zip),
            country: "US",
          } : undefined,
          groupMemberId: eeid || undefined,
          location: get(row, col.company) || undefined,
          department: get(row, col.jobTitle) || undefined,
          tierCode: get(row, col.benefitOption) || undefined,
        },
        dependents: [],
        order: order++,
      };
      families.set(familyKey, family);
    }

    const depName = get(row, col.depName);
    if (depName) {
      // Dependent name arrives as "Last, First[ Middle/Suffix]".
      const commaIdx = depName.indexOf(",");
      let depFirst = depName;
      let depLast = lastName;
      if (commaIdx >= 0) {
        depLast = depName.slice(0, commaIdx).trim();
        depFirst = depName.slice(commaIdx + 1).trim();
      }
      family.dependents.push({
        firstName: depFirst,
        lastName: depLast,
        dateOfBirth: toIsoDate(get(row, col.dobDependent)),
        relationship: normalizeRelationship(get(row, col.relDependent)),
      });
    }
  }

  const ordered = Array.from(families.values()).sort((a, b) => a.order - b.order);
  return ordered.map((fam) => ({
    ...fam.primary,
    dependents: fam.dependents.length > 0
      ? fam.dependents.map((d, di) => ({ ...d, seqNum: String(di + 1).padStart(2, "0") }))
      : undefined,
  }));
}

/**
 * Parse an XLSX buffer (Ideal Sample Census format) into primary records + dependents.
 *
 * Header-driven: matches columns by lowercased/normalized header name. Recognized headers
 * include FIRSTNAME, LASTNAME, EMAIL, DATEOFBIRTH, EFFECTIVEDATE, GENDER, GROUP CODE,
 * Unique ID, Sequence Number, Coverage, ADDRESS1/2, CITY, STATE, ZIP, Home Phone, Work Phone,
 * Title, MIDDLENAME, Post Name, RELATION.
 *
 * Rows with seqNum "00" (or blank) are primaries; non-zero seqNums are dependents that
 * attach to the primary with the same Unique ID.
 *
 * Also auto-detects the "wide" employer census layout (see isWideCensusHeaderRow /
 * parseWideCensusXlsx) and delegates to that parser when detected.
 */
function parseXlsxBuffer(
  buffer: ArrayBuffer,
  errors: Array<{ row: number; message: string }>
): Array<{
  title?: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  suffix?: string;
  email?: string;
  phone?: string;
  workPhone?: string;
  dateOfBirth?: string;
  effectiveDate?: string;
  gender?: string;
  address?: any;
  dependents?: Array<{ firstName: string; lastName: string; dateOfBirth?: string; relationship: string }>;
}> {
  const wb = XLSX.read(buffer, { type: "array", cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const sheet = wb.Sheets[sheetName];

  const headerAoa: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" });
  if (headerAoa[0] && isWideCensusHeaderRow(headerAoa[0])) {
    return parseWideCensusXlsx(headerAoa);
  }

  const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });

  const norm = (k: string) => k.toLowerCase().replace(/[\s_-]/g, "");
  const pick = (row: any, ...candidates: string[]): string => {
    for (const cand of candidates) {
      const target = norm(cand);
      for (const k of Object.keys(row)) {
        if (norm(k) === target) {
          const v = row[k];
          if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
        }
      }
    }
    return "";
  };

  // Convert various date formats (MM/DD/YYYY, MMDDYYYY, M/D/YYYY) to ISO YYYY-MM-DD
  const toIsoDate = (s: string): string | undefined => {
    if (!s) return undefined;
    const trimmed = s.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    if (/^\d{8}$/.test(trimmed)) {
      return `${trimmed.slice(4, 8)}-${trimmed.slice(0, 2)}-${trimmed.slice(2, 4)}`;
    }
    const slash = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slash) {
      const mm = slash[1].padStart(2, "0");
      const dd = slash[2].padStart(2, "0");
      return `${slash[3]}-${mm}-${dd}`;
    }
    return undefined;
  };

  // Group by uniqueId so dependents attach to the right primary
  type Parsed = ReturnType<typeof parseRow>;
  function parseRow(row: any) {
    const firstName = pick(row, "FIRSTNAME", "first_name", "First Name");
    const lastName = pick(row, "LASTNAME", "last_name", "Last Name");
    if (!firstName || !lastName) return null;
    const seqNum = (pick(row, "Sequence Number", "SequenceNumber", "Seq", "SeqNum") || "00").padStart(2, "0");
    const uniqueId = pick(row, "Unique ID", "UniqueID", "MemberID", "Member ID");
    const coverage = pick(row, "Coverage").toUpperCase();
    const relationRaw = pick(row, "RELATION", "Relation", "Relationship").toUpperCase();
    let relationship: "spouse" | "child" | "domestic_partner" | "other" | undefined;
    if (seqNum !== "00") {
      if (relationRaw.startsWith("S")) relationship = "spouse";
      else if (relationRaw.startsWith("C")) relationship = "child";
      else if (coverage === "MS") relationship = "spouse";
      else if (coverage === "MD" || coverage === "MC") relationship = "child";
      else relationship = "other";
    }
    const genderRaw = pick(row, "GENDER", "Gender").toUpperCase();
    const gender = genderRaw.startsWith("M") ? "male" : genderRaw.startsWith("F") ? "female" : undefined;
    const addr1 = pick(row, "ADDRESS1", "Address1", "Address Line 1");
    const address = addr1 ? {
      line1: addr1,
      line2: pick(row, "ADDRESS2", "Address2", "Address Line 2") || undefined,
      city: pick(row, "CITY", "City"),
      state: pick(row, "STATE", "State"),
      postalCode: pick(row, "ZIP", "Zip", "Postal Code"),
      country: "US",
    } : undefined;
    return {
      title: pick(row, "Title") || undefined,
      firstName,
      middleName: pick(row, "MIDDLENAME", "Middle Name", "Middle Initial") || undefined,
      lastName,
      suffix: pick(row, "Post Name", "Suffix") || undefined,
      email: pick(row, "EMAIL", "Email", "Email Address") || undefined,
      phone: pick(row, "Home Phone", "Phone").replace(/\D/g, "") || undefined,
      workPhone: pick(row, "Work Phone").replace(/\D/g, "") || undefined,
      dateOfBirth: toIsoDate(pick(row, "DATEOFBIRTH", "Date of Birth", "DOB", "dateOfBirth")),
      effectiveDate: toIsoDate(pick(row, "EFFECTIVEDATE", "Effective Date")),
      termDate: toIsoDate(pick(row, "TERMDATE", "Termination Date", "Term Date")),
      terminated: _isTerminatedStatus(pick(row, "Employee Status", "Employment Status", "Coverage Status", "Member Status", "Status")),
      groupCode: pick(row, "Group Code", "GroupCode", "GROUP CODE") || undefined,
      coverage,
      studentStatus: pick(row, "Student Status", "StudentStatus") || undefined,
      gender,
      address,
      uniqueId,
      seqNum,
      relationship,
    };
  }

  // Walk rows IN ORDER. seqNum "00" starts a new family group. Any non-"00"
  // row attaches to the most recent "00" row \u2014 we ignore the row's Unique ID
  // for grouping purposes because real-world census files frequently violate
  // the Careington spec (which says "dependents share the primary's Unique ID")
  // by giving each person their own ID. Grouping by row order matches how
  // census files are physically structured (family rows are always contiguous).
  type Group = { primary: Parsed; dependents: Parsed[]; primaryRow: number };
  const groupsList: Group[] = [];
  let currentGroup: Group | null = null;
  let sawNonSpecCompliantId = false;

  for (let i = 0; i < rows.length; i++) {
    const parsed = parseRow(rows[i]);
    if (!parsed) {
      // Empty row \u2014 skip silently if every cell is blank, error otherwise
      const allBlank = Object.values(rows[i] ?? {}).every(
        (v) => v === undefined || v === null || String(v).trim() === ""
      );
      if (!allBlank) {
        errors.push({ row: i + 2, message: `Row ${i + 2}: missing firstName or lastName` });
      }
      continue;
    }

    if (parsed.seqNum === "00") {
      currentGroup = { primary: parsed, dependents: [], primaryRow: i + 2 };
      groupsList.push(currentGroup);
    } else if (currentGroup) {
      // Track spec violation for a single warning at the end
      if (parsed.uniqueId && parsed.uniqueId !== currentGroup.primary!.uniqueId) {
        sawNonSpecCompliantId = true;
      }
      currentGroup.dependents.push(parsed);
    } else {
      // Non-00 row before any primary \u2014 this is a real error
      errors.push({
        row: i + 2,
        message: `Row ${i + 2}: dependent (seqNum ${parsed.seqNum}) appears before any primary (seqNum 00)`,
      });
    }
  }

  if (sawNonSpecCompliantId) {
    errors.push({
      row: -1,
      message:
        "Warning: dependents had different Unique IDs than their primary (Careington spec requires shared Unique ID). " +
        "Grouped by row order instead. Generated vendor file will use the primary's Unique ID for all family members.",
    });
  }

  const out: any[] = [];
  for (const g of groupsList) {
    const p = g.primary!;
    const deps = g.dependents
      .filter((d): d is NonNullable<Parsed> => d !== null)
      .map((d, di) => ({
        firstName: d!.firstName,
        lastName: d!.lastName,
        email: d!.email,
        phone: d!.phone,
        address: d!.address,
        gender: d!.gender,
        dateOfBirth: d!.dateOfBirth,
        relationship: (d!.relationship ?? "other") as "spouse" | "child" | "domestic_partner" | "other",
        seqNum: d!.seqNum ?? String(di + 1).padStart(2, "0"),
        termDate: d!.termDate,
      }));
    out.push({
      title: p.title,
      firstName: p.firstName,
      middleName: p.middleName,
      lastName: p.lastName,
      suffix: p.suffix,
      email: p.email,
      phone: p.phone,
      workPhone: p.workPhone,
      dateOfBirth: p.dateOfBirth,
      effectiveDate: p.effectiveDate,
      termDate: p.termDate,
      terminated: p.terminated,
      gender: p.gender,
      address: p.address,
      uniqueId: p.uniqueId || undefined,
      // Carried for preview validation (validateRequiredFields).
      seqNum: p.seqNum,
      coverage: p.coverage || undefined,
      groupCode: p.groupCode,
      dependents: deps.length > 0 ? deps : undefined,
    });
  }
  return out;
}

/**
 * Process eligibility file — the main pipeline action
 *
 * 1. Fetch file from Convex _storage
 * 2. Parse (pipe-delimited txt OR csv OR xlsx OR json)
 * 3. Validate all rows
 * 4. Schedule batched mutations via ctx.scheduler
 */
export const processEligibilityFile = action({
  args: {
    fileId: v.id("eligibilityFiles"),
  },
  handler: async (ctx, args) => {
    await requireAccessAction(ctx, "eligibility.manage");
    const fileDetail = await ctx.runQuery(api.admin.eligibility.getEligibilityFileDetail, { fileId: args.fileId });
    if (!fileDetail) throw new Error("File not found");
    const file = fileDetail.file;

    // Resolve accountId — the uploadEligibilityFile mutation accepts it as optional
    // but internalBatchCreateMembers requires it. Always fall back to the group's
    // accountId which is guaranteed non-null by the groups schema.
    let resolvedAccountId = file.accountId;
    const targetGroup = await ctx.runQuery(api.admin.hierarchy.getGroupById, { groupId: file.groupId });
    if (!resolvedAccountId) {
      if (!targetGroup?.accountId) throw new Error(`Group ${file.groupId} has no accountId — cannot process file`);
      resolvedAccountId = targetGroup.accountId;
    }

    // GATE: refuse to ingest if the destination Organization has no
    // organizationCode — every member created here would otherwise have a
    // missing Subscriber ID. Admins must set the Organization Code first via
    // /admin/hierarchy before re-running the file.
    if (!targetGroup?.organizationCode) {
      throw new Error(
        `Organization "${targetGroup?.name ?? file.groupId}" has no Organization Code (Subscriber ID). ` +
        `Set it via Admin → Hierarchy → Organizations before processing this eligibility file.`,
      );
    }

    // Update status → validating  AND reset counters so Re-process gives
    // accurate progress instead of accumulating from the prior failed run.
    await ctx.runMutation(api.admin.eligibility.updateFileStatus, {
      fileId: args.fileId,
      status: "validating",
    });
    await ctx.runMutation(api.admin.eligibility.resetFileCounters, {
      fileId: args.fileId,
    });

    try {
      // ── Fetch file content from Convex storage ──
      if (!file.storageId) throw new Error("No storage ID on file record");
      const blob = await ctx.storage.get(file.storageId as any);
      if (!blob) throw new Error("File not found in storage");

      // For xlsx we need the binary bytes; for everything else we read as text
      let content = "";
      let xlsxBuffer: ArrayBuffer | null = null;
      if (file.fileType === "xlsx") {
        xlsxBuffer = await blob.arrayBuffer();
        if (!xlsxBuffer.byteLength) throw new Error("File is empty");
      } else {
        content = await blob.text();
        if (!content.trim()) throw new Error("File is empty");
      }

      // ── Parse based on file type ──
      let primaryRecords: Array<{
        title?: string;
        firstName: string;
        middleName?: string;
        lastName: string;
        suffix?: string;
        email?: string;
        phone?: string;
        workPhone?: string;
        dateOfBirth?: string;
        effectiveDate?: string;
        termDate?: string;      // Last day of coverage (ISO)
        terminated?: boolean;   // Status column says the employee is no longer eligible
        gender?: string;
        address?: any;
        uniqueId?: string;  // Careington/DialCare Unique ID (shared across family)
        ssn?: string;
        monthlyPremiumCents?: number;
        location?: string;
        department?: string;
        tierCode?: string;
        groupMemberId?: string;
        dependents?: Array<{ firstName: string; lastName: string; dateOfBirth?: string; relationship: string; seqNum?: string; termDate?: string }>;
      }> = [];
      const errors: Array<{ row: number; message: string }> = [];

      if (file.fileType === "txt" || (file.fileType === "csv" && isPipeEligibility(content))) {
        content = normalizePipeEligibility(content, targetGroup?.groupCode).content;
        const issues = validatePipeEligibility(content);
        if (issues.length) {
          await ctx.runMutation(api.admin.eligibility.updateFileStatus, {
            fileId: args.fileId, status: "failed",
            errors: issues.slice(0, 100).map(issue => ({ row: issue.row - 1, message: issue.message })),
          });
          throw new Error(`Eligibility file requires correction before import (${issues.length} issue(s)):\n${issues.slice(0, 20).map(issue => issue.message).join("\n")}`);
        }
        // ── Careington pipe-delimited format ──
        const lines = content.split(/\r?\n/).filter((l: string) => l.trim());

        // Walk rows IN ORDER. seqNum "00" starts a new family group; any
        // non-"00" row attaches to the most recent "00" row. We use the
        // primary's Unique ID for the whole family even if the source file
        // assigned different IDs to dependents (Careington spec requires
        // shared Unique ID; some upstream systems violate this).
        type ParsedTxt = ReturnType<typeof parseCareingtonRow>;
        type Family = { primary: NonNullable<ParsedTxt>; dependents: NonNullable<ParsedTxt>[] };
        const families: Family[] = [];
        let currentFamily: Family | null = null;
        let sawNonSpecCompliantId = false;

        for (let i = 0; i < lines.length; i++) {
          const parsed = parseCareingtonRow(lines[i]);
          if (!parsed) {
            errors.push({ row: i, message: `Could not parse row ${i + 1}: insufficient fields` });
            continue;
          }

          if (parsed.seqNum === "00") {
            currentFamily = { primary: parsed, dependents: [] };
            families.push(currentFamily);
          } else if (currentFamily) {
            if (parsed.uniqueId && parsed.uniqueId !== currentFamily.primary.uniqueId) {
              sawNonSpecCompliantId = true;
            }
            currentFamily.dependents.push(parsed);
          } else {
            errors.push({
              row: i,
              message: `Row ${i + 1}: dependent (seqNum ${parsed.seqNum}) appears before any primary (seqNum 00)`,
            });
          }
        }

        if (sawNonSpecCompliantId) {
          errors.push({
            row: -1,
            message:
              "Warning: dependents had different Unique IDs than their primary (Careington spec requires shared Unique ID). " +
              "Grouped by row order instead. Generated vendor file will use the primary's Unique ID for all family members.",
          });
        }

        // Flatten into primary records with embedded dependents
        for (const family of families) {
          const p = family.primary;
          const deps = family.dependents.map((d, di) => ({
            firstName: d.firstName,
            lastName: d.lastName,
            email: d.email,
            phone: d.phone,
            address: d.address,
            gender: d.gender,
            dateOfBirth: d.dateOfBirth,
            relationship: (d.relationship ?? "other") as "spouse" | "child" | "domestic_partner" | "other",
            seqNum: d.seqNum ?? String(di + 1).padStart(2, "0"),
            termDate: d.termDate,
          }));

          primaryRecords.push({
            title: p.title,
            firstName: p.firstName,
            middleName: p.middleName,
            lastName: p.lastName,
            suffix: p.suffix,
            email: p.email,
            phone: p.phone,
            workPhone: p.workPhone,
            dateOfBirth: p.dateOfBirth,
            effectiveDate: p.effectiveDate,
            termDate: p.termDate,
            gender: p.gender,
            address: p.address,
            uniqueId: p.uniqueId || undefined,
            dependents: deps.length > 0 ? deps : undefined,
          });
        }
      } else if (file.fileType === "csv") {
        // ── Standard CSV ──
        primaryRecords = parseCsvContent(content);
      } else if (file.fileType === "xlsx") {
        // ── Excel (.xlsx) — Ideal Sample Census format ──
        primaryRecords = parseXlsxBuffer(xlsxBuffer!, errors);
      } else if (file.fileType === "json") {
        // ── JSON array of records ──
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed)) {
          primaryRecords = parsed;
        } else if (parsed.records && Array.isArray(parsed.records)) {
          primaryRecords = parsed.records;
        }
      } else {
        throw new Error(`Unsupported file type: ${file.fileType}`);
      }

      const totalRecords = primaryRecords.length;
      if (totalRecords > MAX_PRIMARY_RECORDS) {
        await ctx.runMutation(api.admin.eligibility.updateFileStatus, {
          fileId: args.fileId,
          status: "failed",
        });
        throw new Error(
          `File has ${totalRecords} primary members which exceeds the ${MAX_PRIMARY_RECORDS} per-upload limit. ` +
          `Please split the file into smaller batches.`
        );
      }
      if (totalRecords === 0) {
        await ctx.runMutation(api.admin.eligibility.completeFileProcessing, {
          fileId: args.fileId,
          status: errors.length > 0 ? "completed_with_errors" : "completed",
          processedRecords: 0,
          errorRecords: errors.length,
          newMembers: 0,
        });
        return { totalRecords: 0, errors };
      }

      // Update status → processing, set total record count
      await ctx.runMutation(api.admin.eligibility.updateFileStatus, {
        fileId: args.fileId,
        status: "processing",
      });
      await ctx.runMutation(api.admin.eligibility.setTotalRecords, {
        fileId: args.fileId,
        totalRecords,
      });

      // ── Dispatch batched mutations via scheduler ──
      const totalBatches = Math.ceil(totalRecords / BATCH_SIZE);
      for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
        const start = batchIdx * BATCH_SIZE;
        const end = Math.min(start + BATCH_SIZE, totalRecords);
        const batchRecords = primaryRecords.slice(start, end);

        // Serialize records for the mutation args
        const serializedRecords = batchRecords.map((r) => ({
          title: r.title ?? "",
          firstName: r.firstName,
          middleName: r.middleName ?? "",
          lastName: r.lastName,
          suffix: r.suffix ?? "",
          email: r.email ?? "",
          phone: r.phone ?? "",
          workPhone: r.workPhone ?? "",
          dateOfBirth: r.dateOfBirth ?? "",
          effectiveDate: r.effectiveDate ?? "",
          termDate: r.termDate ?? "",
          terminated: r.terminated === true,
          gender: r.gender ?? "",
          uniqueId: r.uniqueId ?? "",
          ssn: r.ssn ?? "",
          monthlyPremiumCents: r.monthlyPremiumCents,
          location: r.location ?? "",
          department: r.department ?? "",
          tierCode: r.tierCode ?? "",
          groupMemberId: r.groupMemberId ?? "",
          address: r.address,
          dependents: r.dependents,
        }));

        const isLastBatch = batchIdx === totalBatches - 1;

        // Schedule each batch to run sequentially via the scheduler
        await ctx.scheduler.runAfter(batchIdx * 200, internal.admin.eligibility.internalBatchCreateMembers, {
          fileId: args.fileId,
          siteId: file.siteId,
          accountId: resolvedAccountId,
          groupId: file.groupId,
          sourceDate: file.sourceDate,
          records: serializedRecords,
          batchIndex: batchIdx,
          totalBatches,
          isLastBatch,
          startRowIndex: start,
          parseErrors: isLastBatch ? errors : [],
        });
      }

      return {
        totalRecords,
        totalBatches,
        parseErrors: errors.length,
        message: `Scheduled ${totalBatches} batch(es) for ${totalRecords} primary records`,
      };
    } catch (error) {
      await ctx.runMutation(api.admin.eligibility.updateFileStatus, {
        fileId: args.fileId,
        status: "failed",
      });
      throw error;
    }
  },
});

/**
 * Validate a parsed record against Census Template required fields.
 */
function validateRequiredFields(
  record: any,
  rowNumber: number
): Array<{ field: string; message: string }> {
  const issues: Array<{ field: string; message: string }> = [];
  if (!record.firstName) issues.push({ field: "firstName", message: `Row ${rowNumber}: First Name is required` });
  if (!record.lastName) issues.push({ field: "lastName", message: `Row ${rowNumber}: Last Name is required` });
  if (!record.uniqueId) issues.push({ field: "uniqueId", message: `Row ${rowNumber}: Unique ID is required` });
  if (!record.seqNum) issues.push({ field: "seqNum", message: `Row ${rowNumber}: Sequence Number is required` });
  if (!record.address?.line1) issues.push({ field: "address", message: `Row ${rowNumber}: Address Line 1 is required` });
  if (!record.address?.city) issues.push({ field: "city", message: `Row ${rowNumber}: City is required` });
  if (!record.address?.state) issues.push({ field: "state", message: `Row ${rowNumber}: State is required` });
  if (!record.address?.postalCode) issues.push({ field: "zip", message: `Row ${rowNumber}: Zip is required` });
  if (!record.coverage) issues.push({ field: "coverage", message: `Row ${rowNumber}: Coverage is required` });
  if (!record.groupCode) issues.push({ field: "groupCode", message: `Row ${rowNumber}: Group Code is required` });
  if (!record.effectiveDate) issues.push({ field: "effectiveDate", message: `Row ${rowNumber}: Effective Date is required` });
  if (!record.dateOfBirth) issues.push({ field: "dateOfBirth", message: `Row ${rowNumber}: Date of Birth is required` });
  // Email is required for primaries only — dependents usually have none of their own.
  if (!record.email && (record.seqNum ?? "00") === "00") issues.push({ field: "email", message: `Row ${rowNumber}: Email Address is required (for e-Fulfillment)` });
  if (record.seqNum && record.seqNum !== "00") {
    if (!record.relationship) issues.push({ field: "relationship", message: `Row ${rowNumber}: Relation is required for dependents` });
  }
  return issues;
}

/**
 * Preview an uploaded eligibility file WITHOUT persisting any members.
 *
 * Parses the file using the same logic as processEligibilityFile, but only
 * returns counts, sample records, and detected issues so the admin can
 * verify before committing. Tivity-style "Step 2: Map+Preview" behavior.
 */
export const previewEligibilityFile = action({

  args: {
    storageId: v.string(),
    fileType: v.union(v.literal("csv"), v.literal("xlsx"), v.literal("txt"), v.literal("json")),
    fileName: v.string(),
    groupId: v.optional(v.id("groups")),
  },
  handler: async (ctx, args): Promise<{
    primaryCount: number;
    dependentCount: number;
    sampleRecords: Array<{
      firstName: string;
      lastName: string;
      email?: string;
      dateOfBirth?: string;
      effectiveDate?: string;
      dependentCount: number;
      validationIssues?: number;
    }>;
    detectedColumns: string[];
    errors: Array<{ row: number; field?: string; message: string }>;
    errorCount: number;
    validationErrors: Array<{ row: number; field: string; message: string }>;
    validationErrorCount: number;
    recordsWithValidationIssues: number;
    tooLarge: boolean;
    maxRecords: number;
    adjustments: EligibilityIssue[];
    adjustmentCount: number;
  }> => {
    // @ts-ignore - Avoid deep type instantiation
    await requireAccessAction(ctx, "eligibility.manage");

    const targetGroup = args.groupId
      ? await ctx.runQuery(api.admin.hierarchy.getGroupById, { groupId: args.groupId })
      : null;
    if (args.groupId && !targetGroup) throw new Error("Selected organization not found");

    const blob = await ctx.storage.get(args.storageId as any);
    if (!blob) throw new Error("File not found in storage");

    let content = "";
    let xlsxBuffer: ArrayBuffer | null = null;
    if (args.fileType === "xlsx") {
      xlsxBuffer = await blob.arrayBuffer();
      if (!xlsxBuffer.byteLength) throw new Error("File is empty");
    } else {
      content = await blob.text();
      if (!content.trim()) throw new Error("File is empty");
    }

    const errors: Array<{ row: number; message: string }> = [];
    const validationErrors: Array<{ row: number; field: string; message: string }> = [];
    let primaryRecords: Array<any> = [];
    const detectedColumns: string[] = [];
    let adjustments: EligibilityIssue[] = [];

    if (args.fileType === "txt" || (args.fileType === "csv" && isPipeEligibility(content))) {
      const normalized = normalizePipeEligibility(content, targetGroup?.groupCode);
      content = normalized.content;
      adjustments = normalized.adjustments;
      validationErrors.push(...validatePipeEligibility(content));
      const lines = content.split(/\r?\n/).filter((l) => l.trim());
      type ParsedTxt = ReturnType<typeof parseCareingtonRow>;
      type Family = { primary: NonNullable<ParsedTxt>; dependents: NonNullable<ParsedTxt>[]; rowNumber: number };
      const families: Family[] = [];
      let currentFamily: Family | null = null;
      let sawNonSpecCompliantId = false;
      for (let i = 0; i < lines.length; i++) {
        const parsed = parseCareingtonRow(lines[i]);
        if (!parsed) {
          errors.push({ row: i, message: `Could not parse row ${i + 1}: insufficient fields` });
          continue;
        }
        if (parsed.seqNum === "00") {
          currentFamily = { primary: parsed, dependents: [], rowNumber: i + 1 };
          families.push(currentFamily);
        } else if (currentFamily) {
          if (parsed.uniqueId && parsed.uniqueId !== currentFamily.primary.uniqueId) {
            sawNonSpecCompliantId = true;
          }
          currentFamily.dependents.push(parsed);
        } else {
          errors.push({
            row: i,
            message: `Row ${i + 1}: dependent (seqNum ${parsed.seqNum}) appears before any primary (seqNum 00)`,
          });
        }
      }
      if (sawNonSpecCompliantId) {
        errors.push({
          row: -1,
          message:
            "Warning: dependents had different Unique IDs than their primary — will be grouped by row order.",
        });
      }
      for (const family of families) {
        const p = family.primary;
        const primaryWithValidation = {
          firstName: p.firstName,
          lastName: p.lastName,
          email: p.email,
          dateOfBirth: p.dateOfBirth,
          effectiveDate: p.effectiveDate,
          address: p.address,
          coverage: p.coverage,
          groupCode: p.groupCode,
          seqNum: p.seqNum,
          uniqueId: p.uniqueId,
          relationship: p.relationship,
          studentStatus: p.studentStatus,
          dependents: family.dependents.map((d) => ({
            firstName: d.firstName,
            lastName: d.lastName,
            dateOfBirth: d.dateOfBirth,
            relationship: (d.relationship ?? "other") as any,
          })),
          _validationRowNumber: family.rowNumber,
        };
        
        // Pipe preflight above validates every source row once, including dependents.
        
        primaryRecords.push(primaryWithValidation);
      }
      detectedColumns.push(
        "title", "firstName", "middleInitial", "lastName", "suffix", "uniqueId", "seqNum",
        "addr1", "city", "state", "zip", "homePhone", "coverage", "groupCode",
        "termDate", "effDate", "dob", "gender", "email"
      );
    } else if (args.fileType === "csv") {
      primaryRecords = parseCsvContent(content);
      const parsedCsv = parseDelimitedRows(content);
      detectedColumns.push(...parsedCsv.headers.filter(Boolean));
      const census = isCensusCsv(parsedCsv.headers) || isHrCensusCsv(parsedCsv.headers);
      // Validate CSV records. Employer census files (Soar-style and HR/
      // benefits-admin exports like IDEAL Oral Health) carry a different
      // column set than the Careington census template, so we apply a
      // lighter check (name + an identifier) rather than the full template rules.
      primaryRecords.forEach((record, idx) => {
        if (census) {
          if (!record.firstName) validationErrors.push({ row: idx + 2, field: "firstName", message: `Row ${idx + 2}: First Name is required` });
          if (!record.lastName) validationErrors.push({ row: idx + 2, field: "lastName", message: `Row ${idx + 2}: Last Name is required` });
          if (!record.ssn && !record.dateOfBirth) validationErrors.push({ row: idx + 2, field: "ssn", message: `Row ${idx + 2}: SSN or Date of Birth is required to identify the member` });
        } else {
          const validationIssues = validateRequiredFields(record, idx + 2);
          validationIssues.forEach(issue => {
            validationErrors.push({ row: idx + 2, ...issue });
          });
        }
        record._validationRowNumber = idx + 2;
      });
    } else if (args.fileType === "xlsx") {
      primaryRecords = parseXlsxBuffer(xlsxBuffer!, errors);
      // Extract detected headers
      const wb = XLSX.read(xlsxBuffer!, { type: "array", cellDates: false });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const headerRows: any[] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }) as any[];
      if (headerRows[0]) {
        detectedColumns.push(...(headerRows[0] as any[]).map((h) => String(h).trim()).filter(Boolean));
      }
      const wideCensus = isWideCensusHeaderRow(headerRows[0] ?? []);
      // Validate XLSX records. The wide employer census layout (e.g. "IDEAL
      // Dental Enrollment") carries a different column set than the
      // Careington census template, so apply the lighter check (name + an
      // identifier) rather than the full template rules.
      primaryRecords.forEach((record, idx) => {
        if (wideCensus) {
          if (!record.firstName) validationErrors.push({ row: idx + 2, field: "firstName", message: `Row ${idx + 2}: First Name is required` });
          if (!record.lastName) validationErrors.push({ row: idx + 2, field: "lastName", message: `Row ${idx + 2}: Last Name is required` });
          if (!record.ssn && !record.dateOfBirth) validationErrors.push({ row: idx + 2, field: "ssn", message: `Row ${idx + 2}: SSN or Date of Birth is required to identify the member` });
        } else {
          const validationIssues = validateRequiredFields(record, idx + 2);
          validationIssues.forEach(issue => {
            validationErrors.push({ row: idx + 2, ...issue });
          });
        }
        record._validationRowNumber = idx + 2;
      });
    } else if (args.fileType === "json") {
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) primaryRecords = parsed;
      else if (parsed.records && Array.isArray(parsed.records)) primaryRecords = parsed.records;
      if (primaryRecords[0]) detectedColumns.push(...Object.keys(primaryRecords[0]));
      // Validate JSON records
      primaryRecords.forEach((record, idx) => {
        const validationIssues = validateRequiredFields(record, idx + 2);
        validationIssues.forEach(issue => {
          validationErrors.push({ row: idx + 2, ...issue });
        });
        record._validationRowNumber = idx + 2;
      });
    } else {
      throw new Error(`Unsupported file type: ${args.fileType}`);
    }

    const dependentCount = primaryRecords.reduce((sum, p) => sum + (p.dependents?.length ?? 0), 0);
    const recordsWithValidationIssues = new Set(
      validationErrors.map((e) => e.row)
    ).size;

    const sampleRecords = primaryRecords.slice(0, 5).map((p) => {
      const recordValidationIssues = validationErrors.filter(
        (e) => e.row === p._validationRowNumber
      ).length;
      return {
        firstName: p.firstName,
        lastName: p.lastName,
        email: p.email,
        dateOfBirth: p.dateOfBirth,
        effectiveDate: p.effectiveDate,
        dependentCount: p.dependents?.length ?? 0,
        validationIssues: recordValidationIssues > 0 ? recordValidationIssues : undefined,
      };
    });

    return {
      primaryCount: primaryRecords.length,
      dependentCount,
      sampleRecords,
      detectedColumns,
      errors: errors.slice(0, 50),
      errorCount: errors.length,
      validationErrors: validationErrors.slice(0, 100),
      validationErrorCount: validationErrors.length,
      recordsWithValidationIssues,
      tooLarge: primaryRecords.length > MAX_PRIMARY_RECORDS,
      maxRecords: MAX_PRIMARY_RECORDS,
      adjustments: adjustments.slice(0, 100),
      adjustmentCount: adjustments.length,
    };
  },
});

/**
 * Update file processing status
 */
export const updateFileStatus = mutation({
  args: {
    fileId: v.id("eligibilityFiles"),
    status: v.string(),
    errors: v.optional(v.array(v.object({ row: v.number(), message: v.string() }))),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.manage");
    const file = await ctx.db.get(args.fileId);
    if (!file) throw new Error("File not found");

    const updates: any = {
      status: args.status,
      processedAt: Date.now(),
    };
    if (args.errors) {
      updates.errors = args.errors;
      updates.errorRecords = new Set(args.errors.map(error => error.row)).size;
    }

    if (["completed", "completed_with_errors", "failed"].includes(args.status)) {
      updates.completedAt = Date.now();
    }

    await ctx.db.patch(args.fileId, updates);
    return await ctx.db.get(args.fileId);
  },
});

/**
 * Reset per-file counters before (re-)processing so progress is accurate.
 */
export const resetFileCounters = mutation({
  args: { fileId: v.id("eligibilityFiles") },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.manage");
    await ctx.db.patch(args.fileId, {
      processedRecords: 0,
      errorRecords: 0,
      newMembers: 0,
      updatedMembers: 0,
      terminatedMembers: 0,
      errors: [],
    });
  },
});

/**
 * Set total record count on an eligibility file (called during processing)
 */
export const setTotalRecords = mutation({
  args: {
    fileId: v.id("eligibilityFiles"),
    totalRecords: v.number(),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.manage");
    await ctx.db.patch(args.fileId, { totalRecords: args.totalRecords });
  },
});

/**
 * Add error to eligibility file
 */
export const addFileError = mutation({
  args: {
    fileId: v.id("eligibilityFiles"),
    rowIndex: v.number(),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.manage");
    const file = await ctx.db.get(args.fileId);
    if (!file) throw new Error("File not found");

    const errors = file.errors ?? [];
    errors.push({
      row: args.rowIndex,
      message: args.message,
    });

    await ctx.db.patch(args.fileId, {
      errors,
      errorRecords: (file.errorRecords ?? 0) + 1,
    });

    return await ctx.db.get(args.fileId);
  },
});

/**
 * Get or initialize an atomic counter, returning the next N values
 * Returns the starting value; caller should use startVal + 0, startVal + 1, etc.
 */
async function reserveCounterRange(
  ctx: any,
  counterName: string,
  count: number
): Promise<number> {
  const existing = await ctx.db
    .query("counters")
    .withIndex("by_name", (q: any) => q.eq("name", counterName))
    .first();

  if (existing) {
    const start = existing.value + 1;
    await ctx.db.patch(existing._id, { value: existing.value + count });
    return start;
  } else {
    // Initialize counter — start at 100000000 for 9-digit IDs
    await ctx.db.insert("counters", { name: counterName, value: 100000000 + count });
    return 100000001;
  }
}

/** ISO YYYY-MM-DD (UTC) for a timestamp. Term dates are compared as strings. */
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * How a row's termination signals apply on `today`. A Term Date is the last
 * day of coverage, so the member leaves the book the day after it. A
 * terminated status with no Term Date ends coverage today. A future Term Date
 * is stored on the member and applied by applyDueEligibilityTerminations.
 */
function resolveTermination(
  termDate: string | undefined,
  terminated: boolean | undefined,
  today: string,
): { date: string; now: boolean } | null {
  if (termDate) return { date: termDate, now: termDate < today };
  if (terminated) return { date: today, now: true };
  return null;
}

/** Terminate one profile; false when it had already left the book. */
async function markTerminated(
  ctx: MutationCtx,
  member: Doc<"memberProfiles">,
  terminationDate: string,
  description: string,
  now: number,
): Promise<boolean> {
  if (hasExited(member.memberType)) return false;
  await ctx.db.patch(member._id, {
    ...lifecyclePatchFor("terminated", member, now),
    terminationDate,
  });
  await ctx.db.insert("memberActivities", {
    memberProfileId: member._id,
    siteId: member.siteId,
    groupId: member.groupId,
    activityType: "status_changed",
    title: "Terminated by eligibility file",
    description,
    metadata: { oldStatus: member.memberType, newStatus: "terminated", terminationDate },
    actorType: "system",
    createdAt: now,
  });
  return true;
}

/**
 * Terminate a member from an eligibility file. A primary takes its dependents
 * with it; a dependent ending on its own also comes off the primary's
 * embedded dependents list, which is what vendor files send. Returns the
 * number of profiles terminated.
 */
async function terminateFromEligibility(
  ctx: MutationCtx,
  member: Doc<"memberProfiles">,
  terminationDate: string,
  description: string,
  now: number,
): Promise<number> {
  // A payroll member who saved a card keeps their coverage (and their
  // household's) on it instead of ending — lib/portability.ts.
  if (await continueCoverageInsteadOfTermination(ctx, member, terminationDate, now)) return 0;
  let count = (await markTerminated(ctx, member, terminationDate, description, now)) ? 1 : 0;

  if (member.memberRole === "dependent") {
    const seqNum = member.careingtonSeqNum;
    const primary = member.primaryMemberId ? await ctx.db.get(member.primaryMemberId) : null;
    if (seqNum && primary?.dependents?.some((d) => d.seqNum === seqNum)) {
      await ctx.db.patch(primary._id, {
        dependents: primary.dependents.filter((d) => d.seqNum !== seqNum),
        updatedAt: now,
      });
    }
    return count;
  }

  const dependents = await ctx.db
    .query("memberProfiles")
    .withIndex("by_primary_member", (q) => q.eq("primaryMemberId", member._id))
    .collect();
  for (const dep of dependents) {
    if (await markTerminated(ctx, dep, terminationDate, description, now)) count++;
  }
  return count;
}

/**
 * Internal batched mutation: creates members in chunks
 * Called by scheduler from processEligibilityFile action.
 * NOT exposed to the public API (internalMutation).
 */
export const internalBatchCreateMembers = internalMutation({
  args: {
    fileId: v.id("eligibilityFiles"),
    siteId: v.id("sites"),
    accountId: v.id("accounts"),
    groupId: v.id("groups"),
    sourceDate: v.optional(v.string()),
    records: v.array(
      v.object({
        title: v.string(),
        firstName: v.string(),
        middleName: v.string(),
        lastName: v.string(),
        suffix: v.string(),
        email: v.string(),
        phone: v.string(),
        workPhone: v.string(),
        dateOfBirth: v.string(),
        effectiveDate: v.string(),
        termDate: v.optional(v.string()),     // Last day of coverage (ISO; empty if none)
        terminated: v.optional(v.boolean()),  // Status column marks the employee terminated
        gender: v.string(),
        uniqueId: v.string(), // Careington/DialCare Unique ID (empty string if not in source file)
        ssn: v.optional(v.string()),
        monthlyPremiumCents: v.optional(v.number()),
        location: v.optional(v.string()),
        department: v.optional(v.string()),
        tierCode: v.optional(v.string()),
        groupMemberId: v.optional(v.string()),
        address: v.optional(v.any()),
        dependents: v.optional(v.any()),
      })
    ),
    batchIndex: v.number(),
    totalBatches: v.number(),
    isLastBatch: v.boolean(),
    startRowIndex: v.number(),
    parseErrors: v.array(v.object({ row: v.number(), message: v.string() })),
  },
  handler: async (ctx, args) => {
    const results = { created: 0, updated: 0, terminated: 0, failed: 0, errors: [] as any[] };
    const now = Date.now();
    const today = isoDay(now);

    // Count total dependents so we can reserve enough IDs for primaries + all dependents
    const totalDependents = args.records.reduce(
      (sum, r) => sum + (Array.isArray(r.dependents) ? r.dependents.length : 0),
      0
    );
    const idStart = await reserveCounterRange(ctx, "memberIdSeq", args.records.length + totalDependents);
    // depIdOffset tracks which slot in the reserved range is next for a dependent
    let depIdOffset = args.records.length;

    for (let i = 0; i < args.records.length; i++) {
      const record = args.records[i];
      const rowIndex = args.startRowIndex + i;

      // Validate required fields
      if (!record.firstName || !record.lastName) {
        results.failed++;
        results.errors.push({ rowIndex, message: "firstName and lastName are required" });
        continue;
      }
      if (!record.email && !record.phone) {
        // Warn but don't hard-fail — some census imports have name+DOB only.
        // The member will be created with no contact info.
        results.errors.push({ rowIndex, message: `Row ${rowIndex + 1}: no email or phone — member created without contact info` });
      }

      try {
        // External employer rosters must never update another organization's
        // family through a globally matched vendor ID, even after staff review.
        const sameUniqueId = record.uniqueId
          ? await ctx.db.query("memberProfiles")
              .withIndex("by_careington_id", (q) => q.eq("careingtonUniqueId", record.uniqueId))
              .collect()
          : [];
        if (sameUniqueId.some((member) => member.groupId !== args.groupId)) {
          throw new Error("Unique ID belongs to another organization; review the source roster before importing.");
        }
        // Check for existing member by email within the same group (use the new index)
        let existing = null;
        if (record.email) {
          existing = await ctx.db
            .query("memberProfiles")
            .withIndex("by_group_email", (q: any) =>
              q.eq("groupId", args.groupId).eq("email", record.email)
            )
            .filter((q) => q.neq(q.field("memberRole"), "dependent"))
            .first();
        }

        // Also match by Careington Unique ID (seqNum "00" = primary)
        if (!existing && record.uniqueId) {
          existing = sameUniqueId.find((m) => m.groupId === args.groupId && (m.careingtonSeqNum ?? "00") === "00") ?? null;
        }

        // Also match by the employer's internal employee ID (groupMemberId),
        // scoped to this group. Some employer census layouts (e.g. wide
        // enrollment exports keyed by EEID) provide neither an email nor a
        // Careington Unique ID, so without this fallback every re-upload
        // would create duplicate members instead of updating the existing one.
        if (!existing && record.groupMemberId) {
          const sameGroupMemberId = await ctx.db
            .query("memberProfiles")
            .withIndex("by_group", (q: any) => q.eq("groupId", args.groupId))
            .filter((q: any) => q.eq(q.field("groupMemberId"), record.groupMemberId))
            .collect();
          existing = sameGroupMemberId.find((m: any) => m.memberRole !== "dependent") ?? null;
        }

        // Fallback matching for members with no email: SSN, then name + DOB,
        // scoped to this group. Some source files (e.g. some restaurant/QSR
        // census exports) provide no email, no Careington Unique ID, and no
        // employee ID column at all — without these fallbacks every re-upload
        // of the same file would create a brand-new duplicate member instead
        // of updating the existing one (e.g. "Harlie Waters" from Soar).
        const normalizedSsn = (record.ssn ?? "").replace(/\D/g, "");
        const canNameDobMatch = !!(record.firstName && record.lastName && record.dateOfBirth);
        if (!existing && (normalizedSsn || canNameDobMatch)) {
          const sameGroup = await ctx.db
            .query("memberProfiles")
            .withIndex("by_group", (q: any) => q.eq("groupId", args.groupId))
            .collect();

          if (normalizedSsn) {
            existing = sameGroup.find(
              (m: any) => m.memberRole !== "dependent" && (m.ssn ?? "").replace(/\D/g, "") === normalizedSsn
            ) ?? null;
          }

          if (!existing && canNameDobMatch) {
            const normFirst = record.firstName.trim().toLowerCase();
            const normLast = record.lastName.trim().toLowerCase();
            existing = sameGroup.find(
              (m: any) =>
                m.memberRole !== "dependent" &&
                m.dateOfBirth === record.dateOfBirth &&
                (m.firstName ?? "").trim().toLowerCase() === normFirst &&
                (m.lastName ?? "").trim().toLowerCase() === normLast
            ) ?? null;
          }
        }

        const memberName = `${record.firstName} ${record.lastName}`;
        const termination = resolveTermination(record.termDate || undefined, record.terminated, today);

        // A row whose coverage has already ended never creates a member —
        // there is nothing to start. Reported so the row is not silently lost.
        if (termination?.now && !existing) {
          results.errors.push({
            rowIndex,
            message: `Row ${rowIndex + 1}: ${memberName} is terminated in this file (coverage ended ${termination.date}) and is not an existing member — not created`,
          });
          continue;
        }
        if (!termination && existing && hasExited(existing.memberType)) {
          results.errors.push({
            rowIndex,
            message: `Row ${rowIndex + 1}: ${memberName} is listed as active but is ${existing.memberType} in our system — review for re-enrollment`,
          });
        }

        // Normalize gender
        const genderLower = (record.gender || "").toLowerCase();
        const validGender = (["male", "female", "non_binary", "prefer_not_to_say", "other"].includes(genderLower))
          ? (genderLower as any)
          : undefined;

        // Build the embedded dependents snapshot (still kept on primary for vendor file generation).
        // Dependents whose coverage has ended are left off it.
        const depRows: any[] = Array.isArray(record.dependents) ? record.dependents : [];
        const depTerminations = depRows.map((d) => resolveTermination(d.termDate || undefined, false, today));
        const dependents = depRows.length > 0
          ? depRows
              .map((d: any, di: number) => {
                const depSeqNum = d.seqNum ?? String(di + 1).padStart(2, "0");
                return {
                  firstName: d.firstName,
                  lastName: d.lastName,
                  dateOfBirth: d.dateOfBirth || undefined,
                  relationship: d.relationship || "other",
                  seqNum: depSeqNum,
                  toothlensMemberId: record.uniqueId ? record.uniqueId + depSeqNum : undefined,
                };
              })
              .filter((_, di) => !depTerminations[di]?.now)
          : undefined;

        let primaryProfileId: any;
        let careingtonUniqueId: string;

        if (existing) {
          // ── Update existing primary member ──
          careingtonUniqueId = record.uniqueId || (existing as any).careingtonUniqueId;
          await ctx.db.patch(existing._id, {
            title: record.title || existing.title,
            firstName: record.firstName,
            middleName: record.middleName || existing.middleName,
            lastName: record.lastName,
            suffix: record.suffix || existing.suffix,
            email: record.email || existing.email,
            phone: record.phone || existing.phone,
            workPhone: record.workPhone || existing.workPhone,
            dateOfBirth: record.dateOfBirth || existing.dateOfBirth,
            effectiveDate: record.effectiveDate || existing.effectiveDate,
            // No term in this file withdraws a pending one; an applied term stays as history.
            terminationDate: termination?.date ?? (hasExited(existing.memberType) ? existing.terminationDate : undefined),
            gender: validGender ?? existing.gender,
            address: record.address || existing.address,
            ssn: record.ssn || (existing as any).ssn,
            monthlyPremiumCents: record.monthlyPremiumCents ?? (existing as any).monthlyPremiumCents,
            location: record.location || (existing as any).location,
            department: record.department || (existing as any).department,
            tierCode: record.tierCode || (existing as any).tierCode,
            groupMemberId: record.groupMemberId || existing.groupMemberId,
            dependents: dependents ?? existing.dependents,
            careingtonUniqueId,
            careingtonSeqNum: "00",
            toothlensMemberId: careingtonUniqueId + "00",
            eligibilityFileId: args.fileId,
            updatedAt: now,
          });
          primaryProfileId = existing._id;
          results.updated++;
        } else {
          // ── Create new primary member with atomic counter-based ID ──
          const seqNum = idStart + i;
          const memberId = `MBR-${String(seqNum)}`;
          const year = String(new Date().getFullYear()).slice(2);
          const random = Math.random().toString(36).substring(2, 8).toUpperCase();
          const barcode = `ELG${year}${random}`;

          // If no uniqueId came from the source file, auto-generate one
          careingtonUniqueId = record.uniqueId || String(seqNum).padStart(10, "0");

          const created = await createMemberProfile(ctx, {
            groupId: args.groupId,
            memberIdOverride: memberId,
            barcodeOverride: barcode,
            title: record.title || undefined,
            firstName: record.firstName,
            middleName: record.middleName || undefined,
            lastName: record.lastName,
            suffix: record.suffix || undefined,
            email: record.email || undefined,
            phone: record.phone || undefined,
            workPhone: record.workPhone || undefined,
            dateOfBirth: record.dateOfBirth || undefined,
            effectiveDate: record.effectiveDate || undefined,
            terminationDate: termination?.date,
            gender: validGender,
            address: record.address,
            ssn: record.ssn || undefined,
            monthlyPremiumCents: record.monthlyPremiumCents,
            location: record.location || undefined,
            department: record.department || undefined,
            tierCode: record.tierCode || undefined,
            groupMemberId: record.groupMemberId || undefined,
            dependents,
            careingtonUniqueId,
            careingtonSeqNum: "00",
            memberType: "eligible",
            eligibilityFileId: args.fileId,
          });
          primaryProfileId = created._id;
          results.created++;
        }

        // ── Terminated employee: end coverage for the whole family ──
        if (termination?.now) {
          const primary = await ctx.db.get(primaryProfileId as Id<"memberProfiles">);
          if (primary) {
            results.terminated += await terminateFromEligibility(
              ctx,
              primary,
              termination.date,
              `Employer eligibility file ended coverage on ${termination.date}`,
              now,
            );
          }
          continue;
        }

        // ── Create/update a separate memberProfile for each dependent ──
        if (depRows.length > 0) {
          for (let di = 0; di < depRows.length; di++) {
            const dep = depRows[di];
            const depSeqNum: string = dep.seqNum ?? String(di + 1).padStart(2, "0");
            const depTermination = depTerminations[di];

            // Find existing dependent profile: same Careington ID + same seqNum
            const existingWithSameUniqueId = await ctx.db
              .query("memberProfiles")
              .withIndex("by_careington_id", (q: any) =>
                q.eq("careingtonUniqueId", careingtonUniqueId)
              )
              .collect();
            let existingDep: any = existingWithSameUniqueId.find(
              (m: any) => m.groupId === args.groupId && m.primaryMemberId === primaryProfileId && m.careingtonSeqNum === depSeqNum
            ) ?? null;

            // NOTE: We intentionally do NOT fall back to email lookup for dependents.
            // Employer eligibility file dependents share the primary's email address,
            // so an email-based lookup would incorrectly match the primary's profile.
            // If no profile is found by careingtonUniqueId + seqNum, we always create.

            // Dependent's own coverage has ended: terminate it, never create it.
            if (depTermination?.now) {
              if (existingDep) {
                results.terminated += await terminateFromEligibility(
                  ctx,
                  existingDep,
                  depTermination.date,
                  `Employer eligibility file ended dependent coverage on ${depTermination.date}`,
                  now,
                );
              }
              continue;
            }

            const depGenderLower = (dep.gender || "").toLowerCase();
            const depGender = (["male", "female", "non_binary", "prefer_not_to_say", "other"].includes(depGenderLower))
              ? (depGenderLower as any)
              : undefined;

            if (existingDep) {
              await ctx.db.patch(existingDep._id, {
                firstName: dep.firstName,
                lastName: dep.lastName,
                email: dep.email || existingDep.email,
                phone: dep.phone || existingDep.phone,
                address: dep.address || existingDep.address,
                dateOfBirth: dep.dateOfBirth || existingDep.dateOfBirth,
                terminationDate: depTermination?.date ?? (hasExited(existingDep.memberType) ? existingDep.terminationDate : undefined),
                gender: depGender ?? existingDep.gender,
                ssn: dep.ssn || (existingDep as any).ssn,
                relationship: dep.relationship || existingDep.relationship,
                primaryMemberId: primaryProfileId,
                memberRole: "dependent",
                careingtonUniqueId,
                careingtonSeqNum: depSeqNum,
                toothlensMemberId: careingtonUniqueId + depSeqNum,
                eligibilityFileId: args.fileId,
                updatedAt: now,
              });
            } else {
              const depSeq = idStart + depIdOffset;
              depIdOffset++;
              const depMemberId = `MBR-${String(depSeq)}`;
              const depYear = String(new Date().getFullYear()).slice(2);
              const depRandom = Math.random().toString(36).substring(2, 8).toUpperCase();
              const depBarcode = `ELG${depYear}${depRandom}`;

              await createMemberProfile(ctx, {
                groupId: args.groupId,
                memberIdOverride: depMemberId,
                barcodeOverride: depBarcode,
                firstName: dep.firstName,
                lastName: dep.lastName,
                email: dep.email || undefined,
                phone: dep.phone || undefined,
                address: dep.address,
                dateOfBirth: dep.dateOfBirth || undefined,
                terminationDate: depTermination?.date,
                gender: depGender,
                ssn: dep.ssn || undefined,
                careingtonUniqueId,
                careingtonSeqNum: depSeqNum,
                memberType: "eligible",
                memberRole: "dependent",
                relationship: dep.relationship || "other",
                primaryMemberId: primaryProfileId,
                eligibilityFileId: args.fileId,
              });
            }
          }
        }
      } catch (error) {
        results.failed++;
        results.errors.push({ rowIndex, error: (error as any).message });
      }
    }

    // ── Update file counters (additive — multiple batches contribute) ──
    const file = await ctx.db.get(args.fileId);
    if (file) {
      await ctx.db.patch(args.fileId, {
        processedRecords: (file.processedRecords ?? 0) + args.records.length,
        newMembers: (file.newMembers ?? 0) + results.created,
        updatedMembers: (file.updatedMembers ?? 0) + results.updated,
        terminatedMembers: (file.terminatedMembers ?? 0) + results.terminated,
        errorRecords: (file.errorRecords ?? 0) + results.failed,
      });
    }

    // ── If last batch, finalize the file ──
    if (args.isLastBatch) {
      const updatedFile = await ctx.db.get(args.fileId);
      const totalErrors = (updatedFile?.errorRecords ?? 0) + args.parseErrors.length;
      const finalStatus = totalErrors > 0 ? "completed_with_errors" : "completed";

      // Collect all error objects so the UI can display them.
      // Schema shape: { row: number, field?: string, message: string }
      const allErrorObjects: Array<{ row: number; field?: string; message: string }> = [
        ...args.parseErrors.map((e) => ({ row: e.row, message: e.message })),
        ...results.errors.map((e) => ({
          row: e.rowIndex ?? -1,
          message: typeof e.message === "string"
            ? e.message
            : `${e.error ?? JSON.stringify(e)}`,
        })),
      ];

      // Carry forward any errors already saved by earlier batches.
      const existingErrors: Array<{ row: number; field?: string; message: string }> =
        updatedFile?.errors ?? [];

      await ctx.db.patch(args.fileId, {
        status: finalStatus,
        completedAt: Date.now(),
        errors: [...existingErrors, ...allErrorObjects].slice(0, 200), // cap at 200
      });
    }

    return results;
  },
});

/**
 * Daily: end coverage for members whose eligibility-file Term Date has passed.
 * Employers often send a term ahead of time (e.g. a 10/31 term on an October
 * upload); the import stores it on the member and this applies it.
 */
export const applyDueEligibilityTerminations = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const today = isoDay(now);
    const due = await ctx.db
      .query("memberProfiles")
      .withIndex("by_termination_date", (q) => q.gt("terminationDate", "").lt("terminationDate", today))
      .collect();

    let terminated = 0;
    for (const member of due) {
      // Re-read: terminating a primary earlier in this loop also ends its dependents.
      const current = await ctx.db.get(member._id);
      if (!current?.terminationDate || hasExited(current.memberType)) continue;
      terminated += await terminateFromEligibility(
        ctx,
        current,
        current.terminationDate,
        `Eligibility file term date ${current.terminationDate} reached`,
        now,
      );
    }
    return { terminated };
  },
});

/**
 * LEGACY: Batch create members (kept for backward compatibility, uses new pipeline internally)
 * Prefer processEligibilityFile → internalBatchCreateMembers pipeline for bulk ops.
 */
export const createMembersFromEligibilityFile = mutation({
  args: {
    fileId: v.id("eligibilityFiles"),
    records: v.array(
      v.object({
        firstName: v.string(),
        lastName: v.string(),
        email: v.optional(v.string()),
        phone: v.optional(v.string()),
        dateOfBirth: v.optional(v.string()),
        gender: v.optional(v.string()),
      })
    ),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.manage");
    const file = await ctx.db.get(args.fileId);
    if (!file) throw new Error("File not found");

    const results = {
      created: 0,
      updated: 0,
      failed: 0,
      errors: [] as any[],
    };

    // Reserve atomic IDs for this batch
    const idStart = await reserveCounterRange(ctx, "memberIdSeq", args.records.length);
    const now = Date.now();

    for (let i = 0; i < args.records.length; i++) {
      const record = args.records[i];

      // Basic validation
      if (!record.firstName || !record.lastName) {
        results.failed++;
        results.errors.push({ rowIndex: i, errors: ["firstName and lastName required"] });
        continue;
      }
      if (!record.email && !record.phone) {
        results.failed++;
        results.errors.push({ rowIndex: i, errors: ["email or phone required"] });
        continue;
      }

      try {
        // Check if member with this email already exists (use new index)
        let existing = null;
        if (record.email) {
          existing = await ctx.db
            .query("memberProfiles")
            .withIndex("by_group_email", (q: any) =>
              q.eq("groupId", file.groupId).eq("email", record.email)
            )
            .first();
        }

        const validGender = (["male", "female", "non_binary", "prefer_not_to_say", "other"].includes(record.gender?.toLowerCase() || ""))
          ? (record.gender?.toLowerCase() as any)
          : undefined;

        if (existing) {
          await ctx.db.patch(existing._id, {
            firstName: record.firstName,
            lastName: record.lastName,
            email: record.email,
            phone: record.phone,
            dateOfBirth: record.dateOfBirth,
            gender: validGender,
            eligibilityFileId: args.fileId,
            updatedAt: now,
          });
          results.updated++;
        } else {
          const seqNum = idStart + i;
          const memberId = `MBR-${String(seqNum)}`;
          const year = String(new Date().getFullYear()).slice(2);
          const random = Math.random().toString(36).substring(2, 8).toUpperCase();
          const barcode = `ELG${year}${random}`;

          await createMemberProfile(ctx, {
            groupId: file.groupId,
            memberIdOverride: memberId,
            barcodeOverride: barcode,
            firstName: record.firstName,
            lastName: record.lastName,
            email: record.email,
            phone: record.phone,
            dateOfBirth: record.dateOfBirth,
            gender: validGender,
            memberType: "eligible",
            eligibilityFileId: args.fileId,
          });
          results.created++;
        }
      } catch (error) {
        results.failed++;
        results.errors.push({ rowIndex: i, error: (error as any).message });
      }
    }

    // Update file counters
    await ctx.db.patch(args.fileId, {
      processedRecords: args.records.length,
      newMembers: results.created,
      updatedMembers: results.updated,
      errorRecords: results.failed,
    });

    return results;
  },
});

/**
 * Complete file processing (mark as completed/completed_with_errors)
 */
export const completeFileProcessing = mutation({
  args: {
    fileId: v.id("eligibilityFiles"),
    status: v.union(v.literal("completed"), v.literal("completed_with_errors"), v.literal("failed")),
    processedRecords: v.number(),
    errorRecords: v.number(),
    newMembers: v.number(),
  },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.manage");
    const file = await ctx.db.get(args.fileId);
    if (!file) throw new Error("File not found");

    await ctx.db.patch(args.fileId, {
      status: args.status,
      processedRecords: args.processedRecords,
      errorRecords: args.errorRecords,
      newMembers: args.newMembers,
      processedAt: Date.now(),
      completedAt: Date.now(),
    });

    // Log event
    await ctx.runMutation(api.subscriptions.events.logEvent, {
      eventType: "admin.file_processed",
      actor: "admin",
      payload: {
        fileId: args.fileId,
        fileName: file.fileName,
        status: args.status,
        totalRecords: file.totalRecords,
        processedRecords: args.processedRecords,
        errorRecords: args.errorRecords,
        newMembers: args.newMembers,
      },
      success: true,
    });

    return await ctx.db.get(args.fileId);
  },
});

/**
 * Delete an eligibility file (admin action)
 */
export const deleteEligibilityFile = mutation({
  args: { fileId: v.id("eligibilityFiles") },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.manage");
    const file = await ctx.db.get(args.fileId);
    if (!file) throw new Error("File not found");

    // TODO: Delete file from _storage

    await ctx.db.delete(args.fileId);

    return {
      fileId: args.fileId,
      fileName: file.fileName,
      deleted: true,
    };
  },
});

/**
 * Get eligibility file processing stats (for admin dashboard)
 */
export const getEligibilityStats = query({
  args: { groupId: v.id("groups") },
  handler: async (ctx, args) => {
    await requireAccess(ctx, "eligibility.view");
    const files = await ctx.db
      .query("eligibilityFiles")
      .filter((q) => q.eq(q.field("groupId"), args.groupId))
      .collect();

    const stats = {
      totalFiles: files.length,
      completedFiles: files.filter((f) => f.status === "completed" || f.status === "completed_with_errors").length,
      failedFiles: files.filter((f) => f.status === "failed").length,
      pendingFiles: files.filter((f) => ["uploaded", "validating", "processing"].includes(f.status)).length,
      totalRecordsProcessed: files.reduce((sum, f) => sum + (f.processedRecords ?? 0), 0),
      totalErrorRecords: files.reduce((sum, f) => sum + (f.errorRecords ?? 0), 0),
      totalNewMembers: files.reduce((sum, f) => sum + (f.newMembers ?? 0), 0),
      recentFiles: files.slice(0, 5),
    };

    return stats;
  },
});

/**
 * BACKFILL: Create missing dependent memberProfile records from the embedded
 * `dependents` array stored on primary profiles.
 *
 * Run this when an eligibility file was processed before the per-dependent
 * profile creation logic existed (or when records were otherwise skipped).
 * Safe to run multiple times — skips dependents that already have a profile.
 */
export const internalBackfillDependents = internalMutation({
  args: { fileId: v.id("eligibilityFiles") },
  handler: async (ctx, args): Promise<{ created: number; skipped: number; errors: string[] }> => {
    const now = Date.now();
    let created = 0;
    let skipped = 0;
    const errors: string[] = [];

    // Load all non-dependent profiles from this file that have an embedded dependents array
    const allProfiles = await ctx.db
      .query("memberProfiles")
      .filter((q) => q.eq(q.field("eligibilityFileId"), args.fileId))
      .collect();

    const primaryProfiles = allProfiles.filter(
      (m) =>
        (m as any).memberRole !== "dependent" &&
        Array.isArray((m as any).dependents) &&
        (m as any).dependents.length > 0
    );

    for (const primary of primaryProfiles) {
      const deps: any[] = (primary as any).dependents ?? [];
      const careingtonUniqueId: string | undefined = (primary as any).careingtonUniqueId;

      for (let di = 0; di < deps.length; di++) {
        const dep = deps[di];
        const depSeqNum: string = dep.seqNum ?? String(di + 1).padStart(2, "0");

        try {
          // Check if a separate profile already exists for this dependent
          if (careingtonUniqueId) {
            const existingWithId = await ctx.db
              .query("memberProfiles")
              .withIndex("by_careington_id", (q: any) =>
                q.eq("careingtonUniqueId", careingtonUniqueId)
              )
              .collect();
            const existingDep = existingWithId.find(
              (m: any) => m.careingtonSeqNum === depSeqNum
            );
            if (existingDep) {
              skipped++;
              continue;
            }
          }

          // Reserve a member ID for this dependent
          const idStart = await reserveCounterRange(ctx, "memberIdSeq", 1);
          const depMemberId = `MBR-${String(idStart)}`;
          const depYear = String(new Date().getFullYear()).slice(2);
          const depRandom = Math.random().toString(36).substring(2, 8).toUpperCase();
          const depBarcode = `ELG${depYear}${depRandom}`;

          const depGenderLower = (dep.gender || "").toLowerCase();
          const depGender = (
            ["male", "female", "non_binary", "prefer_not_to_say", "other"].includes(depGenderLower)
              ? depGenderLower
              : undefined
          ) as any;

          // Determine memberType: active if primary is already active, enrolling if
          // primary invite is pending, otherwise eligible.
          const primaryType: string = (primary as any).memberType ?? "eligible";
          const depMemberType: any =
            primaryType === "active" ? "active" :
            primaryType === "enrolling" ? "enrolling" : "eligible";

          await createMemberProfile(ctx, {
            groupId: primary.groupId,
            memberIdOverride: depMemberId,
            barcodeOverride: depBarcode,
            firstName: dep.firstName,
            lastName: dep.lastName,
            // Dependents share the primary's email, phone, and address
            email: primary.email || undefined,
            phone: primary.phone || undefined,
            address: (primary as any).address,
            dateOfBirth: dep.dateOfBirth || undefined,
            gender: depGender,
            careingtonUniqueId: careingtonUniqueId,
            careingtonSeqNum: depSeqNum,
            memberType: depMemberType,
            memberRole: "dependent",
            relationship: (dep.relationship || "other") as any,
            primaryMemberId: primary._id,
            eligibilityFileId: args.fileId,
            // If primary is already active (accepted invite), link dependent to same Clerk user
            customerId: (primary as any).customerId || undefined,
          });

          created++;
        } catch (err: any) {
          errors.push(
            `Dependent ${dep.firstName} ${dep.lastName} (seq ${depSeqNum}) of ${primary.firstName} ${primary.lastName}: ${err?.message ?? err}`
          );
        }
      }
    }

    return { created, skipped, errors };
  },
});
