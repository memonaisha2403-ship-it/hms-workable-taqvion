import { useEffect, useState } from "react";
import { Download, Save, DatabaseBackup, Upload } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { api, useQ, useAct, download, fmtDate, fmtTime, today } from "@/lib/api";
import { useAuth } from "@/context/authcontext";
import { PageHeader, Card, Spinner, Field, Sel, Pager, Table, Logo } from "@/components/common";

function HospitalSettings() {
  const { data } = useQ("/settings");
  const [f, setF] = useState(null);
  const { run, busy } = useAct();
  const { load } = useAuth();
  useEffect(() => { if (data && !f) setF(data); }, [data, f]);
  if (!f) return <Spinner />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const logo = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 500000) return toast.error("Logo must be under 500KB");
    const r = new FileReader();
    r.onload = () => setF({ ...f, logo_b64: r.result });
    r.readAsDataURL(file);
  };
  const save = async () => {
    const body = Object.fromEntries(["name", "address", "city", "phone", "email", "gst_number", "gst_percent", "consultation_fee", "logo_b64"].map((k) => [k, f[k]]));
    if (await run(() => api.patch("/settings", body), "Settings saved")) load();
  };
  return (
    <Card title="Hospital details (used on prescriptions, reports and invoices)">
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Hospital name" className="sm:col-span-2"><input className="tq-input" value={f.name} onChange={set("name")} data-testid="settings-name" /></Field>
        <Field label="Address"><input className="tq-input" value={f.address} onChange={set("address")} data-testid="settings-address" /></Field>
        <Field label="City"><input className="tq-input" value={f.city} onChange={set("city")} data-testid="settings-city" /></Field>
        <Field label="Phone"><input className="tq-input" value={f.phone} onChange={set("phone")} data-testid="settings-phone" /></Field>
        <Field label="Email"><input className="tq-input" value={f.email} onChange={set("email")} data-testid="settings-email" /></Field>
        <Field label="GSTIN (if applicable)"><input className="tq-input" value={f.gst_number} onChange={set("gst_number")} data-testid="settings-gstin" /></Field>
        <Field label="GST % on taxable invoices"><input type="number" min="0" max="28" className="tq-input" value={f.gst_percent} onChange={set("gst_percent")} data-testid="settings-gst" /></Field>
        <Field label="Default consultation fee (₹)"><input type="number" className="tq-input" value={f.consultation_fee} onChange={set("consultation_fee")} data-testid="settings-fee" /></Field>
        <Field label="Hospital logo (optional, else TAQVION logo is used)">
          <div className="flex items-center gap-3">{f.logo_b64 ? <img src={f.logo_b64} alt="Hospital logo" className="w-12 h-12 object-contain border rounded" /> : <Logo size={48} />}
            <label className="cursor-pointer text-sm font-semibold text-[#007A99] flex items-center gap-1"><Upload size={14} /> Upload<input type="file" accept="image/png,image/jpeg" className="hidden" onChange={logo} data-testid="settings-logo" /></label>
            {f.logo_b64 && <button className="text-xs text-red-500" onClick={() => setF({ ...f, logo_b64: "" })}>Remove</button>}</div>
        </Field>
      </div>
      <Button className="mt-5" onClick={save} disabled={busy} data-testid="settings-save"><Save size={14} /> Save settings</Button>
    </Card>
  );
}

function Reports() {
  const [f, setF] = useState({ type: "appointments", start: "", end: today() });
  const { user } = useAuth();
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <Card title="Export reports (CSV)">
        <div className="grid grid-cols-2 gap-3 mb-4">
          <Field label="Report" className="col-span-2"><Sel value={f.type} onChange={(v) => setF({ ...f, type: v })} options={["patients", "appointments", "invoices", "collections", "lab"]} testid="report-type" /></Field>
          <Field label="From"><input type="date" className="tq-input" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} data-testid="report-start" /></Field>
          <Field label="To"><input type="date" className="tq-input" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} data-testid="report-end" /></Field>
        </div>
        <Button onClick={() => download("/reports/export", `${f.type}-${today()}.csv`, f)} data-testid="report-download"><Download size={14} /> Download CSV</Button>
      </Card>
      {user.role === "admin" && (
        <Card title="Backup">
          <p className="text-sm text-[#475569] mb-4">Download a complete JSON export of this hospital's records for offline safekeeping. Store it securely — it contains patient data.</p>
          <Button variant="outline" onClick={() => download("/backup", `taqvion-backup-${today()}.json`)} data-testid="backup-download"><DatabaseBackup size={14} /> Download backup</Button>
        </Card>
      )}
    </div>
  );
}

function Audit() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data } = useQ("/audit-logs", { q, page });
  return (
    <Card title="Audit log">
      <input className="tq-input max-w-sm mb-4" placeholder="Filter by user, action or entity" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} data-testid="audit-search" />
      {!data ? <Spinner /> : <>
        <Table head={["When", "User", "Role", "Action", "Entity", "Details"]} testid="audit-table">{data.items.map((a) => <tr key={a.id}><td className="text-xs whitespace-nowrap">{fmtDate(a.created_at)} {fmtTime(a.created_at)}</td><td>{a.user_name}</td><td className="capitalize text-xs">{a.role}</td><td className="text-xs font-mono">{a.action}</td><td className="text-xs">{a.entity}</td><td className="text-xs max-w-xs truncate">{a.details}</td></tr>)}</Table>
        <Pager page={page} total={data.total} size={25} onPage={setPage} />
      </>}
    </Card>
  );
}

export default function SettingsPage() {
  return (
    <div>
      <PageHeader title="Settings & reports" sub="Hospital profile, GST, exports, backups and audit trail." />
      <Tabs defaultValue="hospital">
        <TabsList className="mb-4"><TabsTrigger value="hospital" data-testid="tab-settings-hospital">Hospital</TabsTrigger><TabsTrigger value="reports" data-testid="tab-settings-reports">Reports & backup</TabsTrigger><TabsTrigger value="audit" data-testid="tab-settings-audit">Audit log</TabsTrigger></TabsList>
        <TabsContent value="hospital"><HospitalSettings /></TabsContent>
        <TabsContent value="reports"><Reports /></TabsContent>
        <TabsContent value="audit"><Audit /></TabsContent>
      </Tabs>
    </div>
  );
}
