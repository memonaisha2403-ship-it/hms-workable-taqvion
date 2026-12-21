const crypto = require("crypto");
const express = require("express");
const multer = require("multer");
const { escapeRegex, toBuffer } = require("./db");
const {
  db, need, getCurrentCtx, CLINICAL_ROLES, today, iso, nextSeq, pad,
  audit, newId, clean, hashPw, genPassword, HttpError, asyncHandler,
} = require("./core");
const { prescriptionPdf } = require("./pdfs");
const { makeInvoice } = require("./routes_ops");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const CLINICAL_HIDDEN = new Set(["medical_history", "allergies", "current_medicines", "vitals", "vitals_history"]);
function maskClinical(p, role) {
  if (CLINICAL_ROLES.has(role)) return p;
  const out = {};
  for (const [k, v] of Object.entries(p)) if (!CLINICAL_HIDDEN.has(k)) out[k] = v;
  return out;
}

async function findDuplicates(ctx, name, mobile) {
  const digits = String(mobile || "").replace(/\D/g, "").slice(-10);
  const clauses = [];
  if (digits) clauses.push({ mobile: { $regex: `${digits}$` } });
  const trimmed = String(name || "").trim();
  if (trimmed) clauses.push({ name: { $regex: `^${escapeRegex(trimmed)}$`, $options: "i" } });
  if (!clauses.length) return [];
  return ctx.c("patients").find(
    { $or: clauses },
    { projection: { id: 1, uhid: 1, name: 1, mobile: 1, age: 1, gender: 1 }, limit: 10 },
  );
}

router.get("/patients", need("patients", "billing", "pharmacy", "lab"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const q = String(req.query.q || "");
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const f = {};
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: "i" };
    f.$or = [{ name: rx }, { mobile: rx }, { uhid: rx }];
  }
  const col = ctx.c("patients");
  const [items, total] = await Promise.all([
    col.find(f, {
      sort: [["created_at", -1]],
      skip: (page - 1) * 20,
      limit: 20,
      projection: { medical_history: 0, current_medicines: 0, vitals_history: 0 },
    }),
    col.count(f),
  ]);
  res.json({ items: items.map((p) => maskClinical(p, ctx.role)), total });
}));

router.post("/patients/check-duplicate", need("patients"), asyncHandler(async (req, res) => {
  res.json(await findDuplicates(req.ctx, req.body?.name || "", req.body?.mobile || ""));
}));

router.post("/patients", need("patients"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  const name = String(b.name || "").trim();
  const mobile = String(b.mobile || "").trim();
  if (name.length < 2) throw new HttpError(400, "Patient name is required");
  if (!/^\+?\d{10,13}$/.test(mobile)) throw new HttpError(400, "Enter a valid 10-13 digit mobile number");
  if (!b.gender) throw new HttpError(400, "Gender is required");
  const age = b.age === null || b.age === undefined || b.age === "" ? null : Number(b.age);
  if (age !== null && (Number.isNaN(age) || age < 0 || age > 130)) throw new HttpError(400, "Invalid age");

  if (!b.force) {
    const d = await findDuplicates(ctx, name, mobile);
    if (d.length) throw new HttpError(409, { message: "Possible duplicate patient found", duplicates: d });
  }
  const seq = await nextSeq(ctx.tid, "uhid");
  const vitals = b.vitals && typeof b.vitals === "object" ? b.vitals : {};
  const hasVitals = Object.values(vitals).some(Boolean);
  const p = await ctx.c("patients").insert({
    name,
    mobile,
    age,
    dob: b.dob || "",
    gender: b.gender,
    address: b.address || "",
    emergency_name: b.emergency_name || "",
    emergency_phone: b.emergency_phone || "",
    blood_group: b.blood_group || "",
    vitals,
    medical_history: b.medical_history || "",
    allergies: b.allergies || "",
    current_medicines: b.current_medicines || "",
    consent_whatsapp: Boolean(b.consent_whatsapp),
    consent_data: Boolean(b.consent_data),
    uhid: `${ctx.hospital.code}-${pad(seq, 6)}`,
    consent_at: b.consent_whatsapp || b.consent_data ? iso() : null,
    vitals_history: hasVitals ? [{ ...vitals, at: iso(), by: ctx.user.name }] : [],
  });
  await audit(ctx, "register_patient", "patient", p.id, p.uhid);
  res.json(p);
}));

