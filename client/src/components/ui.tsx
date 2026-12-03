import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Circle, Loader2, MinusCircle, XCircle } from "lucide-react";
import type { RunStatus, StageStatus } from "../api";

const STATUS_STYLES: Record<RunStatus, string> = {
  approved: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  pending: "bg-amber-50 text-amber-800 ring-amber-600/25",
  rejected: "bg-red-50 text-red-700 ring-red-600/20",
  running: "bg-sky-50 text-sky-700 ring-sky-600/20",
};

const STATUS_DOT: Record<RunStatus, string> = {
  approved: "bg-emerald-500",
  pending: "bg-amber-500",
  rejected: "bg-red-500",
  running: "bg-sky-500 animate-pulse",
};

export function StatusBadge({ status, size = "sm" }: { status: RunStatus; size?: "sm" | "lg" }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full font-medium capitalize ring-1 ring-inset ${STATUS_STYLES[status]} ${
        size === "lg" ? "px-3 py-1 text-sm" : "px-2 py-0.5 text-xs"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[status]}`} />
      {status}
    </span>
  );
}

export function StageIcon({ status, className = "h-5 w-5" }: { status: StageStatus | "waiting"; className?: string }) {
  switch (status) {
    case "running":
      return <Loader2 className={`${className} animate-spin text-sky-600`} />;
    case "pass":
      return <CheckCircle2 className={`${className} text-emerald-600`} />;
    case "warn":
      return <AlertTriangle className={`${className} text-amber-500`} />;
    case "fail":
      return <XCircle className={`${className} text-red-600`} />;
    case "skipped":
      return <MinusCircle className={`${className} text-slate-400`} />;
    default:
      return <Circle className={`${className} text-slate-300`} />;
  }
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl bg-white shadow-sm ring-1 ring-slate-200 ${className}`}>{children}</div>;
}

export function CardHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" }) {
  const styles = {
    primary: "bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm disabled:bg-indigo-300",
    secondary: "bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 shadow-sm disabled:text-slate-400",
    ghost: "text-slate-600 hover:bg-slate-100 disabled:text-slate-300",
  }[variant];
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${styles} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin" /> {label ?? "Loading…"}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 rounded-full bg-slate-100 p-3 text-slate-400">{icon}</div>
      <p className="text-sm font-medium text-slate-900">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export const SEVERITY_STYLES: Record<string, string> = {
  reject: "bg-red-50 text-red-700 ring-red-600/20",
  fail: "bg-amber-50 text-amber-800 ring-amber-600/25",
  warn: "bg-slate-100 text-slate-700 ring-slate-500/20",
};

export function SeverityPill({ severity }: { severity: string }) {
  const label = { reject: "Rejects", fail: "Blocks", warn: "Note" }[severity] ?? severity;
  return <span className={`inline-flex shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 ring-inset ${SEVERITY_STYLES[severity] ?? ""}`}>{label}</span>;
}
