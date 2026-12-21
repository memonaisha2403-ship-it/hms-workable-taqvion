import { useState } from "react";
import { UserPlus, KeyRound, Plus, Trash2 } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { api, useQ, useAct, today, fmtTime } from "@/lib/api";
import { useAuth } from "@/context/authcontext";
import { PageHeader, Card, Badge, Spinner, Empty, Field, Sel, Table } from "@/components/common";

function StaffDialog({ s, onClose, onCred }) {
  const { data: meta } = useQ("/meta/roles");
  const { data: deps = [] } = useQ("/departments");
  const [f, setF] = useState(s || { name: "", email: "", role: "doctor", phone: "", department_id: "", qualification: "", registration_no: "", consultation_fee: 0, signature_text: "", permissions: null });
  const { run, busy } = useAct();
  if (!meta) return null;
  const perms = f.permissions ?? meta.defaults[f.role] ?? [];
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const togglePerm = (m) => setF({ ...f, permissions: perms.includes(m) ? perms.filter((x) => x !== m) : [...perms, m] });
  const submit = async () => {
    const body = { ...f, consultation_fee: Number(f.consultation_fee || 0) };
    const r = await run(() => (s ? api.patch(`/staff/${s.id}`, body) : api.post("/staff", body)), s ? "Staff updated" : "Staff account created");
    if (r) { onClose(); if (!s) onCred(r.data.credentials); }
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="staff-dialog">
        <DialogHeader><DialogTitle>{s ? `Edit ${s.name}` : "Add staff member"}</DialogTitle></DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Full name" req><input className="tq-input" value={f.name} onChange={set("name")} data-testid="staff-name" /></Field>
          <Field label="Email (login)" req><input type="email" className="tq-input" disabled={!!s} value={f.email} onChange={set("email")} data-testid="staff-email" /></Field>
          <Field label="Role" req><Sel value={f.role} onChange={(v) => setF({ ...f, role: v, permissions: null })} options={meta.roles.map((r) => ({ value: r, label: r === "staff" ? "Other staff" : r[0].toUpperCase() + r.slice(1) }))} testid="staff-role" /></Field>
          <Field label="Department"><Sel value={f.department_id} onChange={set("department_id")} placeholder="None" options={deps.map((d) => ({ value: d.id, label: d.name }))} testid="staff-department" /></Field>
          <Field label="Phone"><input className="tq-input" value={f.phone} onChange={set("phone")} data-testid="staff-phone" /></Field>
          {f.role === "doctor" && <>
            <Field label="Qualifications"><input className="tq-input" value={f.qualification} onChange={set("qualification")} data-testid="staff-qualification" /></Field>
            <Field label="Registration no."><input className="tq-input" value={f.registration_no} onChange={set("registration_no")} data-testid="staff-regno" /></Field>
            <Field label="Consultation fee (₹)"><input type="number" className="tq-input" value={f.consultation_fee} onChange={set("consultation_fee")} data-testid="staff-fee" /></Field>
            <Field label="Signature text on prescription" className="sm:col-span-2"><input className="tq-input" value={f.signature_text} onChange={set("signature_text")} data-testid="staff-signature" /></Field>
          </>}
        </div>
        <div>
          <p className="text-xs font-semibold text-[#475569] mb-2">Module permissions {f.permissions ? "(custom)" : "(role default)"}</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {meta.modules.map((m) => <label key={m} className="flex items-center gap-2 text-sm capitalize border rounded-lg px-3 py-2"><Checkbox checked={perms.includes(m)} onCheckedChange={() => togglePerm(m)} data-testid={`perm-${m}`} /> {m}</label>)}
          </div>
        </div>
        <Button disabled={busy || !f.name || !f.email} onClick={submit} data-testid="staff-save">{s ? "Save" : "Create account"}</Button>
      </DialogContent>
    </Dialog>
  );
}