router.get("/patients/:pid", need("patients"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const pid = req.params.pid;
  const p = await ctx.c("patients").get(pid, "Patient");
  const out = {
    patient: maskClinical(p, ctx.role),
    appointments: await ctx.c("appointments").find({ patient_id: pid }, { sort: [["date", -1]], limit: 50 }),
  };
  if (CLINICAL_ROLES.has(ctx.role)) {
    const [consultations, labOrders, documents] = await Promise.all([
      ctx.c("consultations").find({ patient_id: pid }, { sort: [["created_at", -1]], limit: 50 }),
      ctx.c("lab_orders").find({ patient_id: pid }, { sort: [["created_at", -1]], limit: 50 }),
      ctx.c("files").find({ patient_id: pid }, { projection: { data: 0 } }),
    ]);
    out.consultations = consultations;
    out.lab_orders = labOrders;
    out.documents = documents;
  }
  const [invoices, portalUser] = await Promise.all([
    ctx.c("invoices").find({ patient_id: pid }, { sort: [["created_at", -1]], limit: 50, projection: { items: 0, payments: 0 } }),
    db.users.findOne({ tenant_id: ctx.tid, role: "patient", patient_id: pid }),
  ]);
  out.invoices = invoices;
  out.portal_enabled = Boolean(portalUser);
  await audit(ctx, "view_patient", "patient", pid);
  res.json(out);
}));

router.patch("/patients/:pid", need("patients"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const pid = req.params.pid;
  const b = req.body || {};
  const allowed = ["name", "mobile", "age", "dob", "gender", "address", "emergency_name", "emergency_phone", "blood_group", "consent_whatsapp", "consent_data"];
  if (CLINICAL_ROLES.has(ctx.role)) allowed.push("medical_history", "allergies", "current_medicines");
  const upd = {};
  for (const k of allowed) if (k in b) upd[k] = b[k];
  if ("consent_whatsapp" in upd || "consent_data" in upd) upd.consent_at = iso();
  const p = await ctx.c("patients").update({ id: pid }, upd);
  if (!p) throw new HttpError(404, "Patient not found");
  await audit(ctx, "update_patient", "patient", pid, Object.keys(upd).join(", "));
  res.json(maskClinical(p, ctx.role));
}));

router.post("/patients/:pid/vitals", need("patients"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  if (!CLINICAL_ROLES.has(ctx.role)) throw new HttpError(403, "Only clinical staff can record vitals");
  const b = req.body || {};
  const v = {};
  for (const k of ["bp", "pulse", "temp", "spo2", "weight", "height", "rr"]) v[k] = String(b[k] || "");
  const p = await ctx.c("patients").update(
    { id: req.params.pid },
    { vitals: v },
    { $push: { vitals_history: { ...v, at: iso(), by: ctx.user.name } } },
  );
  if (!p) throw new HttpError(404, "Patient not found");
  await audit(ctx, "record_vitals", "patient", req.params.pid);
  res.json(p);
}));

router.post("/patients/:pid/documents", need("patients"), upload.single("file"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const pid = req.params.pid;
  await ctx.c("patients").get(pid, "Patient");
  const file = req.file;
  if (!file) throw new HttpError(400, "File is required");
  if (!["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(file.mimetype)) {
    throw new HttpError(400, "Only PDF or image files are allowed");
  }
  const doc = await ctx.c("files").insert({
    patient_id: pid,
    name: file.originalname,
    mime: file.mimetype,
    size: file.size,
    data: file.buffer,
    uploaded_by: ctx.user.name,
  });
  delete doc.data;
  await audit(ctx, "upload_document", "patient", pid, file.originalname);
  res.json(doc);
}));

