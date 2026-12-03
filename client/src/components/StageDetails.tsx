// Expandable details for each pipeline stage. Each stage's server-side `details` object is rendered
// in a purpose-built way; unknown shapes fall back to formatted JSON.
import { CheckCircle2, XCircle } from "lucide-react";
import { SeverityPill, StageIcon } from "./ui";

const FIELD_LABELS: Record<string, string> = {
  company_name: "Company",
  tax_id: "Tax ID",
  tax_id_type: "Tax ID type",
  account_holder: "Account holder",
  account_number: "Account no.",
  bank_name: "Bank",
  country: "Country",
  issue_date: "Issue date",
};

export default function StageDetails({ stage, details }: { stage: string; details: any }) {
  const body = (() => {
    switch (stage) {
      case "intake":
        return <Intake d={details} />;
      case "classify":
        return <Classify d={details} />;
      case "completeness":
        return <Completeness d={details} />;
      case "tax_id":
        return <TaxId d={details} />;
      case "consistency":
        return <Consistency d={details} />;
      case "risk":
        return <Risk d={details} />;
      case "email":
        return <KeyValues rows={[["Subject", details.subject], ["Drafted by", details.source === "gemini" ? details.model : "Template fallback"]]} />;
      default:
        return null;
    }
  })();
  const reasons = (details?.reasons ?? []) as Array<{ code: string; severity: string; message: string }>;
  return (
    <div className="space-y-3">
      {body}
      {stage !== "decision" && reasons.length > 0 && (
        <ul className="space-y-1.5">
          {reasons.map((r) => (
            <li key={r.code} className="flex items-start gap-2 text-xs text-slate-700">
              <SeverityPill severity={r.severity} />
              <span>
                {r.message} <span className="font-mono text-slate-400">({r.code})</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {stage === "decision" && <p className="text-xs text-slate-500">See the decision card below for the full list of reasons.</p>}
    </div>
  );
}

function Box({ children }: { children: React.ReactNode }) {
  return <div className="overflow-x-auto rounded-lg bg-white ring-1 ring-slate-200">{children}</div>;
}

function Ok({ ok }: { ok: boolean }) {
  return ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-red-600" />;
}

function KeyValues({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return (
    <Box>
      <dl className="divide-y divide-slate-100 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-3 gap-2 px-3 py-2">
            <dt className="text-slate-500">{k}</dt>
            <dd className="col-span-2 break-words text-slate-800">{v ?? <span className="text-slate-400">—</span>}</dd>
          </div>
        ))}
      </dl>
    </Box>
  );
}

function Intake({ d }: { d: any }) {
  return (
    <Box>
      <table className="w-full text-xs">
        <tbody className="divide-y divide-slate-100">
          {d.fields?.map((f: any) => (
            <tr key={f.key}>
              <td className="w-6 px-3 py-1.5">
                <Ok ok={f.ok} />
              </td>
              <td className="px-2 py-1.5 text-slate-500">{f.label}</td>
              <td className="px-3 py-1.5 text-slate-800">{f.value ?? <span className="text-red-600">missing</span>}</td>
            </tr>
          ))}
          <tr>
            <td className="px-3 py-1.5">
              <Ok ok={(d.documents?.length ?? 0) > 0} />
            </td>
            <td className="px-2 py-1.5 text-slate-500">Documents</td>
            <td className="px-3 py-1.5 text-slate-800">{d.documents?.length ? d.documents.map((x: any) => x.filename).join(", ") : <span className="text-red-600">none</span>}</td>
          </tr>
        </tbody>
      </table>
    </Box>
  );
}

function Classify({ d }: { d: any }) {
  return (
    <div className="space-y-3">
      {d.documents?.map((doc: any) => {
        const conf = Math.round(Number(doc.confidence ?? 0) * 100);
        const extracted = Object.entries(doc.extracted ?? {}).filter(([k, v]) => v != null && FIELD_LABELS[k]);
        return (
          <Box key={doc.id}>
            <div className="space-y-2 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-800">{doc.filename}</span>
                <span className="text-slate-500">
                  uploaded as <b>{doc.role.replace("_", " ")}</b> → classified <b>{String(doc.doc_type).replace("_", " ")}</b>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-20 text-slate-500">Confidence</span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div className={`h-full rounded-full ${conf >= 50 ? "bg-emerald-500" : "bg-red-500"}`} style={{ width: `${conf}%` }} />
                </div>
                <span className="w-10 text-right text-slate-700">{conf}%</span>
                <span className={doc.legible ? "text-emerald-700" : "text-red-700"}>{doc.legible ? "legible" : "not legible"}</span>
              </div>
              {extracted.length > 0 && (
                <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
                  {extracted.map(([k, v]) => (
                    <div key={k} className="flex gap-2">
                      <dt className="w-24 shrink-0 text-slate-500">{FIELD_LABELS[k]}</dt>
                      <dd className="break-all font-medium text-slate-800">{String(v)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {doc.extracted?.notes && <p className="text-slate-500">{doc.extracted.notes}</p>}
            </div>
          </Box>
        );
      })}
    </div>
  );
}

function Completeness({ d }: { d: any }) {
  return (
    <Box>
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">Required</th>
            <th className="px-3 py-2 font-medium">Received</th>
            <th className="px-3 py-2 font-medium">File</th>
            <th className="w-6 px-3 py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {d.requirements?.map((r: any) => (
            <tr key={r.role}>
              <td className="px-3 py-2 text-slate-800">{r.requirement}</td>
              <td className={`px-3 py-2 ${r.result === "pass" ? "text-slate-800" : "font-medium text-red-700"}`}>{r.received ?? "nothing"}</td>
              <td className="px-3 py-2 text-slate-500">{r.file ?? "—"}</td>
              <td className="px-3 py-2">
                <Ok ok={r.result === "pass"} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Box>
  );
}

function TaxId({ d }: { d: any }) {
  const docResult: Record<string, string> = {
    match: "matches the form",
    mismatch: "does NOT match the form",
    not_found: "not found on the certificate",
    no_document: "no readable tax certificate to compare",
  };
  return (
    <div className="space-y-2">
      <KeyValues
        rows={[
          ["Country rules", d.country],
          ["Form tax ID", <code>{d.input}</code>],
          ["Normalised", <code>{d.normalised}</code>],
          ["Matched type", d.matchedType ?? <span className="text-red-600">none</span>],
          [
            "On certificate",
            d.document?.tax_id ? (
              <span>
                <code>{d.document.tax_id}</code> <span className={d.document.result === "match" ? "text-emerald-700" : "text-red-700"}>({docResult[d.document.result]})</span>
              </span>
            ) : (
              docResult[d.document?.result ?? "no_document"]
            ),
          ],
        ]}
      />
      {d.patterns?.length > 0 && (
        <Box>
          <table className="w-full text-xs">
            <tbody className="divide-y divide-slate-100">
              {d.patterns.map((p: any) => (
                <tr key={p.type}>
                  <td className="w-6 px-3 py-1.5">
                    <Ok ok={p.matched} />
                  </td>
                  <td className="px-2 py-1.5 font-medium text-slate-700">{p.type}</td>
                  <td className="px-3 py-1.5">
                    <code className="break-all rounded bg-slate-100 px-1 py-0.5 text-[11px] text-slate-700">/{p.regex}/</code>
                  </td>
                  <td className="px-3 py-1.5 text-slate-400">e.g. {p.example}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Box>
      )}
    </div>
  );
}

// Client-side normalisation, only for highlighting cells (the real checks run on the server).
const norm = (v: string | null) =>
  (v ?? "")
    .toLowerCase()
    .replace(/\bpvt\b/g, "private")
    .replace(/\bltd\b/g, "limited")
    .replace(/[^a-z0-9]/g, "");

function Consistency({ d }: { d: any }) {
  const cell = (form: string | null, doc: string | null) => {
    if (doc == null) return <span className="text-slate-300">—</span>;
    const same = norm(form) === norm(doc) || norm(doc).includes(norm(form)) || norm(form).includes(norm(doc));
    return <span className={same ? "text-slate-800" : "rounded bg-red-50 px-1 font-medium text-red-700"}>{doc}</span>;
  };
  return (
    <div className="space-y-3">
      <Box>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">Field</th>
              <th className="px-3 py-2 font-medium">Form</th>
              <th className="px-3 py-2 font-medium">Tax certificate</th>
              <th className="px-3 py-2 font-medium">Bank document</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {d.fields?.map((f: any) => (
              <tr key={f.field}>
                <td className="px-3 py-2 text-slate-500">{f.field}</td>
                <td className="px-3 py-2 text-slate-800">{f.form ?? "—"}</td>
                <td className="px-3 py-2">{cell(f.form, f.taxCertificate)}</td>
                <td className="px-3 py-2">{cell(f.form, f.bankDocument)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Box>
      {d.comparisons?.map((c: any) => (
        <Box key={c.label}>
          <div className="space-y-2 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-700">{c.label}</span>
              <span className="inline-flex items-center gap-1">
                <StageIcon status={c.level} className="h-4 w-4" />
                <b className="text-slate-800">{c.score.toFixed(2)}</b>
              </span>
            </div>
            <div className="grid gap-1 sm:grid-cols-2">
              <p>
                <span className="text-slate-500">{c.aLabel}: </span>
                <code className="rounded bg-slate-100 px-1">{c.normalisedA}</code>
              </p>
              <p>
                <span className="text-slate-500">{c.bLabel}: </span>
                <code className="rounded bg-slate-100 px-1">{c.normalisedB}</code>
              </p>
            </div>
            <ScoreBar score={c.score} pass={d.thresholds?.pass ?? 0.92} warn={d.thresholds?.warn ?? 0.75} />
          </div>
        </Box>
      ))}
      {d.account && d.account.result !== "no_document" && (
        <KeyValues
          rows={[
            ["Account (form)", <code>{d.account.form}</code>],
            ["Account (document)", <code>{d.account.document ?? "not found"}</code>],
            ["Result", <span className={d.account.result === "match" ? "text-emerald-700" : "text-red-700"}>{d.account.result}</span>],
          ]}
        />
      )}
    </div>
  );
}

/** Similarity score on a 0..1 bar with the warn/pass thresholds marked. */
function ScoreBar({ score, pass, warn }: { score: number; pass: number; warn: number }) {
  return (
    <div>
      <div className="relative h-2 rounded-full bg-gradient-to-r from-red-100 via-amber-100 to-emerald-100">
        <div className="absolute inset-y-0 w-px bg-amber-400" style={{ left: `${warn * 100}%` }} />
        <div className="absolute inset-y-0 w-px bg-emerald-500" style={{ left: `${pass * 100}%` }} />
        <div className="absolute -top-0.5 h-3 w-3 -translate-x-1/2 rounded-full bg-slate-800 ring-2 ring-white" style={{ left: `${score * 100}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-slate-400">
        <span>0 · fail</span>
        <span>
          warn ≥ {warn} · pass ≥ {pass}
        </span>
        <span>1</span>
      </div>
    </div>
  );
}

function Risk({ d }: { d: any }) {
  return (
    <Box>
      <ul className="divide-y divide-slate-100 text-xs">
        {d.checks?.map((c: any) => (
          <li key={c.name} className="flex items-start gap-2 px-3 py-2">
            <StageIcon status={c.result} className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium text-slate-800">{c.name}</p>
              <p className="text-slate-600">{c.message}</p>
            </div>
          </li>
        ))}
      </ul>
    </Box>
  );
}
