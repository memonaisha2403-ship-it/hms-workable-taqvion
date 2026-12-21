import { useState } from "react";
import { Building2, CheckCircle2, XCircle, Clock, Users, Plus, KeyRound, Copy } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { api, useQ, useAct, fmtDate, today } from "@/lib/api";
import { PageHeader, Card, Stat, Badge, Spinner, Empty, Field, Sel, Table } from "@/components/common";

const plusYear = () => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d.toLocaleDateString("en-CA"); };

function CredBox({ cred, onClose }) {
  const text = `TAQVION HMS login\nHospital code: ${cred.hospital_code}\nEmail: ${cred.email}\nPassword: ${cred.password}`;
  return (
    <Dialog open={!!cred} onOpenChange={onClose}>
      <DialogContent data-testid="credentials-dialog">
        <DialogHeader><DialogTitle>Hospital admin credentials</DialogTitle></DialogHeader>
        <p className="text-sm text-[#475569]">Share these securely with the hospital owner. The password is shown only once.</p>
        <pre className="bg-[#F5F9FC] border rounded-lg p-4 text-sm font-mono whitespace-pre-wrap" data-testid="credentials-text">{text}</pre>
        <Button onClick={() => { navigator.clipboard.writeText(text); toast.success("Copied"); }} data-testid="credentials-copy"><Copy size={14} /> Copy</Button>
      </DialogContent>
    </Dialog>
  );
}

