const express = require("express");
const {
  db, founderOnly, PACKAGES, ALL_MODULES, CORE_MODULES,
  genPassword, hashPw, today, iso, newId, clean, HttpError, asyncHandler,
} = require("./core");
const { createHospital, uniqueCode } = require("./seed");

const router = express.Router();

async function founderAudit(ctx, action, hid, details = "") {
  await db.audit_logs.insertOne({
    id: newId(),
    tenant_id: null,
    user_id: ctx.user.id,
    user_name: ctx.user.name,
    role: "founder",
    action,
    entity: "hospital",
    entity_id: hid,
    details,
    created_at: iso(),
  });
}

router.get("/meta", founderOnly, (_req, res) => {
  res.json({ packages: PACKAGES, modules: ALL_MODULES.filter((m) => !CORE_MODULES.has(m)) });
});

router.get("/stats", founderOnly, asyncHandler(async (_req, res) => {
  const hs = await db.hospitals.find({}, { projection: { _id: 0, status: 1, expiry_date: 1, package: 1 } });
  const t = today();
  const byPackage = {};
  for (const p of Object.keys(PACKAGES)) {
    byPackage[p] = hs.filter((h) => h.package === p).length;
  }
  const [patients, users] = await Promise.all([
    db.patients.countDocuments({}),
    db.users.countDocuments({ role: { $nin: ["founder", "patient"] } }),
  ]);
  res.json({
    total: hs.length,
    active: hs.filter((h) => h.status === "active" && h.expiry_date >= t).length,
    inactive: hs.filter((h) => h.status !== "active").length,
    expired: hs.filter((h) => h.expiry_date < t).length,
    patients,
    users,
    by_package: byPackage,
  });
}));

router.get("/hospitals", founderOnly, asyncHandler(async (_req, res) => {
  const hs = await db.hospitals.find({}, { projection: { _id: 0, logo_b64: 0 }, sort: [["created_at", -1]] });
  for (const h of hs) {
    const [staffCount, patientCount, admin] = await Promise.all([
      db.users.countDocuments({ tenant_id: h.id, role: { $nin: ["patient"] } }),
      db.patients.countDocuments({ tenant_id: h.id }),
      db.users.findOne({ tenant_id: h.id, role: "admin" }, { _id: 0, email: 1, name: 1 }),
    ]);
    h.staff_count = staffCount;
    h.patient_count = patientCount;
    h.admin = admin;
  }
  res.json(hs);
}));

router.post("/hospitals", founderOnly, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const pkg = b.package || "Professional";
  if (!b.name || String(b.name).length < 2) throw new HttpError(400, "Hospital name required");
  if (!b.expiry_date) throw new HttpError(400, "Expiry date required");
  if (!b.admin_name || String(b.admin_name).length < 2) throw new HttpError(400, "Admin name required");
  if (!b.admin_email || String(b.admin_email).length < 5) throw new HttpError(400, "Admin email required");
  if (!PACKAGES[pkg]) throw new HttpError(400, "Unknown package");

  const code = await uniqueCode(b.name);
  const pw = genPassword();
  const { hospital } = await createHospital({ ...b, package: pkg, code }, b.admin_name, b.admin_email, pw);
  await founderAudit(req.ctx, "create_hospital", hospital.id, b.name);
  res.json({
    hospital: clean(hospital),
    credentials: { hospital_code: code, email: String(b.admin_email).toLowerCase(), password: pw },
  });
}));

router.patch("/hospitals/:hid", founderOnly, asyncHandler(async (req, res) => {
  const b = req.body || {};
  const fields = ["name", "city", "address", "phone", "email", "package", "modules", "expiry_date", "status"];
  const upd = {};
  for (const k of fields) {
    if (b[k] !== undefined && b[k] !== null) upd[k] = b[k];
  }
  if ("status" in upd && !["active", "inactive"].includes(upd.status)) throw new HttpError(400, "Invalid status");
  if (upd.package && !PACKAGES[upd.package]) throw new HttpError(400, "Unknown package");
  const h = await db.hospitals.findOneAndUpdate(
    { id: req.params.hid },
    { $set: upd },
    { projection: { _id: 0, logo_b64: 0 }, returnAfter: true },
  );
  if (!h) throw new HttpError(404, "Hospital not found");
  await founderAudit(req.ctx, "update_hospital", req.params.hid, Object.entries(upd).map(([k, v]) => `${k}=${v}`).join(", "));
  res.json(h);
}));

router.post("/hospitals/:hid/reset-admin", founderOnly, asyncHandler(async (req, res) => {
  const hid = req.params.hid;
  const h = await db.hospitals.findOne({ id: hid }, { _id: 0 });
  const admin = await db.users.findOne({ tenant_id: hid, role: "admin" }, { _id: 0 });
  if (!h || !admin) throw new HttpError(404, "Hospital admin not found");
  const pw = genPassword();
  await db.users.updateOne({ id: admin.id }, { $set: { password_hash: hashPw(pw) }, $inc: { session_version: 1 } });
  await founderAudit(req.ctx, "reset_admin_password", hid);
  res.json({ hospital_code: h.code, email: admin.email, password: pw });
}));

router.get("/audit", founderOnly, asyncHandler(async (_req, res) => {
  res.json(await db.audit_logs.find({ role: "founder" }, { projection: { _id: 0 }, sort: [["created_at", -1]], limit: 200 }));
}));

module.exports = router;
