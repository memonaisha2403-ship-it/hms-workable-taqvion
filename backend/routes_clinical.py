import re
import json
import secrets
import os
import urllib.parse
import httpx
from datetime import timedelta
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File
from fastapi.responses import Response
from pydantic import BaseModel, Field
from core import db, need, any_staff, current, Ctx, CLINICAL_ROLES, today, iso, now, next_seq, audit, new_id, clean
from pdfs import prescription_pdf

router = APIRouter(prefix="/api")


class PatientIn(BaseModel):
    name: str = Field(min_length=2)
    mobile: str = Field(pattern=r"^\+?\d{10,13}$")
    age: Optional[int] = Field(default=None, ge=0, le=130)
    dob: str = ""
    gender: str
    address: str = ""
    emergency_name: str = ""
    emergency_phone: str = ""
    blood_group: str = ""
    vitals: dict = {}
    medical_history: str = ""
    allergies: str = ""
    current_medicines: str = ""
    consent_whatsapp: bool = False
    consent_data: bool = False
    force: bool = False


def mask_clinical(p, role):
    if role in CLINICAL_ROLES:
        return p
    return {k: v for k, v in p.items() if k not in ("medical_history", "allergies", "current_medicines", "vitals", "vitals_history")}


async def find_duplicates(ctx, name, mobile):
    digits = re.sub(r"\D", "", mobile)[-10:]
    return await ctx.c("patients").find({"$or": [{"mobile": {"$regex": digits + "$"}}, {"name": {"$regex": f"^{re.escape(name.strip())}$", "$options": "i"}}]},
                                        projection={"id": 1, "uhid": 1, "name": 1, "mobile": 1, "age": 1, "gender": 1}, limit=10)


@router.get("/patients")
async def list_patients(q: str = "", page: int = 1, ctx: Ctx = Depends(need("patients", "billing", "pharmacy", "lab"))):
    f = {}
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        f["$or"] = [{"name": rx}, {"mobile": rx}, {"uhid": rx}]
    col = ctx.c("patients")
    items = await col.find(f, sort=[("created_at", -1)], skip=(page - 1) * 20, limit=20,
                           projection={"medical_history": 0, "current_medicines": 0, "vitals_history": 0})
    return {"items": [mask_clinical(p, ctx.role) for p in items], "total": await col.count(f)}


@router.post("/patients/check-duplicate")
async def check_dup(body: dict, ctx: Ctx = Depends(need("patients"))):
    return await find_duplicates(ctx, body.get("name", ""), body.get("mobile", ""))


@router.post("/patients")
async def add_patient(body: PatientIn, ctx: Ctx = Depends(need("patients"))):
    if not body.force:
        d = await find_duplicates(ctx, body.name, body.mobile)
        if d:
            raise HTTPException(409, {"message": "Possible duplicate patient found", "duplicates": d})
    seq = await next_seq(ctx.tid, "uhid")
    data = body.model_dump(exclude={"force"})
    data["uhid"] = f"{ctx.hospital['code']}-{seq:06d}"
    data["consent_at"] = iso() if (body.consent_whatsapp or body.consent_data) else None
    data["vitals_history"] = [{**body.vitals, "at": iso(), "by": ctx.user["name"]}] if any(body.vitals.values()) else []
    p = await ctx.c("patients").insert(data)
    await audit(ctx, "register_patient", "patient", p["id"], p["uhid"])
    return p


@router.get("/patients/{pid}")
async def get_patient(pid: str, ctx: Ctx = Depends(need("patients"))):
    p = await ctx.c("patients").get(pid, "Patient")
    out = {"patient": mask_clinical(p, ctx.role), "appointments": await ctx.c("appointments").find({"patient_id": pid}, sort=[("date", -1)], limit=50)}
    if ctx.role in CLINICAL_ROLES:
        out["consultations"] = await ctx.c("consultations").find({"patient_id": pid}, sort=[("created_at", -1)], limit=50)
        out["lab_orders"] = await ctx.c("lab_orders").find({"patient_id": pid}, sort=[("created_at", -1)], limit=50)
        out["documents"] = await ctx.c("files").find({"patient_id": pid}, projection={"data": 0})
    out["invoices"] = await ctx.c("invoices").find({"patient_id": pid}, sort=[("created_at", -1)], limit=50, projection={"items": 0, "payments": 0})
    out["portal_enabled"] = bool(await db.users.find_one({"tenant_id": ctx.tid, "role": "patient", "patient_id": pid}))
    await audit(ctx, "view_patient", "patient", pid)
    return out


