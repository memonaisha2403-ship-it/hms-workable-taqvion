import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { api, errMsg } from "@/lib/api";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Field, Sel } from "./common";

const EMPTY = { name: "", mobile: "", age: "", dob: "", gender: "", address: "", emergency_name: "", emergency_phone: "", blood_group: "",
  medical_history: "", allergies: "", current_medicines: "", consent_whatsapp: false, consent_data: false,
  vitals: { bp: "", pulse: "", temp: "", spo2: "", weight: "", height: "" } };
const BG = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

const ageFromDob = (d) => (d ? String(Math.max(0, Math.floor((Date.now() - new Date(d)) / 31557600000))) : "");

export default function PatientForm({ open, onOpenChange, onCreated }) {
  const [f, setF] = useState(EMPTY);
  const [dups, setDups] = useState(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const setV = (k) => (e) => setF({ ...f, vitals: { ...f.vitals, [k]: e.target.value } });

  const save = async (force = false) => {
    if (!/^\+?\d{10,13}$/.test(f.mobile)) return toast.error("Enter a valid 10-digit mobile number");
    if (!f.gender) return toast.error("Select gender");
    if (!f.consent_data) return toast.error("Patient consent for record keeping is required");
    setBusy(true);
    try {
      const r = await api.post("/patients", { ...f, age: f.age === "" ? null : Number(f.age), force });
      toast.success(`Registered ${r.data.name} · ${r.data.uhid}`);
      qc.invalidateQueries();
      setF(EMPTY); setDups(null);
      onCreated?.(r.data);
      onOpenChange(false);
    } catch (e) {
      if (e.response?.status === 409) setDups(e.response.data.detail.duplicates);
      else toast.error(errMsg(e));
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="patient-form-dialog">
        <DialogHeader><DialogTitle>Register patient</DialogTitle></DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); save(false); }} className="space-y-5">
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Full name" req className="sm:col-span-2"><input className="tq-input" required minLength={2} value={f.name} onChange={set("name")} data-testid="pf-name" /></Field>
            <Field label="Mobile" req><input className="tq-input" required value={f.mobile} onChange={set("mobile")} inputMode="tel" data-testid="pf-mobile" /></Field>
            <Field label="Date of birth"><input type="date" className="tq-input" value={f.dob} onChange={(e) => setF({ ...f, dob: e.target.value, age: ageFromDob(e.target.value) })} data-testid="pf-dob" /></Field>
            <Field label="Age (years)"><input type="number" min="0" max="130" className="tq-input" value={f.age} onChange={set("age")} data-testid="pf-age" /></Field>
            <Field label="Gender" req><Sel value={f.gender} onChange={set("gender")} placeholder="Select" options={["Male", "Female", "Other"]} testid="pf-gender" /></Field>
            <Field label="Blood group"><Sel value={f.blood_group} onChange={set("blood_group")} placeholder="Unknown" options={BG} testid="pf-blood" /></Field>
            <Field label="Emergency contact name"><input className="tq-input" value={f.emergency_name} onChange={set("emergency_name")} data-testid="pf-em-name" /></Field>
            <Field label="Emergency contact phone"><input className="tq-input" value={f.emergency_phone} onChange={set("emergency_phone")} data-testid="pf-em-phone" /></Field>
            <Field label="Address" className="sm:col-span-3"><input className="tq-input" value={f.address} onChange={set("address")} data-testid="pf-address" /></Field>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8] mb-2">Vitals</p>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
              {[["bp", "BP"], ["pulse", "Pulse"], ["temp", "Temp °F"], ["spo2", "SpO2 %"], ["weight", "Weight kg"], ["height", "Height cm"]].map(([k, l]) => (
                <Field key={k} label={l}><input className="tq-input" value={f.vitals[k]} onChange={setV(k)} data-testid={`pf-vital-${k}`} /></Field>
              ))}
            </div>
          </div>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="Previous medical history"><textarea className="tq-input" value={f.medical_history} onChange={set("medical_history")} data-testid="pf-history" /></Field>
            <Field label="Allergies"><textarea className="tq-input" value={f.allergies} onChange={set("allergies")} data-testid="pf-allergies" /></Field>
            <Field label="Current medicines"><textarea className="tq-input" value={f.current_medicines} onChange={set("current_medicines")} data-testid="pf-current-meds" /></Field>
          </div>
          <p className="text-xs text-[#94A3B8]">Previous investigation reports can be uploaded from the patient profile after registration.</p>
          <div className="space-y-2 bg-[#F5F9FC] rounded-lg p-3">
            <label className="flex items-start gap-2 text-sm"><Checkbox checked={f.consent_data} onCheckedChange={(v) => setF({ ...f, consent_data: !!v })} data-testid="pf-consent-data" /> Patient consents to storing and processing their medical records by this hospital. <span className="text-red-500">*</span></label>
            <label className="flex items-start gap-2 text-sm"><Checkbox checked={f.consent_whatsapp} onCheckedChange={(v) => setF({ ...f, consent_whatsapp: !!v })} data-testid="pf-consent-whatsapp" /> Patient agrees to receive appointment, prescription and report messages on WhatsApp/SMS.</label>
          </div>
          {dups && (
            <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-sm" data-testid="duplicate-warning">
              <p className="font-semibold flex items-center gap-2 text-amber-800"><AlertTriangle size={16} /> Possible existing patient</p>
              <ul className="mt-2 space-y-1">{dups.map((d) => <li key={d.id}><b>{d.name}</b> · {d.mobile} · <span className="font-mono">{d.uhid}</span></li>)}</ul>
              <div className="flex gap-2 mt-3">
                <Button type="button" size="sm" variant="outline" onClick={() => { onCreated?.(dups[0], true); onOpenChange(false); }} data-testid="duplicate-use-existing">Use existing</Button>
                <Button type="button" size="sm" onClick={() => save(true)} disabled={busy} data-testid="duplicate-register-anyway">Register as new anyway</Button>
              </div>
            </div>
          )}
          {!dups && <Button className="w-full h-11" disabled={busy} data-testid="pf-submit">Register patient</Button>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