router.get("/files/:fid", need("patients", "consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  if (!CLINICAL_ROLES.has(ctx.role)) throw new HttpError(403, "Medical documents are restricted to clinical staff");
  const f = await ctx.c("files").get(req.params.fid, "File");
  await audit(ctx, "view_document", "patient", f.patient_id, "Medical document");
  const safeName = String(f.name || "document").replace(/["\r\n]/g, "_");
  res.setHeader("Content-Type", f.mime || "application/octet-stream");
  res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
  res.send(toBuffer(f.data));
}));

router.post("/patients/:pid/portal-access", need("patients"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  if (!CLINICAL_ROLES.has(ctx.role)) {
    throw new HttpError(403, "Only the hospital admin, doctors or nurses can issue patient portal passwords");
  }
  const pid = req.params.pid;
  const p = await ctx.c("patients").get(pid, "Patient");
  const pw = req.body?.password || genPassword();
  if (String(pw).length < 8) throw new HttpError(400, "Password must be at least 8 characters");
  await db.users.updateOne(
    { tenant_id: ctx.tid, role: "patient", patient_id: pid },
    {
      $set: { password_hash: hashPw(pw), active: true, name: p.name, uhid: p.uhid, email: "" },
      $setOnInsert: { id: newId(), created_at: iso() },
      $inc: { session_version: 1 },
    },
    { upsert: true },
  );
  await audit(ctx, "portal_access", "patient", pid);
  res.json({ hospital_code: ctx.hospital.code, uhid: p.uhid, password: pw });
}));

// ---------------- Appointments & queue ----------------
router.get("/appointments", need("appointments", "consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const { date: dt = "", doctor_id = "", status = "", start = "", end = "" } = req.query;
  const f = {};
  if (start && end) f.date = { $gte: String(start), $lte: String(end) };
  else f.date = String(dt) || today();
  if (doctor_id) f.doctor_id = String(doctor_id);
  if (ctx.role === "doctor") f.doctor_id = ctx.user.id;
  if (status) f.status = String(status);
  res.json(await ctx.c("appointments").find(f, { sort: [["date", 1], ["token", 1]] }));
}));

router.post("/appointments", need("appointments"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  const p = await ctx.c("patients").get(b.patient_id, "Patient");
  const doc = await db.users.findOne({ tenant_id: ctx.tid, id: b.doctor_id, role: "doctor", active: true }, { _id: 0 });
  if (!doc) throw new HttpError(404, "Doctor not found");
  const dt = String(b.date || "");
  if (!dt || dt < today()) throw new HttpError(400, "Cannot book in the past");
  const type = b.type || "in_person";
  if (!["in_person", "video"].includes(type)) throw new HttpError(400, "Invalid type");
  const token = await nextSeq(ctx.tid, `token:${b.doctor_id}:${dt}`);
  const a = await ctx.c("appointments").insert({
    patient_id: b.patient_id,
    doctor_id: b.doctor_id,
    date: dt,
    time: b.time || "",
    type,
    walk_in: Boolean(b.walk_in),
    notes: b.notes || "",
    token,
    patient_name: p.name,
    uhid: p.uhid,
    mobile: p.mobile,
    doctor_name: doc.name,
    department_id: doc.department_id || "",
    department_name: doc.department_name || "",
    fee: doc.consultation_fee || ctx.hospital.consultation_fee || 0,
    status: b.walk_in ? "waiting" : "booked",
    booked_by: ctx.user.name,
    history: [{ status: "booked", at: iso() }],
  });
  if (b.followup_id) {
    await ctx.c("followups").update({ id: b.followup_id }, { status: "booked", appointment_id: a.id });
  }
  await audit(ctx, "book_appointment", "appointment", a.id, `${p.uhid} token ${token}`);
  res.json(a);
}));

router.patch("/appointments/:aid/status", need("appointments", "consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const st = req.body?.status;
  if (!["booked", "waiting", "in_consultation", "completed", "cancelled"].includes(st)) {
    throw new HttpError(400, "Invalid status");
  }
  const f = { id: req.params.aid };
  if (ctx.role === "doctor") f.doctor_id = ctx.user.id;
  const a = await ctx.c("appointments").update(f, { status: st }, { $push: { history: { status: st, at: iso(), by: ctx.user.name } } });
  if (!a) throw new HttpError(404, "Appointment not found");
  res.json(a);
}));

