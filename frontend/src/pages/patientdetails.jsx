import { useRef, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { CalendarPlus, HeartPulse, KeyRound, Upload, MessageCircle, FileText, AlertTriangle } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { api, useQ, useAct, fmtDate, inr, openPdf } from "@/lib/api";
import { sendWa } from "@/lib/share";
import { useAuth } from "@/context/authcontext";
import { PageHeader, Card, Badge, Spinner, Empty, Field, Table } from "@/components/common";
import BookDialog from "@/components/bookdialog";

const VITALS = [["bp", "BP"], ["pulse", "Pulse"], ["temp", "Temp"], ["spo2", "SpO2"], ["weight", "Weight"], ["height", "Height"], ["rr", "Resp. rate"]];

function VitalsDialog({ p, onClose }) {
  const [v, setV] = useState(p.vitals || {});
  const { run, busy } = useAct();
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="vitals-dialog">
        <DialogHeader><DialogTitle>Record vitals</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {VITALS.map(([k, l]) => <Field key={k} label={l}><input className="tq-input" value={v[k] || ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} data-testid={`vitals-${k}`} /></Field>)}
        </div>
        <Button disabled={busy} onClick={async () => { if (await run(() => api.post(`/patients/${p.id}/vitals`, v), "Vitals saved")) onClose(); }} data-testid="vitals-save">Save vitals</Button>
      </DialogContent>
    </Dialog>
  );
}

