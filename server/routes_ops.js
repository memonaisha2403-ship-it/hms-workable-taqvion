const crypto = require("crypto");
const express = require("express");
const { escapeRegex } = require("./db");
const {
  db, need, anyStaff, patientOnly, TenantCollection,
  today, addDays, iso, nextSeq, pad, round2, audit, clean, HttpError, asyncHandler,
} = require("./core");
const { labPdf, invoicePdf, prescriptionPdf } = require("./pdfs");

const router = express.Router();
const METHODS = new Set(["cash", "upi", "card", "netbanking", "insurance", "other"]);

// ---------------- Billing ----------------
async function makeInvoice(ctx, patientId, items, discount = 0, applyGst = false, source = "manual") {
  const p = await ctx.c("patients").get(patientId, "Patient");
  const lines = [];
  for (const it of items || []) {
    const qty = Number(it.qty || 1);
    const rate = Number(it.rate || 0);
    if (qty <= 0 || rate < 0 || Number.isNaN(qty) || Number.isNaN(rate)) {
      throw new HttpError(400, "Invalid item quantity or rate");
    }
    lines.push({
      description: it.description || "Service",
      category: it.category || "other",
      qty,
      rate,
      amount: round2(qty * rate),
    });
  }
  if (!lines.length) throw new HttpError(400, "Add at least one item");
  const sub = round2(lines.reduce((s, x) => s + x.amount, 0));
  const disc = Math.min(Math.max(Number(discount || 0), 0), sub);
  const gp = applyGst ? Number(ctx.hospital.gst_percent || 0) : 0;
  const gst = round2(((sub - disc) * gp) / 100);
  const total = round2(sub - disc + gst);
  const seq = await nextSeq(ctx.tid, "invoice");
  return ctx.c("invoices").insert({
    number: `INV-${pad(seq, 6)}`,
    patient_id: p.id,
    patient_name: p.name,
    uhid: p.uhid,
    mobile: p.mobile,
    items: lines,
    subtotal: sub,
    discount: disc,
    gst_percent: gp,
    gst_amount: gst,
    total,
    paid: 0,
    balance: total,
    status: "unpaid",
    payments: [],
    source,
    created_by: ctx.user.name,
  });
}

router.get("/invoices", need("billing"), asyncHandler(async (req, res) => {
  const status = String(req.query.status || "");
  const q = String(req.query.q || "");
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const f = {};
  if (status) f.status = status;
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: "i" };
    f.$or = [{ patient_name: rx }, { uhid: rx }, { number: rx }, { mobile: rx }];
  }
  const col = req.ctx.c("invoices");
  const [items, total] = await Promise.all([
    col.find(f, { sort: [["created_at", -1]], skip: (page - 1) * 20, limit: 20 }),
    col.count(f),
  ]);
  res.json({ items, total });
}));

router.post("/invoices", need("billing"), asyncHandler(async (req, res) => {
  const b = req.body || {};
  const inv = await makeInvoice(req.ctx, b.patient_id, b.items, b.discount, b.apply_gst);
  await audit(req.ctx, "create_invoice", "invoice", inv.id, inv.number);
  res.json(inv);
}));

router.get("/invoices/:iid", need("billing"), asyncHandler(async (req, res) => {
  res.json(await req.ctx.c("invoices").get(req.params.iid, "Invoice"));
}));

router.post("/invoices/:iid/payments", need("billing"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  if (!METHODS.has(b.method)) throw new HttpError(400, "Invalid payment method");
  const amt = round2(b.amount);
  if (amt <= 0) throw new HttpError(400, "Amount must be greater than zero");
  const inv = await ctx.c("invoices").get(req.params.iid, "Invoice");
  if (amt > inv.balance + 0.001) throw new HttpError(400, `Amount exceeds balance due (${inv.balance})`);
  const rec = { amount: amt, method: b.method, reference: b.reference || "", date: iso(), by: ctx.user.name };
  const paid = round2(inv.paid + amt);
  const bal = Math.max(0, round2(inv.total - paid));
  const updated = await ctx.c("invoices").update(
    { id: req.params.iid, balance: { $gte: amt - 0.001 } },
    { paid, balance: bal, status: bal <= 0 ? "paid" : "partial" },
    { $push: { payments: rec } },
  );
  if (!updated) throw new HttpError(409, "Invoice balance changed. Refresh and try again.");
  await ctx.c("payments").insert({
    invoice_id: req.params.iid,
    invoice_number: updated.number,
    patient_name: updated.patient_name,
    amount: amt,
    method: b.method,
    reference: b.reference || "",
    date: today(),
    by: ctx.user.name,
  });
  await audit(ctx, "record_payment", "invoice", req.params.iid, `${amt} ${b.method}`);
  res.json(updated);
}));