@router.patch("/patients/{pid}")
async def edit_patient(pid: str, body: dict, ctx: Ctx = Depends(need("patients"))):
    allowed = ["name", "mobile", "age", "dob", "gender", "address", "emergency_name", "emergency_phone", "blood_group", "consent_whatsapp", "consent_data"]
    if ctx.role in CLINICAL_ROLES:
        allowed += ["medical_history", "allergies", "current_medicines"]
    upd = {k: body[k] for k in allowed if k in body}
    if "consent_whatsapp" in upd or "consent_data" in upd:
        upd["consent_at"] = iso()
    p = await ctx.c("patients").update({"id": pid}, upd)
    if not p:
        raise HTTPException(404, "Patient not found")
    await audit(ctx, "update_patient", "patient", pid, ", ".join(upd))
    return mask_clinical(p, ctx.role)


@router.post("/patients/{pid}/vitals")
async def add_vitals(pid: str, body: dict, ctx: Ctx = Depends(need("patients"))):
    if ctx.role not in CLINICAL_ROLES:
        raise HTTPException(403, "Only clinical staff can record vitals")
    v = {k: str(body.get(k, "")) for k in ("bp", "pulse", "temp", "spo2", "weight", "height", "rr")}
    p = await ctx.c("patients").update({"id": pid}, {"vitals": v}, raw={"$push": {"vitals_history": {**v, "at": iso(), "by": ctx.user["name"]}}})
    if not p:
        raise HTTPException(404, "Patient not found")
    await audit(ctx, "record_vitals", "patient", pid)
    return p


@router.post("/patients/{pid}/documents")
async def upload_doc(pid: str, file: UploadFile = File(...), ctx: Ctx = Depends(need("patients"))):
    await ctx.c("patients").get(pid, "Patient")
    data = await file.read()
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(400, "File must be under 5MB")
    if file.content_type not in ("application/pdf", "image/png", "image/jpeg", "image/webp"):
        raise HTTPException(400, "Only PDF or image files are allowed")
    doc = await ctx.c("files").insert({"patient_id": pid, "name": file.filename, "mime": file.content_type, "size": len(data), "data": data, "uploaded_by": ctx.user["name"]})
    doc.pop("data")
    await audit(ctx, "upload_document", "patient", pid, file.filename)
    return doc


@router.get("/files/{fid}")
async def get_file(fid: str, ctx: Ctx = Depends(need("patients", "consultations"))):
    if ctx.role not in CLINICAL_ROLES:
        raise HTTPException(403, "Medical documents are restricted to clinical staff")
    f = await ctx.c("files").get(fid, "File")
    await audit(ctx, "view_document", "patient", f["patient_id"], "Medical document")
    return Response(f["data"], media_type=f["mime"], headers={"Content-Disposition": f'inline; filename="{f["name"]}"'})


@router.post("/patients/{pid}/portal-access")
async def portal_access(pid: str, body: dict, ctx: Ctx = Depends(need("patients"))):
    from core import hash_pw, gen_password
    if ctx.role not in CLINICAL_ROLES:
        raise HTTPException(403, "Only the hospital admin, doctors or nurses can issue patient portal passwords")
    p = await ctx.c("patients").get(pid, "Patient")
    pw = body.get("password") or gen_password()
    if len(pw) < 8:
        raise HTTPException(400, "Password must be at least 8 characters")
    await db.users.update_one({"tenant_id": ctx.tid, "role": "patient", "patient_id": pid},
                              {"$set": {"password_hash": hash_pw(pw), "active": True, "name": p["name"], "uhid": p["uhid"], "email": ""},
                               "$setOnInsert": {"id": new_id(), "created_at": iso()}, "$inc": {"session_version": 1}}, upsert=True)
    await audit(ctx, "portal_access", "patient", pid)
    return {"hospital_code": ctx.hospital["code"], "uhid": p["uhid"], "password": pw}