// ---------------- Consultations ----------------
const CONSULT_DEFAULTS = {
  chief_complaints: "",
  symptoms: [],
  hpi: "",
  examination: "",
  diagnosis: [],
  notes: "",
  medicines: [],
  investigations: [],
  advice: "",
  follow_up_date: "",
  vitals: {},
};

async function ownConsult(ctx, cid, draft = false) {
  const c = await ctx.c("consultations").get(cid, "Consultation");
  if (ctx.role === "doctor" && c.doctor_id !== ctx.user.id) {
    throw new HttpError(403, "Only the consulting doctor can modify this consultation");
  }
  if (draft && c.status !== "draft") throw new HttpError(400, "Consultation already completed");
  return c;
}

router.post("/consultations", need("consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  if (ctx.role !== "doctor") throw new HttpError(403, "Only doctors can start consultations");
  const a = await ctx.c("appointments").findOne({ id: req.body?.appointment_id || "", doctor_id: ctx.user.id });
  if (!a) throw new HttpError(404, "Appointment not found");
  const ex = await ctx.c("consultations").findOne({ appointment_id: a.id });
  if (ex) return res.json(clean(ex));
  const p = await ctx.c("patients").get(a.patient_id, "Patient");
  const seq = await nextSeq(ctx.tid, "consult");
  const c = await ctx.c("consultations").insert({
    ...CONSULT_DEFAULTS,
    number: `C-${pad(seq, 5)}`,
    appointment_id: a.id,
    patient_id: p.id,
    patient_name: p.name,
    uhid: p.uhid,
    doctor_id: ctx.user.id,
    doctor_name: ctx.user.name,
    type: a.type,
    status: "draft",
    vitals: p.vitals || {},
    translations: {},
  });
  await ctx.c("appointments").update({ id: a.id }, { status: "in_consultation" });
  return res.json(c);
}));

router.get("/consultations", need("consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const f = {};
  if (req.query.status) f.status = String(req.query.status);
  if (req.query.patient_id) f.patient_id = String(req.query.patient_id);
  else if (ctx.role === "doctor") f.doctor_id = ctx.user.id;
  res.json(await ctx.c("consultations").find(f, { sort: [["created_at", -1]], limit: 100 }));
}));

router.get("/consultations/:cid", need("consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const c = await ctx.c("consultations").get(req.params.cid, "Consultation");
  const [p, doctor] = await Promise.all([
    ctx.c("patients").get(c.patient_id, "Patient"),
    db.users.findOne({ tenant_id: ctx.tid, id: c.doctor_id }, { _id: 0, password_hash: 0 }),
  ]);
  res.json({ consultation: c, patient: p, doctor });
}));

router.put("/consultations/:cid", need("consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  await ownConsult(ctx, req.params.cid, true);
  const b = req.body || {};
  const upd = {};
  for (const k of Object.keys(CONSULT_DEFAULTS)) {
    upd[k] = b[k] !== undefined ? b[k] : CONSULT_DEFAULTS[k];
  }
  res.json(await ctx.c("consultations").update({ id: req.params.cid }, upd));
}));

