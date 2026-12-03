// ALL business rules in one place: countries, tax ID formats, required documents, thresholds.
// Changing onboarding policy should only require editing this file.
import type { DocType } from "./types.js";

// ---- Name-matching thresholds (token-set Dice similarity, 0..1) ----------------------------
export const NAME_MATCH = {
  pass: 0.92, // >= 0.92: same entity
  warn: 0.75, // 0.75 - 0.92: probably the same entity, soft flag, still allowed
  //             < 0.75: mismatch -> pending, ask the vendor to explain / provide proof
};

// Documents below this confidence are treated as unreadable -> ask for a clearer copy.
export const MIN_DOC_CONFIDENCE = 0.5;

// ---- Legal suffix normalisation ------------------------------------------------------------
// Each variant on the left becomes the canonical token on the right before comparing names.
export const LEGAL_SUFFIXES: Record<string, string> = {
  pvt: "private",
  private: "private",
  ltd: "limited",
  limited: "limited",
  llc: "llc",
  inc: "inc",
  incorporated: "inc",
  corp: "corp",
  corporation: "corp",
  co: "co",
  company: "co",
  gmbh: "gmbh",
  plc: "plc",
};

// ---- Required documents --------------------------------------------------------------------
// A requirement is met by any uploaded document whose classified type is in `acceptedTypes`.
export interface DocRequirement {
  role: "tax_certificate" | "bank_proof"; // the upload slot it belongs to
  label: string; // human wording used in reasons and emails
  acceptedTypes: DocType[];
}

const TAX_CERT: DocRequirement = { role: "tax_certificate", label: "tax registration certificate", acceptedTypes: ["tax_certificate"] };
const BANK_PROOF: DocRequirement = {
  role: "bank_proof",
  label: "bank proof (bank letter or cancelled cheque)",
  acceptedTypes: ["bank_letter", "cancelled_cheque"],
};

// Human-readable names for classified document types.
export const DOC_TYPE_LABELS: Record<DocType, string> = {
  tax_certificate: "tax certificate",
  bank_letter: "bank letter",
  cancelled_cheque: "cancelled cheque",
  incorporation_certificate: "incorporation certificate",
  invoice: "invoice",
  id_document: "identity document",
  other: "unrecognised document",
  unreadable: "unreadable file",
};

// ---- Countries -----------------------------------------------------------------------------
export interface TaxIdPattern {
  type: string;
  regex: RegExp;
  example: string;
}

export interface CountryRule {
  name: string;
  aliases: string[]; // lower-case alternative spellings accepted in the form / documents
  taxIdPatterns: TaxIdPattern[];
  requiredDocs: DocRequirement[];
}

export const COUNTRIES: CountryRule[] = [
  {
    name: "India",
    aliases: ["india", "in", "ind", "bharat"],
    taxIdPatterns: [
      { type: "GSTIN", regex: /^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, example: "27AAPCA1234B1Z5" },
      { type: "PAN", regex: /^[A-Z]{5}[0-9]{4}[A-Z]$/, example: "AAPCA1234B" },
    ],
    requiredDocs: [TAX_CERT, BANK_PROOF],
  },
  {
    name: "United States",
    aliases: ["united states", "united states of america", "usa", "us", "u.s.", "u.s.a."],
    taxIdPatterns: [{ type: "EIN", regex: /^\d{2}-\d{7}$/, example: "12-3456789" }],
    requiredDocs: [TAX_CERT, BANK_PROOF],
  },
  {
    name: "United Kingdom",
    aliases: ["united kingdom", "uk", "gb", "great britain", "england", "britain"],
    taxIdPatterns: [{ type: "VAT", regex: /^GB(\d{9}|\d{12})$/, example: "GB123456789" }],
    requiredDocs: [TAX_CERT, BANK_PROOF],
  },
  {
    name: "Germany",
    aliases: ["germany", "de", "deutschland"],
    taxIdPatterns: [{ type: "VAT", regex: /^DE\d{9}$/, example: "DE123456789" }],
    requiredDocs: [TAX_CERT, BANK_PROOF],
  },
];

// Unknown countries still need the basic documents; their tax ID goes to manual review.
export const DEFAULT_REQUIRED_DOCS: DocRequirement[] = [TAX_CERT, BANK_PROOF];

export function findCountry(input: string | null | undefined): CountryRule | null {
  if (!input) return null;
  const key = input.trim().toLowerCase();
  return COUNTRIES.find((c) => c.name.toLowerCase() === key || c.aliases.includes(key)) ?? null;
}

/** Tax IDs are compared after uppercasing and stripping spaces / hyphens / dots. */
export function normaliseTaxId(id: string | null | undefined): string {
  return (id ?? "").toUpperCase().replace(/[\s\-.]/g, "");
}

/** Bank account numbers are compared after removing spaces, hyphens and other separators. */
export function normaliseAccount(acc: string | null | undefined): string {
  return (acc ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
}

// Required form fields (INTAKE stage).
export const REQUIRED_FIELDS: Array<{ key: string; label: string }> = [
  { key: "company_name", label: "Company name" },
  { key: "country", label: "Country" },
  { key: "tax_id", label: "Tax ID" },
  { key: "contact_email", label: "Contact email" },
  { key: "bank_account_holder", label: "Bank account holder" },
  { key: "bank_account_number", label: "Bank account number" },
];
