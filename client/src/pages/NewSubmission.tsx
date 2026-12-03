import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FileSpreadsheet, FileText, Loader2, Play, RotateCcw, Sparkles, Upload, X } from "lucide-react";
import { api, type RunDetail, type Sample } from "../api";
import { Button, Card, CardHeader, ErrorBanner, SeverityPill, StatusBadge } from "../components/ui";

const FIELDS: Array<{ key: string; label: string; placeholder: string; required?: boolean; type?: string }> = [
  { key: "company_name", label: "Company name", placeholder: "Acme Pvt Ltd", required: true },
  { key: "country", label: "Country", placeholder: "India", required: true },
  { key: "tax_id", label: "Tax ID", placeholder: "GSTIN / EIN / VAT number", required: true },
  { key: "contact_email", label: "Contact email", placeholder: "accounts@company.com", required: true, type: "email" },
  { key: "bank_name", label: "Bank name", placeholder: "Harbourline Bank Ltd" },
  { key: "bank_account_holder", label: "Bank account holder", placeholder: "Acme Pvt Ltd", required: true },
  { key: "bank_account_number", label: "Bank account number", placeholder: "91820012345678", required: true },
];

const COUNTRIES = ["India", "United States", "United Kingdom", "Germany"];
const EMPTY = Object.fromEntries(FIELDS.map((f) => [f.key, ""])) as Record<string, string>;

export default function NewSubmission() {
  const [tab, setTab] = useState<"single" | "bulk">("single");
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">New submission</h1>
        <p className="mt-1 text-sm text-slate-500">Submit a vendor's details and documents, or run one of the prepared demo cases.</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <div className="inline-flex rounded-lg bg-slate-200/70 p-1">
            {(["single", "bulk"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition ${tab === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
              >
                {t === "single" ? "Single vendor" : "Bulk CSV"}
              </button>
            ))}
          </div>
          {tab === "single" ? <SingleForm /> : <BulkUpload />}
        </div>
        <SamplesPanel />
      </div>
    </div>
  );
}

// ---- Single vendor form -------------------------------------------------------------------

