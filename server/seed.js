const crypto = require("crypto");
const { db, isMongoConfigured } = require("./db");
const { newId, iso, today, addDays, hashPw, round2, PACKAGES, TenantCollection } = require("./core");

const DEPARTMENTS = ["General Medicine", "Pediatrics", "Orthopedics", "Gynecology", "Cardiology", "ENT"];

const LAB_TESTS = [
  ["Complete Blood Count (CBC)", "lab", "Hematology", [["Hemoglobin", "g/dL", 12, 16], ["WBC Count", "x10^3/uL", 4, 11], ["Platelet Count", "x10^3/uL", 150, 450]]],
  ["Blood Sugar Fasting", "lab", "Biochemistry", [["Glucose (Fasting)", "mg/dL", 70, 100]]],
  ["HbA1c", "lab", "Biochemistry", [["HbA1c", "%", 4, 5.6]]],
  ["Lipid Profile", "lab", "Biochemistry", [["Total Cholesterol", "mg/dL", 0, 200], ["HDL", "mg/dL", 40, 60], ["LDL", "mg/dL", 0, 100], ["Triglycerides", "mg/dL", 0, 150]]],
  ["Liver Function Test", "lab", "Biochemistry", [["SGPT (ALT)", "U/L", 7, 56], ["SGOT (AST)", "U/L", 5, 40], ["Total Bilirubin", "mg/dL", 0.1, 1.2]]],
  ["Kidney Function Test", "lab", "Biochemistry", [["Serum Creatinine", "mg/dL", 0.6, 1.2], ["Blood Urea", "mg/dL", 15, 40]]],
  ["Thyroid (TSH)", "lab", "Immunology", [["TSH", "mIU/L", 0.4, 4.0]]],
  ["Urine Routine", "lab", "Pathology", [["pH", "", 4.5, 8], ["Protein", "", null, null], ["Sugar", "", null, null]]],
  ["X-Ray Chest PA", "radiology", "Radiology", [["Findings", "", null, null]]],
  ["USG Abdomen", "radiology", "Radiology", [["Findings", "", null, null]]],
];

const MEDICINES = [
  ["Paracetamol 650mg", "Paracetamol", "Analgesic", "Tablet"],
  ["Amoxicillin 500mg", "Amoxicillin", "Antibiotic", "Capsule"],
  ["Azithromycin 500mg", "Azithromycin", "Antibiotic", "Tablet"],
  ["Cetirizine 10mg", "Cetirizine", "Antihistamine", "Tablet"],
  ["Pantoprazole 40mg", "Pantoprazole", "Gastro", "Tablet"],
  ["Metformin 500mg", "Metformin", "Antidiabetic", "Tablet"],
  ["Amlodipine 5mg", "Amlodipine", "Cardiac", "Tablet"],
  ["Atorvastatin 10mg", "Atorvastatin", "Cardiac", "Tablet"],
  ["Ibuprofen 400mg", "Ibuprofen", "Analgesic", "Tablet"],
  ["ORS Sachet", "Oral Rehydration Salts", "Electrolyte", "Sachet"],
  ["Dextromethorphan Syrup", "Dextromethorphan", "Respiratory", "Syrup"],
  ["Vitamin D3 60000 IU", "Cholecalciferol", "Supplement", "Capsule"],
  ["Ondansetron 4mg", "Ondansetron", "Antiemetic", "Tablet"],
  ["Domperidone 10mg", "Domperidone", "Gastro", "Tablet"],
  ["Losartan 50mg", "Losartan", "Cardiac", "Tablet"],
];

async function uniqueCode(name) {
  const base = String(name || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4) || "HOSP";
  while (true) {
    const code = `${base}${crypto.randomInt(1000, 10000)}`;
    if (!(await db.hospitals.findOne({ code }))) return code;
  }
}

