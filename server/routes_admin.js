const express = require("express");
const { escapeRegex } = require("./db");
const {
  db, need, anyStaff, ROLES, ROLE_DEFAULTS, ALL_MODULES, CORE_MODULES,
  genPassword, hashPw, today, addDays, iso, round2, audit, clean, HttpError, asyncHandler,
} = require("./core");

const router = express.Router();

const staffQ = (ctx) => ({ tenant_id: ctx.tid, role: { $nin: ["patient", "founder"] } });

async function deptName(ctx, did) {
  if (!did) return "";
  const d = await ctx.c("departments").findOne({ id: did });
  if (!d) throw new HttpError(400, "Unknown department");
  return d.name;
}

router.get("/meta/roles", anyStaff, (req, res) => {
  const ctx = req.ctx;
  res.json({
    roles: ROLES,
    defaults: ROLE_DEFAULTS,
    modules: ALL_MODULES.filter((m) => (ctx.hospital.modules || []).includes(m) || CORE_MODULES.has(m)),
  });
});

router.get("/staff", need("staff"), asyncHandler(async (req, res) => {
  res.json(await db.users.find(staffQ(req.ctx), { projection: { _id: 0, password_hash: 0 }, sort: [["name", 1]], limit: 2000 }));
}));

router.post("/staff", need("staff"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  if (!b.name || String(b.name).length < 2) throw new HttpError(400, "Name is required");
  if (!b.email || String(b.email).length < 5) throw new HttpError(400, "Email is required");
  if (!ROLES.includes(b.role)) throw new HttpError(400, "Invalid role");
  const email = String(b.email).trim().toLowerCase();
  if (await db.users.findOne({ tenant_id: ctx.tid, email })) {
    throw new HttpError(400, "A staff account with this email already exists");
  }
  const pw = b.password || genPassword();
  if (String(pw).length < 8) throw new HttpError(400, "Password must be at least 8 characters");
  const data = {
    name: b.name,
    email,
    role: b.role,
    phone: b.phone || "",
    department_id: b.department_id || "",
    department_name: await deptName(ctx, b.department_id || ""),
    qualification: b.qualification || "",
    registration_no: b.registration_no || "",
    consultation_fee: Number(b.consultation_fee || 0),
    signature_text: b.signature_text || "",
    permissions: b.permissions !== undefined ? b.permissions : null,
    password_hash: hashPw(pw),
    active: true,
    mfa_enabled: false,
    session_version: 0,
  };
  const u = await ctx.c("users").insert(data);
  await audit(ctx, "create_staff", "user", u.id, `${b.name} (${b.role})`);
  res.json({ user: clean(u), credentials: { hospital_code: ctx.hospital.code, email, password: pw } });
}));

router.patch("/staff/:uid", need("staff"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const uid = req.params.uid;
  const b = req.body || {};
  const allowed = ["name", "role", "phone", "department_id", "qualification", "registration_no", "consultation_fee", "signature_text", "permissions", "active", "mfa_enabled"];
  const upd = {};
  for (const k of allowed) {
    if (b[k] !== undefined && b[k] !== null) upd[k] = b[k];
  }
  if ("role" in upd && !ROLES.includes(upd.role)) throw new HttpError(400, "Invalid role");
  if (uid === ctx.user.id && (upd.active === false || (upd.role !== undefined && upd.role !== "admin"))) {
    throw new HttpError(400, "You cannot deactivate or demote your own account");
  }
  if ("department_id" in upd) upd.department_name = await deptName(ctx, upd.department_id);
  const bump = "role" in upd || "permissions" in upd || upd.active === false;
  const raw = bump ? { $inc: { session_version: 1 } } : {};
  const u = await db.users.findOneAndUpdate(
    { ...staffQ(ctx), id: uid },
    { $set: upd, ...raw },
    { projection: { _id: 0, password_hash: 0 }, returnAfter: true },
  );
  if (!u) throw new HttpError(404, "Staff not found");
  await audit(ctx, "update_staff", "user", uid, Object.keys(upd).join(", "));
  res.json(u);
}));

router.post("/staff/:uid/reset-password", need("staff"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const uid = req.params.uid;
  const pw = genPassword();
  const r = await db.users.updateOne(
    { ...staffQ(ctx), id: uid },
    { $set: { password_hash: hashPw(pw) }, $inc: { session_version: 1 } },
  );
  if (!r.matchedCount) throw new HttpError(404, "Staff not found");
  await audit(ctx, "reset_password", "user", uid);
  res.json({ password: pw });
}));

