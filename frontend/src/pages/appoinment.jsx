import { useState } from "react";
import { CalendarPlus, UserRoundPlus, MessageCircle, Video } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { api, useQ, useAct, today, fmtDate } from "@/lib/api";
import { sendWa } from "@/lib/share";
import { PageHeader, Card, Badge, Spinner, Empty, Sel, Table } from "@/components/common";
import BookDialog from "@/components/bookdialog";

const NEXT = { booked: [["waiting", "Check in"], ["cancelled", "Cancel"]], waiting: [["cancelled", "Cancel"]], in_consultation: [], completed: [], cancelled: [["booked", "Restore"]] };

function Queue({ date, doctor }) {
  const { data = [], isLoading } = useQ("/appointments", { date, doctor_id: doctor }, { live: true });
  const { run } = useAct();
  if (isLoading) return <Spinner />;
  if (!data.length) return <Empty text="No appointments for this day" />;
  const byDoc = data.reduce((m, a) => ({ ...m, [a.doctor_name]: [...(m[a.doctor_name] || []), a] }), {});
  return (
    <div className="grid lg:grid-cols-2 gap-4">
      {Object.entries(byDoc).map(([doc, list]) => {
        const now = list.find((a) => a.status === "in_consultation");
        return (
          <Card key={doc} title={doc} action={<span className="text-xs text-[#475569]">{list.filter((a) => a.status === "waiting").length} waiting · Now serving <b className="text-[#0B1B3A]" data-testid={`now-serving-${doc}`}>{now ? `#${now.token}` : "—"}</b></span>}>
            <div className="divide-y">
              {list.map((a) => (
                <div key={a.id} className="py-3 flex items-center gap-3" data-testid={`queue-item-${a.token}`}>
                  <span className={`w-11 h-11 rounded-lg flex items-center justify-center font-bold font-mono ${a.status === "in_consultation" ? "bg-[#12D9FF] text-[#0B1B3A]" : "bg-[#F5F9FC]"}`}>{a.token}</span>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold truncate">{a.patient_name} {a.type === "video" && <Video size={13} className="inline text-[#007A99]" />}</p>
                    <p className="text-xs text-[#94A3B8]">{a.uhid} · {a.time || "No time"} · {a.walk_in ? "Walk-in" : "Booked"}</p>
                  </div>
                  <Badge status={a.status} testid={`queue-status-${a.token}`} />
                  <div className="flex gap-1">
                    {NEXT[a.status].map(([s, l]) => <Button key={s} size="sm" variant={s === "cancelled" ? "ghost" : "outline"} onClick={() => run(() => api.patch(`/appointments/${a.id}/status`, { status: s }), `Marked ${s.replace("_", " ")}`)} data-testid={`queue-${s}-${a.token}`}>{l}</Button>)}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function Week({ start, doctor }) {
  const end = new Date(start + "T00:00:00");
  end.setDate(end.getDate() + 6);
  const { data = [], isLoading } = useQ("/appointments", { start, end: end.toLocaleDateString("en-CA"), doctor_id: doctor });
  if (isLoading) return <Spinner />;
  const days = [...Array(7)].map((_, i) => { const d = new Date(start + "T00:00:00"); d.setDate(d.getDate() + i); return d.toLocaleDateString("en-CA"); });
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-7 gap-3" data-testid="calendar-week">
      {days.map((d) => {
        const list = data.filter((a) => a.date === d);
        return (
          <div key={d} className="tq-card p-3 min-h-[140px]">
            <p className="text-xs font-semibold text-[#94A3B8] uppercase">{new Date(d + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" })}</p>
            <p className="text-lg font-bold mb-2">{list.length}</p>
            {list.slice(0, 6).map((a) => <p key={a.id} className="text-xs truncate py-0.5"><span className="font-mono">#{a.token}</span> {a.time} {a.patient_name}</p>)}
            {list.length > 6 && <p className="text-xs text-[#94A3B8]">+{list.length - 6} more</p>}
          </div>
        );
      })}
    </div>
  );
}

function Requests({ onBook }) {
  const { data = [] } = useQ("/appointment-requests", null, { live: true });
  const { run } = useAct();
  if (!data.length) return <Empty text="No pending portal requests" />;
  return (
    <Table head={["Patient", "Preferred date", "Doctor", "Reason", ""]} testid="requests-table">
      {data.map((r) => (
        <tr key={r.id}><td><b>{r.patient_name}</b><p className="text-xs font-mono text-[#94A3B8]">{r.uhid}</p></td><td>{fmtDate(r.date)}</td><td>{r.doctor_name}</td><td className="max-w-xs">{r.reason}</td>
          <td className="flex gap-1"><Button size="sm" onClick={() => onBook(r)} data-testid={`request-schedule-${r.id}`}>Schedule</Button><Button size="sm" variant="ghost" onClick={() => run(() => api.patch(`/appointment-requests/${r.id}`, { status: "declined" }), "Declined")}>Decline</Button></td></tr>
      ))}
    </Table>
  );
}

function Followups({ onBook }) {
  const { data = [] } = useQ("/followups", { status: "pending" });
  if (!data.length) return <Empty text="No pending follow-ups" />;
  return (
    <Table head={["Due", "Patient", "Doctor", ""]} testid="followups-table">
      {data.map((f) => (
        <tr key={f.id}><td className={f.date <= today() ? "text-red-600 font-semibold" : ""}>{fmtDate(f.date)}</td><td>{f.patient_name} <span className="text-xs font-mono text-[#94A3B8]">{f.uhid}</span></td><td>{f.doctor_name}</td>
          <td className="flex gap-1"><Button size="sm" onClick={() => onBook(f)} data-testid={`followup-book-${f.id}`}>Book</Button>
            <Button size="sm" variant="outline" onClick={() => sendWa(f.patient_id, "followup", `Dear ${f.patient_name}, this is a reminder for your follow-up visit with ${f.doctor_name} on ${f.date}.`)} data-testid={`followup-remind-${f.id}`}><MessageCircle size={13} /> Remind</Button></td></tr>
      ))}
    </Table>
  );
}

export default function Appointments() {
  const [date, setDate] = useState(today());
  const [doctor, setDoctor] = useState("");
  const [book, setBook] = useState(null);
  const { data: doctors = [] } = useQ("/doctors");
  const openFor = async (r, extra) => {
    const p = (await api.get(`/patients/${r.patient_id}`)).data.patient;
    setBook({ patient: p, doctorId: r.doctor_id || "", date: r.date >= today() ? r.date : today(), ...extra });
  };
  const { run } = useAct();
  return (
    <div>
      <PageHeader title="Appointments & queue" sub="Book, check in and track patients live across doctors.">
        <Button variant="outline" onClick={() => setBook({ walkIn: true })} data-testid="walkin-button"><UserRoundPlus size={15} /> Walk-in</Button>
        <Button onClick={() => setBook({})} data-testid="book-appointment-button"><CalendarPlus size={15} /> Book appointment</Button>
      </PageHeader>
      <div className="flex flex-wrap gap-3 mb-4">
        <input type="date" className="tq-input w-auto" value={date} onChange={(e) => setDate(e.target.value)} data-testid="appointments-date" />
        <Sel className="w-auto" value={doctor} onChange={setDoctor} placeholder="All doctors" options={doctors.map((d) => ({ value: d.id, label: d.name }))} testid="appointments-doctor-filter" />
      </div>
      <Tabs defaultValue="queue">
        <TabsList className="mb-4 flex-wrap h-auto">
          <TabsTrigger value="queue" data-testid="tab-queue">Live queue</TabsTrigger>
          <TabsTrigger value="week" data-testid="tab-week">Week calendar</TabsTrigger>
          <TabsTrigger value="requests" data-testid="tab-requests">Portal requests</TabsTrigger>
          <TabsTrigger value="followups" data-testid="tab-followups">Follow-ups</TabsTrigger>
        </TabsList>
        <TabsContent value="queue"><Queue date={date} doctor={doctor} /></TabsContent>
        <TabsContent value="week"><Week start={date} doctor={doctor} /></TabsContent>
        <TabsContent value="requests"><Card><Requests onBook={(r) => openFor(r, { requestId: r.id })} /></Card></TabsContent>
        <TabsContent value="followups"><Card><Followups onBook={(f) => openFor(f, { followupId: f.id })} /></Card></TabsContent>
      </Tabs>
      {book && <BookDialog open patient={book.patient} walkIn={book.walkIn} doctorId={book.doctorId} date={book.date} followupId={book.followupId}
        onClose={(a) => { if (a && book.requestId) run(() => api.patch(`/appointment-requests/${book.requestId}`, { status: "scheduled" })); setBook(null); }} />}
    </div>
  );
}
