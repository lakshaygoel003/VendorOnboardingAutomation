// Live run + run detail (same view). Replays stored events and streams live ones over SSE.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Check, ChevronDown, Copy, FileText, GitBranch, Mail, MailCheck, RotateCcw } from "lucide-react";
import { api, formatDuration, STAGES, type RunDetail, type RunEvent, type RunStatus, type StageStatus } from "../api";
import { Button, Card, CardHeader, ErrorBanner, SeverityPill, Spinner, StageIcon, StatusBadge } from "../components/ui";
import StageDetails from "../components/StageDetails";

interface StageState {
  status: StageStatus | "waiting";
  message: string;
  details: any;
  startedAt?: string;
  finishedAt?: string;
}

export default function RunView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [finalStatus, setFinalStatus] = useState<RunStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const decisionRef = useRef<HTMLDivElement>(null);

  // Load detail + open the SSE stream.
  useEffect(() => {
    if (!id) return;
    setDetail(null);
    setEvents([]);
    setFinalStatus(null);
    setError(null);
    let cancelled = false;
    api
      .getRun(id)
      .then((d) => !cancelled && setDetail(d))
      .catch((e) => !cancelled && setError(e.message));

    const source = new EventSource(`/api/runs/${id}/stream`);
    source.addEventListener("stage", (e) => {
      const ev = JSON.parse((e as MessageEvent).data) as RunEvent;
      setEvents((prev) => (prev.some((p) => p.seq === ev.seq) ? prev : [...prev, ev].sort((a, b) => a.seq - b.seq)));
    });
    source.addEventListener("done", (e) => {
      const { status } = JSON.parse((e as MessageEvent).data);
      source.close();
      setFinalStatus(status);
      // Refresh to pick up the decision, email and classified documents.
      api.getRun(id).then((d) => !cancelled && setDetail(d));
    });
    source.addEventListener("error", () => {
      // EventSource reconnects by itself; the server replays everything, and we de-duplicate by seq.
    });
    return () => {
      cancelled = true;
      source.close();
    };
  }, [id]);

  // Scroll the decision into view when a live run finishes.
  const wasLive = useRef(false);
  useEffect(() => {
    if (detail?.run.status === "running") wasLive.current = true;
    if (wasLive.current && finalStatus && detail && detail.run.status !== "running") {
      setTimeout(() => decisionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
      wasLive.current = false;
    }
  }, [finalStatus, detail]);

  const stages = useMemo(() => {
    const map: Record<string, StageState> = Object.fromEntries(STAGES.map((s) => [s.key, { status: "waiting", message: "", details: null }]));
    for (const ev of events) {
      const s = map[ev.stage] ?? (map[ev.stage] = { status: "waiting", message: "", details: null });
      if (ev.status === "running") {
        s.startedAt = ev.created_at;
        s.status = "running";
        s.message = ev.message;
      } else {
        s.status = ev.status;
        s.message = ev.message;
        s.details = ev.details;
        s.finishedAt = ev.created_at;
      }
    }
    return map;
  }, [events]);

  if (error) return <ErrorBanner message={error} />;
  if (!detail) return <Spinner label="Loading run…" />;

  const { run, submission } = detail;
  const status: RunStatus = run.status !== "running" ? run.status : (finalStatus ?? "running");
  const finished = status !== "running" && run.status !== "running";
  const duration = run.finished_at ? new Date(run.finished_at).getTime() - new Date(run.started_at).getTime() : null;
  const classified = stages.classify?.details?.documents as any[] | undefined;
  const emailMeta = stages.email?.details;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link to="/dashboard" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
            <ArrowLeft className="h-4 w-4" /> Dashboard
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-slate-900">{submission.company_name || "Unnamed vendor"}</h1>
            <StatusBadge status={status} size="lg" />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {[submission.country, submission.tax_id, submission.source === "csv" ? "Bulk CSV" : null, `Started ${new Date(run.started_at).toLocaleString()}`, duration ? `took ${formatDuration(duration)}` : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {finished && status === "pending" && (
          <Button onClick={() => navigate(`/new?resubmit=${run.id}`)} className="shrink-0">
            <RotateCcw className="h-4 w-4" /> Resubmit with fixes
          </Button>
        )}
      </div>

      {detail.chain.length > 1 && <Chain detail={detail} />}

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="min-w-0 space-y-6 lg:col-span-3">
          {/* Timeline */}
          <Card>
            <CardHeader title="Pipeline" subtitle={finished ? "Completed · click a stage to see its evidence" : "Each stage updates live as it runs"} />
            <ol className="p-2 sm:p-3">
              {STAGES.map((s, i) => (
                <StageRow key={s.key} label={s.label} state={stages[s.key]} isLast={i === STAGES.length - 1} stageKey={s.key} />
              ))}
            </ol>
          </Card>

          {/* Decision + email */}
          <div ref={decisionRef} className="scroll-mt-6 space-y-6">
            {finished ? (
              <>
                <DecisionCard detail={detail} />
                {detail.parentRun && <DiffCard detail={detail} />}
                <EmailCard detail={detail} source={emailMeta?.source} model={emailMeta?.model} onChange={(r) => setDetail({ ...detail, run: { ...detail.run, ...r } })} />
              </>
            ) : (
              <Card className="p-5 text-sm text-slate-500">The decision and vendor email appear here when the pipeline finishes.</Card>
            )}
          </div>
        </div>

        <div className="min-w-0 lg:col-span-2">
          <DocumentPreview detail={detail} classified={classified} />
        </div>
      </div>
    </div>
  );
}

// ---- Timeline row ---------------------------------------------------------------------------

function StageRow({ label, state, isLast, stageKey }: { label: string; state: StageState; isLast: boolean; stageKey: string }) {
  const [open, setOpen] = useState(false);
  const hasDetails = state.details && state.status !== "running" && state.status !== "waiting";
  const took = state.startedAt && state.finishedAt ? new Date(state.finishedAt).getTime() - new Date(state.startedAt).getTime() : null;

  // Auto-open failed stages once they finish.
  useEffect(() => {
    if (state.status === "fail") setOpen(true);
  }, [state.status]);

  const tone =
    state.status === "fail" ? "bg-red-50/50" : state.status === "warn" ? "bg-amber-50/40" : state.status === "running" ? "bg-sky-50/60" : "";

  return (
    <li className="relative">
      {!isLast && <span className="absolute left-[1.45rem] top-10 h-[calc(100%-1.75rem)] w-px bg-slate-200" aria-hidden />}
      <div className={`rounded-lg px-3 py-3 transition-colors ${tone}`}>
        <button
          type="button"
          disabled={!hasDetails}
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-start gap-3 text-left disabled:cursor-default"
        >
          <span className="relative z-10 mt-0.5 rounded-full bg-white">
            <StageIcon status={state.status} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className={`text-sm font-medium ${state.status === "waiting" ? "text-slate-400" : "text-slate-900"}`}>{label}</span>
              <span className="flex shrink-0 items-center gap-2 text-xs text-slate-400">
                {took != null && formatDuration(took)}
                {hasDetails && <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />}
              </span>
            </div>
            {state.message && <p className={`mt-0.5 text-sm ${state.status === "running" ? "text-sky-700" : "text-slate-600"}`}>{state.message}</p>}
          </div>
        </button>
        {open && hasDetails && (
          <div className="ml-8 mt-3">
            <StageDetails stage={stageKey} details={state.details} />
          </div>
        )}
      </div>
    </li>
  );
}

// ---- Decision -------------------------------------------------------------------------------

const DECISION_STYLES: Record<string, { ring: string; title: string; text: string }> = {
  approved: { ring: "ring-emerald-200 bg-emerald-50/50", title: "Approved", text: "text-emerald-800" },
  pending: { ring: "ring-amber-200 bg-amber-50/50", title: "Pending: action needed from the vendor", text: "text-amber-900" },
  rejected: { ring: "ring-red-200 bg-red-50/50", title: "Rejected", text: "text-red-800" },
};

function DecisionCard({ detail }: { detail: RunDetail }) {
  const { run } = detail;
  const style = DECISION_STYLES[run.status] ?? DECISION_STYLES.pending;
  const order = { reject: 0, fail: 1, warn: 2 } as Record<string, number>;
  const reasons = [...run.reasons].sort((a, b) => order[a.severity] - order[b.severity]);
  return (
    <div className={`rounded-xl p-5 shadow-sm ring-1 ${style.ring}`}>
      <div className="flex items-center gap-3">
        <StatusBadge status={run.status} size="lg" />
        <h2 className={`text-lg font-semibold ${style.text}`}>{style.title}</h2>
      </div>
      {run.decision_summary && <p className="mt-2 text-sm text-slate-700">{run.decision_summary}</p>}
      {reasons.length > 0 ? (
        <ul className="mt-4 space-y-2">
          {reasons.map((r) => (
            <li key={r.code} className="flex items-start gap-3 rounded-lg bg-white/80 px-3 py-2.5 ring-1 ring-slate-200/70">
              <SeverityPill severity={r.severity} />
              <div className="min-w-0 text-sm">
                <p className="text-slate-800">{r.message}</p>
                <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                  {r.code} · {STAGES.find((s) => s.key === r.stage)?.label ?? r.stage}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-slate-600">No issues found.</p>
      )}
    </div>
  );
}

// ---- Resubmission diff + chain ----------------------------------------------------------------

function DiffCard({ detail }: { detail: RunDetail }) {
  const parent = detail.parentRun!;
  const now = new Set(detail.run.reasons.map((r) => r.code));
  const before = new Set(parent.reasons.map((r) => r.code));
  const resolved = parent.reasons.filter((r) => !now.has(r.code));
  const added = detail.run.reasons.filter((r) => !before.has(r.code));
  const still = detail.run.reasons.filter((r) => before.has(r.code));
  const Section = ({ title, items, tone }: { title: string; items: typeof resolved; tone: string }) =>
    items.length ? (
      <div>
        <p className={`mb-1.5 text-xs font-semibold uppercase tracking-wide ${tone}`}>
          {title} ({items.length})
        </p>
        <ul className="space-y-1.5">
          {items.map((r) => (
            <li key={r.code} className="flex items-start gap-2 text-sm text-slate-700">
              <SeverityPill severity={r.severity} /> <span className={title === "Resolved" ? "text-slate-500 line-through decoration-slate-300" : ""}>{r.message}</span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <Card>
      <CardHeader
        title="Changes since previous submission"
        subtitle={
          <span className="inline-flex items-center gap-2">
            Previous run <StatusBadge status={parent.status} /> <span>→</span> this run <StatusBadge status={detail.run.status} />
          </span>
        }
        action={
          <Link to={`/runs/${parent.id}`} className="shrink-0 text-sm font-medium text-indigo-600 hover:underline">
            Open previous
          </Link>
        }
      />
      <div className="space-y-4 p-5">
        <Section title="Resolved" items={resolved} tone="text-emerald-700" />
        <Section title="New" items={added} tone="text-red-700" />
        <Section title="Still open" items={still} tone="text-amber-700" />
        {!resolved.length && !added.length && !still.length && <p className="text-sm text-slate-500">No reasons on either run.</p>}
      </div>
    </Card>
  );
}

function Chain({ detail }: { detail: RunDetail }) {
  return (
    <Card className="px-5 py-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
          <GitBranch className="h-4 w-4 text-slate-400" /> Resubmission chain
        </span>
        {detail.chain.map((r, i) => (
          <span key={r.id} className="inline-flex items-center gap-2">
            {i > 0 && <span className="text-slate-300">→</span>}
            <Link
              to={`/runs/${r.id}`}
              className={`inline-flex items-center gap-2 rounded-lg px-2.5 py-1 ring-1 ring-inset ${r.current ? "bg-indigo-50 ring-indigo-300" : "ring-slate-200 hover:bg-slate-50"}`}
            >
              <span className="text-xs text-slate-500">#{i + 1}</span>
              <StatusBadge status={r.status} />
              <span className="text-xs text-slate-400">{new Date(r.started_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </Link>
          </span>
        ))}
      </div>
    </Card>
  );
}

// ---- Email ----------------------------------------------------------------------------------

function EmailCard({ detail, source, model, onChange }: { detail: RunDetail; source?: string; model?: string; onChange: (r: { email_sent: boolean; email_sent_at: string | null }) => void }) {
  const { run, submission } = detail;
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  if (!run.email_body) return null;

  async function copy() {
    await navigator.clipboard.writeText(`Subject: ${run.email_subject}\n\n${run.email_body}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  async function toggleSent() {
    setSaving(true);
    try {
      onChange(await api.markEmailSent(run.id, !run.email_sent));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-slate-400" /> Drafted email to vendor
          </span>
        }
        subtitle={source === "gemini" ? `Drafted by ${model ?? "Gemini"} · not sent automatically` : source === "template" ? "Built from the template (Gemini unavailable) · not sent automatically" : "Not sent automatically"}
        action={
          run.email_sent && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
              <MailCheck className="h-3.5 w-3.5" /> Sent {run.email_sent_at ? new Date(run.email_sent_at).toLocaleString() : ""}
            </span>
          )
        }
      />
      <div className="space-y-3 p-5">
        <div className="text-sm">
          <span className="text-slate-500">To: </span>
          <span className="text-slate-800">{submission.contact_email ?? "(no email)"}</span>
        </div>
        <div className="text-sm">
          <span className="text-slate-500">Subject: </span>
          <span className="font-medium text-slate-900">{run.email_subject}</span>
        </div>
        <pre className="whitespace-pre-wrap rounded-lg bg-slate-50 p-4 font-sans text-sm leading-relaxed text-slate-800 ring-1 ring-inset ring-slate-200">{run.email_body}</pre>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={copy}>
            {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />} {copied ? "Copied" : "Copy"}
          </Button>
          <Button variant={run.email_sent ? "secondary" : "primary"} onClick={toggleSent} disabled={saving}>
            <MailCheck className="h-4 w-4" /> {run.email_sent ? "Mark as not sent" : "Mark as sent"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

// ---- Document preview -------------------------------------------------------------------------

const ROLE_LABEL: Record<string, string> = { tax_certificate: "Tax certificate slot", bank_proof: "Bank proof slot", other: "Other" };
const TYPE_LABEL: Record<string, string> = {
  tax_certificate: "Tax certificate",
  bank_letter: "Bank letter",
  cancelled_cheque: "Cancelled cheque",
  incorporation_certificate: "Incorporation certificate",
  invoice: "Invoice",
  id_document: "ID document",
  other: "Other",
  unreadable: "Unreadable",
};

function DocumentPreview({ detail, classified }: { detail: RunDetail; classified?: any[] }) {
  const docs = detail.documents;
  const [active, setActive] = useState(0);
  if (docs.length === 0) {
    return (
      <Card className="lg:sticky lg:top-8">
        <CardHeader title="Documents" />
        <div className="flex flex-col items-center px-6 py-12 text-center text-sm text-slate-500">
          <FileText className="mb-2 h-8 w-8 text-slate-300" />
          No documents on this submission{detail.submission.source === "csv" ? " (bulk CSV row: data-only checks)." : "."}
        </div>
      </Card>
    );
  }
  const doc = docs[Math.min(active, docs.length - 1)];
  // Prefer live classification from the event stream, fall back to the stored row.
  const c = classified?.find((x) => x.id === doc.id) ?? (doc.classified_type ? { doc_type: doc.classified_type, legible: doc.legible, confidence: doc.confidence, extracted: doc.extracted } : null);
  const isImage = doc.mime_type?.startsWith("image/");

  return (
    <Card className="overflow-hidden lg:sticky lg:top-8">
      <div className="flex gap-1 overflow-x-auto border-b border-slate-100 p-2">
        {docs.map((d, i) => (
          <button
            key={d.id}
            onClick={() => setActive(i)}
            className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-medium ${i === active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {ROLE_LABEL[d.doc_role] ?? d.doc_role}
          </button>
        ))}
      </div>
      <div className="h-[28rem] bg-slate-100">
        {!doc.url ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">Preview unavailable</div>
        ) : isImage ? (
          <img src={doc.url} alt={doc.original_filename ?? "document"} className="h-full w-full object-contain" />
        ) : (
          <iframe src={doc.url} title={doc.original_filename ?? "document"} className="h-full w-full bg-white" />
        )}
      </div>
      <div className="space-y-2 border-t border-slate-100 p-4 text-sm">
        <p className="truncate font-medium text-slate-800">{doc.original_filename}</p>
        {c ? (
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
                c.doc_type === "unreadable" || !c.legible ? "bg-red-50 text-red-700 ring-red-600/20" : "bg-indigo-50 text-indigo-700 ring-indigo-600/20"
              }`}
            >
              Classified as: {TYPE_LABEL[c.doc_type] ?? c.doc_type}
            </span>
            <span className="text-xs text-slate-500">
              {c.legible ? "legible" : "not legible"} · confidence {Math.round(Number(c.confidence ?? 0) * 100)}%
            </span>
          </div>
        ) : (
          <p className="text-xs text-slate-400">Not classified yet</p>
        )}
        {c?.extracted?.notes && <p className="text-xs text-slate-500">{c.extracted.notes}</p>}
      </div>
    </Card>
  );
}