router.get("/invoices/:iid/pdf", need("billing"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const inv = await ctx.c("invoices").get(req.params.iid, "Invoice");
  const [p, h] = await Promise.all([
    ctx.c("patients").get(inv.patient_id, "Patient"),
    db.hospitals.findOne({ id: ctx.tid }, { _id: 0 }),
  ]);
  const buf = await invoicePdf(h, inv, p);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${inv.number}.pdf"`);
  res.send(buf);
}));

router.get("/billing/collections", need("billing"), asyncHandler(async (req, res) => {
  const day = String(req.query.day || "") || today();
  const items = await req.ctx.c("payments").find({ date: day }, { sort: [["created_at", -1]] });
  const by = {};
  for (const x of items) by[x.method] = round2((by[x.method] || 0) + Number(x.amount || 0));
  res.json({ items: items.map(clean), by_method: by, total: round2(Object.values(by).reduce((s, v) => s + v, 0)) });
}));

// ---------------- Laboratory ----------------
router.get("/lab/tests", need("lab", "consultations", "billing"), asyncHandler(async (req, res) => {
  const f = req.ctx.role !== "lab" && req.ctx.role !== "admin" ? { active: true } : {};
  res.json(await req.ctx.c("lab_tests").find(f, { sort: [["name", 1]] }));
}));

router.post("/lab/tests", need("lab"), asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.name) throw new HttpError(400, "Test name required");
  res.json(await req.ctx.c("lab_tests").insert({
    name: b.name,
    type: b.type || "lab",
    category: b.category || "",
    price: Number(b.price || 0),
    parameters: b.parameters || [],
    active: true,
  }));
}));

router.patch("/lab/tests/:tid", need("lab"), asyncHandler(async (req, res) => {
  const upd = {};
  for (const k of ["name", "type", "category", "price", "parameters", "active"]) {
    if (k in (req.body || {})) upd[k] = req.body[k];
  }
  const t = await req.ctx.c("lab_tests").update({ id: req.params.tid }, upd);
  if (!t) throw new HttpError(404, "Test not found");
  res.json(t);
}));

router.get("/lab/orders", need("lab"), asyncHandler(async (req, res) => {
  const status = String(req.query.status || "");
  res.json(await req.ctx.c("lab_orders").find(status ? { status } : {}, { sort: [["created_at", -1]], limit: 200 }));
}));