# ---------------- Appointments & queue ----------------
class ApptIn(BaseModel):
    patient_id: str
    doctor_id: str
    date: str
    time: str = ""
    type: str = "in_person"
    walk_in: bool = False
    notes: str = ""
    followup_id: str = ""


@router.get("/appointments")
async def list_appts(date: str = "", doctor_id: str = "", status: str = "", start: str = "", end: str = "", ctx: Ctx = Depends(need("appointments", "consultations"))):
    f = {}
    if start and end:
        f["date"] = {"$gte": start, "$lte": end}
    else:
        f["date"] = date or today()
    if doctor_id:
        f["doctor_id"] = doctor_id
    if ctx.role == "doctor":
        f["doctor_id"] = ctx.user["id"]
    if status:
        f["status"] = status
    return await ctx.c("appointments").find(f, sort=[("date", 1), ("token", 1)])


@router.post("/appointments")
async def book(body: ApptIn, ctx: Ctx = Depends(need("appointments"))):
    p = await ctx.c("patients").get(body.patient_id, "Patient")
    doc = await db.users.find_one({"tenant_id": ctx.tid, "id": body.doctor_id, "role": "doctor", "active": True}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Doctor not found")
    if body.date < today():
        raise HTTPException(400, "Cannot book in the past")
    if body.type not in ("in_person", "video"):
        raise HTTPException(400, "Invalid type")
    token = await next_seq(ctx.tid, f"token:{body.doctor_id}:{body.date}")
    a = await ctx.c("appointments").insert({
        **body.model_dump(exclude={"followup_id"}), "token": token, "patient_name": p["name"], "uhid": p["uhid"], "mobile": p["mobile"],
        "doctor_name": doc["name"], "department_id": doc.get("department_id", ""), "department_name": doc.get("department_name", ""),
        "fee": doc.get("consultation_fee") or ctx.hospital.get("consultation_fee", 0),
        "status": "waiting" if body.walk_in else "booked", "booked_by": ctx.user["name"], "history": [{"status": "booked", "at": iso()}]})
    if body.followup_id:
        await ctx.c("followups").update({"id": body.followup_id}, {"status": "booked", "appointment_id": a["id"]})
    await audit(ctx, "book_appointment", "appointment", a["id"], f"{p['uhid']} token {token}")
    return a


@router.patch("/appointments/{aid}/status")
async def appt_status(aid: str, body: dict, ctx: Ctx = Depends(need("appointments", "consultations"))):
    st = body.get("status")
    if st not in ("booked", "waiting", "in_consultation", "completed", "cancelled"):
        raise HTTPException(400, "Invalid status")
    f = {"id": aid}
    if ctx.role == "doctor":
        f["doctor_id"] = ctx.user["id"]
    a = await ctx.c("appointments").update(f, {"status": st}, raw={"$push": {"history": {"status": st, "at": iso(), "by": ctx.user["name"]}}})
    if not a:
        raise HTTPException(404, "Appointment not found")
    return a


# ---------------- Consultations ----------------
class ConsultIn(BaseModel):
    chief_complaints: str = ""
    symptoms: List[str] = []
    hpi: str = ""
    examination: str = ""
    diagnosis: List[str] = []
    notes: str = ""
    medicines: List[dict] = []
    investigations: List[dict] = []
    advice: str = ""
    follow_up_date: str = ""
    vitals: dict = {}


async def own_consult(ctx, cid, draft=False):
    c = await ctx.c("consultations").get(cid, "Consultation")
    if ctx.role == "doctor" and c["doctor_id"] != ctx.user["id"]:
        raise HTTPException(403, "Only the consulting doctor can modify this consultation")
    if draft and c["status"] != "draft":
        raise HTTPException(400, "Consultation already completed")
    return c


@router.post("/consultations")
async def start_consult(body: dict, ctx: Ctx = Depends(need("consultations"))):
    if ctx.role != "doctor":
        raise HTTPException(403, "Only doctors can start consultations")
    a = await ctx.c("appointments").find_one({"id": body.get("appointment_id", ""), "doctor_id": ctx.user["id"]})
    if not a:
        raise HTTPException(404, "Appointment not found")
    ex = await ctx.c("consultations").find_one({"appointment_id": a["id"]})
    if ex:
        return clean(ex)
    p = await ctx.c("patients").get(a["patient_id"], "Patient")
    seq = await next_seq(ctx.tid, "consult")
    c = await ctx.c("consultations").insert({
        "number": f"C-{seq:05d}", "appointment_id": a["id"], "patient_id": p["id"], "patient_name": p["name"], "uhid": p["uhid"],
        "doctor_id": ctx.user["id"], "doctor_name": ctx.user["name"], "type": a.get("type"), "status": "draft", "vitals": p.get("vitals") or {},
        **{k: v for k, v in ConsultIn().model_dump().items() if k != "vitals"}, "translations": {}})
    await ctx.c("appointments").update({"id": a["id"]}, {"status": "in_consultation"})
    return c


@router.get("/consultations")
async def list_consults(status: str = "", patient_id: str = "", ctx: Ctx = Depends(need("consultations"))):
    f = {}
    if status:
        f["status"] = status
    if patient_id:
        f["patient_id"] = patient_id
    elif ctx.role == "doctor":
        f["doctor_id"] = ctx.user["id"]
    return await ctx.c("consultations").find(f, sort=[("created_at", -1)], limit=100)


@router.get("/consultations/{cid}")
async def get_consult(cid: str, ctx: Ctx = Depends(need("consultations"))):
    c = await ctx.c("consultations").get(cid, "Consultation")
    p = await ctx.c("patients").get(c["patient_id"], "Patient")
    doctor = await db.users.find_one({"tenant_id": ctx.tid, "id": c["doctor_id"]}, {"_id": 0, "password_hash": 0})
    return {"consultation": c, "patient": p, "doctor": doctor}


@router.put("/consultations/{cid}")
async def save_consult(cid: str, body: ConsultIn, ctx: Ctx = Depends(need("consultations"))):
    await own_consult(ctx, cid, draft=True)
    return await ctx.c("consultations").update({"id": cid}, body.model_dump())


@router.post("/consultations/{cid}/complete")
async def complete_consult(cid: str, body: dict, ctx: Ctx = Depends(need("consultations"))):
    c = await own_consult(ctx, cid, draft=True)
    if not body.get("approved"):
        raise HTTPException(400, "Doctor must review and approve diagnosis and prescription")
    if not c.get("diagnosis") and not c.get("chief_complaints"):
        raise HTTPException(400, "Add chief complaints or diagnosis before completing")
    c = await ctx.c("consultations").update({"id": cid}, {"status": "completed", "completed_at": iso(), "approved_by": ctx.user["name"]})
    a = await ctx.c("appointments").update({"id": c["appointment_id"]}, {"status": "completed"})
    tests = [i for i in c.get("investigations", []) if i.get("test_id")]
    if tests:
        catalog = {t["id"]: t for t in await ctx.c("lab_tests").find({"id": {"$in": [i["test_id"] for i in tests]}})}
        seq = await next_seq(ctx.tid, "lab")
        await ctx.c("lab_orders").insert({
            "number": f"L-{seq:05d}", "patient_id": c["patient_id"], "patient_name": c["patient_name"], "uhid": c["uhid"], "consultation_id": cid,
            "doctor_id": ctx.user["id"], "doctor_name": ctx.user["name"], "status": "requested", "sample_id": "",
            "tests": [{"test_id": t["id"], "name": t["name"], "type": t["type"], "price": t.get("price", 0),
                       "results": [{"param": x["param"], "unit": x["unit"], "low": x["low"], "high": x["high"],
                                    "range": f"{x['low']} - {x['high']}" if x["low"] is not None else "", "value": "", "flag": ""} for x in t["parameters"]]}
                      for t in catalog.values()]})
    meds = c.get("medicines") or []
    if meds:
        await ctx.c("dispense").insert({"consultation_id": cid, "number": c["number"], "patient_id": c["patient_id"], "patient_name": c["patient_name"],
                                        "uhid": c["uhid"], "doctor_name": ctx.user["name"], "status": "pending",
                                        "items": [{k: m.get(k) for k in ("medicine_id", "name", "dosage", "frequency", "duration", "qty")} for m in meds]})
    if c.get("follow_up_date"):
        await ctx.c("followups").insert({"patient_id": c["patient_id"], "patient_name": c["patient_name"], "uhid": c["uhid"], "doctor_id": ctx.user["id"],
                                         "doctor_name": ctx.user["name"], "date": c["follow_up_date"], "consultation_id": cid, "status": "pending"})
    fee = float((a or {}).get("fee") or 0)
    if fee > 0:
        from routes_ops import make_invoice
        await make_invoice(ctx, c["patient_id"], [{"description": f"Consultation - {ctx.user['name']}", "category": "consultation", "qty": 1, "rate": fee}],
                           source=f"consultation:{cid}")
    await audit(ctx, "complete_consultation", "consultation", cid, c["number"])
    return c


@router.get("/consultations/{cid}/pdf")
async def consult_pdf(cid: str, ctx: Ctx = Depends(need("consultations"))):
    d = await get_consult(cid, ctx)
    if d["consultation"]["status"] != "completed":
        raise HTTPException(400, "Prescription is available only after the doctor approves and completes the consultation")
    h = await db.hospitals.find_one({"id": ctx.tid}, {"_id": 0})
    return Response(prescription_pdf(h, d["consultation"], d["patient"], d["doctor"] or {}), media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="prescription-{d["consultation"]["number"]}.pdf"'})


LANGS = {"hi": "Hindi", "gu": "Gujarati"}


def patient_facing(c):
    return {"diagnosis": ", ".join(c.get("diagnosis") or []), "advice": c.get("advice", ""),
            "medicines": [{"name": m.get("name"), "dosage": m.get("dosage", ""), "frequency": m.get("frequency", ""),
                           "duration": m.get("duration", ""), "instructions": m.get("instructions", "")} for m in c.get("medicines") or []],
            "follow_up": f"Follow-up on {c['follow_up_date']}" if c.get("follow_up_date") else ""}


@router.post("/consultations/{cid}/translate")
async def translate(cid: str, body: dict, ctx: Ctx = Depends(need("consultations"))):
    lang = body.get("lang")
    if lang not in LANGS:
        raise HTTPException(400, "Supported languages: Hindi, Gujarati")
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        raise HTTPException(503, "AI translation is not configured")
    c = await own_consult(ctx, cid)
    src = patient_facing(c)
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": api_key,
                    "anthropic-version": "2023-06-01",
                },
                json={
                    "model": "claude-sonnet-5-5",
                    "max_tokens": 2048,
                    "system": (
                        "You translate prescription text for patients. Keep medicine "
                        "brand/generic names, numbers, doses and dates unchanged "
                        "(you may transliterate medicine names in brackets). "
                        "Return ONLY valid JSON with the same keys and structure."
                    ),
                    "messages": [{
                        "role": "user",
                        "content": f"Translate the values into {LANGS[lang]}:\n{json.dumps(src, ensure_ascii=False)}",
                    }],
                },
            )
            response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, dict) or not isinstance(payload.get("content"), list):
            raise ValueError("Invalid translation response")
        raw = "".join(
            block.get("text", "")
            for block in payload["content"]
            if isinstance(block, dict)
            and block.get("type") == "text"
            and isinstance(block.get("text"), str)
        )
        if not raw:
            raise ValueError("Translation response did not contain text")
        out = json.loads(raw)
    except (httpx.RequestError, httpx.HTTPStatusError, json.JSONDecodeError, ValueError) as exc:
        raise HTTPException(502, "Translation service unavailable. You can type the translation manually.") from exc
    await ctx.c("consultations").update({"id": cid}, {f"translations.{lang}": {"content": out, "reviewed": False, "source": "ai", "at": iso()}})
    return {"content": out, "reviewed": False, "source": "ai"}