function PortalDialog({ p, onClose }) {
  const [cred, setCred] = useState(null);
  const { run, busy } = useAct();
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent data-testid="portal-dialog">
        <DialogHeader><DialogTitle>Patient portal access</DialogTitle></DialogHeader>
        {cred ? (
          <pre className="bg-[#F5F9FC] rounded-lg p-4 text-sm font-mono whitespace-pre-wrap" data-testid="portal-credentials">{`Hospital code: ${cred.hospital_code}\nUHID: ${cred.uhid}\nPassword: ${cred.password}`}</pre>
        ) : (
          <>
            <p className="text-sm text-[#475569]">Generates a new password for {p.name}. Any previous portal password stops working.</p>
            <Button disabled={busy} onClick={async () => { const r = await run(() => api.post(`/patients/${p.id}/portal-access`, {}), "Portal access ready"); if (r) setCred(r.data); }} data-testid="portal-generate">Generate portal password</Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Overview({ d }) {
  const p = d.patient;
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <Card title="Clinical summary">
        {p.allergies && <p className="flex items-start gap-2 text-sm bg-red-50 text-red-700 rounded-lg p-3 mb-3" data-testid="patient-allergies"><AlertTriangle size={16} className="shrink-0 mt-0.5" /> Allergies: {p.allergies}</p>}
        <dl className="text-sm space-y-3">
          <div><dt className="text-xs text-[#94A3B8] font-semibold">Medical history</dt><dd>{p.medical_history || "—"}</dd></div>
          <div><dt className="text-xs text-[#94A3B8] font-semibold">Current medicines</dt><dd>{p.current_medicines || "—"}</dd></div>
        </dl>
      </Card>
      <Card title="Vitals history">
        {!(p.vitals_history || []).length ? <Empty text="No vitals recorded" /> : (
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {[...p.vitals_history].reverse().map((v, i) => (
              <div key={i} className="text-xs border-b pb-2"><span className="font-semibold">{fmtDate(v.at)}</span> · {VITALS.filter(([k]) => v[k]).map(([k, l]) => `${l} ${v[k]}`).join(" · ")} <span className="text-[#94A3B8]">by {v.by}</span></div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export default function PatientDetail() {
  const { id } = useParams();
  const { user, can } = useAuth();
  const { data: d, isLoading } = useQ(`/patients/${id}`, null, { live: true });
  const [dlg, setDlg] = useState("");
  const fileRef = useRef();
  const { run } = useAct();
  const clinical = ["admin", "doctor", "nurse"].includes(user.role);
  if (isLoading || !d) return <Spinner />;
  const p = d.patient;
  const upload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    await run(() => api.post(`/patients/${id}/documents`, fd), "Document uploaded");
    e.target.value = "";
  };
  const viewFile = async (fid) => {
    const r = await api.get(`/files/${fid}`, { responseType: "blob" });
    window.open(URL.createObjectURL(r.data), "_blank");
  };
  return (
    <div>
      <PageHeader title={p.name} sub={`${p.uhid} · ${p.age ?? "-"} yrs · ${p.gender} · ${p.mobile}`}>
        {can("appointments") && <Button onClick={() => setDlg("book")} data-testid="patient-book-button"><CalendarPlus size={15} /> Book</Button>}
        {clinical && <Button variant="outline" onClick={() => setDlg("vitals")} data-testid="patient-vitals-button"><HeartPulse size={15} /> Vitals</Button>}
        {clinical && <Button variant="outline" onClick={() => setDlg("portal")} data-testid="patient-portal-button"><KeyRound size={15} /> Portal access</Button>}
        {clinical && <Button variant="outline" onClick={() => fileRef.current.click()} data-testid="patient-upload-button"><Upload size={15} /> Upload report</Button>}
        <Button variant="outline" onClick={() => { const t = prompt("WhatsApp message"); if (t) sendWa(p.id, "custom", t); }} data-testid="patient-whatsapp-button"><MessageCircle size={15} /> WhatsApp</Button>
        <input type="file" ref={fileRef} className="hidden" accept="application/pdf,image/*" onChange={upload} data-testid="patient-upload-input" />
      </PageHeader>
      <div className="grid lg:grid-cols-[1fr_220px] gap-4 mb-6">
        <Card>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            {[["Blood group", p.blood_group || "—"], ["DOB", p.dob ? fmtDate(p.dob) : "—"], ["Emergency", `${p.emergency_name || "—"} ${p.emergency_phone || ""}`], ["Address", p.address || "—"],
              ["WhatsApp consent", p.consent_whatsapp ? "Given" : "Not given"], ["Record consent", p.consent_data ? "Given" : "Not given"], ["Portal", d.portal_enabled ? "Enabled" : "Not enabled"],
              ["Latest vitals", clinical ? VITALS.filter(([k]) => p.vitals?.[k]).map(([k, l]) => `${l} ${p.vitals[k]}`).join(", ") || "—" : "Restricted"]].map(([k, v]) => (
              <div key={k}><p className="text-xs text-[#94A3B8] font-semibold">{k}</p><p className="font-medium break-words">{v}</p></div>
            ))}
          </div>
        </Card>
        <Card className="flex flex-col items-center justify-center"><QRCodeSVG value={`TAQVION:${p.uhid}`} size={120} data-testid="patient-qr" /><p className="font-mono text-xs mt-2">{p.uhid}</p></Card>
      </div>
      <Tabs defaultValue={clinical ? "overview" : "visits"}>
        <TabsList className="mb-4 flex-wrap h-auto">
          {clinical && <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>}
          <TabsTrigger value="visits" data-testid="tab-visits">Appointments</TabsTrigger>
          {clinical && <TabsTrigger value="consults" data-testid="tab-consults">Consultations</TabsTrigger>}
          {clinical && <TabsTrigger value="lab" data-testid="tab-lab">Lab reports</TabsTrigger>}
          <TabsTrigger value="invoices" data-testid="tab-invoices">Invoices</TabsTrigger>
          {clinical && <TabsTrigger value="docs" data-testid="tab-docs">Documents</TabsTrigger>}
        </TabsList>
        {clinical && <TabsContent value="overview"><Overview d={d} /></TabsContent>}
        <TabsContent value="visits"><Card>{!d.appointments.length ? <Empty /> : <Table head={["Date", "Token", "Doctor", "Type", "Status"]}>{d.appointments.map((a) => <tr key={a.id}><td>{fmtDate(a.date)} {a.time}</td><td>#{a.token}</td><td>{a.doctor_name}</td><td>{a.type === "video" ? "Video" : "In-person"}</td><td><Badge status={a.status} /></td></tr>)}</Table>}</Card></TabsContent>
        {clinical && <TabsContent value="consults"><Card>{!d.consultations.length ? <Empty /> : <Table head={["No.", "Date", "Doctor", "Diagnosis", "Status", ""]}>{d.consultations.map((c) => <tr key={c.id}><td className="font-mono text-xs">{c.number}</td><td>{fmtDate(c.created_at)}</td><td>{c.doctor_name}</td><td>{(c.diagnosis || []).join(", ") || "—"}</td><td><Badge status={c.status} /></td><td>{c.status === "completed" ? <Link className="text-[#007A99] font-semibold text-xs" to={`/prescription/${c.id}`} data-testid={`consult-view-${c.number}`}>Prescription</Link> : user.id === c.doctor_id ? <Link className="text-[#007A99] font-semibold text-xs" to={`/consultation/${c.id}`}>Continue</Link> : null}</td></tr>)}</Table>}</Card></TabsContent>}
        {clinical && <TabsContent value="lab"><Card>{!d.lab_orders.length ? <Empty /> : <Table head={["Order", "Date", "Tests", "Status", ""]}>{d.lab_orders.map((o) => <tr key={o.id}><td className="font-mono text-xs">{o.number}</td><td>{fmtDate(o.created_at)}</td><td>{o.tests.map((t) => t.name).join(", ")}{o.tests.some((t) => t.results.some((r) => r.flag)) && <Badge status="HIGH">Abnormal</Badge>}</td><td><Badge status={o.status} /></td><td>{o.status === "approved" && <Button size="sm" variant="outline" onClick={() => openPdf(`/lab/orders/${o.id}/pdf`)}><FileText size={13} /> PDF</Button>}</td></tr>)}</Table>}</Card></TabsContent>}
        <TabsContent value="invoices"><Card>{!d.invoices.length ? <Empty /> : <Table head={["Invoice", "Date", "Total", "Balance", "Status"]}>{d.invoices.map((i) => <tr key={i.id}><td className="font-mono text-xs">{i.number}</td><td>{fmtDate(i.created_at)}</td><td>{inr(i.total)}</td><td>{inr(i.balance)}</td><td><Badge status={i.status} /></td></tr>)}</Table>}</Card></TabsContent>
        {clinical && <TabsContent value="docs"><Card>{!d.documents.length ? <Empty text="No uploaded reports" /> : <Table head={["File", "Uploaded", "By", ""]}>{d.documents.map((f) => <tr key={f.id}><td>{f.name}</td><td>{fmtDate(f.created_at)}</td><td>{f.uploaded_by}</td><td><Button size="sm" variant="outline" onClick={() => viewFile(f.id).catch(() => toast.error("Could not open file"))} data-testid={`doc-open-${f.id}`}>Open</Button></td></tr>)}</Table>}</Card></TabsContent>}
      </Tabs>
      {dlg === "book" && <BookDialog open patient={p} onClose={() => setDlg("")} />}
      {dlg === "vitals" && <VitalsDialog p={p} onClose={() => setDlg("")} />}
      {dlg === "portal" && <PortalDialog p={p} onClose={() => setDlg("")} />}
    </div>
  );
}