router.post("/lab/orders", need("lab", "consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  const p = await ctx.c("patients").get(b.patient_id || "", "Patient");
  const tests = await ctx.c("lab_tests").find({ id: { $in: b.test_ids || [] } });
  if (!tests.length) throw new HttpError(400, "Select at least one test");
  const seq = await nextSeq(ctx.tid, "lab");
  res.json(await ctx.c("lab_orders").insert({
    number: `L-${pad(seq, 5)}`,
    patient_id: p.id,
    patient_name: p.name,
    uhid: p.uhid,
    doctor_id: "",
    doctor_name: b.referred_by || "Self",
    status: "requested",
    sample_id: "",
    tests: tests.map((t) => ({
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
  }));
}));

router.patch("/lab/orders/:oid/sample", need("lab"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const o = await ctx.c("lab_orders").get(req.params.oid, "Lab order");
  if (o.status !== "requested") throw new HttpError(400, "Sample already collected");
  const seq = await nextSeq(ctx.tid, "sample");
  res.json(await ctx.c("lab_orders").update({ id: req.params.oid }, {
    status: "collected",
    sample_id: `S-${pad(seq, 6)}`,
    collected_at: iso(),
    collected_by: ctx.user.name,
  }));
}));

function flagVal(v, lo, hi) {
  if (v === "" || v === null || v === undefined) return "";
  const x = Number(v);
  if (Number.isNaN(x)) return "";
  if (lo !== null && lo !== undefined && x < lo) return "LOW";
  if (hi !== null && hi !== undefined && x > hi) return "HIGH";
  return "";
}

router.put("/lab/orders/:oid/results", need("lab"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const o = await ctx.c("lab_orders").get(req.params.oid, "Lab order");
  if (!["collected", "resulted"].includes(o.status)) {
    throw new HttpError(400, o.status === "requested" ? "Collect the sample before entering results" : "Report already approved");
  }
  const vals = new Map();
  for (const t of req.body?.tests || []) {
    for (const r of t.results || []) vals.set(`${t.test_id}::${r.param}`, r.value ?? "");
  }
  for (const t of o.tests || []) {
    for (const r of t.results || []) {
      const k = `${t.test_id}::${r.param}`;
      r.value = String(vals.has(k) ? vals.get(k) : (r.value ?? ""));
      r.flag = flagVal(r.value, r.low, r.high);
    }
  }
  res.json(await ctx.c("lab_orders").update({ id: req.params.oid }, {
    tests: o.tests,
    remarks: req.body?.remarks || "",
    status: "resulted",
    resulted_by: ctx.user.name,
  }));
}));

router.post("/lab/orders/:oid/approve", need("lab"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const oid = req.params.oid;
  let o = await ctx.c("lab_orders").get(oid, "Lab order");
  if (o.status !== "resulted") throw new HttpError(400, "Enter results before approval");
  o = await ctx.c("lab_orders").update({ id: oid }, { status: "approved", approved_at: iso(), approved_by_name: ctx.user.name });
  const items = (o.tests || []).filter((t) => t.price).map((t) => ({ description: t.name, category: "laboratory", qty: 1, rate: t.price || 0 }));
  if (items.length) await makeInvoice(ctx, o.patient_id, items, 0, false, `lab:${oid}`);
  await audit(ctx, "approve_lab_report", "lab_order", oid, o.number);
  res.json(o);
}));

