import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CheckCircle2, Clock, FilePlus2, Inbox, Layers, RefreshCw, Search, Timer, XCircle } from "lucide-react";
import { api, formatDuration, timeAgo, type RunListItem, type Stats } from "../api";
import { Button, Card, EmptyState, ErrorBanner, Spinner, StatusBadge } from "../components/ui";

const FILTERS = ["", "approved", "pending", "rejected", "running"] as const;

export default function Dashboard() {
  const navigate = useNavigate();
  const [stats, setStats] = useState<Stats | null>(null);
  const [runs, setRuns] = useState<RunListItem[] | null>(null);
  const [status, setStatus] = useState<string>("");
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  async function load() {
    setRefreshing(true);
    try {
      const [s, r] = await Promise.all([api.stats(), api.listRuns({ status, q })]);
      setStats(s);
      setRuns(r.runs);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  // Reload on filter/search change (search is debounced).
  useEffect(() => {
    const t = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, q]);

  // While anything is running, refresh every 3 seconds.
  useEffect(() => {
    if (!runs?.some((r) => r.status === "running")) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runs]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Dashboard</h1>
          <p className="mt-1 text-sm text-slate-500">Every onboarding run, its outcome and the reasons behind it.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={load} disabled={refreshing}>
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} /> Refresh
          </Button>
          <Button onClick={() => navigate("/new")}>
            <FilePlus2 className="h-4 w-4" /> New submission
          </Button>
        </div>
      </div>

      {error && <ErrorBanner message={error} />}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Total runs" value={stats?.total} icon={<Layers className="h-4 w-4" />} tone="text-slate-500 bg-slate-100" />
        <StatCard label="Approved" value={stats?.approved} icon={<CheckCircle2 className="h-4 w-4" />} tone="text-emerald-600 bg-emerald-50" />
        <StatCard label="Pending" value={stats?.pending} icon={<Clock className="h-4 w-4" />} tone="text-amber-600 bg-amber-50" />
        <StatCard label="Rejected" value={stats?.rejected} icon={<XCircle className="h-4 w-4" />} tone="text-red-600 bg-red-50" />
        <StatCard label="Avg. time" value={stats ? formatDuration(stats.avg_duration_ms) : undefined} icon={<Timer className="h-4 w-4" />} tone="text-indigo-600 bg-indigo-50" className="col-span-2 lg:col-span-1" />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button
                key={f || "all"}
                onClick={() => setStatus(f)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize transition ${status === f ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
              >
                {f || "All"}
              </button>
            ))}
          </div>
          <label className="relative block sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search vendor, tax ID, country"
              className="block w-full rounded-lg border-0 py-2 pl-9 pr-3 text-sm shadow-sm ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-600"
            />
          </label>
        </div>

        {!runs ? (
          <Spinner />
        ) : runs.length === 0 ? (
          <EmptyState icon={<Inbox className="h-6 w-6" />} title={status || q ? "No runs match these filters" : "No runs yet"}>
            {status || q ? (
              "Try a different status or search."
            ) : (
              <>
                Run a demo sample from the{" "}
                <Link to="/new" className="text-indigo-600 hover:underline">
                  New submission
                </Link>{" "}
                page.
              </>
            )}
          </EmptyState>
        ) : (
          <>
            {/* Table on larger screens */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Vendor</th>
                    <th className="px-4 py-3">Country</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Flags</th>
                    <th className="px-4 py-3">Submitted</th>
                    <th className="px-4 py-3 text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {runs.map((r) => (
                    <tr key={r.id} onClick={() => navigate(`/runs/${r.id}`)} className="cursor-pointer transition hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{r.company_name ?? "Unnamed vendor"}</div>
                        <div className="mt-0.5 flex gap-1.5">
                          {r.is_resubmission && <Tag>Resubmission</Tag>}
                          {r.source === "csv" && <Tag>CSV</Tag>}
                          {r.email_sent && <Tag>Email sent</Tag>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{r.country ?? "—"}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="px-4 py-3">
                        <FlagCount n={r.flags} />
                      </td>
                      <td className="px-4 py-3 text-slate-500" title={new Date(r.started_at).toLocaleString()}>
                        {timeAgo(r.started_at)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-500">{formatDuration(r.duration_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Cards on phones */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {runs.map((r) => (
                <li key={r.id}>
                  <Link to={`/runs/${r.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-900">{r.company_name ?? "Unnamed vendor"}</p>
                      <p className="text-xs text-slate-500">
                        {r.country ?? "—"} · {timeAgo(r.started_at)} · {r.flags} flag{r.flags === 1 ? "" : "s"}
                      </p>
                    </div>
                    <StatusBadge status={r.status} />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}

function StatCard({ label, value, icon, tone, className = "" }: { label: string; value: number | string | undefined; icon: React.ReactNode; tone: string; className?: string }) {
  return (
    <Card className={`p-4 ${className}`}>
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">{label}</p>
        <span className={`rounded-md p-1.5 ${tone}`}>{icon}</span>
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{value ?? "—"}</p>
    </Card>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">{children}</span>;
}

function FlagCount({ n }: { n: number }) {
  if (n === 0) return <span className="text-slate-400">0</span>;
  return <span className="inline-flex min-w-6 justify-center rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{n}</span>;
}
