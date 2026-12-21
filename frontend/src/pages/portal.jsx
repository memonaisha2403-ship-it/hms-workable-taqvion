import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut, FileText, Video, Send, CalendarPlus, Bell } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { api, useQ, useAct, fmtDate, fmtTime, inr, openPdf, today } from "@/lib/api";
import { useAuth } from "@/context/authcontext";
import { Logo, Card, Badge, Spinner, Empty, Field, Sel, Table } from "@/components/common";
import { InstallButton, UpdateBanner } from "@/components/installapp";

function RequestForm({ doctors }) {
  const [f, setF] = useState({ doctor_id: "", date: today(), reason: "" });
  const { run, busy } = useAct();
  return (
    <Card title="Request an appointment">
      <div className="grid sm:grid-cols-3 gap-3">
        <Field label="Doctor"><Sel value={f.doctor_id} onChange={(v) => setF({ ...f, doctor_id: v })} placeholder="Any available" options={doctors.map((d) => ({ value: d.id, label: `${d.name}${d.department_name ? " · " + d.department_name : ""}` }))} testid="portal-req-doctor" /></Field>
        <Field label="Preferred date"><input type="date" min={today()} className="tq-input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} data-testid="portal-req-date" /></Field>
        <Field label="Reason"><input className="tq-input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} data-testid="portal-req-reason" /></Field>
      </div>
      <Button className="mt-4" disabled={busy} onClick={async () => { if (await run(() => api.post("/portal/appointment-request", f), "Request sent to reception")) setF({ ...f, reason: "" }); }} data-testid="portal-req-submit"><CalendarPlus size={14} /> Send request</Button>
    </Card>
  );
}