router.get("/lab/orders/:oid/pdf", need("lab", "consultations"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const o = await ctx.c("lab_orders").get(req.params.oid, "Lab order");
  if (o.status !== "approved" && ctx.role !== "lab") throw new HttpError(400, "Report not approved yet");
  const [p, h] = await Promise.all([
    ctx.c("patients").get(o.patient_id, "Patient"),
    db.hospitals.findOne({ id: ctx.tid }, { _id: 0 }),
  ]);
  const buf = await labPdf(h, o, p);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="lab-${o.number}.pdf"`);
  res.send(buf);
}));

// ---------------- Pharmacy ----------------
router.get("/pharmacy/medicines", need("pharmacy"), asyncHandler(async (req, res) => {
  const q = String(req.query.q || "");
  const f = {};
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: "i" };
    f.$or = [{ name: rx }, { generic: rx }, { category: rx }];
  }
  res.json(await req.ctx.c("medicines").find(f, { sort: [["name", 1]] }));
}));

router.post("/pharmacy/medicines", need("pharmacy"), asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.name) throw new HttpError(400, "Medicine name required");
  res.json(await req.ctx.c("medicines").insert({
    name: b.name,
    generic: b.generic || "",
    category: b.category || "",
    form: b.form || "",
    mrp: Number(b.mrp || 0),
    reorder_level: parseInt(b.reorder_level, 10) || 10,
    batches: [],
    stock: 0,
    active: true,
  }));
}));

router.patch("/pharmacy/medicines/:mid", need("pharmacy"), asyncHandler(async (req, res) => {
  const upd = {};
  for (const k of ["name", "generic", "category", "form", "mrp", "reorder_level", "active"]) {
    if (k in (req.body || {})) upd[k] = req.body[k];
  }
  const m = await req.ctx.c("medicines").update({ id: req.params.mid }, upd);
  if (!m) throw new HttpError(404, "Medicine not found");
  res.json(m);
}));

router.get("/pharmacy/suppliers", need("pharmacy"), asyncHandler(async (req, res) => {
  res.json(await req.ctx.c("suppliers").find({}, { sort: [["name", 1]] }));
}));

router.post("/pharmacy/suppliers", need("pharmacy"), asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.name) throw new HttpError(400, "Supplier name required");
  res.json(await req.ctx.c("suppliers").insert({
    name: b.name,
    contact: b.contact || "",
    phone: b.phone || "",
    gstin: b.gstin || "",
    address: b.address || "",
  }));
}));

router.get("/pharmacy/purchases", need("pharmacy"), asyncHandler(async (req, res) => {
  res.json(await req.ctx.c("purchases").find({}, { sort: [["created_at", -1]], limit: 100 }));
}));

router.post("/pharmacy/purchases", need("pharmacy"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  const sup = await ctx.c("suppliers").get(b.supplier_id || "", "Supplier");
  const items = b.items || [];
  if (!items.length) throw new HttpError(400, "Add at least one item");
  const lines = [];
  for (const it of items) {
    const m = await ctx.c("medicines").get(it.medicine_id || "", "Medicine");
    const qty = parseInt(it.qty, 10) || 0;
    if (qty <= 0 || !it.batch || !it.expiry) throw new HttpError(400, "Batch, expiry and quantity are required");
    const batch = { batch: it.batch, expiry: it.expiry, qty, cost: Number(it.cost || 0) };
    await ctx.c("medicines").update({ id: m.id }, null, { $push: { batches: batch }, $inc: { stock: qty } });
    lines.push({ ...batch, medicine_id: m.id, name: m.name });
  }
  const pur = await ctx.c("purchases").insert({
    supplier_id: sup.id,
    supplier_name: sup.name,
    invoice_no: b.invoice_no || "",
    items: lines,
    total: round2(lines.reduce((s, x) => s + x.qty * x.cost, 0)),
    by: ctx.user.name,
  });
  await audit(ctx, "stock_purchase", "purchase", pur.id, sup.name);
  res.json(pur);
}));

async function checkStock(ctx, wanted) {
  const needQty = {};
  for (const [mid, qty] of wanted) needQty[mid] = (needQty[mid] || 0) + qty;
  const t = today();
  for (const [mid, qty] of Object.entries(needQty)) {
    const m = await ctx.c("medicines").get(mid, "Medicine");
    const usable = (m.batches || []).filter((b) => b.expiry >= t).reduce((s, b) => s + b.qty, 0);
    if (usable < qty) throw new HttpError(400, `Insufficient non-expired stock for ${m.name} (available ${usable})`);
  }
}

async function deduct(ctx, mid, qty) {
  const m = await ctx.c("medicines").get(mid, "Medicine");
  const t = today();
  let remaining = qty;
  const batches = [...(m.batches || [])].sort((a, b) => String(a.expiry).localeCompare(String(b.expiry)));
  const usable = batches.filter((b) => b.expiry >= t).reduce((s, b) => s + b.qty, 0);
  if (usable < qty) throw new HttpError(400, `Insufficient non-expired stock for ${m.name} (available ${usable})`);
  for (const b of batches) {
    if (b.expiry < t || remaining === 0) continue;
    const take = Math.min(b.qty, remaining);
    b.qty -= take;
    remaining -= take;
  }
  await ctx.c("medicines").update({ id: mid }, { batches: batches.filter((b) => b.qty > 0), stock: m.stock - qty });
  return m;
}

router.get("/pharmacy/dispense", need("pharmacy"), asyncHandler(async (req, res) => {
  const status = req.query.status !== undefined ? String(req.query.status) : "pending";
  res.json(await req.ctx.c("dispense").find(status ? { status } : {}, { sort: [["created_at", -1]], limit: 200 }));
}));

router.post("/pharmacy/dispense/:did", need("pharmacy"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const did = req.params.did;
  const d = await ctx.c("dispense").get(did, "Dispense request");
  if (d.status === "dispensed") throw new HttpError(400, "Already dispensed");
  const wanted = (req.body?.items || [])
    .map((it) => [it.medicine_id, parseInt(it.qty, 10) || 0])
    .filter(([mid, qty]) => mid && qty > 0);
  if (!wanted.length) throw new HttpError(400, "Enter quantity for at least one in-stock medicine");
  await checkStock(ctx, wanted);
  await ctx.c("patients").get(d.patient_id, "Patient");
  const lines = [];
  for (const [mid, qty] of wanted) {
    const m = await deduct(ctx, mid, qty);
    lines.push({ description: m.name, category: "pharmacy", qty, rate: m.mrp || 0 });
  }
  const inv = await makeInvoice(ctx, d.patient_id, lines, 0, false, `pharmacy:${did}`);
  const updated = await ctx.c("dispense").update({ id: did }, {
    status: "dispensed",
    dispensed_at: iso(),
    dispensed_by: ctx.user.name,
    invoice_id: inv.id,
    dispensed_items: lines,
  });
  await audit(ctx, "dispense", "dispense", did, updated.number);
  res.json(updated);
}));

router.post("/pharmacy/sales", need("pharmacy"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  const wanted = (b.items || [])
    .map((it) => [it.medicine_id, parseInt(it.qty, 10) || 0])
    .filter(([mid, qty]) => mid && qty > 0);
  if (!wanted.length) throw new HttpError(400, "Add at least one item");
  const method = b.method || "cash";
  if (!b.patient_id && !METHODS.has(method)) throw new HttpError(400, "Invalid payment method");
  await checkStock(ctx, wanted);
  if (b.patient_id) await ctx.c("patients").get(b.patient_id, "Patient");
  const lines = [];
  for (const [mid, qty] of wanted) {
    const m = await deduct(ctx, mid, qty);
    lines.push({ description: m.name, category: "pharmacy", qty, rate: m.mrp || 0 });
  }
  if (b.patient_id) return res.json(await makeInvoice(ctx, b.patient_id, lines, 0, false, "pharmacy:counter"));
  const total = round2(lines.reduce((s, x) => s + x.qty * x.rate, 0));
  const seq = await nextSeq(ctx.tid, "psale");
  const num = `PS-${pad(seq, 6)}`;
  await ctx.c("payments").insert({
    invoice_id: "",
    invoice_number: num,
    patient_name: b.customer_name || "Walk-in customer",
    amount: total,
    method,
    date: today(),
    by: ctx.user.name,
  });
  return res.json(await ctx.c("pharmacy_sales").insert({ number: num, customer_name: b.customer_name || "", items: lines, total, method }));
}));

router.get("/pharmacy/alerts", need("pharmacy"), asyncHandler(async (req, res) => {
  const t = today();
  const soon = addDays(t, 60);
  const ms = await req.ctx.c("medicines").find({ active: true });
  const low = ms.filter((m) => m.stock <= m.reorder_level).map((m) => ({ id: m.id, name: m.name, stock: m.stock, reorder_level: m.reorder_level }));
  const exp = [];
  for (const m of ms) {
    for (const b of m.batches || []) {
      if (b.expiry <= soon) exp.push({ name: m.name, batch: b.batch, expiry: b.expiry, qty: b.qty, expired: b.expiry < t });
    }
  }
  exp.sort((a, b) => String(a.expiry).localeCompare(String(b.expiry)));
  res.json({ low_stock: low, expiring: exp });
}));

// ---------------- Communications ----------------
router.post("/communications/whatsapp", need("patients", "consultations", "appointments", "lab", "billing", "communications"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  const p = await ctx.c("patients").get(b.patient_id || "", "Patient");
  if (!p.consent_whatsapp) throw new HttpError(403, "Patient has not given WhatsApp communication consent");
  const text = String(b.text || "").trim();
  if (!text) throw new HttpError(400, "Message is empty");
  let digits = String(p.mobile || "").replace(/\D/g, "");
  if (digits.length === 10) digits = "91" + digits;
  await ctx.c("communications").insert({
    patient_id: p.id,
    patient_name: p.name,
    channel: "whatsapp",
    kind: b.kind || "custom",
    text,
    status: "link_opened",
    by: ctx.user.name,
  });
  res.json({ url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}` });
}));

