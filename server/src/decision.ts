// The decision. Every check before this produces Reasons; this file turns them into a status.
//
//   rejected  if any reason has severity "reject"   (e.g. bank account already belongs to another company)
//   pending   else if any reason has severity "fail" (missing/wrong/unreadable document, mismatch, bad tax ID ...)
//   approved  otherwise; "warn" reasons are kept as notes for the reviewer but do not block approval.
//
// Rejection is reserved for fraud-class signals: a vendor cannot fix them by sending a better document.
// Everything else is "pending" because the vendor can fix it and resubmit.
import type { Reason, RunStatus } from "./types.js";

export interface Decision {
  status: Exclude<RunStatus, "running">;
  summary: string;
}

export function decide(reasons: Reason[]): Decision {
  const rejects = reasons.filter((r) => r.severity === "reject");
  const fails = reasons.filter((r) => r.severity === "fail");
  const warns = reasons.filter((r) => r.severity === "warn");

  if (rejects.length > 0) {
    return { status: "rejected", summary: `Rejected: ${rejects.map((r) => r.message).join(" ")}` };
  }
  if (fails.length > 0) {
    return {
      status: "pending",
      summary: `Pending: ${fails.length} item${fails.length > 1 ? "s" : ""} need${fails.length > 1 ? "" : "s"} the vendor's attention.`,
    };
  }
  return {
    status: "approved",
    summary:
      warns.length > 0
        ? `Approved with ${warns.length} note${warns.length > 1 ? "s" : ""} for the reviewer.`
        : "Approved: all checks passed.",
  };
}
