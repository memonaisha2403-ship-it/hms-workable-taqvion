import { Loader2, Inbox, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export const Logo = ({ size = 36, className = "" }) => (
  <img src="/icons/logo.jpeg" alt="TAQVION logo" width={size} height={size} className={`rounded-lg object-contain shrink-0 ${className}`} style={{ width: size, height: size }} />
);

export const PageHeader = ({ title, sub, children }) => (
  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-6 tq-fade">
    <div>
      <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1B3A]" data-testid="page-title">{title}</h1>
      {sub && <p className="text-sm text-[#475569] mt-1">{sub}</p>}
    </div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </div>
);

export const Card = ({ title, action, children, className = "", ...rest }) => (
  <div className={`tq-card p-5 ${className}`} {...rest}>
    {(title || action) && (
      <div className="flex items-center justify-between mb-4 gap-2">
        <h3 className="text-base font-semibold text-[#0B1B3A]">{title}</h3>
        {action}
      </div>
    )}
    {children}
  </div>
);

export const Stat = ({ label, value, icon: Icon, hint, testid }) => (
  <div className="tq-card p-5 hover:border-[#12D9FF]/50 transition-colors tq-fade" data-testid={testid}>
    <div className="flex items-start justify-between">
      <p className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">{label}</p>
      {Icon && <span className="p-2 rounded-lg bg-[#E8F8FC] text-[#007A99]"><Icon size={16} /></span>}
    </div>
    <p className="text-2xl font-bold mt-2 text-[#0B1B3A]">{value}</p>
    {hint && <p className="text-xs text-[#475569] mt-1">{hint}</p>}
  </div>
);

const TONES = {
  booked: "bg-slate-100 text-slate-700", waiting: "bg-amber-50 text-amber-700 border-amber-200", in_consultation: "bg-[#E8F8FC] text-[#007A99] border-[#BCEBF7]",
  completed: "bg-emerald-50 text-emerald-700 border-emerald-200", cancelled: "bg-red-50 text-red-600 border-red-200", draft: "bg-amber-50 text-amber-700",
  requested: "bg-amber-50 text-amber-700", collected: "bg-[#E8F8FC] text-[#007A99]", resulted: "bg-blue-50 text-blue-700", approved: "bg-emerald-50 text-emerald-700",
  pending: "bg-amber-50 text-amber-700", dispensed: "bg-emerald-50 text-emerald-700", unpaid: "bg-red-50 text-red-600", partial: "bg-amber-50 text-amber-700",
  paid: "bg-emerald-50 text-emerald-700", active: "bg-emerald-50 text-emerald-700", inactive: "bg-red-50 text-red-600", expired: "bg-red-50 text-red-600",
  HIGH: "bg-red-50 text-red-600", LOW: "bg-blue-50 text-blue-700", done: "bg-emerald-50 text-emerald-700",
};

export const Badge = ({ status, children, testid }) => (
  <span data-testid={testid} className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border border-transparent whitespace-nowrap ${TONES[status] || "bg-[#0B1B3A]/5 text-[#0B1B3A]"}`}>
    {children || String(status || "").replace(/_/g, " ")}
  </span>
);

export const Empty = ({ text = "Nothing here yet", testid }) => (
  <div className="flex flex-col items-center justify-center py-12 text-center text-[#94A3B8]" data-testid={testid || "empty-state"}>
    <Inbox size={28} className="mb-2" />
    <p className="text-sm">{text}</p>
  </div>
);

export const Spinner = ({ label = "Loading" }) => (
  <div className="flex items-center justify-center gap-2 py-10 text-sm text-[#475569]" data-testid="loading-state">
    <Loader2 className="animate-spin" size={18} /> {label}…
  </div>
);

export const Pager = ({ page, total, size = 20, onPage }) => {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex items-center justify-between pt-4 text-sm text-[#475569]">
      <span data-testid="pager-info">{total} records · page {page} of {pages}</span>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)} data-testid="pager-prev"><ChevronLeft size={14} /></Button>
        <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)} data-testid="pager-next"><ChevronRight size={14} /></Button>
      </div>
    </div>
  );
};

export const Field = ({ label, children, className = "", req }) => (
  <label className={`block ${className}`}>
    <span className="block text-xs font-semibold text-[#475569] mb-1.5">{label}{req && <span className="text-red-500"> *</span>}</span>
    {children}
  </label>
);

export const Sel = ({ options, value, onChange, placeholder, testid, className = "" }) => (
  <select className={`tq-input ${className}`} value={value ?? ""} onChange={(e) => onChange(e.target.value)} data-testid={testid}>
    {placeholder !== undefined && <option value="">{placeholder}</option>}
    {options.map((o) => (typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>))}
  </select>
);

export const Table = ({ head, children, testid }) => (
  <div className="overflow-x-auto -mx-5">
    <table className="tq-table" data-testid={testid}>
      <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);
