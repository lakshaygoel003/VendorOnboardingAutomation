// Shared types for the pipeline.

export type StageStatus = "running" | "pass" | "warn" | "fail" | "skipped";
export type RunStatus = "running" | "approved" | "pending" | "rejected";

/**
 * One reason behind the decision.
 * severity: "reject" -> rejected, "fail" -> pending, "warn" -> approved with a note.
 */
export interface Reason {
  code: string;
  severity: "reject" | "fail" | "warn";
  message: string;
  stage: string;
}

export interface SubmissionForm {
  company_name?: string | null;
  country?: string | null;
  tax_id?: string | null;
  contact_email?: string | null;
  bank_name?: string | null;
  bank_account_holder?: string | null;
  bank_account_number?: string | null;
}

export interface Submission extends SubmissionForm {
  id: string;
  created_at: string;
  parent_submission_id: string | null;
  source: "form" | "csv";
}

export type DocType =
  | "tax_certificate"
  | "bank_letter"
  | "cancelled_cheque"
  | "incorporation_certificate"
  | "invoice"
  | "id_document"
  | "other"
  | "unreadable"; // our own marker when Gemini could not process the file

export interface Extracted {
  company_name: string | null;
  tax_id: string | null;
  tax_id_type: string | null;
  account_holder: string | null;
  account_number: string | null;
  bank_name: string | null;
  country: string | null;
  issue_date: string | null;
}

export interface Classification {
  doc_type: DocType;
  legible: boolean;
  confidence: number;
  extracted: Extracted;
  notes: string;
  model?: string;
}

export interface DocumentRow {
  id: string;
  submission_id: string;
  storage_path: string;
  original_filename: string | null;
  mime_type: string | null;
  doc_role: "tax_certificate" | "bank_proof" | "other";
  classified_type: DocType | null;
  legible: boolean | null;
  confidence: number | null;
  extracted: (Extracted & { notes?: string; model?: string; service_error?: boolean }) | null;
}
