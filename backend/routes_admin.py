import csv
import base64
import binascii
import io
import json
import re
from datetime import date, timedelta
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from PIL import Image, UnidentifiedImageError
from core import db, need, any_staff, Ctx, ROLES, ROLE_DEFAULTS, ALL_MODULES, gen_password, hash_pw, today, iso, audit, clean

router = APIRouter(prefix="/api")


class StaffIn(BaseModel):
    name: str = Field(min_length=2)
    email: str = Field(min_length=5)
    role: str
    phone: str = ""
    department_id: str = ""
    qualification: str = ""
    registration_no: str = ""
    consultation_fee: float = 0
    signature_text: str = ""
    permissions: Optional[List[str]] = None
    password: Optional[str] = None


class StaffPatch(BaseModel):
    name: Optional[str] = None
    role: Optional[str] = None
    phone: Optional[str] = None
    department_id: Optional[str] = None
    qualification: Optional[str] = None
    registration_no: Optional[str] = None
    consultation_fee: Optional[float] = None
    signature_text: Optional[str] = None
    permissions: Optional[List[str]] = None
    active: Optional[bool] = None
    mfa_enabled: Optional[bool] = None


def staff_q(ctx):
    return {"tenant_id": ctx.tid, "role": {"$nin": ["patient", "founder"]}}


async def dept_name(ctx, did):
    if not did:
        return ""
    d = await ctx.c("departments").find_one({"id": did})
    if not d:
        raise HTTPException(400, "Unknown department")
    return d["name"]


@router.get("/meta/roles")
async def roles_meta(ctx: Ctx = Depends(any_staff)):
    return {"roles": ROLES, "defaults": ROLE_DEFAULTS, "modules": [m for m in ALL_MODULES if m in ctx.hospital["modules"] or m in ("dashboard", "staff", "reports", "settings")]}


@router.get("/staff")
async def list_staff(ctx: Ctx = Depends(need("staff"))):
    return await db.users.find(staff_q(ctx), {"_id": 0, "password_hash": 0}).sort("name", 1).to_list(2000)


@router.post("/staff")
async def add_staff(body: StaffIn, ctx: Ctx = Depends(need("staff"))):
    if body.role not in ROLES:
        raise HTTPException(400, "Invalid role")
    email = body.email.strip().lower()
    if await db.users.find_one({"tenant_id": ctx.tid, "email": email}):
        raise HTTPException(400, "A staff account with this email already exists")
    pw = body.password or gen_password()
    if len(pw) < 8:
        raise HTTPException(400, "Password must be at least 8 characters")
    data = body.model_dump(exclude={"password"})
    data.update(email=email, department_name=await dept_name(ctx, body.department_id), password_hash=hash_pw(pw), active=True, mfa_enabled=False)
    u = await ctx.c("users").insert(data)
    await audit(ctx, "create_staff", "user", u["id"], f"{body.name} ({body.role})")
    return {"user": clean(u), "credentials": {"hospital_code": ctx.hospital["code"], "email": email, "password": pw}}


@router.patch("/staff/{uid}")
async def edit_staff(uid: str, body: StaffPatch, ctx: Ctx = Depends(need("staff"))):
    upd = {k: v for k, v in body.model_dump().items() if v is not None}
    if "role" in upd and upd["role"] not in ROLES:
        raise HTTPException(400, "Invalid role")
    if uid == ctx.user["id"] and (upd.get("active") is False or upd.get("role", "admin") != "admin"):
        raise HTTPException(400, "You cannot deactivate or demote your own account")
    if "department_id" in upd:
        upd["department_name"] = await dept_name(ctx, upd["department_id"])
    raw = {"$inc": {"session_version": 1}} if ("role" in upd or "permissions" in upd or upd.get("active") is False) else None
    u = await db.users.find_one_and_update({**staff_q(ctx), "id": uid}, {"$set": upd, **(raw or {})}, projection={"_id": 0, "password_hash": 0}, return_document=True)
    if not u:
        raise HTTPException(404, "Staff not found")
    await audit(ctx, "update_staff", "user", uid, ", ".join(upd.keys()))
    return u


@router.post("/staff/{uid}/reset-password")
async def reset_staff_pw(uid: str, ctx: Ctx = Depends(need("staff"))):
    pw = gen_password()
    r = await db.users.update_one({**staff_q(ctx), "id": uid}, {"$set": {"password_hash": hash_pw(pw)}, "$inc": {"session_version": 1}})
    if not r.matched_count:
        raise HTTPException(404, "Staff not found")
    await audit(ctx, "reset_password", "user", uid)
    return {"password": pw}


