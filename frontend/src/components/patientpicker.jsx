import { useState } from "react";
import { Search } from "lucide-react";
import { useQ } from "@/lib/api";

export default function PatientPicker({ value, onChange, testid = "patient-picker" }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const { data } = useQ(q.length >= 2 ? "/patients" : null, { q });
  if (value) {
    return (
      <div className="flex items-center justify-between tq-input h-auto py-2" data-testid={`${testid}-selected`}>
        <span className="text-sm"><b>{value.name}</b> <span className="text-[#94A3B8] font-mono">{value.uhid}</span> · {value.mobile}</span>
        <button type="button" className="text-xs text-[#007A99] font-semibold" onClick={() => onChange(null)} data-testid={`${testid}-clear`}>Change</button>
      </div>
    );
  }
  return (
    <div className="relative">
      <Search size={15} className="absolute left-3 top-3 text-[#94A3B8]" />
      <input className="tq-input pl-9" placeholder="Search by name, mobile or UHID" value={q} onFocus={() => setOpen(true)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} data-testid={`${testid}-input`} />
      {open && q.length >= 2 && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-[#E2E8F0] rounded-lg shadow-lg max-h-60 overflow-y-auto">
          {(data?.items || []).length === 0 && <p className="p-3 text-sm text-[#94A3B8]">No patients found</p>}
          {(data?.items || []).map((p) => (
            <button type="button" key={p.id} className="block w-full text-left px-3 py-2 hover:bg-[#F5F9FC] text-sm" data-testid={`${testid}-option-${p.uhid}`}
              onClick={() => { onChange(p); setOpen(false); setQ(""); }}>
              <b>{p.name}</b> <span className="font-mono text-xs text-[#94A3B8]">{p.uhid}</span> · {p.mobile}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
