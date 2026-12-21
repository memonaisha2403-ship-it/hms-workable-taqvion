import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ShieldCheck, Stethoscope, ClipboardList, FlaskConical, Pill, Receipt, HeartPulse, UserCog, Users, Crown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, errMsg } from "@/lib/api";
import { useAuth, HOME } from "@/context/authcontext";
import { Logo, Field } from "@/components/common";
import { InstallButton } from "@/components/installapp";

const ROLES = [
  { id: "admin", label: "Hospital Admin", icon: ShieldCheck }, { id: "doctor", label: "Doctor", icon: Stethoscope },
  { id: "reception", label: "Reception", icon: ClipboardList }, { id: "lab", label: "Laboratory", icon: FlaskConical },
  { id: "pharmacy", label: "Medical / Pharmacy", icon: Pill }, { id: "billing", label: "Billing", icon: Receipt },
  { id: "nurse", label: "Nurse", icon: HeartPulse }, { id: "staff", label: "Other Staff", icon: UserCog },
];

function OtpStep({ otp, onDone }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await api.post("/auth/verify-otp", { otp_token: otp.otp_token, code }); onDone(); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-4" data-testid="otp-form">
      <p className="text-sm text-[#475569]">We sent a 6-digit code to <b>{otp.email_hint}</b>.</p>
      <input className="tq-input text-center text-xl tracking-[0.5em] font-mono" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} data-testid="otp-input" autoFocus />
      {err && <p className="text-sm text-red-600" data-testid="login-error">{err}</p>}
      <Button className="w-full h-11" disabled={busy || code.length !== 6} data-testid="otp-submit">{busy && <Loader2 className="animate-spin" size={16} />} Verify & sign in</Button>
    </form>
  );
}

