import { useEffect, useState } from "react";

// Milestone 1 placeholder: proves the built client is served by Express and can reach the API.
export default function App() {
  const [health, setHealth] = useState<string>("checking…");

  useEffect(() => {
    fetch("/health")
      .then((r) => r.json())
      .then((d) => setHealth(d.ok ? "healthy" : "unhealthy"))
      .catch(() => setHealth("unreachable"));
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl bg-white shadow-sm ring-1 ring-slate-200 p-8 text-center">
        <h1 className="text-2xl font-semibold text-slate-900">Vendor Onboarding</h1>
        <p className="mt-2 text-slate-500">Automated vendor verification pipeline</p>
        <p className="mt-6 inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-700">
          <span className={`h-2 w-2 rounded-full ${health === "healthy" ? "bg-emerald-500" : "bg-amber-500"}`} />
          API: {health}
        </p>
      </div>
    </main>
  );
}