async function createHospital(data, adminName, adminEmail, adminPassword, samplePrices = false) {
  const hid = newId();
  const pkg = data.package || "Professional";
  const h = {
    id: hid,
    name: data.name,
    code: data.code,
    address: data.address || "",
    city: data.city || "",
    phone: data.phone || "",
    email: data.email || "",
    package: pkg,
    modules: data.modules || PACKAGES[pkg],
    status: "active",
    expiry_date: data.expiry_date,
    gst_number: "",
    gst_percent: 0,
    consultation_fee: 0,
    created_at: iso(),
    tenant_id: hid,
  };
  await db.hospitals.insertOne(h);
  const T = (n) => new TenantCollection(db[n], hid);
  const deps = {};
  for (const d of DEPARTMENTS) {
    deps[d] = (await T("departments").insert({ name: d, active: true })).id;
  }
  for (let i = 0; i < LAB_TESTS.length; i++) {
    const [name, type, category, params] = LAB_TESTS[i];
    await T("lab_tests").insert({
      name,
      type,
      category,
      price: samplePrices ? 300 + i * 100 : 0,
      parameters: params.map(([param, unit, low, high]) => ({ param, unit, low, high })),
      active: true,
    });
  }
  for (let i = 0; i < MEDICINES.length; i++) {
    const [name, generic, category, form] = MEDICINES[i];
    await T("medicines").insert({
      name,
      generic,
      category,
      form,
      mrp: samplePrices ? 20 + i * 7 : 0,
      reorder_level: 20,
      batches: [],
      stock: 0,
      active: true,
    });
  }
  await db.users.insertOne({
    id: newId(),
    tenant_id: hid,
    email: adminEmail.toLowerCase(),
    name: adminName,
    role: "admin",
    password_hash: hashPw(adminPassword),
    active: true,
    mfa_enabled: false,
    session_version: 0,
    created_at: iso(),
  });
  return { hospital: h, deps };
}

async function seed() {
  const usingMongo = isMongoConfigured();
  const femail = (process.env.FOUNDER_EMAIL || (usingMongo ? "" : "founder@taqvion.hms")).trim().toLowerCase();
  const founderPassword = process.env.FOUNDER_PASSWORD || (usingMongo ? "" : "Demo@1234");

  if (femail && founderPassword) {
    if (!(await db.users.findOne({ email: femail, role: "founder" }))) {
      await db.users.insertOne({
        id: newId(),
        tenant_id: null,
        email: femail,
        name: "TAQVION Founder",
        role: "founder",
        password_hash: hashPw(founderPassword),
        active: true,
        mfa_enabled: false,
        session_version: 0,
        created_at: iso(),
      });
    }
  } else if (usingMongo) {
    console.warn("[TAQVION HMS] FOUNDER_EMAIL or FOUNDER_PASSWORD not set — skipping automatic founder seed.");
  }

  const defaultSeedFlag = usingMongo ? "false" : "true";
  const seedFlag = (process.env.SEED_DEMO_DATA || defaultSeedFlag).trim().toLowerCase();
  if (!["1", "true", "yes"].includes(seedFlag)) return;

  const pw = process.env.DEMO_PASSWORD || (usingMongo ? "" : "Demo@1234");
  if (!pw) {
    console.warn("[TAQVION HMS] SEED_DEMO_DATA is true but DEMO_PASSWORD is unset — skipping demo hospital seed.");
    return;
  }

  const exp = addDays(today(), 365);
  const hospitals = [
    ["DEMO01", "Demo City Hospital", "Ahmedabad", ["doctor", "reception", "lab", "pharmacy", "billing", "nurse", "staff"]],
    ["SUN02", "Sunrise Care Hospital", "Surat", ["doctor", "reception"]],
  ];
  for (const [code, name, city, roles] of hospitals) {
    if (await db.hospitals.findOne({ code })) continue;
    const { hospital: h, deps } = await createHospital(
      { name, code, city, package: "Enterprise", expiry_date: exp, address: "Sample address - edit in Settings", phone: "" },
      "Hospital Admin",
      `admin@${code.toLowerCase()}.hms`,
      pw,
      true,
    );
    await db.hospitals.updateOne({ id: h.id }, { $set: { consultation_fee: 500, gst_percent: 0 } });
    for (const r of roles) {
      const extra =
        r === "doctor"
          ? {
              department_id: deps["General Medicine"],
              department_name: "General Medicine",
              qualification: "MBBS, MD",
              registration_no: "SAMPLE-REG",
              consultation_fee: 500,
            }
          : {};
      const title = r[0].toUpperCase() + r.slice(1);
      await db.users.insertOne({
        id: newId(),
        tenant_id: h.id,
        email: `${r}@${code.toLowerCase()}.hms`,
        name: r === "doctor" ? "Sample Physician" : `Sample ${title}`,
        role: r,
        password_hash: hashPw(pw),
        active: true,
        mfa_enabled: false,
        session_version: 0,
        created_at: iso(),
        ...extra,
      });
    }
    const meds = new TenantCollection(db.medicines, h.id);
    for (const m of await meds.find()) {
      await meds.update({ id: m.id }, {
        stock: 100,
        batches: [{ batch: "SB-001", expiry: exp, qty: 100, cost: round2(m.mrp * 0.7) }],
      });
    }
  }
  if (!usingMongo && !process.env.DEMO_PASSWORD) {
    console.warn("[TAQVION HMS] Running with in-memory store and demo hospitals (DEMO01, SUN02). Configure MONGO_URL, DB_NAME, JWT_SECRET, FOUNDER_EMAIL, and FOUNDER_PASSWORD for production.");
  }
}

module.exports = { seed, createHospital, uniqueCode };
