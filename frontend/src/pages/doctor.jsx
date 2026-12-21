import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Play, Video, AlertTriangle, FileText, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, useQ, useAct, today, fmtDate } from "@/lib/api";
import { useAuth } from "@/context/authcontext";
import { sendWa } from "@/lib/share";
import { PageHeader, Card, Badge, Spinner, Empty, Stat } from "@/components/common";

function PatientPeek({ pid }) {
  const { data: d } = useQ(pid ? `/patients/${pid}` : null);
  if (!pid) return <Empty text="Select a patient from the queue to preview history" />;
  if (!d) return <Spinner />;
  const p = d.patient;
  return (
    <div className="space-y-4 text-sm" data-testid="patient-peek">
      <div><p className="text-lg font-bold">{p.name}</p><p className="text-xs text-[#94A3B8]">{p.uhid} · {p.age ?? "-"} yrs · {p.gender} · {p.blood_group || "Blood group n/a"}</p></div>
      {p.allergies && <p className="flex gap-2 bg-red-50 text-red-700 rounded-lg p-2.5"><AlertTriangle size={15} className="shrink-0 mt-0.5" /> {p.allergies}</p>}
      <div className="grid grid-cols-3 gap-2">{["bp", "pulse", "temp", "spo2", "weight"].map((k) => <div key={k} className="bg-[#F5F9FC] rounded-lg p-2"><p className="text-[10px] uppercase text-[#94A3B8] font-semibold">{k}</p><p className="font-semibold">{p.vitals?.[k] || "—"}</p></div>)}</div>
      <div><p className="text-xs font-semibold text-[#94A3B8] mb-1">History</p><p>{p.medical_history || "—"}</p></div>
      <div><p className="text-xs font-semibold text-[#94A3B8] mb-1">Current medicines</p><p>{p.current_medicines || "—"}</p></div>
      <div>
        <p className="text-xs font-semibold text-[#94A3B8] mb-1">Previous consultations</p>
        {!d.consultations.filter((c) => c.status === "completed").length ? <p className="text-[#94A3B8]">None</p> : d.consultations.filter((c) => c.status === "completed").slice(0, 5).map((c) => (
          <a key={c.id} href={`/prescription/${c.id}`} className="block border-b py-1.5 hover:text-[#007A99]">{fmtDate(c.completed_at)} · {(c.diagnosis || []).join(", ") || c.chief_complaints} · {c.medicines.length} meds</a>
        ))}
      </div>
      <div>
        <p className="text-xs font-semibold text-[#94A3B8] mb-1">Lab reports</p>
        {!d.lab_orders.length ? <p className="text-[#94A3B8]">None</p> : d.lab_orders.slice(0, 5).map((o) => (
          <p key={o.id} className="border-b py-1.5">{fmtDate(o.created_at)} · {o.tests.map((t) => t.name).join(", ")} <Badge status={o.status} /></p>
        ))}
      </div>
    </div>
  );
}

export default function Doctor() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [peek, setPeek] = useState(null);
  const { data: appts = [], isLoading } = useQ("/appointments", { date: today() }, { live: true });
  const { data: drafts = [] } = useQ("/consultations", { status: "draft" });
  const { data: fups = [] } = useQ("/followups", { status: "pending" });
  const { run } = useAct();
  const start = async (a) => {
    const r = await run(() => api.post("/consultations", { appointment_id: a.id }));
    if (r) nav(`/consultation/${r.data.id}`);
  };
  const video = async (a) => {
    const r = await run(() => api.post(`/video/${a.id}/start`));
    if (!r) return;
    const link = `${window.location.origin}/video/${r.data.id}?k=${r.data.key}`;
    sessionStorage.setItem(`tq-join-${r.data.id}`, link);
    if (window.confirm("Send the private video link to the patient on WhatsApp?")) {
      await sendWa(a.patient_id, "video", `Dear ${a.patient_name}, please join your video consultation with ${a.doctor_name} using this private link: ${link}`);
    }
    nav(`/video/${r.data.id}`);
  };
  const waiting = appts.filter((a) => a.status === "waiting");
  return (
    <div>
      <PageHeader title={`Good day, ${user.name}`} sub="Your queue updates live as reception checks patients in." />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Stat label="Today's patients" value={appts.filter((a) => a.status !== "cancelled").length} testid="doc-stat-today" />
        <Stat label="Waiting" value={waiting.length} testid="doc-stat-waiting" />
        <Stat label="Completed" value={appts.filter((a) => a.status === "completed").length} testid="doc-stat-completed" />
        <Stat label="Follow-ups due" value={fups.filter((f) => f.date <= today()).length} testid="doc-stat-followups" />
      </div>
      <div className="grid lg:grid-cols-[1.3fr_1fr] gap-4">
        <div className="space-y-4">
          <Card title="Today's queue">
            {isLoading ? <Spinner /> : !appts.length ? <Empty text="No patients booked for you today" /> : (
              <div className="divide-y">
                {appts.map((a) => (
                  <div key={a.id} className={`py-3 flex items-center gap-3 cursor-pointer rounded-lg px-2 ${peek === a.patient_id ? "bg-[#E8F8FC]" : ""}`} onClick={() => setPeek(a.patient_id)} data-testid={`doctor-queue-${a.token}`}>
                    <span className="w-10 h-10 rounded-lg bg-[#F5F9FC] font-mono font-bold flex items-center justify-center">{a.token}</span>
                    <div className="flex-1 min-w-0"><p className="font-semibold truncate">{a.patient_name}</p><p className="text-xs text-[#94A3B8]">{a.uhid} · {a.time || "walk-in"} {a.type === "video" && "· Video"}</p></div>
                    <Badge status={a.status} />
                    {["waiting", "booked", "in_consultation"].includes(a.status) && (
                      <div className="flex gap-1">
                        {a.type === "video" && <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); video(a); }} data-testid={`doctor-video-${a.token}`}><Video size={13} /></Button>}
                        <Button size="sm" onClick={(e) => { e.stopPropagation(); start(a); }} data-testid={`doctor-start-${a.token}`}><Play size={13} /> {a.status === "in_consultation" ? "Resume" : "Start"}</Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card title="Draft consultations">
            {!drafts.length ? <Empty text="No drafts" /> : drafts.map((c) => (
              <div key={c.id} className="flex items-center justify-between py-2 border-b text-sm"><span>{c.patient_name} · {c.number} · {fmtDate(c.created_at)}</span><Button size="sm" variant="outline" onClick={() => nav(`/consultation/${c.id}`)} data-testid={`draft-open-${c.number}`}><FileText size={13} /> Open</Button></div>
            ))}
          </Card>
          <Card title="Pending follow-ups">
            {!fups.length ? <Empty text="No follow-ups scheduled" /> : fups.map((f) => (
              <div key={f.id} className="flex items-center justify-between py-2 border-b text-sm">
                <span className={f.date <= today() ? "text-red-600 font-semibold" : ""}>{fmtDate(f.date)} · {f.patient_name}</span>
                <Button size="sm" variant="ghost" onClick={() => run(() => api.patch(`/followups/${f.id}`, { status: "done" }), "Follow-up closed")} data-testid={`followup-done-${f.id}`}><Check size={13} /> Done</Button>
              </div>
            ))}
          </Card>
        </div>
        <Card title="Patient history" className="lg:sticky lg:top-4 self-start"><PatientPeek pid={peek} /></Card>
      </div>
    </div>
  );
}