@router.put("/consultations/{cid}/translation/{lang}")
async def save_translation(cid: str, lang: str, body: dict, ctx: Ctx = Depends(need("consultations"))):
    if lang not in LANGS:
        raise HTTPException(400, "Unsupported language")
    c = await own_consult(ctx, cid)
    content = body.get("content") or patient_facing(c)
    rec = {"content": content, "reviewed": bool(body.get("reviewed")), "source": body.get("source", "manual"), "at": iso(),
           "reviewed_by": ctx.user["name"] if body.get("reviewed") else None}
    await ctx.c("consultations").update({"id": cid}, {f"translations.{lang}": rec})
    await audit(ctx, "review_translation" if rec["reviewed"] else "save_translation", "consultation", cid, lang)
    return rec


CDS = {
    "fever": ["Viral fever", "Typhoid (consider Widal/blood culture)", "Malaria (consider smear/RDT)", "Dengue (consider NS1/CBC)"],
    "cough": ["Upper respiratory tract infection", "Acute bronchitis", "Allergic rhinitis with post-nasal drip"],
    "headache": ["Tension-type headache", "Migraine", "Sinusitis"],
    "abdominal pain": ["Acute gastritis", "Gastroenteritis", "Acid peptic disease"],
    "vomiting": ["Acute gastroenteritis", "Gastritis"],
    "diarrhea": ["Acute gastroenteritis", "Food poisoning"],
    "chest pain": ["Musculoskeletal pain", "GERD", "Rule out acute coronary syndrome (ECG/troponin)"],
    "breathlessness": ["Bronchial asthma", "COPD exacerbation", "Rule out heart failure"],
    "joint pain": ["Osteoarthritis", "Rheumatoid arthritis", "Gout"],
    "sore throat": ["Acute pharyngitis", "Tonsillitis"],
    "body ache": ["Viral fever", "Myalgia"],
    "dizziness": ["Benign positional vertigo", "Hypotension", "Anemia"],
    "burning urination": ["Urinary tract infection"],
    "rash": ["Allergic dermatitis", "Viral exanthem"],
    "fatigue": ["Anemia", "Hypothyroidism", "Diabetes mellitus"],
}