router.get("/communications", need("communications", "patients"), asyncHandler(async (req, res) => {
  const pid = String(req.query.patient_id || "");
  res.json(await req.ctx.c("communications").find(pid ? { patient_id: pid } : {}, { sort: [["created_at", -1]], limit: 200 }));
}));

router.get("/announcements", anyStaff, asyncHandler(async (req, res) => {
  res.json(await req.ctx.c("announcements").find({}, { sort: [["created_at", -1]], limit: 50 }));
}));

router.post("/announcements", need("communications"), asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.title || !b.body) throw new HttpError(400, "Title and message required");
  res.json(await req.ctx.c("announcements").insert({
    title: String(b.title).slice(0, 120),
    body: String(b.body).slice(0, 2000),
    by: req.ctx.user.name,
  }));
}));

router.get("/messages", need("communications"), asyncHandler(async (req, res) => {
  const msgs = await req.ctx.c("messages").find({}, { sort: [["created_at", -1]] });
  const map = new Map();
  for (const m of msgs) {
    if (!map.has(m.patient_id)) {
      map.set(m.patient_id, { patient_id: m.patient_id, patient_name: m.patient_name, last: m.text, at: m.created_at, unread: 0 });
    }
    if (m.from === "patient" && !m.read) map.get(m.patient_id).unread += 1;
  }
  res.json([...map.values()].sort((a, b) => String(b.at).localeCompare(String(a.at))));
}));

