import { useEffect, useState } from "react";
import { BrowserRouter, NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { Activity, FilePlus2, LayoutDashboard, ShieldCheck } from "lucide-react";
import NewSubmission from "./pages/NewSubmission";
import RunView from "./pages/RunView";
import Dashboard from "./pages/Dashboard";
import { api } from "./api";
import { Spinner, EmptyState } from "./components/ui";

const NAV = [
  { to: "/new", label: "New submission", icon: FilePlus2 },
  { to: "/runs/latest", label: "Live run", icon: Activity },
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
];

function Nav() {
  return (
    <>
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="rounded-lg bg-indigo-600 p-1.5 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold leading-tight text-slate-900">Vendor Onboarding</p>
            <p className="text-xs text-slate-500">Automated verification</p>
          </div>
        </div>
        <nav className="flex flex-col gap-1 px-3">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`
              }
            >
              <Icon className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>
        <p className="mt-auto px-5 py-4 text-xs text-slate-400">Emails are drafted, never sent automatically.</p>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur md:hidden">
        <div className="flex items-center gap-2 px-4 py-3">
          <div className="rounded-md bg-indigo-600 p-1 text-white">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <p className="text-sm font-semibold text-slate-900">Vendor Onboarding</p>
        </div>
        <nav className="grid grid-cols-3 gap-1 px-2 pb-2">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-1 py-1.5 text-xs font-medium sm:text-sm ${isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600"}`
              }
            >
              <Icon className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>
      </header>
    </>
  );
}

/** "Live run" in the nav goes to the most recent run. */
function LatestRun() {
  const navigate = useNavigate();
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    api
      .listRuns({})
      .then(({ runs }) => (runs[0] ? navigate(`/runs/${runs[0].id}`, { replace: true }) : setEmpty(true)))
      .catch(() => setEmpty(true));
  }, [navigate]);
  if (!empty) return <Spinner label="Finding the latest run…" />;
  return (
    <EmptyState icon={<Activity className="h-6 w-6" />} title="No runs yet">
      Start a submission or click a demo sample on the <NavLink to="/new" className="text-indigo-600 hover:underline">New submission</NavLink> page.
    </EmptyState>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-50">
        <Nav />
        <main className="md:pl-60">
          <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            <Routes>
              <Route path="/" element={<Navigate to="/new" replace />} />
              <Route path="/new" element={<NewSubmission />} />
              <Route path="/runs/latest" element={<LatestRun />} />
              <Route path="/runs/:id" element={<RunView />} />
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="*" element={<Navigate to="/new" replace />} />
            </Routes>
          </div>
        </main>
      </div>
    </BrowserRouter>
  );
}