@router.get("/cds/suggest")
async def cds(symptoms: str = "", ctx: Ctx = Depends(need("consultations"))):
    sy = [s.strip().lower() for s in symptoms.split(",") if s.strip()]
    score = {}
    for s in sy:
        for d in CDS.get(s, []):
            score[d] = score.get(d, 0) + 1
    return {"symptoms": list(CDS.keys()), "suggestions": [d for d, _ in sorted(score.items(), key=lambda x: -x[1])][:8],
            "disclaimer": "Clinical decision support only. Suggestions are not diagnoses; the doctor must confirm."}


@router.get("/medicines/search")
async def med_search(q: str = "", ctx: Ctx = Depends(need("consultations", "pharmacy"))):
    rx = {"$regex": re.escape(q), "$options": "i"}
    return await ctx.c("medicines").find({"active": True, "$or": [{"name": rx}, {"generic": rx}]}, limit=15,
                                         projection={"id": 1, "name": 1, "generic": 1, "form": 1, "stock": 1, "category": 1})


@router.get("/followups")
async def followups(status: str = "pending", ctx: Ctx = Depends(need("consultations", "appointments"))):
    f = {"status": status} if status else {}
    if ctx.role == "doctor":
        f["doctor_id"] = ctx.user["id"]
    return await ctx.c("followups").find(f, sort=[("date", 1)], limit=200)