function HospitalDialog({ open, onClose, edit, meta, onCreated }) {
  const [f, setF] = useState(edit || { name: "", city: "", address: "", phone: "", email: "", package: "Professional", modules: meta.packages.Professional, expiry_date: plusYear(), admin_name: "", admin_email: "" });
  const { run, busy } = useAct();
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const toggle = (m) => setF({ ...f, modules: f.modules.includes(m) ? f.modules.filter((x) => x !== m) : [...f.modules, m] });
  const submit = async (e) => {
    e.preventDefault();
    const r = await run(() => (edit ? api.patch(`/founder/hospitals/${edit.id}`, f) : api.post("/founder/hospitals", f)), edit ? "Hospital updated" : "Hospital created");
    if (r) { onClose(); if (!edit) onCreated(r.data.credentials); }
  };
  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="hospital-dialog">
        <DialogHeader><DialogTitle>{edit ? `Edit ${edit.name}` : "Register new hospital"}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Hospital name" req className="sm:col-span-2"><input className="tq-input" required value={f.name} onChange={set("name")} data-testid="hd-name" /></Field>
            <Field label="City"><input className="tq-input" value={f.city} onChange={set("city")} data-testid="hd-city" /></Field>
            <Field label="Phone"><input className="tq-input" value={f.phone} onChange={set("phone")} data-testid="hd-phone" /></Field>
            <Field label="Address" className="sm:col-span-2"><input className="tq-input" value={f.address} onChange={set("address")} data-testid="hd-address" /></Field>
            <Field label="Package" req><Sel value={f.package} onChange={(v) => setF({ ...f, package: v, modules: meta.packages[v] })} options={Object.keys(meta.packages)} testid="hd-package" /></Field>
            <Field label="Subscription expiry" req><input type="date" className="tq-input" required value={f.expiry_date} onChange={set("expiry_date")} data-testid="hd-expiry" /></Field>
            {!edit && <Field label="Admin name" req><input className="tq-input" required value={f.admin_name} onChange={set("admin_name")} data-testid="hd-admin-name" /></Field>}
            {!edit && <Field label="Admin email" req><input type="email" className="tq-input" required value={f.admin_email} onChange={set("admin_email")} data-testid="hd-admin-email" /></Field>}
          </div>
          <div>
            <p className="text-xs font-semibold text-[#475569] mb-2">Enabled modules</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {meta.modules.map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm capitalize border rounded-lg px-3 py-2"><Checkbox checked={f.modules.includes(m)} onCheckedChange={() => toggle(m)} data-testid={`hd-module-${m}`} /> {m}</label>
              ))}
            </div>
          </div>
          <Button className="w-full" disabled={busy} data-testid="hd-submit">{edit ? "Save changes" : "Create hospital & generate credentials"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function Founder() {
  const { data: stats } = useQ("/founder/stats");
  const { data: meta } = useQ("/founder/meta");
  const { data: hs, isLoading } = useQ("/founder/hospitals");
  const [dlg, setDlg] = useState(null);
  const [cred, setCred] = useState(null);
  const { run } = useAct();
  const t = today();
  const toggle = (h) => run(() => api.patch(`/founder/hospitals/${h.id}`, { status: h.status === "active" ? "inactive" : "active" }), h.status === "active" ? "Hospital deactivated" : "Hospital activated");
  const reset = async (h) => { const r = await run(() => api.post(`/founder/hospitals/${h.id}/reset-admin`), "New admin password generated"); if (r) setCred(r.data); };

  return (
    <div>
      <PageHeader title="Hospitals" sub="Register hospitals, manage subscriptions, modules and access credentials.">
        <Button onClick={() => setDlg({})} disabled={!meta} data-testid="add-hospital-button"><Plus size={16} /> Register hospital</Button>
      </PageHeader>
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
        <Stat label="Hospitals" value={stats?.total ?? "–"} icon={Building2} testid="stat-hospitals" />
        <Stat label="Active" value={stats?.active ?? "–"} icon={CheckCircle2} testid="stat-active" />
        <Stat label="Deactivated" value={stats?.inactive ?? "–"} icon={XCircle} testid="stat-inactive" />
        <Stat label="Expired" value={stats?.expired ?? "–"} icon={Clock} testid="stat-expired" />
        <Stat label="Staff users" value={stats?.users ?? "–"} icon={Users} hint={`${stats?.patients ?? 0} patients platform-wide`} testid="stat-users" />
      </div>
      <Card title="All hospitals">
        {isLoading ? <Spinner /> : !hs?.length ? <Empty text="No hospitals yet" /> : (
          <Table head={["Hospital", "Code", "Package", "Status", "Expiry", "Usage", "Admin", ""]} testid="hospitals-table">
            {hs.map((h) => {
              const expired = h.expiry_date < t;
              return (
                <tr key={h.id} data-testid={`hospital-row-${h.code}`}>
                  <td><p className="font-semibold">{h.name}</p><p className="text-xs text-[#94A3B8]">{h.city}</p></td>
                  <td className="font-mono text-xs">{h.code}</td>
                  <td>{h.package}<p className="text-xs text-[#94A3B8]">{h.modules.length} modules</p></td>
                  <td><Badge status={h.status !== "active" ? "inactive" : expired ? "expired" : "active"} testid={`hospital-status-${h.code}`} /></td>
                  <td className="whitespace-nowrap">{fmtDate(h.expiry_date)}</td>
                  <td className="text-xs">{h.staff_count} staff · {h.patient_count} patients</td>
                  <td className="text-xs">{h.admin?.email}</td>
                  <td>
                    <div className="flex gap-1 justify-end">
                      <Button size="sm" variant="outline" onClick={() => setDlg(h)} data-testid={`hospital-edit-${h.code}`}>Edit</Button>
                      <Button size="sm" variant="outline" onClick={() => toggle(h)} data-testid={`hospital-toggle-${h.code}`}>{h.status === "active" ? "Deactivate" : "Activate"}</Button>
                      <Button size="sm" variant="outline" onClick={() => reset(h)} title="Reset admin password" data-testid={`hospital-reset-${h.code}`}><KeyRound size={14} /></Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
      {dlg && meta && <HospitalDialog open onClose={() => setDlg(null)} edit={dlg.id ? dlg : null} meta={meta} onCreated={setCred} />}
      {cred && <CredBox cred={cred} onClose={() => setCred(null)} />}
    </div>
  );
}