router.get("/doctors", anyStaff, asyncHandler(async (req, res) => {
  res.json(
    await db.users.find(
      { tenant_id: req.ctx.tid, role: "doctor", active: true },
      { projection: { _id: 0, id: 1, name: 1, department_id: 1, department_name: 1, consultation_fee: 1, qualification: 1 }, limit: 500 },
    ),
  );
}));

router.get("/departments", anyStaff, asyncHandler(async (req, res) => {
  res.json(await req.ctx.c("departments").find({}, { sort: [["name", 1]] }));
}));

router.post("/departments", need("staff"), asyncHandler(async (req, res) => {
  const name = String(req.body?.name || "").trim();
  if (name.length < 2) throw new HttpError(400, "Department name required");
  res.json(await req.ctx.c("departments").insert({ name, active: true }));
}));

router.patch("/departments/:did", need("staff"), asyncHandler(async (req, res) => {
  const upd = {};
  if ("name" in (req.body || {})) upd.name = req.body.name;
  if ("active" in (req.body || {})) upd.active = req.body.active;
  const d = await req.ctx.c("departments").update({ id: req.params.did }, upd);
  if (!d) throw new HttpError(404, "Department not found");
  res.json(d);
}));

router.post("/attendance/check", anyStaff, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const col = ctx.c("attendance");
  const rec = await col.findOne({ user_id: ctx.user.id, date: today() });
  if (!rec) {
    return res.json(await col.insert({
      user_id: ctx.user.id,
      user_name: ctx.user.name,
      role: ctx.role,
      date: today(),
      check_in: iso(),
      check_out: null,
    }));
  }
  if (rec.check_out) throw new HttpError(400, "Already checked out today");
  return res.json(await col.update({ id: rec.id }, { check_out: iso() }));
}));

router.get("/attendance/me", anyStaff, asyncHandler(async (req, res) => {
  res.json(await req.ctx.c("attendance").find({ user_id: req.ctx.user.id }, { sort: [["date", -1]], limit: 30 }));
}));

router.get("/attendance", need("staff"), asyncHandler(async (req, res) => {
  const day = String(req.query.day || "") || today();
  res.json(await req.ctx.c("attendance").find({ date: day }, { sort: [["check_in", 1]] }));
}));

router.get("/shifts", anyStaff, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const s = String(req.query.start || "") || today();
  const end = addDays(s, 7);
  const f = { date: { $gte: s, $lt: end } };
  if (!ctx.perms().includes("staff")) f.user_id = ctx.user.id;
  res.json(await ctx.c("shifts").find(f, { sort: [["date", 1], ["start", 1]] }));
}));

router.post("/shifts", need("staff"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  const u = await db.users.findOne({ ...staffQ(ctx), id: b.user_id }, { _id: 0, name: 1, role: 1 });
  if (!u) throw new HttpError(404, "Staff not found");
  res.json(await ctx.c("shifts").insert({
    user_id: b.user_id,
    date: b.date,
    start: b.start,
    end: b.end,
    label: b.label || "",
    user_name: u.name,
    role: u.role,
  }));
}));

router.delete("/shifts/:sid", need("staff"), asyncHandler(async (req, res) => {
  if (!(await req.ctx.c("shifts").delete({ id: req.params.sid }))) throw new HttpError(404, "Shift not found");
  res.json({ ok: true });
}));

const SETTINGS_FIELDS = ["name", "address", "city", "phone", "email", "gst_number", "gst_percent", "consultation_fee", "logo_b64"];

function validateLogo(value) {
  if (!value) return;
  if (String(value).length > 700000) throw new HttpError(400, "Logo must be under 500KB");
  const idx = String(value).indexOf(",");
  if (idx < 0) throw new HttpError(400, "Logo must be a valid PNG or JPEG image");
  const prefix = value.slice(0, idx);
  const encoded = value.slice(idx + 1);
  if (prefix !== "data:image/png;base64" && prefix !== "data:image/jpeg;base64") {
    throw new HttpError(400, "Logo must be a valid PNG or JPEG image");
  }
  const buf = Buffer.from(encoded, "base64");
  const isPng = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if ((prefix.includes("png") && !isPng) || (prefix.includes("jpeg") && !isJpg)) {
    throw new HttpError(400, "Logo must be a valid PNG or JPEG image");
  }
}

router.get("/settings", anyStaff, asyncHandler(async (req, res) => {
  res.json(await db.hospitals.findOne({ id: req.ctx.tid }, { _id: 0 }));
}));

