import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Save, CheckCircle2, X, Plus, Lightbulb, AlertTriangle, Search } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { api, useQ, useAct } from "@/lib/api";
import { PageHeader, Card, Spinner, Field, Sel } from "@/components/common";

const FREQ = ["1-0-1", "1-1-1", "1-0-0", "0-0-1", "0-1-0", "1-1-1-1", "SOS", "Once a week", "Stat"];
const FIELDS = ["chief_complaints", "symptoms", "hpi", "examination", "diagnosis", "notes", "medicines", "investigations", "advice", "follow_up_date", "vitals"];

const Chips = ({ items, onRemove, testid }) => (
  <div className="flex flex-wrap gap-1.5" data-testid={testid}>
    {items.map((s) => <span key={s} className="inline-flex items-center gap-1 bg-[#E8F8FC] text-[#0B1B3A] text-xs font-semibold px-2.5 py-1 rounded-full">{s}<button type="button" onClick={() => onRemove(s)}><X size={12} /></button></span>)}
  </div>
);

function ChipInput({ value, onChange, placeholder, testid, list }) {
  const [t, setT] = useState("");
  const add = (x) => { const v = (x ?? t).trim(); if (v && !value.includes(v)) onChange([...value, v]); setT(""); };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input className="tq-input" list={list} value={t} placeholder={placeholder} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} data-testid={`${testid}-input`} />
        <Button type="button" variant="outline" onClick={() => add()} data-testid={`${testid}-add`}><Plus size={14} /></Button>
      </div>
      <Chips items={value} onRemove={(s) => onChange(value.filter((x) => x !== s))} testid={`${testid}-chips`} />
    </div>
  );
}

function MedSearch({ onPick }) {
  const [q, setQ] = useState("");
  const { data = [] } = useQ(q.length >= 2 ? "/medicines/search" : null, { q });
  return (
    <div className="relative">
      <Search size={15} className="absolute left-3 top-3 text-[#94A3B8]" />
      <input className="tq-input pl-9" placeholder="Search medicine database (name or generic)" value={q} onChange={(e) => setQ(e.target.value)} data-testid="med-search-input" />
      {q.length >= 2 && (
        <div className="absolute z-30 mt-1 w-full bg-white border rounded-lg shadow-lg max-h-60 overflow-y-auto">
          {data.map((m) => (
            <button type="button" key={m.id} className="w-full text-left px-3 py-2 text-sm hover:bg-[#F5F9FC] flex justify-between" onClick={() => { onPick(m); setQ(""); }} data-testid={`med-option-${m.name}`}>
              <span><b>{m.name}</b> <span className="text-xs text-[#94A3B8]">{m.generic} · {m.form}</span></span>
              <span className={`text-xs ${m.stock > 0 ? "text-emerald-600" : "text-red-500"}`}>{m.stock > 0 ? `In stock ${m.stock}` : "Out of stock"}</span>
            </button>
          ))}
          <button type="button" className="w-full text-left px-3 py-2 text-sm text-[#007A99]" onClick={() => { onPick({ id: "", name: q }); setQ(""); }} data-testid="med-option-custom">+ Add “{q}” (not in database)</button>
        </div>
      )}
    </div>
  );
}

function MedRows({ meds, setMeds }) {
  const upd = (i, k, v) => setMeds(meds.map((m, j) => (j === i ? { ...m, [k]: v } : m)));
  return (
    <div className="space-y-2">
      {meds.map((m, i) => (
        <div key={i} className="grid grid-cols-2 sm:grid-cols-[1.4fr_0.8fr_0.9fr_0.8fr_0.5fr_1.2fr_auto] gap-2 items-center border rounded-lg p-2" data-testid={`med-row-${i}`}>
          <p className="font-semibold text-sm col-span-2 sm:col-span-1">{m.name}</p>
          <input className="tq-input" placeholder="Dosage" value={m.dosage} onChange={(e) => upd(i, "dosage", e.target.value)} data-testid={`med-dosage-${i}`} />
          <Sel value={m.frequency} onChange={(v) => upd(i, "frequency", v)} options={FREQ} testid={`med-frequency-${i}`} />
          <input className="tq-input" placeholder="Duration" value={m.duration} onChange={(e) => upd(i, "duration", e.target.value)} data-testid={`med-duration-${i}`} />
          <input className="tq-input" type="number" min="1" placeholder="Qty" value={m.qty} onChange={(e) => upd(i, "qty", Number(e.target.value))} data-testid={`med-qty-${i}`} />
          <input className="tq-input" placeholder="Instructions (e.g. after food)" value={m.instructions} onChange={(e) => upd(i, "instructions", e.target.value)} data-testid={`med-instructions-${i}`} />
          <Button type="button" variant="ghost" size="sm" onClick={() => setMeds(meds.filter((_, j) => j !== i))} data-testid={`med-remove-${i}`}><X size={14} /></Button>
        </div>
      ))}
    </div>
  );
}

