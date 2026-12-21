import os
import secrets
from datetime import date, timedelta
from core import db, new_id, iso, hash_pw, PACKAGES, TenantCollection

DEPARTMENTS = ["General Medicine", "Pediatrics", "Orthopedics", "Gynecology", "Cardiology", "ENT"]
LAB_TESTS = [
    ("Complete Blood Count (CBC)", "lab", "Hematology", [("Hemoglobin", "g/dL", 12, 16), ("WBC Count", "x10^3/uL", 4, 11), ("Platelet Count", "x10^3/uL", 150, 450)]),
    ("Blood Sugar Fasting", "lab", "Biochemistry", [("Glucose (Fasting)", "mg/dL", 70, 100)]),
    ("HbA1c", "lab", "Biochemistry", [("HbA1c", "%", 4, 5.6)]),
    ("Lipid Profile", "lab", "Biochemistry", [("Total Cholesterol", "mg/dL", 0, 200), ("HDL", "mg/dL", 40, 60), ("LDL", "mg/dL", 0, 100), ("Triglycerides", "mg/dL", 0, 150)]),
    ("Liver Function Test", "lab", "Biochemistry", [("SGPT (ALT)", "U/L", 7, 56), ("SGOT (AST)", "U/L", 5, 40), ("Total Bilirubin", "mg/dL", 0.1, 1.2)]),
    ("Kidney Function Test", "lab", "Biochemistry", [("Serum Creatinine", "mg/dL", 0.6, 1.2), ("Blood Urea", "mg/dL", 15, 40)]),
    ("Thyroid (TSH)", "lab", "Immunology", [("TSH", "mIU/L", 0.4, 4.0)]),
    ("Urine Routine", "lab", "Pathology", [("pH", "", 4.5, 8), ("Protein", "", None, None), ("Sugar", "", None, None)]),
    ("X-Ray Chest PA", "radiology", "Radiology", [("Findings", "", None, None)]),
    ("USG Abdomen", "radiology", "Radiology", [("Findings", "", None, None)]),
]
MEDICINES = [
    ("Paracetamol 650mg", "Paracetamol", "Analgesic", "Tablet"), ("Amoxicillin 500mg", "Amoxicillin", "Antibiotic", "Capsule"),
    ("Azithromycin 500mg", "Azithromycin", "Antibiotic", "Tablet"), ("Cetirizine 10mg", "Cetirizine", "Antihistamine", "Tablet"),
    ("Pantoprazole 40mg", "Pantoprazole", "Gastro", "Tablet"), ("Metformin 500mg", "Metformin", "Antidiabetic", "Tablet"),
    ("Amlodipine 5mg", "Amlodipine", "Cardiac", "Tablet"), ("Atorvastatin 10mg", "Atorvastatin", "Cardiac", "Tablet"),
    ("Ibuprofen 400mg", "Ibuprofen", "Analgesic", "Tablet"), ("ORS Sachet", "Oral Rehydration Salts", "Electrolyte", "Sachet"),
    ("Dextromethorphan Syrup", "Dextromethorphan", "Respiratory", "Syrup"), ("Vitamin D3 60000 IU", "Cholecalciferol", "Supplement", "Capsule"),
    ("Ondansetron 4mg", "Ondansetron", "Antiemetic", "Tablet"), ("Domperidone 10mg", "Domperidone", "Gastro", "Tablet"),
    ("Losartan 50mg", "Losartan", "Cardiac", "Tablet"),
]


async def unique_code(name: str) -> str:
    base = "".join(ch for ch in name.upper() if ch.isalpha())[:4] or "HOSP"
    while True:
        code = f"{base}{secrets.randbelow(9000) + 1000}"
        if not await db.hospitals.find_one({"code": code}):
            return code