router.patch("/settings", need("settings"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  const upd = {};
  for (const k of SETTINGS_FIELDS) if (k in b) upd[k] = b[k];
  if ("gst_percent" in upd) {
    upd.gst_percent = Number(upd.gst_percent || 0);
    if (Number.isNaN(upd.gst_percent) || upd.gst_percent < 0 || upd.gst_percent > 28) {
      throw new HttpError(400, "GST must be between 0 and 28%");
    }
  }
  if ("consultation_fee" in upd) upd.consultation_fee = Number(upd.consultation_fee || 0);
  if ("logo_b64" in upd) validateLogo(upd.logo_b64);
  await db.hospitals.updateOne({ id: ctx.tid }, { $set: upd });
  await audit(ctx, "update_settings", "hospital", ctx.tid, Object.keys(upd).filter((k) => k !== "logo_b64").join(", "));
  res.json(await db.hospitals.findOne({ id: ctx.tid }, { _id: 0 }));
}));

router.get("/audit-logs", need("staff", "reports"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const q = String(req.query.q || "");
  const f = { tenant_id: ctx.tid };
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: "i" };
    f.$or = [{ action: rx }, { user_name: rx }, { entity: rx }];
  }
  const [total, items] = await Promise.all([
    db.audit_logs.countDocuments(f),
    db.audit_logs.find(f, { projection: { _id: 0 }, sort: [["created_at", -1]], skip: (page - 1) * 25, limit: 25 }),
  ]);
  res.json({ items, total });
}));

function dateRange(rng) {
  const end = today();
  const count = rng === "day" ? 1 : rng === "month" ? 30 : 7;
  const out = [];
  for (let i = count - 1; i >= 0; i--) out.push(addDays(end, -i));
  return out;
}

router.get("/dashboard", need("dashboard"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const days = dateRange(String(req.query.range || "week"));
  const start = days[0];
  const t = today();

  const [
    payments,
    apptsInRange,
    invsInRange,
    dueInvs,
    meds,
    present,
    totalPatients,
    todayRegs,
    todayAppts,
    doctorsTotal,
    pendingConsults,
    labPending,
  ] = await Promise.all([
    ctx.c("payments").find({ date: { $gte: start } }),
    ctx.c("appointments").find({ date: { $gte: start, $lte: t } }),
    ctx.c("invoices").find({ created_at: { $gte: start } }),
    ctx.c("invoices").find({ balance: { $gt: 0 } }),
    ctx.c("medicines").find({ active: true }, { projection: { stock: 1, reorder_level: 1, mrp: 1 } }),
    ctx.c("attendance").find({ date: t, role: "doctor" }, { projection: { user_id: 1 } }),
    ctx.c("patients").count(),
    ctx.c("patients").count({ created_at: { $gte: t } }),
    ctx.c("appointments").count({ date: t }),
    db.users.countDocuments({ tenant_id: ctx.tid, role: "doctor", active: true }),
    ctx.c("appointments").count({ date: t, status: { $in: ["waiting", "in_consultation"] } }),
    ctx.c("lab_orders").count({ status: { $ne: "approved" } }),
  ]);

  const payMap = {};
  for (const p of payments) {
    payMap[p.date] = (payMap[p.date] || 0) + Number(p.amount || 0);
  }
  const vMap = {};
  const deptMap = {};
  for (const a of apptsInRange) {
    if (a.status !== "cancelled") vMap[a.date] = (vMap[a.date] || 0) + 1;
    const dn = a.department_name || "Unassigned";
    if (!deptMap[dn]) deptMap[dn] = { name: dn, total: 0, completed: 0 };
    deptMap[dn].total += 1;
    if (a.status === "completed") deptMap[dn].completed += 1;
  }
  const catMap = {};
  for (const inv of invsInRange) {
    for (const it of inv.items || []) {
      const cn = it.category || "other";
      catMap[cn] = (catMap[cn] || 0) + Number(it.amount || 0);
    }
  }
  const outstanding = round2(dueInvs.reduce((s, i) => s + Number(i.balance || 0), 0));
  const revenue = round2(Object.values(payMap).reduce((s, v) => s + v, 0));

  res.json({
    total_patients: totalPatients,
    today_registrations: todayRegs,
    today_appointments: todayAppts,
    doctors_total: doctorsTotal,
    doctors_available: present.length,
    pending_consultations: pendingConsults,
    lab_pending: labPending,
    low_stock: meds.filter((m) => (m.stock || 0) <= (m.reorder_level || 0)).length,
    stock_value: round2(meds.reduce((s, m) => s + (m.stock || 0) * (m.mrp || 0), 0)),
    revenue,
    outstanding,
    outstanding_count: dueInvs.length,
    series: days.map((d) => ({ date: d.slice(5), visits: vMap[d] || 0, revenue: round2(payMap[d] || 0) })),
    departments: Object.values(deptMap),
    revenue_by_category: Object.entries(catMap).map(([name, value]) => ({ name, value: round2(value) })),
  });
}));