function FounderSetupStep({ onDone }) {
  const [f, setF] = useState({ name: "TAQVION Founder", email: "", password: "", confirm: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    if (f.password.length < 8) return setErr("Password must be at least 8 characters");
    if (f.password !== f.confirm) return setErr("Passwords do not match");
    setBusy(true); setErr("");
    try {
      await api.post("/auth/founder-setup", { name: f.name, email: f.email, password: f.password });
      await onDone();
    } catch (x) {
      setErr(errMsg(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4" data-testid="founder-setup-form">
      <p className="text-sm text-[#475569] bg-[#E8F8FC] border border-[#12D9FF]/40 rounded-lg px-3 py-2">
        First-time setup: create the platform Founder account. This form locks permanently after saving.
      </p>
      <Field label="Founder name" req><input className="tq-input" value={f.name} onChange={set("name")} required data-testid="founder-setup-name" /></Field>
      <Field label="Founder email" req><input type="email" className="tq-input" value={f.email} onChange={set("email")} required data-testid="founder-setup-email" /></Field>
      <Field label="New password (min 8 characters)" req><input type="password" className="tq-input" value={f.password} onChange={set("password")} minLength={8} required data-testid="founder-setup-password" /></Field>
      <Field label="Confirm password" req><input type="password" className="tq-input" value={f.confirm} onChange={set("confirm")} minLength={8} required data-testid="founder-setup-confirm" /></Field>
      {err && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2" data-testid="login-error">{err}</p>}
      <Button className="w-full h-11" disabled={busy} data-testid="founder-setup-submit">{busy && <Loader2 className="animate-spin" size={16} />} Create founder account & sign in</Button>
    </form>
  );
}

export default function Login() {
  const [mode, setMode] = useState("staff");
  const [role, setRole] = useState("admin");
  const [f, setF] = useState({ hospital_code: "", email: "", password: "", uhid: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState(null);
  const [needsFounderSetup, setNeedsFounderSetup] = useState(false);
  const { load } = useAuth();
  const nav = useNavigate();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    if (mode !== "founder") return;
    let active = true;
    api.get("/auth/founder-status")
      .then((r) => { if (active) setNeedsFounderSetup(Boolean(r.data?.needs_setup)); })
      .catch(() => { if (active) setNeedsFounderSetup(false); });
    return () => { active = false; };
  }, [mode]);

  const done = async () => {
    await load();
    const me = (await api.get("/auth/me")).data;
    nav(HOME[me.user.role]);
  };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const r = mode === "patient"
        ? await api.post("/auth/patient-login", { hospital_code: f.hospital_code, uhid: f.uhid, password: f.password })
        : await api.post("/auth/login", { hospital_code: mode === "founder" ? "" : f.hospital_code, email: f.email, password: f.password, role: mode === "founder" ? "founder" : role });
      if (r.data.otp_required) setOtp(r.data); else await done();
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.1fr_1fr] bg-white">
      <section className="relative hidden lg:flex flex-col justify-between p-12 bg-[#0B1B3A] text-white overflow-hidden">
        <div className="absolute -right-24 -bottom-24 w-[28rem] h-[28rem] rounded-full border border-[#12D9FF]/20" />
        <div className="absolute -right-8 -bottom-8 w-80 h-80 rounded-full border border-[#12D9FF]/10" />
        <div className="flex items-center gap-4"><Logo size={56} /><div><p className="text-2xl font-extrabold tracking-tight">TAQVION</p><p className="text-xs tracking-[0.35em] text-[#12D9FF] font-semibold">HMS</p></div></div>
        <div className="max-w-md">
          <h1 className="text-4xl xl:text-5xl font-bold leading-tight tracking-tight">Every hospital.<br />One secure, connected workspace.</h1>
          <p className="mt-5 text-white/70 leading-relaxed">Reception, doctors, laboratory, pharmacy and billing work from the same live patient record — isolated per hospital and protected by role-based access.</p>
        </div>
        <div className="flex gap-6 text-xs text-white/60"><span>Tenant-isolated data</span><span>Encrypted transport</span><span>Full audit trail</span></div>
      </section>
      <section className="flex items-center justify-center p-5 sm:p-10 bg-[#F5F9FC] lg:bg-white">
        <div className="w-full max-w-md tq-fade">
          <div className="flex items-center gap-3 mb-8 lg:hidden"><Logo size={44} /><div><p className="text-xl font-extrabold">TAQVION</p><p className="text-[11px] tracking-[0.3em] text-[#007A99] font-semibold">HMS</p></div></div>
          <h2 className="text-2xl font-bold tracking-tight">Sign in</h2>
          <p className="text-sm text-[#475569] mt-1 mb-6">Access is limited to authorised hospital users.</p>
          <div className="grid grid-cols-3 gap-1 p-1 bg-[#F5F9FC] lg:bg-[#F5F9FC] rounded-xl mb-6 border border-[#E2E8F0]">
            {[["staff", "Hospital Staff", Users], ["patient", "Patient", HeartPulse], ["founder", "Founder", Crown]].map(([id, label, I]) => (
              <button key={id} type="button" onClick={() => { setMode(id); setErr(""); setOtp(null); }} data-testid={`login-mode-${id}`}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors ${mode === id ? "bg-white shadow-sm text-[#0B1B3A]" : "text-[#475569]"}`}>
                <I size={14} /> {label}
              </button>
            ))}
          </div>
          {otp ? <OtpStep otp={otp} onDone={done} /> : mode === "founder" && needsFounderSetup ? (
            <FounderSetupStep onDone={async () => { setNeedsFounderSetup(false); await done(); }} />
          ) : (
            <form onSubmit={submit} className="space-y-4" data-testid="login-form">
              {mode === "staff" && (
                <div className="grid grid-cols-4 gap-2" data-testid="role-selector">
                  {ROLES.map((r) => (
                    <button type="button" key={r.id} onClick={() => setRole(r.id)} data-testid={`role-${r.id}`}
                      className={`flex flex-col items-center gap-1 p-2 rounded-xl border text-[11px] font-semibold leading-tight text-center transition-colors ${role === r.id ? "border-[#12D9FF] bg-[#E8F8FC] text-[#0B1B3A]" : "border-[#E2E8F0] text-[#475569] hover:border-[#12D9FF]/50 bg-white"}`}>
                      <r.icon size={18} /> {r.label}
                    </button>
                  ))}
                </div>
              )}
              {mode !== "founder" && <Field label="Hospital code" req><input className="tq-input uppercase font-mono" value={f.hospital_code} onChange={set("hospital_code")} placeholder="e.g. DEMO01" required data-testid="login-hospital-code" /></Field>}
              {mode === "patient"
                ? <Field label="Patient ID (UHID)" req><input className="tq-input uppercase font-mono" value={f.uhid} onChange={set("uhid")} required data-testid="login-uhid" /></Field>
                : <Field label="Email" req><input type="email" className="tq-input" value={f.email} onChange={set("email")} required data-testid="login-email" /></Field>}
              <Field label="Password" req><input type="password" className="tq-input" value={f.password} onChange={set("password")} required data-testid="login-password" /></Field>
              {err && <p className="text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2" data-testid="login-error">{err}</p>}
              <Button className="w-full h-11" disabled={busy} data-testid="login-submit">{busy && <Loader2 className="animate-spin" size={16} />} Sign in{mode === "staff" ? ` as ${ROLES.find((r) => r.id === role).label}` : ""}</Button>
              <p className="text-xs text-[#94A3B8] text-center">Forgot password? Ask your hospital administrator to reset it.</p>
              <div className="flex justify-center pt-2"><InstallButton variant="ghost" className="text-[#007A99]" /></div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}