function StaffList() {
  const { user, hospital } = useAuth();
  const { data = [], isLoading } = useQ("/staff");
  const [edit, setEdit] = useState(null);
  const [cred, setCred] = useState(null);
  const { run } = useAct();
  const reset = async (s) => { const r = await run(() => api.post(`/staff/${s.id}/reset-password`), "Password reset"); if (r) setCred({ email: s.email, password: r.data.password }); };
  return (
    <Card title="Staff accounts" action={<Button size="sm" onClick={() => setEdit({})} data-testid="add-staff-button"><UserPlus size={14} /> Add staff</Button>}>
      {isLoading ? <Spinner /> : (
        <Table head={["Name", "Role", "Department", "Email", "MFA", "Active", ""]} testid="staff-table">
          {data.map((s) => (
            <tr key={s.id} data-testid={`staff-row-${s.email}`}>
              <td className="font-semibold">{s.name}</td><td className="capitalize">{s.role === "staff" ? "Other staff" : s.role}</td><td>{s.department_name || "—"}</td><td className="text-xs">{s.email}</td>
              <td><Switch checked={!!s.mfa_enabled} onCheckedChange={(v) => run(() => api.patch(`/staff/${s.id}`, { mfa_enabled: v }), v ? "Email OTP enabled" : "Email OTP disabled")} data-testid={`staff-mfa-${s.email}`} /></td>
              <td><Switch checked={s.active} disabled={s.id === user.id} onCheckedChange={(v) => run(() => api.patch(`/staff/${s.id}`, { active: v }), v ? "Activated" : "Deactivated")} data-testid={`staff-active-${s.email}`} /></td>
              <td><div className="flex gap-1"><Button size="sm" variant="outline" onClick={() => setEdit(s)} data-testid={`staff-edit-${s.email}`}>Edit</Button><Button size="sm" variant="outline" onClick={() => reset(s)} data-testid={`staff-reset-${s.email}`}><KeyRound size={13} /></Button></div></td>
            </tr>
          ))}
        </Table>
      )}
      {edit && <StaffDialog s={edit.id ? edit : null} onClose={() => setEdit(null)} onCred={setCred} />}
      <Dialog open={!!cred} onOpenChange={() => setCred(null)}>
        <DialogContent data-testid="staff-credentials-dialog">
          <DialogHeader><DialogTitle>Login credentials</DialogTitle></DialogHeader>
          <p className="text-sm text-[#475569]">Share securely. Shown only once.</p>
          <pre className="bg-[#F5F9FC] rounded-lg p-4 text-sm font-mono whitespace-pre-wrap" data-testid="staff-credentials-text">{cred && `Hospital code: ${hospital.code}\nEmail: ${cred.email}\nPassword: ${cred.password}`}</pre>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Departments() {
  const { data = [] } = useQ("/departments");
  const [name, setName] = useState("");
  const { run } = useAct();
  return (
    <Card title="Departments">
      <div className="flex gap-2 mb-4 max-w-md"><input className="tq-input" placeholder="New department" value={name} onChange={(e) => setName(e.target.value)} data-testid="department-name" /><Button onClick={async () => { if (await run(() => api.post("/departments", { name }), "Department added")) setName(""); }} disabled={!name} data-testid="department-add"><Plus size={14} /></Button></div>
      {data.map((d) => <div key={d.id} className="flex items-center justify-between border-b py-2 text-sm"><span>{d.name}</span><Switch checked={d.active} onCheckedChange={(v) => run(() => api.patch(`/departments/${d.id}`, { active: v }))} data-testid={`department-active-${d.name}`} /></div>)}
    </Card>
  );
}

function Attendance() {
  const [day, setDay] = useState(today());
  const { data = [] } = useQ("/attendance", { day }, { live: true });
  return (
    <Card title="Attendance">
      <input type="date" className="tq-input w-auto mb-4" value={day} onChange={(e) => setDay(e.target.value)} data-testid="attendance-date" />
      {!data.length ? <Empty text="No check-ins" /> : <Table head={["Staff", "Role", "Check in", "Check out"]}>{data.map((a) => <tr key={a.id}><td>{a.user_name}</td><td className="capitalize">{a.role}</td><td>{fmtTime(a.check_in)}</td><td>{a.check_out ? fmtTime(a.check_out) : <Badge status="active">On duty</Badge>}</td></tr>)}</Table>}
    </Card>
  );
}

function Shifts() {
  const { data: staff = [] } = useQ("/staff");
  const { data = [] } = useQ("/shifts", { start: today() });
  const [f, setF] = useState({ user_id: "", date: today(), start: "09:00", end: "17:00", label: "Day" });
  const { run } = useAct();
  return (
    <Card title="Shift schedule (next 7 days)">
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 mb-4">
        <Sel className="col-span-2" value={f.user_id} onChange={(v) => setF({ ...f, user_id: v })} placeholder="Staff" options={staff.map((s) => ({ value: s.id, label: s.name }))} testid="shift-staff" />
        <input type="date" className="tq-input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} data-testid="shift-date" />
        <input type="time" className="tq-input" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} data-testid="shift-start" />
        <input type="time" className="tq-input" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} data-testid="shift-end" />
        <Button disabled={!f.user_id} onClick={() => run(() => api.post("/shifts", f), "Shift added")} data-testid="shift-add">Add shift</Button>
      </div>
      {!data.length ? <Empty text="No shifts scheduled" /> : <Table head={["Date", "Staff", "Role", "Time", ""]}>{data.map((s) => <tr key={s.id}><td>{s.date}</td><td>{s.user_name}</td><td className="capitalize">{s.role}</td><td>{s.start}–{s.end}</td><td><Button size="sm" variant="ghost" onClick={() => run(() => api.delete(`/shifts/${s.id}`), "Shift removed")} data-testid={`shift-delete-${s.id}`}><Trash2 size={13} /></Button></td></tr>)}</Table>}
    </Card>
  );
}

export default function Staff() {
  return (
    <div>
      <PageHeader title="Staff & departments" sub="Accounts, roles, permissions, attendance and shifts." />
      <Tabs defaultValue="staff">
        <TabsList className="mb-4 flex-wrap h-auto"><TabsTrigger value="staff" data-testid="tab-staff">Staff</TabsTrigger><TabsTrigger value="departments" data-testid="tab-departments">Departments</TabsTrigger><TabsTrigger value="attendance" data-testid="tab-attendance">Attendance</TabsTrigger><TabsTrigger value="shifts" data-testid="tab-shifts">Shifts</TabsTrigger></TabsList>
        <TabsContent value="staff"><StaffList /></TabsContent>
        <TabsContent value="departments"><Departments /></TabsContent>
        <TabsContent value="attendance"><Attendance /></TabsContent>
        <TabsContent value="shifts"><Shifts /></TabsContent>
      </Tabs>
    </div>
  );
}
