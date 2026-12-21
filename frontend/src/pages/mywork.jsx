import { useState } from "react";
import { LogIn, LogOut, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { api, useQ, useAct, fmtDate, fmtTime, today, errMsg } from "@/lib/api";
import { postOrQueue } from "@/lib/offline";
import { useAuth } from "@/context/authcontext";
import { PageHeader, Card, Empty, Field, Table } from "@/components/common";

export default function MyWork() {
  const { user, load } = useAuth();
  const { data: att = [] } = useQ(user.role === "founder" ? null : "/attendance/me");
  const { data: shifts = [] } = useQ(user.role === "founder" ? null : "/shifts", { start: today() });
  const [pw, setPw] = useState({ current_password: "", new_password: "" });
  const { run, busy } = useAct();
  const rec = att.find((a) => a.date === today());
  const check = async () => {
    try {
      const r = await postOrQueue("/attendance/check");
      toast.success(r.queued ? "Saved offline — will sync when you're back online" : rec ? "Checked out" : "Checked in");
      run(async () => null);
    } catch (e) { toast.error(errMsg(e)); }
  };
  return (
    <div>
      <PageHeader title="My work" sub="Attendance, shifts and account security." />
      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Today's attendance">
          <p className="text-sm text-[#475569] mb-4">{rec ? `Checked in at ${fmtTime(rec.check_in)}${rec.check_out ? ` · out at ${fmtTime(rec.check_out)}` : ""}` : "Not checked in yet"}</p>
          {!rec?.check_out && <Button onClick={check} data-testid="attendance-check-button">{rec ? <><LogOut size={14} /> Check out</> : <><LogIn size={14} /> Check in</>}</Button>}
          <p className="text-xs text-[#94A3B8] mt-3">Works offline — your check-in is queued and synced automatically.</p>
        </Card>
        <Card title="My upcoming shifts">{!shifts.length ? <Empty text="No shifts assigned" /> : <Table head={["Date", "Time"]}>{shifts.map((s) => <tr key={s.id}><td>{fmtDate(s.date)}</td><td>{s.start}–{s.end}</td></tr>)}</Table>}</Card>
        <Card title="Change password">
          <div className="space-y-3">
            <Field label="Current password"><input type="password" className="tq-input" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} data-testid="pw-current" /></Field>
            <Field label="New password (min 8 characters)"><input type="password" className="tq-input" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} data-testid="pw-new" /></Field>
            <Button disabled={busy || pw.new_password.length < 8} onClick={async () => { if (await run(() => api.post("/auth/change-password", pw), "Password changed")) setPw({ current_password: "", new_password: "" }); }} data-testid="pw-submit">Update password</Button>
          </div>
        </Card>
        <Card title="Two-step sign-in">
          <label className="flex items-center justify-between gap-4 text-sm"><span className="flex items-center gap-2"><ShieldCheck size={16} className="text-[#007A99]" /> Email a one-time code to {user.email} at each sign-in</span>
            <Switch checked={!!user.mfa_enabled} onCheckedChange={async (v) => { if (await run(() => api.post("/auth/mfa", { enabled: v }), v ? "Email OTP enabled" : "Email OTP disabled")) load(); }} data-testid="mfa-toggle" /></label>
        </Card>
        {att.length > 0 && <Card title="Attendance history" className="lg:col-span-2"><Table head={["Date", "In", "Out"]}>{att.map((a) => <tr key={a.id}><td>{fmtDate(a.date)}</td><td>{fmtTime(a.check_in)}</td><td>{a.check_out ? fmtTime(a.check_out) : "—"}</td></tr>)}</Table></Card>}
      </div>
    </div>
  );
}
