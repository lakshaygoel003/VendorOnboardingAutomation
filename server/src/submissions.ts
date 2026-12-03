// Creating submissions (form, CSV row or sample) and their documents, then starting a run.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { supabase, must, uploadFile } from "./db.js";
import { config } from "./config.js";
import { startRun } from "./pipeline.js";
import type { DocumentRow, SubmissionForm } from "./types.js";

export const FORM_FIELDS: Array<keyof SubmissionForm> = [
  "company_name",
  "country",
  "tax_id",
  "contact_email",
  "bank_name",
  "bank_account_holder",
  "bank_account_number",
];

export interface IncomingFile {
  role: DocumentRow["doc_role"];
  filename: string;
  mimeType: string;
  buffer: Buffer;
}

/** Keeps only known form fields, trimmed; empty strings become null. */
export function cleanForm(input: Record<string, unknown>): SubmissionForm {
  const out: SubmissionForm = {};
  for (const key of FORM_FIELDS) {
    const v = input[key];
    out[key] = typeof v === "string" && v.trim() ? v.trim() : null;
  }
  return out;
}

export async function createSubmissionAndRun(opts: {
  form: SubmissionForm;
  files: IncomingFile[];
  parentSubmissionId?: string | null;
  source?: "form" | "csv";
}): Promise<{ runId: string; submissionId: string }> {
  const parentId = opts.parentSubmissionId || null;
  const submission = must(
    await supabase
      .from("submissions")
      .insert({ ...opts.form, parent_submission_id: parentId, source: opts.source ?? "form" })
      .select("id")
      .single(),
    "create submission",
  ) as { id: string };

  for (const f of opts.files) {
    const safeName = f.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `${submission.id}/${f.role}-${crypto.randomUUID().slice(0, 8)}-${safeName}`;
    await uploadFile(storagePath, f.buffer, f.mimeType);
    must(
      await supabase.from("documents").insert({
        submission_id: submission.id,
        storage_path: storagePath,
        original_filename: f.filename,
        mime_type: f.mimeType,
        doc_role: f.role,
      }),
      "create document",
    );
  }

  // Resubmission: any document slot the vendor did not re-upload reuses the parent's file.
  if (parentId) {
    const uploadedRoles = new Set(opts.files.map((f) => f.role));
    const parentDocs = must(await supabase.from("documents").select("*").eq("submission_id", parentId), "load parent documents") as DocumentRow[];
    for (const d of parentDocs.filter((d) => !uploadedRoles.has(d.doc_role))) {
      must(
        await supabase.from("documents").insert({
          submission_id: submission.id,
          storage_path: d.storage_path,
          original_filename: d.original_filename,
          mime_type: d.mime_type,
          doc_role: d.doc_role,
        }),
        "copy parent document",
      );
    }
  }

  const runId = await startRun(submission.id);
  return { runId, submissionId: submission.id };
}

// ---- Samples ----------------------------------------------------------------------------------

export interface SampleCase {
  name: string;
  title: string;
  description: string;
  expected_status: string;
  parent_sample?: string;
  form: SubmissionForm;
  files: Partial<Record<"tax_certificate" | "bank_proof" | "other", string>>;
}

const MIME: Record<string, string> = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export function listSamples(): SampleCase[] {
  if (!fs.existsSync(config.samplesDir)) return [];
  return fs
    .readdirSync(config.samplesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(config.samplesDir, d.name, "form.json")))
    .map((d) => loadSample(d.name)!)
    .filter(Boolean);
}

export function loadSample(name: string): SampleCase | null {
  if (!/^[a-z0-9_]+$/.test(name)) return null; // no path tricks
  const file = path.join(config.samplesDir, name, "form.json");
  if (!fs.existsSync(file)) return null;
  return { name, ...JSON.parse(fs.readFileSync(file, "utf8")) };
}

/**
 * Runs a sample. For a sample with parent_sample (the corrected resubmission), the parent is the
 * given parentSubmissionId, or else the most recent submission of the parent sample's company + tax ID.
 */
export async function runSample(name: string, parentSubmissionId?: string | null) {
  const sample = loadSample(name);
  if (!sample) throw new Error(`Unknown sample "${name}"`);

  const files: IncomingFile[] = Object.entries(sample.files).map(([role, filename]) => ({
    role: role as IncomingFile["role"],
    filename: filename!,
    mimeType: MIME[path.extname(filename!).toLowerCase()] ?? "application/octet-stream",
    buffer: fs.readFileSync(path.join(config.samplesDir, name, filename!)),
  }));

  let parentId = parentSubmissionId ?? null;
  if (!parentId && sample.parent_sample) {
    const parent = loadSample(sample.parent_sample);
    if (parent) {
      const { data } = await supabase
        .from("submissions")
        .select("id")
        .eq("company_name", parent.form.company_name ?? "")
        .eq("tax_id", parent.form.tax_id ?? "")
        .order("created_at", { ascending: false })
        .limit(1);
      parentId = data?.[0]?.id ?? null;
    }
  }
  return createSubmissionAndRun({ form: sample.form, files, parentSubmissionId: parentId });
}