router.get("/messages/:pid", need("communications"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  await db.messages.updateMany({ tenant_id: ctx.tid, patient_id: req.params.pid, from: "patient" }, { $set: { read: true } });
  res.json(await ctx.c("messages").find({ patient_id: req.params.pid }, { sort: [["created_at", 1]] }));
}));

router.post("/messages/:pid", need("communications"), asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const p = await ctx.c("patients").get(req.params.pid, "Patient");
  const text = String(req.body?.text || "");
  if (!text.trim()) throw new HttpError(400, "Message is empty");
  res.json(await ctx.c("messages").insert({
    patient_id: req.params.pid,
    patient_name: p.name,
    from: "hospital",
    by: ctx.user.name,
    text: text.slice(0, 2000),
    read: false,
  }));
}));

router.get("/appointment-requests", need("appointments"), asyncHandler(async (req, res) => {
  res.json(await req.ctx.c("appointment_requests").find({ status: "pending" }, { sort: [["created_at", 1]] }));
}));

router.patch("/appointment-requests/:rid", need("appointments"), asyncHandler(async (req, res) => {
  const st = req.body?.status;
  if (!["scheduled", "declined"].includes(st)) throw new HttpError(400, "Invalid status");
  const r = await req.ctx.c("appointment_requests").update({ id: req.params.rid }, { status: st, handled_by: req.ctx.user.name });
  if (!r) throw new HttpError(404, "Request not found");
  res.json(r);
}));

// ---------------- Secure share links ----------------
const SHARE_PERMS = { prescription: "consultations", lab: "lab", invoice: "billing" };
const SHARE_COLL = { prescription: "consultations", lab: "lab_orders", invoice: "invoices" };

