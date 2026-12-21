import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { api, useQ, useAct, today } from "@/lib/api";
import { sendWa } from "@/lib/share";
import { Field, Sel } from "./common";
import PatientPicker from "./patientpicker";

export default function BookDialog({ open, onClose, patient: preset, walkIn = false, doctorId = "", date: d0, followupId = "" }) {
  const [patient, setPatient] = useState(preset || null);
  const [f, setF] = useState({ doctor_id: doctorId, date: d0 || today(), time: "", type: "in_person", walk_in: walkIn, notes: "" });
  const { data: doctors = [] } = useQ("/doctors");
  const { run, busy } = useAct();
  const set = (k) => (v) => setF({ ...f, [k]: v?.target ? v.target.value : v });
  const submit = async (e) => {
    e.preventDefault();
    const r = await run(() => api.post("/appointments", { ...f, patient_id: patient.id, followup_id: followupId }), "Appointment booked");
    if (r) {
      const a = r.data;
      onClose(a);
      if (patient.consent_whatsapp) {
        sendWa(patient.id, "appointment_confirmation", `Dear ${a.patient_name}, your appointment with ${a.doctor_name} is confirmed for ${a.date}${a.time ? " at " + a.time : ""}. Token no. ${a.token}.`);
      }
    }
  };
  return (
    <Dialog open={open} onOpenChange={() => onClose(null)}>
      <DialogContent className="max-w-lg" data-testid="book-dialog">
        <DialogHeader><DialogTitle>{f.walk_in ? "Walk-in registration" : "Book appointment"}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Patient" req><PatientPicker value={patient} onChange={setPatient} testid="book-patient" /></Field>
          <Field label="Doctor" req>
            <Sel value={f.doctor_id} onChange={set("doctor_id")} placeholder="Select doctor" testid="book-doctor"
              options={doctors.map((d) => ({ value: d.id, label: `${d.name}${d.department_name ? " · " + d.department_name : ""}` }))} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date" req><input type="date" min={today()} className="tq-input" required value={f.date} onChange={set("date")} data-testid="book-date" /></Field>
            <Field label="Time"><input type="time" className="tq-input" value={f.time} onChange={set("time")} data-testid="book-time" /></Field>
          </div>
          <Field label="Consultation type"><Sel value={f.type} onChange={set("type")} options={[{ value: "in_person", label: "In-person" }, { value: "video", label: "Video consultation" }]} testid="book-type" /></Field>
          <Field label="Notes"><input className="tq-input" value={f.notes} onChange={set("notes")} data-testid="book-notes" /></Field>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.walk_in} onCheckedChange={(v) => setF({ ...f, walk_in: !!v, date: v ? today() : f.date })} data-testid="book-walkin" /> Walk-in (patient is at the hospital, add to queue now)</label>
          <Button className="w-full" disabled={busy || !patient || !f.doctor_id} data-testid="book-submit">Confirm & generate token</Button>
          {patient && !patient.consent_whatsapp && <p className="text-xs text-[#94A3B8]">No WhatsApp consent on file — confirmation will not be messaged.</p>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
