// Company-name comparison: deterministic and explainable.
//   1. normalise: lowercase, "&" -> "and", strip punctuation, map legal suffixes (pvt -> private, ...)
//   2. token-set Dice similarity: 2 * |shared tokens| / (|tokens A| + |tokens B|)
// Example: "Acme Pvt Ltd" vs "ACME PRIVATE LIMITED" -> both "acme private limited" -> 1.00
//          "Acme Pvt Ltd" vs "ACME PVT LTD - OPERATIONS" -> 3 shared of 3 + 4 tokens -> 0.86 (warn)
import { LEGAL_SUFFIXES, NAME_MATCH } from "./rules.js";

export function normaliseName(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => LEGAL_SUFFIXES[t] ?? t)
    .join(" ");
}

export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const ta = new Set(normaliseName(a).split(" ").filter(Boolean));
  const tb = new Set(normaliseName(b).split(" ").filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return (2 * shared) / (ta.size + tb.size);
}

export type MatchLevel = "pass" | "warn" | "fail";

export function compareNames(a: string | null | undefined, b: string | null | undefined) {
  const score = Math.round(nameSimilarity(a, b) * 100) / 100;
  const level: MatchLevel = score >= NAME_MATCH.pass ? "pass" : score >= NAME_MATCH.warn ? "warn" : "fail";
  return { a: a ?? null, b: b ?? null, normalisedA: normaliseName(a), normalisedB: normaliseName(b), score, level };
}