router.post("/share", anyStaff, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const { kind, ref_id: ref = "", lang = "en" } = req.body || {};
  if (!SHARE_PERMS[kind]) throw new HttpError(400, "Invalid share type");
  if (!ctx.perms().includes(SHARE_PERMS[kind]) && !(kind === "lab" && ctx.perms().includes("consultations"))) {
    throw new HttpError(403, "Not permitted");
  }
  const doc = await ctx.c(SHARE_COLL[kind]).get(ref);
  if (kind === "prescription") {
    if (doc.status !== "completed") throw new HttpError(400, "Complete the consultation before sharing");
    if (lang !== "en" && !doc.translations?.[lang]?.reviewed) {
      throw new HttpError(400, "Doctor must review the translation before sharing");
    }
  }
  if (kind === "lab" && doc.status !== "approved") throw new HttpError(400, "Report must be approved before sharing");
  const token = crypto.randomBytes(24).toString("base64url");
  const expiresAt = iso(new Date(Date.now() + 7 * 86400 * 1000));
  await db.share_links.insertOne({
    token,
    tenant_id: ctx.tid,
    kind,
    ref_id: ref,
    lang,
    patient_id: doc.patient_id,
    expires_at: expiresAt,
    created_by: ctx.user.name,
    created_at: iso(),
    views: 0,
  });
  await audit(ctx, "create_share_link", kind, ref, lang);
  res.json({ token, expires_at: expiresAt });
}));

async function loadShare(token) {
  const s = await db.share_links.findOne({ token }, { _id: 0 });
  if (!s || s.expires_at < iso() || s.revoked) throw new HttpError(404, "This link is invalid or has expired");
  const T = (n) => new TenantCollection(db[n], s.tenant_id);
  const [doc, h] = await Promise.all([
    T(SHARE_COLL[s.kind]).get(s.ref_id),
    db.hospitals.findOne({ id: s.tenant_id }, { _id: 0 }),
  ]);
  const p = await T("patients").get(doc.patient_id);
  return { s, doc, p, h };
}

router.get("/public/share/:token", asyncHandler(async (req, res) => {
  const { s, doc, p, h } = await loadShare(req.params.token);
  const tr = s.kind === "prescription" && s.lang !== "en" ? doc.translations?.[s.lang] : null;
  if (s.kind === "prescription" && s.lang !== "en" && !tr?.reviewed) {
    throw new HttpError(403, "This translated prescription is being updated by the doctor. Please ask the hospital for a new link.");
  }
  await db.share_links.updateOne({ token: req.params.token }, { $inc: { views: 1 } });
  const safeDoc = { ...doc };
  delete safeDoc.notes;
  delete safeDoc.tenant_id;
  delete safeDoc.translations;
  if (s.kind === "prescription") safeDoc.translation = tr;
  let doctor = null;
  if (s.kind === "prescription") {
    doctor = await db.users.findOne(
      { tenant_id: s.tenant_id, id: safeDoc.doctor_id },
      { _id: 0, name: 1, qualification: 1, registration_no: 1, department_name: 1, signature_text: 1 },
    );
  }
  res.json({
    kind: s.kind,
    lang: s.lang,
    expires_at: s.expires_at,
    doc: safeDoc,
    doctor,
    patient: { name: p.name, uhid: p.uhid, age: p.age, gender: p.gender, mobile: p.mobile },
    hospital: { name: h.name, address: h.address, city: h.city, phone: h.phone, email: h.email, logo_b64: h.logo_b64 },
  });
}));

router.get("/public/share/:token/pdf", asyncHandler(async (req, res) => {
  const { s, doc, p, h } = await loadShare(req.params.token);
  let buf;
  if (s.kind === "prescription") {
    const d = (await db.users.findOne({ tenant_id: s.tenant_id, id: doc.doctor_id }, { _id: 0 })) || {};
    buf = await prescriptionPdf(h, doc, p, d);
  } else if (s.kind === "lab") {
    buf = await labPdf(h, doc, p);
  } else {
    buf = await invoicePdf(h, doc, p);
  }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${s.kind}-${doc.number}.pdf"`);
  res.send(buf);
}));

