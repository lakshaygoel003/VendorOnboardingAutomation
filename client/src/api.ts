// Typed fetch helpers for the backend API. The browser only ever talks to our own server.

export type RunStatus = "running" | "approved" | "pending" | "rejected";
export type StageStatus = "running" | "pass" | "warn" | "fail" | "skipped";

export interface Reason {
  code: string;
  severity: "reject" | "fail" | "warn";
  message: string;
  stage: string;
}

export interface RunEvent {
  run_id: string;
  seq: number;
  stage: string;
  status: StageStatus;
  message: string;
  details: any;
  created_at: string;
}

export interface Submission {
  id: string;
  created_at: string;
  company_name: string | null;
  country: string | null;
  tax_id: string | null;
  contact_email: string | null;
  bank_name: string | null;
  bank_account_holder: string | null;
  bank_account_number: string | null;
  parent_submission_id: string | null;
  source: "form" | "csv";
}

export interface DocumentInfo {
  id: string;
  original_filename: string | null;
  mime_type: string | null;
  doc_role: "tax_certificate" | "bank_proof" | "other";
  classified_type: string | null;
  legible: boolean | null;
  confidence: number | null;
  extracted: Record<string, any> | null;
  url: string | null;
}

export interface Run {
  id: string;
  submission_id: string;
  status: RunStatus;
  decision_summary: string | null;
  reasons: Reason[];
  email_subject: string | null;
  email_body: string | null;
  email_sent: boolean;
  email_sent_at: string | null;
  started_at: string;
  finished_at: string | null;
}

export interface ChainRun {
  id: string;
  submission_id: string;
  status: RunStatus;
  reasons: Reason[];
  started_at: string;
  current: boolean;
  company_name: string | null;
}

export interface RunDetail {
  run: Run;
  submission: Submission;
  documents: DocumentInfo[];
  events: RunEvent[];
  chain: ChainRun[];
  parentRun: ChainRun | null;
}

export interface RunListItem {
  id: string;
  status: RunStatus;
  decision_summary: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  flags: number;
  email_sent: boolean;
  company_name: string | null;
  country: string | null;
  source: "form" | "csv";
  is_resubmission: boolean;
}

export interface Stats {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  running: number;
  avg_duration_ms: number | null;
}

export interface Sample {
  name: string;
  title: string;
  description: string;
  expected_status: RunStatus;
  parent_sample: string | null;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}

export const api = {
  listRuns: (params: { status?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set("status", params.status);
    if (params.q) qs.set("q", params.q);
    return request<{ runs: RunListItem[] }>(`/api/runs?${qs}`);
  },
  getRun: (id: string) => request<RunDetail>(`/api/runs/${id}`),
  stats: () => request<Stats>("/api/stats"),
  samples: () => request<{ samples: Sample[] }>("/api/samples"),
  runSample: (name: string) => request<{ runId: string }>(`/api/samples/${name}/run`, { method: "POST" }),
  submit: (form: FormData) => request<{ runId: string }>("/api/submissions", { method: "POST", body: form }),
  bulk: (form: FormData) => request<{ runs: Array<{ runId: string; company_name: string | null }> }>("/api/submissions/bulk", { method: "POST", body: form }),
  markEmailSent: (id: string, sent = true) =>
    request<{ email_sent: boolean; email_sent_at: string | null }>(`/api/runs/${id}/email-sent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sent }),
    }),
};

export const STAGES: Array<{ key: string; label: string }> = [
  { key: "intake", label: "Intake" },
  { key: "classify", label: "Document classification" },
  { key: "completeness", label: "Document completeness" },
  { key: "tax_id", label: "Tax ID validation" },
  { key: "consistency", label: "Cross-field consistency" },
  { key: "risk", label: "Risk checks" },
  { key: "decision", label: "Decision" },
  { key: "email", label: "Vendor email" },
];

export const stageLabel = (key: string) => STAGES.find((s) => s.key === key)?.label ?? key;

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

export function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}