const REPORTS = {
  patients: ["patients", ["uhid", "name", "mobile", "gender", "age", "blood_group", "created_at"], "created_at"],
  appointments: ["appointments", ["date", "token", "patient_name", "uhid", "doctor_name", "department_name", "status", "type"], "date"],
  invoices: ["invoices", ["number", "created_at", "patient_name", "uhid", "total", "paid", "balance", "status"], "created_at"],
  collections: ["payments", ["date", "invoice_number", "patient_name", "method", "amount"], "date"],
  lab: ["lab_orders", ["number", "created_at", "patient_name", "doctor_name", "status"], "created_at"],
};

const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

router.get("/reports/export", need("reports"), asyncHandler(async (req, res) => {
  const type = String(req.query.type || "");
  const start = String(req.query.start || "");
  const end = String(req.query.end || "");
  if (!REPORTS[type]) throw new HttpError(400, "Unknown report");
  const [coll, cols, dfield] = REPORTS[type];
  const f = {};
  if (start || end) {
    f[dfield] = { ...(start ? { $gte: start } : {}), ...(end ? { $lte: end + "~" } : {}) };
  }
  const rows = await req.ctx.c(coll).find(f, { sort: [[dfield, -1]] });
  const lines = [cols.map(csvCell).join(",")];
  for (const r of rows) lines.push(cols.map((c) => csvCell(r[c])).join(","));
  await audit(req.ctx, "export_report", type);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename=${type}-${today()}.csv`);
  res.send(lines.join("\r\n"));
}));

router.get("/backup", need("settings"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  if (ctx.role !== "admin") throw new HttpError(403, "Admin only");
  const out = {};
  const colls = ["patients", "appointments", "consultations", "lab_orders", "invoices", "payments", "medicines", "suppliers", "departments", "followups", "communications"];
  for (const c of colls) out[c] = await ctx.c(c).find();
  await audit(ctx, "backup_export", "hospital", ctx.tid);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename=taqvion-backup-${ctx.hospital.code}-${today()}.json`);
  res.send(JSON.stringify(out));
}));

router.get("/notifications", anyStaff, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const p = ctx.perms();
  const out = [];
  const t = today();
  if (p.includes("appointments") || p.includes("consultations")) {
    const f = { date: t, status: "waiting" };
    if (ctx.role === "doctor") f.doctor_id = ctx.user.id;
    const n = await ctx.c("appointments").count(f);
    if (n) out.push({ type: "queue", text: `${n} patient(s) waiting in queue`, link: ctx.role === "doctor" ? "/doctor" : "/appointments" });
  }
  if (p.includes("consultations")) {
    const n = await ctx.c("followups").count({ doctor_id: ctx.user.id, status: "pending", date: { $lte: t } });
    if (n) out.push({ type: "followup", text: `${n} follow-up(s) due`, link: "/doctor" });
  }
  if (p.includes("lab")) {
    const n = await ctx.c("lab_orders").count({ status: { $in: ["requested", "collected", "resulted"] } });
    if (n) out.push({ type: "lab", text: `${n} lab order(s) pending`, link: "/lab" });
  }
  if (p.includes("pharmacy")) {
    const meds = await ctx.c("medicines").find({ active: true }, { projection: { stock: 1, reorder_level: 1 } });
    const low = meds.filter((m) => (m.stock || 0) <= (m.reorder_level || 0)).length;
    if (low) out.push({ type: "stock", text: `${low} medicine(s) low on stock`, link: "/pharmacy" });
    const disp = await ctx.c("dispense").count({ status: "pending" });
    if (disp) out.push({ type: "dispense", text: `${disp} prescription(s) to dispense`, link: "/pharmacy" });
  }
  if (p.includes("communications")) {
    const n = await ctx.c("messages").count({ from: "patient", read: false });
    if (n) out.push({ type: "message", text: `${n} unread patient message(s)`, link: "/communications" });
  }
  res.json(out);
}));

module.exports = router;