// ---------------- Patient portal ----------------
router.get("/portal/me", patientOnly, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const pid = ctx.user.patient_id;
  const p = await ctx.c("patients").get(pid, "Patient");
  const safeP = { ...p };
  delete safeP.vitals_history;
  const [
    rooms,
    appointments,
    prescriptions,
    labReports,
    invoices,
    followups,
    announcements,
    requests,
    doctors,
  ] = await Promise.all([
    ctx.c("video_rooms").find({ patient_id: pid, status: "active" }, { projection: { key: 0 } }),
    ctx.c("appointments").find({ patient_id: pid }, { sort: [["date", -1]], limit: 50, projection: { history: 0 } }),
    ctx.c("consultations").find({ patient_id: pid, status: "completed" }, { sort: [["completed_at", -1]], limit: 50, projection: { notes: 0, translations: 0 } }),
    ctx.c("lab_orders").find({ patient_id: pid, status: "approved" }, { sort: [["approved_at", -1]], limit: 50 }),
    ctx.c("invoices").find({ patient_id: pid }, { sort: [["created_at", -1]], limit: 50 }),
    ctx.c("followups").find({ patient_id: pid, status: "pending" }, { sort: [["date", 1]] }),
    ctx.c("announcements").find({}, { sort: [["created_at", -1]], limit: 10 }),
    ctx.c("appointment_requests").find({ patient_id: pid }, { sort: [["created_at", -1]], limit: 20 }),
    db.users.find({ tenant_id: ctx.tid, role: "doctor", active: true }, { projection: { _id: 0, id: 1, name: 1, department_name: 1 }, limit: 200 }),
  ]);
  const h = ctx.hospital;
  res.json({
    patient: safeP,
    hospital: { name: h.name, phone: h.phone, email: h.email, address: h.address, city: h.city, code: h.code },
    appointments,
    prescriptions,
    lab_reports: labReports,
    invoices,
    followups,
    announcements,
    requests,
    video_rooms: rooms.map(clean),
    doctors,
  });
}));

router.post("/portal/appointment-request", patientOnly, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const b = req.body || {};
  if (!b.date || String(b.date) < today()) throw new HttpError(400, "Choose a future date");
  const p = await ctx.c("patients").get(ctx.user.patient_id, "Patient");
  const doc = b.doctor_id ? await db.users.findOne({ tenant_id: ctx.tid, id: b.doctor_id, role: "doctor" }, { _id: 0, name: 1, id: 1 }) : null;
  res.json(await ctx.c("appointment_requests").insert({
    patient_id: p.id,
    patient_name: p.name,
    uhid: p.uhid,
    mobile: p.mobile,
    doctor_id: doc ? doc.id : "",
    doctor_name: doc ? doc.name : "Any",
    date: b.date,
    reason: String(b.reason || "").slice(0, 500),
    status: "pending",
  }));
}));

router.get("/portal/messages", patientOnly, asyncHandler(async (req, res) => {
  res.json(await req.ctx.c("messages").find({ patient_id: req.ctx.user.patient_id }, { sort: [["created_at", 1]] }));
}));

router.post("/portal/messages", patientOnly, asyncHandler(async (req, res) => {
  const text = String(req.body?.text || "");
  if (!text.trim()) throw new HttpError(400, "Message is empty");
  res.json(await req.ctx.c("messages").insert({
    patient_id: req.ctx.user.patient_id,
    patient_name: req.ctx.user.name,
    from: "patient",
    text: text.slice(0, 2000),
    read: false,
  }));
}));

router.get("/portal/pdf/:kind/:rid", patientOnly, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const { kind, rid } = req.params;
  const coll = SHARE_COLL[kind];
  if (!coll) throw new HttpError(400, "Invalid document");
  const doc = await ctx.c(coll).findOne({ id: rid, patient_id: ctx.user.patient_id });
  if (!doc || (kind === "prescription" && doc.status !== "completed") || (kind === "lab" && doc.status !== "approved")) {
    throw new HttpError(404, "Document not found");
  }
  const [p, h] = await Promise.all([
    ctx.c("patients").get(ctx.user.patient_id),
    db.hospitals.findOne({ id: ctx.tid }, { _id: 0 }),
  ]);
  let buf;
  if (kind === "prescription") {
    const d = (await db.users.findOne({ tenant_id: ctx.tid, id: doc.doctor_id }, { _id: 0 })) || {};
    buf = await prescriptionPdf(h, doc, p, d);
  } else if (kind === "lab") {
    buf = await labPdf(h, doc, p);
  } else {
    buf = await invoicePdf(h, doc, p);
  }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${kind}-${doc.number}.pdf"`);
  res.send(buf);
}));

module.exports = { router, makeInvoice };