export default function Consultation() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, isLoading } = useQ(`/consultations/${id}`);
  const { data: tests = [] } = useQ("/lab/tests");
  const [f, setF] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [approved, setApproved] = useState(false);
  const { run, busy } = useAct();
  const { data: cds } = useQ("/cds/suggest", { symptoms: (f?.symptoms || []).join(",") }, { enabled: !!f });
  useEffect(() => {
    if (data && !f) setF(Object.fromEntries(FIELDS.map((k) => [k, data.consultation[k]])));
  }, [data, f]);
  useEffect(() => {
    if (data?.consultation.status === "completed") nav(`/prescription/${id}`, { replace: true });
  }, [data, id, nav]);
  if (isLoading || !f) return <Spinner />;
  const p = data.patient;
  const set = (k) => (v) => setF({ ...f, [k]: v?.target ? v.target.value : v });
  const save = () => run(() => api.put(`/consultations/${id}`, f), "Draft saved");
  const complete = async () => {
    if (!(await save())) return;
    const r = await run(() => api.post(`/consultations/${id}/complete`, { approved }), "Consultation completed");
    if (r) nav(`/prescription/${id}`);
  };
  const toggleTest = (t) => setF({ ...f, investigations: f.investigations.some((x) => x.test_id === t.id) ? f.investigations.filter((x) => x.test_id !== t.id) : [...f.investigations, { test_id: t.id, name: t.name, type: t.type }] });

  return (
    <div>
      <PageHeader title={`Consultation · ${p.name}`} sub={`${data.consultation.number} · ${p.uhid} · ${p.age ?? "-"} yrs · ${p.gender}`}>
        <Button variant="outline" onClick={save} disabled={busy} data-testid="consult-save-draft"><Save size={15} /> Save draft</Button>
        <Button onClick={() => setConfirm(true)} disabled={busy} data-testid="consult-complete"><CheckCircle2 size={15} /> Complete</Button>
      </PageHeader>
      {p.allergies && <p className="flex items-center gap-2 bg-red-50 text-red-700 rounded-lg p-3 mb-4 text-sm" data-testid="consult-allergy-alert"><AlertTriangle size={16} /> Allergies: {p.allergies}</p>}
      <datalist id="sym-list">{(cds?.symptoms || []).map((s) => <option key={s} value={s} />)}</datalist>
      <div className="grid lg:grid-cols-[1fr_320px] gap-4">
        <div className="space-y-4">
          <Card title="Vitals">
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {["bp", "pulse", "temp", "spo2", "weight", "height"].map((k) => <Field key={k} label={k.toUpperCase()}><input className="tq-input" value={f.vitals?.[k] || ""} onChange={(e) => setF({ ...f, vitals: { ...f.vitals, [k]: e.target.value } })} data-testid={`consult-vital-${k}`} /></Field>)}
            </div>
          </Card>
          <Card title="History & examination">
            <div className="space-y-4">
              <Field label="Chief complaints"><textarea className="tq-input" value={f.chief_complaints} onChange={set("chief_complaints")} data-testid="consult-complaints" /></Field>
              <Field label="Symptoms"><ChipInput value={f.symptoms} onChange={set("symptoms")} list="sym-list" placeholder="Type or pick a symptom, press Enter" testid="consult-symptoms" /></Field>
              <Field label="History of present illness"><textarea className="tq-input" value={f.hpi} onChange={set("hpi")} data-testid="consult-hpi" /></Field>
              <Field label="Examination findings"><textarea className="tq-input" value={f.examination} onChange={set("examination")} data-testid="consult-examination" /></Field>
              <Field label="Diagnosis (doctor confirmed)"><ChipInput value={f.diagnosis} onChange={set("diagnosis")} placeholder="Add diagnosis" testid="consult-diagnosis" /></Field>
              <Field label="Clinical notes (internal, not printed)"><textarea className="tq-input" value={f.notes} onChange={set("notes")} data-testid="consult-notes" /></Field>
            </div>
          </Card>
          <Card title="Medicines">
            <MedSearch onPick={(m) => setF({ ...f, medicines: [...f.medicines, { medicine_id: m.id, name: m.name, dosage: "1 tab", frequency: "1-0-1", duration: "5 days", instructions: "After food", qty: 10 }] })} />
            <div className="mt-3"><MedRows meds={f.medicines} setMeds={set("medicines")} /></div>
          </Card>
          <Card title="Investigations">
            <div className="flex flex-wrap gap-2" data-testid="consult-investigations">
              {tests.map((t) => {
                const on = f.investigations.some((x) => x.test_id === t.id);
                return <button type="button" key={t.id} onClick={() => toggleTest(t)} data-testid={`inv-${t.name}`} className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${on ? "bg-[#0B1B3A] text-white border-[#0B1B3A]" : "bg-white border-[#E2E8F0] hover:border-[#12D9FF]"}`}>{t.name}{t.type === "radiology" ? " · Radiology" : ""}</button>;
              })}
            </div>
          </Card>
          <Card title="Advice & follow-up">
            <div className="grid sm:grid-cols-[1fr_200px] gap-4">
              <Field label="Lifestyle & care instructions"><textarea className="tq-input" value={f.advice} onChange={set("advice")} data-testid="consult-advice" /></Field>
              <Field label="Follow-up date"><input type="date" className="tq-input" value={f.follow_up_date} onChange={set("follow_up_date")} data-testid="consult-followup" /></Field>
            </div>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Decision support" className="lg:sticky lg:top-4" data-testid="cds-panel">
            <p className="text-xs bg-amber-50 text-amber-800 rounded-lg p-2.5 mb-3 flex gap-2"><Lightbulb size={14} className="shrink-0" /> {cds?.disclaimer || "Clinical decision support only."}</p>
            {!(cds?.suggestions || []).length ? <p className="text-sm text-[#94A3B8]">Add symptoms to see possible conditions to consider.</p> : (
              <div className="space-y-1.5">
                {cds.suggestions.map((s) => (
                  <button key={s} type="button" disabled={f.diagnosis.includes(s)} onClick={() => setF({ ...f, diagnosis: [...f.diagnosis, s] })} data-testid={`cds-suggestion-${s}`}
                    className="w-full text-left text-sm px-3 py-2 rounded-lg border hover:border-[#12D9FF] disabled:opacity-40">{s}</button>
                ))}
              </div>
            )}
            <div className="mt-4 text-sm border-t pt-3"><p className="text-xs font-semibold text-[#94A3B8]">History</p><p>{p.medical_history || "—"}</p><p className="text-xs font-semibold text-[#94A3B8] mt-2">Current medicines</p><p>{p.current_medicines || "—"}</p></div>
          </Card>
        </div>
      </div>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent data-testid="complete-dialog">
          <DialogHeader><DialogTitle>Review & approve</DialogTitle></DialogHeader>
          <div className="text-sm space-y-1"><p><b>Diagnosis:</b> {f.diagnosis.join(", ") || "—"}</p><p><b>Medicines:</b> {f.medicines.map((m) => `${m.name} ${m.frequency} × ${m.duration}`).join("; ") || "—"}</p><p><b>Investigations:</b> {f.investigations.map((i) => i.name).join(", ") || "—"}</p><p><b>Follow-up:</b> {f.follow_up_date || "—"}</p></div>
          <label className="flex items-start gap-2 text-sm bg-[#F5F9FC] p-3 rounded-lg"><Checkbox checked={approved} onCheckedChange={(v) => setApproved(!!v)} data-testid="complete-approve-checkbox" /> I have reviewed and approve this diagnosis and prescription.</label>
          <Button disabled={!approved || busy} onClick={complete} data-testid="complete-confirm">Approve & complete</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