router.post("/consultations/:cid/complete", need("consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const cid = req.params.cid;
  let c = await ownConsult(ctx, cid, true);
  if (!req.body?.approved) throw new HttpError(400, "Doctor must review and approve diagnosis and prescription");
  if (!(c.diagnosis || []).length && !c.chief_complaints) {
    throw new HttpError(400, "Add chief complaints or diagnosis before completing");
  }
  c = await ctx.c("consultations").update({ id: cid }, { status: "completed", completed_at: iso(), approved_by: ctx.user.name });
  const a = await ctx.c("appointments").update({ id: c.appointment_id }, { status: "completed" });

  const tests = (c.investigations || []).filter((i) => i.test_id);
  if (tests.length) {
    const ids = tests.map((i) => i.test_id);
    const catalog = await ctx.c("lab_tests").find({ id: { $in: ids } });
    const seq = await nextSeq(ctx.tid, "lab");
    await ctx.c("lab_orders").insert({
      number: `L-${pad(seq, 5)}`,
      patient_id: c.patient_id,
      patient_name: c.patient_name,
      uhid: c.uhid,
      consultation_id: cid,
      doctor_id: ctx.user.id,
      doctor_name: ctx.user.name,
      status: "requested",
      sample_id: "",
      tests: catalog.map((t) => ({
        test_id: t.id,
        name: t.name,
        type: t.type,
        price: t.price || 0,
        results: (t.parameters || []).map((x) => ({
          param: x.param,
          unit: x.unit,
          low: x.low ?? null,
          high: x.high ?? null,
          range: x.low !== null && x.low !== undefined ? `${x.low} - ${x.high}` : "",
          value: "",
          flag: "",
        })),
      })),
    });
  }
  const meds = c.medicines || [];
  if (meds.length) {
    await ctx.c("dispense").insert({
      consultation_id: cid,
      number: c.number,
      patient_id: c.patient_id,
      patient_name: c.patient_name,
      uhid: c.uhid,
      doctor_name: ctx.user.name,
      status: "pending",
      items: meds.map((m) => ({
        medicine_id: m.medicine_id,
        name: m.name,
        dosage: m.dosage,
        frequency: m.frequency,
        duration: m.duration,
        qty: m.qty,
      })),
    });
  }
  if (c.follow_up_date) {
    await ctx.c("followups").insert({
      patient_id: c.patient_id,
      patient_name: c.patient_name,
      uhid: c.uhid,
      doctor_id: ctx.user.id,
      doctor_name: ctx.user.name,
      date: c.follow_up_date,
      consultation_id: cid,
      status: "pending",
    });
  }
  const fee = Number(a?.fee || 0);
  if (fee > 0) {
    await makeInvoice(ctx, c.patient_id, [{ description: `Consultation - ${ctx.user.name}`, category: "consultation", qty: 1, rate: fee }], 0, false, `consultation:${cid}`);
  }
  await audit(ctx, "complete_consultation", "consultation", cid, c.number);
  res.json(c);
}));