function SingleForm() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const resubmitRunId = params.get("resubmit");
  const [values, setValues] = useState<Record<string, string>>(EMPTY);
  const [files, setFiles] = useState<{ tax_certificate: File | null; bank_proof: File | null }>({ tax_certificate: null, bank_proof: null });
  const [parent, setParent] = useState<RunDetail | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Resubmission: prefill from the previous run and link to its submission.
  useEffect(() => {
    if (!resubmitRunId) {
      setParent(null);
      setValues(EMPTY);
      return;
    }
    api
      .getRun(resubmitRunId)
      .then((detail) => {
        setParent(detail);
        const s = detail.submission as unknown as Record<string, string | null>;
        setValues(Object.fromEntries(FIELDS.map((f) => [f.key, s[f.key] ?? ""])));
      })
      .catch((e) => setError(e.message));
  }, [resubmitRunId]);

  const parentDocs = useMemo(() => {
    const byRole: Record<string, string | null> = {};
    parent?.documents.forEach((d) => (byRole[d.doc_role] = d.original_filename));
    return byRole;
  }, [parent]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!parent && !files.tax_certificate && !files.bank_proof) {
      setError("Please upload at least one document (tax certificate and/or bank proof).");
      return;
    }
    const form = new FormData();
    Object.entries(values).forEach(([k, v]) => form.append(k, v));
    if (files.tax_certificate) form.append("tax_certificate", files.tax_certificate);
    if (files.bank_proof) form.append("bank_proof", files.bank_proof);
    if (parent) form.append("parent_submission_id", parent.submission.id);
    setSubmitting(true);
    try {
      const { runId } = await api.submit(form);
      navigate(`/runs/${runId}`);
    } catch (err) {
      setError((err as Error).message);
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title={parent ? `Resubmission for ${parent.submission.company_name ?? "vendor"}` : "Vendor details"}
        subtitle={parent ? "Fix the items below. Documents you don't re-upload are reused from the previous submission." : "Fields marked * are required."}
        action={
          parent && (
            <Button variant="ghost" onClick={() => navigate("/new")}>
              <X className="h-4 w-4" /> Cancel
            </Button>
          )
        }
      />
      <form onSubmit={onSubmit} className="space-y-6 p-5">
        {parent && parent.run.reasons.length > 0 && (
          <div className="rounded-lg bg-amber-50/60 p-4 ring-1 ring-inset ring-amber-600/20">
            <div className="mb-2 flex items-center gap-2 text-sm font-medium text-amber-900">
              <RotateCcw className="h-4 w-4" /> Previous run was <StatusBadge status={parent.run.status} />
            </div>
            <ul className="space-y-1.5">
              {parent.run.reasons.map((r) => (
                <li key={r.code} className="flex items-start gap-2 text-sm text-slate-700">
                  <SeverityPill severity={r.severity} /> <span>{r.message}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="text-sm font-medium text-slate-700">
                {f.label}
                {f.required && <span className="text-red-500"> *</span>}
              </span>
              <input
                type={f.type ?? "text"}
                list={f.key === "country" ? "countries" : undefined}
                value={values[f.key]}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                placeholder={f.placeholder}
                className="mt-1.5 block w-full rounded-lg border-0 px-3 py-2 text-sm text-slate-900 shadow-sm ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-600"
              />
            </label>
          ))}
          <datalist id="countries">
            {COUNTRIES.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <FileDrop
            label="Tax certificate"
            hint="GST / VAT / EIN registration certificate"
            file={files.tax_certificate}
            reused={parentDocs.tax_certificate}
            onChange={(f) => setFiles((s) => ({ ...s, tax_certificate: f }))}
          />
          <FileDrop
            label="Bank proof"
            hint="Bank letter or cancelled cheque"
            file={files.bank_proof}
            reused={parentDocs.bank_proof}
            onChange={(f) => setFiles((s) => ({ ...s, bank_proof: f }))}
          />
        </div>

        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end">
          <Button type="submit" disabled={submitting}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {parent ? "Resubmit and run checks" : "Submit and run checks"}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function FileDrop({
  label,
  hint,
  file,
  reused,
  onChange,
}: {
  label: string;
  hint: string;
  file: File | null;
  reused?: string | null;
  onChange: (f: File | null) => void;
}) {
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  return (
    <div>
      <p className="text-sm font-medium text-slate-700">{label}</p>
      {file && preview ? (
        <div className="mt-1.5 overflow-hidden rounded-lg ring-1 ring-slate-200">
          <div className="flex h-40 items-center justify-center bg-slate-100">
            {file.type.startsWith("image/") ? (
              <img src={preview} alt={file.name} className="h-full w-full object-contain" />
            ) : file.type === "application/pdf" ? (
              <iframe src={`${preview}#toolbar=0&view=FitH`} title={file.name} className="h-full w-full bg-white" />
            ) : (
              <FileText className="h-10 w-10 text-slate-400" />
            )}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-2">
            <span className="truncate text-xs text-slate-600">{file.name}</span>
            <button type="button" onClick={() => onChange(null)} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Remove file">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <label className="mt-1.5 flex h-[12.25rem] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50/50 px-4 text-center transition hover:border-indigo-400 hover:bg-indigo-50/40">
          <Upload className="h-6 w-6 text-slate-400" />
          <span className="mt-2 text-sm font-medium text-indigo-600">Choose a file</span>
          <span className="mt-0.5 text-xs text-slate-500">{hint}</span>
          <span className="mt-0.5 text-xs text-slate-400">PDF, JPG or PNG · max 10 MB</span>
          {reused && <span className="mt-2 rounded-md bg-slate-200/70 px-2 py-0.5 text-xs text-slate-600">Reusing: {reused}</span>}
          <input type="file" accept="application/pdf,image/*" className="sr-only" onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
        </label>
      )}
    </div>
  );
}

// ---- Bulk CSV -----------------------------------------------------------------------------

function BulkUpload() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Array<{ runId: string; company_name: string | null }> | null>(null);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      setResult((await api.bulk(form)).runs);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Bulk upload (CSV)"
        subtitle="Up to 5 vendors per file. Runs the data-only checks (no documents), so each row is flagged for missing documents."
        action={
          <a href="/api/samples/bulk.csv" className="shrink-0 text-sm font-medium text-indigo-600 hover:underline">
            Example CSV
          </a>
        }
      />
      <div className="space-y-4 p-5">
        <p className="rounded-lg bg-slate-50 px-3 py-2 font-mono text-xs text-slate-600 ring-1 ring-inset ring-slate-200">
          company_name, country, tax_id, contact_email, bank_name, bank_account_holder, bank_account_number
        </p>
        <label className="flex cursor-pointer items-center gap-3 rounded-lg border-2 border-dashed border-slate-300 px-4 py-5 hover:border-indigo-400">
          <FileSpreadsheet className="h-6 w-6 text-slate-400" />
          <span className="text-sm text-slate-600">{file ? file.name : "Choose a .csv file"}</span>
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end">
          <Button onClick={upload} disabled={!file || busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload and run
          </Button>
        </div>
        {result && (
          <div className="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
            {result.map((r) => (
              <button key={r.runId} onClick={() => navigate(`/runs/${r.runId}`)} className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm hover:bg-slate-50">
                <span className="font-medium text-slate-800">{r.company_name ?? "Unnamed vendor"}</span>
                <span className="text-indigo-600">View run →</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

// ---- Demo samples -------------------------------------------------------------------------

function SamplesPanel() {
  const navigate = useNavigate();
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .samples()
      .then((r) => setSamples(r.samples))
      .catch((e) => setError(e.message));
  }, []);

  const ORDER = ["happy_path", "wrong_document", "poor_scan", "bank_collision", "resubmission", "resubmission_fixed"];
  const sorted = [...(samples ?? [])].sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name));

  async function run(name: string) {
    setRunning(name);
    setError(null);
    try {
      const { runId } = await api.runSample(name);
      navigate(`/runs/${runId}`);
    } catch (e) {
      setError((e as Error).message);
      setRunning(null);
    }
  }

  return (
    <Card className="h-fit lg:sticky lg:top-8">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-500" /> Quick demo samples
          </span>
        }
        subtitle="One click: loads prepared documents and runs the pipeline."
      />
      <div className="space-y-2 p-3">
        {!samples && !error && <p className="px-2 py-4 text-sm text-slate-500">Loading samples…</p>}
        {error && <ErrorBanner message={error} />}
        {sorted.map((s) => (
          <button
            key={s.name}
            onClick={() => run(s.name)}
            disabled={running !== null}
            className="group block w-full rounded-lg px-3 py-2.5 text-left ring-1 ring-inset ring-slate-200 transition hover:bg-slate-50 hover:ring-indigo-300 disabled:opacity-60"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-900">{s.title}</span>
              {running === s.name ? <Loader2 className="h-4 w-4 animate-spin text-indigo-600" /> : <StatusBadge status={s.expected_status} />}
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-slate-500">{s.description}</p>
            {s.parent_sample && (
              <p className="mt-1.5 inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                <RotateCcw className="h-3 w-3" /> Step 2: run "Resubmission (first attempt)" first
              </p>
            )}
          </button>
        ))}
      </div>
    </Card>
  );
}