function Chat() {
  const { data = [] } = useQ("/portal/messages", null, { live: true });
  const [text, setText] = useState("");
  const { run } = useAct();
  return (
    <Card title="Secure messages with the hospital">
      <div className="space-y-2 max-h-[50vh] overflow-y-auto mb-3">
        {!data.length && <Empty text="No messages yet" />}
        {data.map((m) => <div key={m.id} className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${m.from === "patient" ? "ml-auto bg-[#0B1B3A] text-white" : "bg-[#F5F9FC]"}`}>{m.text}<p className="text-[10px] opacity-60 mt-1">{fmtDate(m.created_at)} {fmtTime(m.created_at)}</p></div>)}
      </div>
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post("/portal/messages", { text }))) setText(""); }}>
        <input className="tq-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message" data-testid="portal-message-input" />
        <Button disabled={!text.trim()} data-testid="portal-message-send"><Send size={14} /></Button>
      </form>
    </Card>
  );
}

export default function Portal() {
  const { logout } = useAuth();
  const nav = useNavigate();
  const { data: d, isLoading } = useQ("/portal/me", null, { live: true });
  if (isLoading || !d) return <Spinner />;
  const p = d.patient;
  const upcoming = d.appointments.filter((a) => a.date >= today() && !["completed", "cancelled"].includes(a.status));
  return (
    <div className="min-h-screen bg-[#F5F9FC]">
      <header className="bg-white border-b h-16 px-4 sm:px-8 flex items-center justify-between sticky top-0 z-20">
        <div className="flex items-center gap-3"><Logo size={34} /><div><p className="font-semibold leading-tight" data-testid="portal-hospital-name">{d.hospital.name}</p><p className="text-xs text-[#94A3B8]">Patient portal · TAQVION HMS</p></div></div>
        <div className="flex gap-2"><InstallButton compact /><Button variant="outline" size="sm" onClick={logout} data-testid="portal-logout"><LogOut size={14} /> Sign out</Button></div>
      </header>
      <UpdateBanner />
      <main className="max-w-5xl mx-auto p-4 sm:p-8 space-y-4">
        <div className="tq-fade"><h1 className="text-2xl sm:text-3xl font-bold" data-testid="portal-patient-name">Hello, {p.name}</h1><p className="text-sm text-[#475569]">UHID {p.uhid} · {p.mobile}</p></div>
        {d.video_rooms.map((r) => <div key={r.id} className="tq-card p-4 flex items-center justify-between bg-[#E8F8FC]"><span className="text-sm font-semibold flex items-center gap-2"><Video size={16} /> {r.doctor_name} is ready for your video consultation</span><Button onClick={() => nav(`/video/${r.id}`)} data-testid="portal-join-video">Join</Button></div>)}
        {d.followups.map((f) => <p key={f.id} className="tq-card p-3 text-sm flex items-center gap-2" data-testid="portal-followup"><Bell size={14} className="text-[#007A99]" /> Follow-up with {f.doctor_name} due on <b>{fmtDate(f.date)}</b></p>)}
        <Tabs defaultValue="appointments">
          <TabsList className="flex-wrap h-auto mb-2">
            {[["appointments", "Appointments"], ["rx", "Prescriptions"], ["lab", "Lab reports"], ["invoices", "Invoices"], ["history", "History"], ["messages", "Messages"]].map(([k, l]) => <TabsTrigger key={k} value={k} data-testid={`portal-tab-${k}`}>{l}</TabsTrigger>)}
          </TabsList>
          <TabsContent value="appointments" className="space-y-4">
            <Card title="Upcoming">{!upcoming.length ? <Empty text="No upcoming appointments" /> : upcoming.map((a) => <p key={a.id} className="text-sm border-b py-2">{fmtDate(a.date)} {a.time} · {a.doctor_name} · Token #{a.token} <Badge status={a.status} /></p>)}</Card>
            <RequestForm doctors={d.doctors} />
            {d.requests.length > 0 && <Card title="My requests">{d.requests.map((r) => <p key={r.id} className="text-sm border-b py-2">{fmtDate(r.date)} · {r.doctor_name} <Badge status={r.status === "scheduled" ? "completed" : r.status}>{r.status}</Badge></p>)}</Card>}
            {d.announcements.length > 0 && <Card title="Hospital announcements">{d.announcements.map((a) => <div key={a.id} className="border-b py-2"><p className="font-semibold text-sm">{a.title}</p><p className="text-sm text-[#475569]">{a.body}</p></div>)}</Card>}
          </TabsContent>
          <TabsContent value="rx"><Card>{!d.prescriptions.length ? <Empty text="No prescriptions yet" /> : <Table head={["Date", "Doctor", "Diagnosis", ""]}>{d.prescriptions.map((c) => <tr key={c.id}><td>{fmtDate(c.completed_at)}</td><td>{c.doctor_name}</td><td>{(c.diagnosis || []).join(", ")}</td><td><Button size="sm" variant="outline" onClick={() => openPdf(`/portal/pdf/prescription/${c.id}`)} data-testid={`portal-rx-pdf-${c.number}`}><FileText size={13} /> PDF</Button></td></tr>)}</Table>}</Card></TabsContent>
          <TabsContent value="lab"><Card>{!d.lab_reports.length ? <Empty text="No reports yet" /> : <Table head={["Date", "Tests", ""]}>{d.lab_reports.map((o) => <tr key={o.id}><td>{fmtDate(o.approved_at)}</td><td>{o.tests.map((t) => t.name).join(", ")}</td><td><Button size="sm" variant="outline" onClick={() => openPdf(`/portal/pdf/lab/${o.id}`)} data-testid={`portal-lab-pdf-${o.number}`}><FileText size={13} /> PDF</Button></td></tr>)}</Table>}</Card></TabsContent>
          <TabsContent value="invoices"><Card>{!d.invoices.length ? <Empty text="No invoices" /> : <Table head={["Invoice", "Date", "Total", "Balance", "Status", ""]}>{d.invoices.map((i) => <tr key={i.id}><td className="font-mono text-xs">{i.number}</td><td>{fmtDate(i.created_at)}</td><td>{inr(i.total)}</td><td>{inr(i.balance)}</td><td><Badge status={i.status} /></td><td><Button size="sm" variant="outline" onClick={() => openPdf(`/portal/pdf/invoice/${i.id}`)} data-testid={`portal-invoice-pdf-${i.number}`}><FileText size={13} /></Button></td></tr>)}</Table>}</Card></TabsContent>
          <TabsContent value="history"><Card title="Medical history"><dl className="text-sm space-y-3"><div><dt className="text-xs font-semibold text-[#94A3B8]">Blood group</dt><dd>{p.blood_group || "—"}</dd></div><div><dt className="text-xs font-semibold text-[#94A3B8]">Allergies</dt><dd>{p.allergies || "—"}</dd></div><div><dt className="text-xs font-semibold text-[#94A3B8]">History</dt><dd>{p.medical_history || "—"}</dd></div><div><dt className="text-xs font-semibold text-[#94A3B8]">Past visits</dt><dd>{d.appointments.filter((a) => a.status === "completed").map((a) => `${fmtDate(a.date)} · ${a.doctor_name}`).join("; ") || "—"}</dd></div></dl></Card></TabsContent>
          <TabsContent value="messages"><Chat /></TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