async def create_hospital(data: dict, admin_name: str, admin_email: str, admin_password: str, sample_prices=False):
    hid = new_id()
    h = {"id": hid, "name": data["name"], "code": data["code"], "address": data.get("address", ""), "city": data.get("city", ""),
         "phone": data.get("phone", ""), "email": data.get("email", ""), "package": data.get("package", "Professional"),
         "modules": data.get("modules") or PACKAGES[data.get("package", "Professional")], "status": "active",
         "expiry_date": data["expiry_date"], "gst_number": "", "gst_percent": 0, "consultation_fee": 0,
         "created_at": iso(), "tenant_id": hid}
    await db.hospitals.insert_one(dict(h))
    T = lambda n: TenantCollection(db[n], hid)  # noqa: E731
    deps = {}
    for d in DEPARTMENTS:
        deps[d] = (await T("departments").insert({"name": d, "active": True}))["id"]
    for i, (name, typ, cat, params) in enumerate(LAB_TESTS):
        await T("lab_tests").insert({"name": name, "type": typ, "category": cat, "price": (300 + i * 100) if sample_prices else 0,
                                     "parameters": [{"param": p, "unit": u, "low": lo, "high": hi} for p, u, lo, hi in params], "active": True})
    for i, (name, generic, cat, form) in enumerate(MEDICINES):
        await T("medicines").insert({"name": name, "generic": generic, "category": cat, "form": form,
                                     "mrp": (20 + i * 7) if sample_prices else 0, "reorder_level": 20, "batches": [], "stock": 0, "active": True})
    await db.users.insert_one({"id": new_id(), "tenant_id": hid, "email": admin_email.lower(), "name": admin_name, "role": "admin",
                               "password_hash": hash_pw(admin_password), "active": True, "mfa_enabled": False, "created_at": iso()})
    return h, deps


async def seed():
    femail = os.environ.get("FOUNDER_EMAIL", "").strip().lower()
    founder_password = os.environ.get("FOUNDER_PASSWORD", "")
    if not femail or not founder_password:
        raise RuntimeError("FOUNDER_EMAIL and FOUNDER_PASSWORD must be configured")
    if not await db.users.find_one({"email": femail, "role": "founder"}):
        await db.users.insert_one({"id": new_id(), "tenant_id": None, "email": femail, "name": "TAQVION Founder", "role": "founder",
                                   "password_hash": hash_pw(founder_password), "active": True, "mfa_enabled": False, "created_at": iso()})
    if os.environ.get("SEED_DEMO_DATA", "").strip().lower() not in ("1", "true", "yes"):
        return
    pw = os.environ.get("DEMO_PASSWORD", "")
    if not pw:
        raise RuntimeError("DEMO_PASSWORD is required when SEED_DEMO_DATA is enabled")
    exp = (date.today() + timedelta(days=365)).isoformat()
    for code, name, city, roles in [("DEMO01", "Demo City Hospital", "Ahmedabad", ["doctor", "reception", "lab", "pharmacy", "billing", "nurse", "staff"]),
                                    ("SUN02", "Sunrise Care Hospital", "Surat", ["doctor", "reception"])]:
        if await db.hospitals.find_one({"code": code}):
            continue
        h, deps = await create_hospital({"name": name, "code": code, "city": city, "package": "Enterprise", "expiry_date": exp,
                                         "address": "Sample address - edit in Settings", "phone": ""},
                                        "Hospital Admin", f"admin@{code.lower()}.hms", pw, sample_prices=True)
        await db.hospitals.update_one({"id": h["id"]}, {"$set": {"consultation_fee": 500, "gst_percent": 0}})
        for r in roles:
            extra = {"department_id": deps["General Medicine"], "department_name": "General Medicine", "qualification": "MBBS, MD",
                     "registration_no": "SAMPLE-REG", "consultation_fee": 500} if r == "doctor" else {}
            await db.users.insert_one({"id": new_id(), "tenant_id": h["id"], "email": f"{r}@{code.lower()}.hms",
                                       "name": f"{'Dr. Sample' if r == 'doctor' else 'Sample'} {r.title()}" if r != "doctor" else "Sample Physician",
                                       "role": r, "password_hash": hash_pw(pw), "active": True, "mfa_enabled": False, "created_at": iso(), **extra})
        meds = TenantCollection(db.medicines, h["id"])
        for m in await meds.find():
            await meds.update({"id": m["id"]}, {"stock": 100, "batches": [{"batch": "SB-001", "expiry": exp, "qty": 100, "cost": round(m["mrp"] * 0.7, 2)}]})