@router.get("/doctors")
async def doctors(ctx: Ctx = Depends(any_staff)):
    return await db.users.find({"tenant_id": ctx.tid, "role": "doctor", "active": True},
                               {"_id": 0, "id": 1, "name": 1, "department_id": 1, "department_name": 1, "consultation_fee": 1, "qualification": 1}).to_list(500)


@router.get("/departments")
async def departments(ctx: Ctx = Depends(any_staff)):
    return await ctx.c("departments").find(sort=[("name", 1)])


@router.post("/departments")
async def add_department(body: dict, ctx: Ctx = Depends(need("staff"))):
    name = (body.get("name") or "").strip()
    if len(name) < 2:
        raise HTTPException(400, "Department name required")
    return await ctx.c("departments").insert({"name": name, "active": True})


@router.patch("/departments/{did}")
async def edit_department(did: str, body: dict, ctx: Ctx = Depends(need("staff"))):
    d = await ctx.c("departments").update({"id": did}, {k: body[k] for k in ("name", "active") if k in body})
    if not d:
        raise HTTPException(404, "Department not found")
    return d


@router.post("/attendance/check")
async def check_in_out(ctx: Ctx = Depends(any_staff)):
    col = ctx.c("attendance")
    rec = await col.find_one({"user_id": ctx.user["id"], "date": today()})
    if not rec:
        return await col.insert({"user_id": ctx.user["id"], "user_name": ctx.user["name"], "role": ctx.role, "date": today(), "check_in": iso(), "check_out": None})
    if rec.get("check_out"):
        raise HTTPException(400, "Already checked out today")
    return await col.update({"id": rec["id"]}, {"check_out": iso()})


@router.get("/attendance/me")
async def my_attendance(ctx: Ctx = Depends(any_staff)):
    return await ctx.c("attendance").find({"user_id": ctx.user["id"]}, sort=[("date", -1)], limit=30)


@router.get("/attendance")
async def attendance(day: str = "", ctx: Ctx = Depends(need("staff"))):
    return await ctx.c("attendance").find({"date": day or today()}, sort=[("check_in", 1)])


class ShiftIn(BaseModel):
    user_id: str
    date: str
    start: str
    end: str
    label: str = ""


@router.get("/shifts")
async def shifts(start: str = "", ctx: Ctx = Depends(any_staff)):
    s = start or today()
    end = (date.fromisoformat(s) + timedelta(days=7)).isoformat()
    f = {"date": {"$gte": s, "$lt": end}}
    if "staff" not in ctx.perms():
        f["user_id"] = ctx.user["id"]
    return await ctx.c("shifts").find(f, sort=[("date", 1), ("start", 1)])


@router.post("/shifts")
async def add_shift(body: ShiftIn, ctx: Ctx = Depends(need("staff"))):
    u = await db.users.find_one({**staff_q(ctx), "id": body.user_id}, {"_id": 0, "name": 1, "role": 1})
    if not u:
        raise HTTPException(404, "Staff not found")
    return await ctx.c("shifts").insert({**body.model_dump(), "user_name": u["name"], "role": u["role"]})


@router.delete("/shifts/{sid}")
async def del_shift(sid: str, ctx: Ctx = Depends(need("staff"))):
    if not await ctx.c("shifts").delete({"id": sid}):
        raise HTTPException(404, "Shift not found")
    return {"ok": True}


SETTINGS_FIELDS = ("name", "address", "city", "phone", "email", "gst_number", "gst_percent", "consultation_fee", "logo_b64")