@router.patch("/followups/{fid}")
async def edit_followup(fid: str, body: dict, ctx: Ctx = Depends(need("consultations", "appointments"))):
    if body.get("status") not in ("pending", "done", "cancelled", "booked"):
        raise HTTPException(400, "Invalid status")
    r = await ctx.c("followups").update({"id": fid}, {"status": body["status"]})
    if not r:
        raise HTTPException(404, "Follow-up not found")
    return r


# ---------------- Video consultations ----------------
@router.post("/video/{aid}/start")
async def video_start(aid: str, ctx: Ctx = Depends(need("video"))):
    a = await ctx.c("appointments").get(aid, "Appointment")
    if a["doctor_id"] != ctx.user["id"]:
        raise HTTPException(403, "Only the assigned doctor can start this video consultation")
    room = await ctx.c("video_rooms").find_one({"appointment_id": aid, "status": "active", "expires_at": {"$gt": iso()}})
    if not room:
        room = await ctx.c("video_rooms").insert({"appointment_id": aid, "patient_id": a["patient_id"], "patient_name": a["patient_name"],
                                                  "doctor_id": a["doctor_id"], "doctor_name": a["doctor_name"], "key": secrets.token_urlsafe(24),
                                                  "status": "active", "expires_at": (now() + timedelta(hours=12)).isoformat()})
        await audit(ctx, "start_video", "appointment", aid)
    return clean(room)