router.get("/consultations/:cid/pdf", need("consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const c = await ctx.c("consultations").get(req.params.cid, "Consultation");
  if (c.status !== "completed") {
    throw new HttpError(400, "Prescription is available only after the doctor approves and completes the consultation");
  }
  const [p, doctor, h] = await Promise.all([
    ctx.c("patients").get(c.patient_id, "Patient"),
    db.users.findOne({ tenant_id: ctx.tid, id: c.doctor_id }, { _id: 0, password_hash: 0 }),
    db.hospitals.findOne({ id: ctx.tid }, { _id: 0 }),
  ]);
  const buf = await prescriptionPdf(h, c, p, doctor || {});
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="prescription-${c.number}.pdf"`);
  res.send(buf);
}));

const LANGS = { hi: "Hindi", gu: "Gujarati" };
function patientFacing(c) {
  return {
    diagnosis: (c.diagnosis || []).join(", "),
    advice: c.advice || "",
    medicines: (c.medicines || []).map((m) => ({
      name: m.name,
      dosage: m.dosage || "",
      frequency: m.frequency || "",
      duration: m.duration || "",
      instructions: m.instructions || "",
    })),
    follow_up: c.follow_up_date ? `Follow-up on ${c.follow_up_date}` : "",
  };
}

router.post("/consultations/:cid/translate", need("consultations"), asyncHandler(async (req, res) => {
  const lang = req.body?.lang;
  if (!LANGS[lang]) throw new HttpError(400, "Supported languages: Hindi, Gujarati");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new HttpError(503, "AI translation is not configured");
  const c = await ownConsult(req.ctx, req.params.cid);
  const src = patientFacing(c);
  try {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: "claude-sonnet-4-5",
        max_tokens: 2048,
        system: "You translate prescription text for patients. Keep medicine brand/generic names, numbers, doses and dates unchanged (you may transliterate medicine names in brackets). Return ONLY valid JSON with the same keys and structure.",
        messages: [{ role: "user", content: `Translate the values into ${LANGS[lang]}:\n${JSON.stringify(src)}` }],
      }),
    });
    if (!resp.ok) throw new Error("upstream");
    const payload = await resp.json();
    const raw = (payload.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    const out = JSON.parse(raw);
    await req.ctx.c("consultations").update({ id: req.params.cid }, { [`translations.${lang}`]: { content: out, reviewed: false, source: "ai", at: iso() } });
    res.json({ content: out, reviewed: false, source: "ai" });
  } catch {
    throw new HttpError(502, "Translation service unavailable. You can type the translation manually.");
  }
}));

router.put("/consultations/:cid/translation/:lang", need("consultations"), asyncHandler(async (req, res) => {
  const lang = req.params.lang;
  if (!LANGS[lang]) throw new HttpError(400, "Unsupported language");
  const c = await ownConsult(req.ctx, req.params.cid);
  const content = req.body?.content || patientFacing(c);
  const reviewed = Boolean(req.body?.reviewed);
  const rec = {
    content,
    reviewed,
    source: req.body?.source || "manual",
    at: iso(),
    reviewed_by: reviewed ? req.ctx.user.name : null,
  };
  await req.ctx.c("consultations").update({ id: req.params.cid }, { [`translations.${lang}`]: rec });
  await audit(req.ctx, reviewed ? "review_translation" : "save_translation", "consultation", req.params.cid, lang);
  res.json(rec);
}));

const CDS = {
  fever: ["Viral fever", "Typhoid (consider Widal/blood culture)", "Malaria (consider smear/RDT)", "Dengue (consider NS1/CBC)"],
  cough: ["Upper respiratory tract infection", "Acute bronchitis", "Allergic rhinitis with post-nasal drip"],
  headache: ["Tension-type headache", "Migraine", "Sinusitis"],
  "abdominal pain": ["Acute gastritis", "Gastroenteritis", "Acid peptic disease"],
  vomiting: ["Acute gastroenteritis", "Gastritis"],
  diarrhea: ["Acute gastroenteritis", "Food poisoning"],
  "chest pain": ["Musculoskeletal pain", "GERD", "Rule out acute coronary syndrome (ECG/troponin)"],
  breathlessness: ["Bronchial asthma", "COPD exacerbation", "Rule out heart failure"],
  "joint pain": ["Osteoarthritis", "Rheumatoid arthritis", "Gout"],
  "sore throat": ["Acute pharyngitis", "Tonsillitis"],
  "body ache": ["Viral fever", "Myalgia"],
  dizziness: ["Benign positional vertigo", "Hypotension", "Anemia"],
  "burning urination": ["Urinary tract infection"],
  rash: ["Allergic dermatitis", "Viral exanthem"],
  fatigue: ["Anemia", "Hypothyroidism", "Diabetes mellitus"],
};

router.get("/cds/suggest", need("consultations"), (req, res) => {
  const sy = String(req.query.symptoms || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const score = {};
  for (const s of sy) for (const d of CDS[s] || []) score[d] = (score[d] || 0) + 1;
  const suggestions = Object.entries(score).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([d]) => d);
  res.json({
    symptoms: Object.keys(CDS),
    suggestions,
    disclaimer: "Clinical decision support only. Suggestions are not diagnoses; the doctor must confirm.",
  });
});

router.get("/medicines/search", need("consultations", "pharmacy"), asyncHandler(async (req, res) => {
  const rx = { $regex: escapeRegex(String(req.query.q || "")), $options: "i" };
  res.json(
    await req.ctx.c("medicines").find(
      { active: true, $or: [{ name: rx }, { generic: rx }] },
      { limit: 15, projection: { id: 1, name: 1, generic: 1, form: 1, stock: 1, category: 1 } },
    ),
  );
}));

router.get("/followups", need("consultations", "appointments"), asyncHandler(async (req, res) => {
  const status = req.query.status !== undefined ? String(req.query.status) : "pending";
  const f = status ? { status } : {};
  if (req.ctx.role === "doctor") f.doctor_id = req.ctx.user.id;
  res.json(await req.ctx.c("followups").find(f, { sort: [["date", 1]], limit: 200 }));
}));

router.patch("/followups/:fid", need("consultations", "appointments"), asyncHandler(async (req, res) => {
  const st = req.body?.status;
  if (!["pending", "done", "cancelled", "booked"].includes(st)) throw new HttpError(400, "Invalid status");
  const r = await req.ctx.c("followups").update({ id: req.params.fid }, { status: st });
  if (!r) throw new HttpError(404, "Follow-up not found");
  res.json(r);
}));

// ---------------- Video consultations ----------------
router.post("/video/:aid/start", need("video"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const aid = req.params.aid;
  const a = await ctx.c("appointments").get(aid, "Appointment");
  if (a.doctor_id !== ctx.user.id) throw new HttpError(403, "Only the assigned doctor can start this video consultation");
  let room = await ctx.c("video_rooms").findOne({ appointment_id: aid, status: "active", expires_at: { $gt: iso() } });
  if (!room) {
    room = await ctx.c("video_rooms").insert({
      appointment_id: aid,
      patient_id: a.patient_id,
      patient_name: a.patient_name,
      doctor_id: a.doctor_id,
      doctor_name: a.doctor_name,
      key: crypto.randomBytes(24).toString("base64url"),
      status: "active",
      expires_at: iso(new Date(Date.now() + 12 * 3600 * 1000)),
    });
    await audit(ctx, "start_video", "appointment", aid);
  }
  res.json(clean(room));
}));

router.post("/video/rooms/:rid/end", need("video"), asyncHandler(async (req, res) => {
  const r = await req.ctx.c("video_rooms").update({ id: req.params.rid, doctor_id: req.ctx.user.id }, { status: "ended", ended_at: iso() });
  if (!r) throw new HttpError(404, "Room not found");
  res.json({ ok: true });
}));

async function roomIdentity(req, rid, k) {
  const room = await db.video_rooms.findOne({ id: rid }, { _id: 0 });
  if (!room || room.status !== "active" || room.expires_at < iso()) {
    throw new HttpError(404, "Video room is not active");
  }
  if (k && room.key && k.length === room.key.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(room.key))) {
    return { room, who: "patient" };
  }
  let ctx;
  try {
    ctx = await getCurrentCtx(req);
  } catch {
    throw new HttpError(403, "Not authorised for this room");
  }
  if (ctx.tid !== room.tenant_id) throw new HttpError(403, "Not authorised for this room");
  if (ctx.role === "patient") {
    if (ctx.user.patient_id !== room.patient_id) throw new HttpError(403, "Not authorised for this room");
    return { room, who: "patient" };
  }
  if (!ctx.perms().includes("video") || ctx.user.id !== room.doctor_id) {
    throw new HttpError(403, "Only the assigned doctor and patient can join this room");
  }
  return { room, who: "doctor" };
}

router.get("/video-room/:rid", asyncHandler(async (req, res) => {
  const { room, who } = await roomIdentity(req, req.params.rid, String(req.query.k || ""));
  res.json({ id: room.id, me: who, doctor_name: room.doctor_name, patient_name: room.patient_name, status: room.status });
}));

router.post("/video-room/:rid/signal", asyncHandler(async (req, res) => {
  const { who } = await roomIdentity(req, req.params.rid, String(req.query.k || ""));
  const kind = req.body?.kind;
  if (!["offer", "answer", "ice", "bye", "hello"].includes(kind)) throw new HttpError(400, "Invalid signal");
  await db.video_signals.insertOne({
    room_id: req.params.rid,
    from: who,
    kind,
    data: req.body?.data,
    at: iso(),
    seq: Date.now() / 1000,
  });
  res.json({ ok: true });
}));

router.get("/video-room/:rid/signal", asyncHandler(async (req, res) => {
  const { who } = await roomIdentity(req, req.params.rid, String(req.query.k || ""));
  const since = Number(req.query.since || 0);
  res.json(
    await db.video_signals.find(
      { room_id: req.params.rid, from: { $ne: who }, seq: { $gt: since } },
      { projection: { _id: 0 }, sort: [["seq", 1]], limit: 200 },
    ),
  );
}));

module.exports = router;