def validate_logo(value):
    if not value:
        return
    if len(value) > 700_000:
        raise HTTPException(400, "Logo must be under 500KB")
    try:
        prefix, encoded = value.split(",", 1)
        expected_format = {"data:image/png;base64": "PNG", "data:image/jpeg;base64": "JPEG"}[prefix]
        content = base64.b64decode(encoded, validate=True)
        with Image.open(io.BytesIO(content)) as image:
            if image.format != expected_format or image.width * image.height > 4_000_000:
                raise HTTPException(400, "Logo must be a valid PNG or JPEG under 4 megapixels")
            image.verify()
    except (ValueError, KeyError, binascii.Error, UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise HTTPException(400, "Logo must be a valid PNG or JPEG image")


@router.get("/settings")
async def get_settings(ctx: Ctx = Depends(any_staff)):
    h = await db.hospitals.find_one({"id": ctx.tid}, {"_id": 0})
    return h


@router.patch("/settings")
async def patch_settings(body: dict, ctx: Ctx = Depends(need("settings"))):
    upd = {k: body[k] for k in SETTINGS_FIELDS if k in body}
    if "gst_percent" in upd:
        upd["gst_percent"] = float(upd["gst_percent"] or 0)
        if not 0 <= upd["gst_percent"] <= 28:
            raise HTTPException(400, "GST must be between 0 and 28%")
    if "consultation_fee" in upd:
        upd["consultation_fee"] = float(upd["consultation_fee"] or 0)
    if "logo_b64" in upd:
        validate_logo(upd["logo_b64"])
    await db.hospitals.update_one({"id": ctx.tid}, {"$set": upd})
    await audit(ctx, "update_settings", "hospital", ctx.tid, ", ".join(k for k in upd if k != "logo_b64"))
    return await db.hospitals.find_one({"id": ctx.tid}, {"_id": 0})


@router.get("/audit-logs")
async def audit_logs(page: int = 1, q: str = "", ctx: Ctx = Depends(need("staff", "reports"))):
    f = {"tenant_id": ctx.tid}
    if q:
        pattern = re.escape(q)
        f["$or"] = [{"action": {"$regex": pattern, "$options": "i"}}, {"user_name": {"$regex": pattern, "$options": "i"}}, {"entity": {"$regex": pattern, "$options": "i"}}]
    total = await db.audit_logs.count_documents(f)
    items = await db.audit_logs.find(f, {"_id": 0}).sort("created_at", -1).skip((page - 1) * 25).limit(25).to_list(25)
    return {"items": items, "total": total}


def date_range(rng: str):
    end = date.today()
    days = {"day": 1, "week": 7, "month": 30}.get(rng, 7)
    return [(end - timedelta(days=i)).isoformat() for i in range(days - 1, -1, -1)]


@router.get("/dashboard")
async def dashboard(range: str = "week", ctx: Ctx = Depends(need("dashboard"))):
    days = date_range(range)
    start, t = days[0], today()
    appts = ctx.c("appointments")
    pay = await ctx.c("payments").aggregate([{"$match": {"date": {"$gte": start}}}, {"$group": {"_id": "$date", "v": {"$sum": "$amount"}}}])
    pay_map = {x["_id"]: x["v"] for x in pay}
    visits = await appts.aggregate([{"$match": {"date": {"$gte": start, "$lte": t}, "status": {"$ne": "cancelled"}}}, {"$group": {"_id": "$date", "v": {"$sum": 1}}}])
    v_map = {x["_id"]: x["v"] for x in visits}
    dept = await appts.aggregate([{"$match": {"date": {"$gte": start, "$lte": t}}}, {"$group": {"_id": "$department_name", "total": {"$sum": 1},
                                  "completed": {"$sum": {"$cond": [{"$eq": ["$status", "completed"]}, 1, 0]}}}}])
    cat = await ctx.c("invoices").aggregate([{"$match": {"created_at": {"$gte": start}}}, {"$unwind": "$items"}, {"$group": {"_id": "$items.category", "v": {"$sum": "$items.amount"}}}])
    due = await ctx.c("invoices").aggregate([{"$match": {"balance": {"$gt": 0}}}, {"$group": {"_id": None, "v": {"$sum": "$balance"}, "n": {"$sum": 1}}}])
    meds = await ctx.c("medicines").find({"active": True}, projection={"stock": 1, "reorder_level": 1, "mrp": 1})
    present = await ctx.c("attendance").find({"date": t, "role": "doctor"}, projection={"user_id": 1})
    return {
        "total_patients": await ctx.c("patients").count(),
        "today_registrations": await ctx.c("patients").count({"created_at": {"$gte": t}}),
        "today_appointments": await appts.count({"date": t}),
        "doctors_total": await db.users.count_documents({"tenant_id": ctx.tid, "role": "doctor", "active": True}),
        "doctors_available": len(present),
        "pending_consultations": await appts.count({"date": t, "status": {"$in": ["waiting", "in_consultation"]}}),
        "lab_pending": await ctx.c("lab_orders").count({"status": {"$ne": "approved"}}),
        "low_stock": sum(1 for m in meds if m.get("stock", 0) <= m.get("reorder_level", 0)),
        "stock_value": round(sum(m.get("stock", 0) * m.get("mrp", 0) for m in meds), 2),
        "revenue": round(sum(pay_map.values()), 2),
        "outstanding": round(due[0]["v"], 2) if due else 0, "outstanding_count": due[0]["n"] if due else 0,
        "series": [{"date": d[5:], "visits": v_map.get(d, 0), "revenue": round(pay_map.get(d, 0), 2)} for d in days],
        "departments": [{"name": x["_id"] or "Unassigned", "total": x["total"], "completed": x["completed"]} for x in dept],
        "revenue_by_category": [{"name": x["_id"] or "other", "value": round(x["v"], 2)} for x in cat],
    }


REPORTS = {
    "patients": ("patients", ["uhid", "name", "mobile", "gender", "age", "blood_group", "created_at"], "created_at"),
    "appointments": ("appointments", ["date", "token", "patient_name", "uhid", "doctor_name", "department_name", "status", "type"], "date"),
    "invoices": ("invoices", ["number", "created_at", "patient_name", "uhid", "total", "paid", "balance", "status"], "created_at"),
    "collections": ("payments", ["date", "invoice_number", "patient_name", "method", "amount"], "date"),
    "lab": ("lab_orders", ["number", "created_at", "patient_name", "doctor_name", "status"], "created_at"),
}


@router.get("/reports/export")
async def export(type: str, start: str = "", end: str = "", ctx: Ctx = Depends(need("reports"))):
    if type not in REPORTS:
        raise HTTPException(400, "Unknown report")
    coll, cols, dfield = REPORTS[type]
    f = {}
    if start or end:
        f[dfield] = {**({"$gte": start} if start else {}), **({"$lte": end + "~"} if end else {})}
    rows = await ctx.c(coll).find(f, sort=[(dfield, -1)])
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(cols)
    for r in rows:
        w.writerow([r.get(c, "") for c in cols])
    await audit(ctx, "export_report", type)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv", headers={"Content-Disposition": f"attachment; filename={type}-{today()}.csv"})


@router.get("/backup")
async def backup(ctx: Ctx = Depends(need("settings"))):
    if ctx.role != "admin":
        raise HTTPException(403, "Admin only")
    out = {}
    for c in ["patients", "appointments", "consultations", "lab_orders", "invoices", "payments", "medicines", "suppliers", "departments", "followups", "communications"]:
        out[c] = await ctx.c(c).find()
    await audit(ctx, "backup_export", "hospital", ctx.tid)
    return StreamingResponse(iter([json.dumps(out, default=str)]), media_type="application/json",
                             headers={"Content-Disposition": f"attachment; filename=taqvion-backup-{ctx.hospital['code']}-{today()}.json"})


@router.get("/notifications")
async def notifications(ctx: Ctx = Depends(any_staff)):
    p, out = ctx.perms(), []
    t = today()
    if "appointments" in p or "consultations" in p:
        f = {"date": t, "status": "waiting"}
        if ctx.role == "doctor":
            f["doctor_id"] = ctx.user["id"]
        n = await ctx.c("appointments").count(f)
        if n:
            out.append({"type": "queue", "text": f"{n} patient(s) waiting in queue", "link": "/doctor" if ctx.role == "doctor" else "/appointments"})
    if "consultations" in p:
        n = await ctx.c("followups").count({"doctor_id": ctx.user["id"], "status": "pending", "date": {"$lte": t}})
        if n:
            out.append({"type": "followup", "text": f"{n} follow-up(s) due", "link": "/doctor"})
    if "lab" in p:
        n = await ctx.c("lab_orders").count({"status": {"$in": ["requested", "collected", "resulted"]}})
        if n:
            out.append({"type": "lab", "text": f"{n} lab order(s) pending", "link": "/lab"})
    if "pharmacy" in p:
        meds = await ctx.c("medicines").find({"active": True}, projection={"stock": 1, "reorder_level": 1})
        n = sum(1 for m in meds if m.get("stock", 0) <= m.get("reorder_level", 0))
        if n:
            out.append({"type": "stock", "text": f"{n} medicine(s) low on stock", "link": "/pharmacy"})
        n = await ctx.c("dispense").count({"status": "pending"})
        if n:
            out.append({"type": "dispense", "text": f"{n} prescription(s) to dispense", "link": "/pharmacy"})
    if "communications" in p:
        n = await ctx.c("messages").count({"from": "patient", "read": False})
        if n:
            out.append({"type": "message", "text": f"{n} unread patient message(s)", "link": "/communications"})
    return out