@router.post("/video/rooms/{rid}/end")
async def video_end(rid: str, ctx: Ctx = Depends(need("video"))):
    r = await ctx.c("video_rooms").update({"id": rid, "doctor_id": ctx.user["id"]}, {"status": "ended", "ended_at": iso()})
    if not r:
        raise HTTPException(404, "Room not found")
    return {"ok": True}


async def room_identity(request: Request, rid: str, k: str):
    room = await db.video_rooms.find_one({"id": rid}, {"_id": 0})
    if not room or room["status"] != "active" or room["expires_at"] < iso():
        raise HTTPException(404, "Video room is not active")
    if k and secrets.compare_digest(k, room["key"]):
        return room, "patient"
    try:
        ctx = await current(request)
    except HTTPException:
        raise HTTPException(403, "Not authorised for this room")
    if ctx.tid != room["tenant_id"]:
        raise HTTPException(403, "Not authorised for this room")
    if ctx.role == "patient":
        if ctx.user.get("patient_id") != room["patient_id"]:
            raise HTTPException(403, "Not authorised for this room")
        return room, "patient"
    if "video" not in ctx.perms() or ctx.user["id"] != room["doctor_id"]:
        raise HTTPException(403, "Only the assigned doctor and patient can join this room")
    return room, "doctor"


@router.get("/video-room/{rid}")
async def room_info(rid: str, request: Request, k: str = ""):
    room, who = await room_identity(request, rid, k)
    return {"id": room["id"], "me": who, "doctor_name": room["doctor_name"], "patient_name": room["patient_name"], "status": room["status"]}


@router.post("/video-room/{rid}/signal")
async def signal_post(rid: str, body: dict, request: Request, k: str = ""):
    room, who = await room_identity(request, rid, k)
    if body.get("kind") not in ("offer", "answer", "ice", "bye", "hello"):
        raise HTTPException(400, "Invalid signal")
    await db.video_signals.insert_one({"room_id": rid, "from": who, "kind": body["kind"], "data": body.get("data"), "at": iso(), "seq": now().timestamp()})
    return {"ok": True}


@router.get("/video-room/{rid}/signal")
async def signal_get(rid: str, request: Request, since: float = 0, k: str = ""):
    room, who = await room_identity(request, rid, k)
    msgs = await db.video_signals.find({"room_id": rid, "from": {"$ne": who}, "seq": {"$gt": since}}, {"_id": 0}).sort("seq", 1).to_list(200)
    return msgs
