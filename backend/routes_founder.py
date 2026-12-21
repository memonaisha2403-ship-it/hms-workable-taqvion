from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from core import db, founder_only, Ctx, PACKAGES, ALL_MODULES, CORE_MODULES, gen_password, hash_pw, today, iso, new_id, clean
from seed import create_hospital, unique_code

router = APIRouter(prefix="/api/founder")


class HospitalIn(BaseModel):
    name: str = Field(min_length=2)
    city: str = ""
    address: str = ""
    phone: str = ""
    email: str = ""
    package: str = "Professional"
    modules: Optional[List[str]] = None
    expiry_date: str
    admin_name: str = Field(min_length=2)
    admin_email: str = Field(min_length=5)


class HospitalPatch(BaseModel):
    name: Optional[str] = None
    city: Optional[str] = None
    address: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    package: Optional[str] = None
    modules: Optional[List[str]] = None
    expiry_date: Optional[str] = None
    status: Optional[str] = None


async def founder_audit(ctx, action, hid, details=""):
    await db.audit_logs.insert_one({"id": new_id(), "tenant_id": None, "user_id": ctx.user["id"], "user_name": ctx.user["name"], "role": "founder",
                                    "action": action, "entity": "hospital", "entity_id": hid, "details": details, "created_at": iso()})


@router.get("/meta")
async def meta(ctx: Ctx = Depends(founder_only)):
    return {"packages": PACKAGES, "modules": [m for m in ALL_MODULES if m not in CORE_MODULES]}


@router.get("/stats")
async def stats(ctx: Ctx = Depends(founder_only)):
    hs = await db.hospitals.find({}, {"_id": 0, "status": 1, "expiry_date": 1, "package": 1}).to_list(10000)
    t = today()
    return {"total": len(hs), "active": sum(1 for h in hs if h["status"] == "active" and h["expiry_date"] >= t),
            "inactive": sum(1 for h in hs if h["status"] != "active"), "expired": sum(1 for h in hs if h["expiry_date"] < t),
            "patients": await db.patients.count_documents({}), "users": await db.users.count_documents({"role": {"$nin": ["founder", "patient"]}}),
            "by_package": {p: sum(1 for h in hs if h.get("package") == p) for p in PACKAGES}}


@router.get("/hospitals")
async def list_hospitals(ctx: Ctx = Depends(founder_only)):
    hs = await db.hospitals.find({}, {"_id": 0, "logo_b64": 0}).sort("created_at", -1).to_list(10000)
    for h in hs:
        h["staff_count"] = await db.users.count_documents({"tenant_id": h["id"], "role": {"$nin": ["patient"]}})
        h["patient_count"] = await db.patients.count_documents({"tenant_id": h["id"]})
        admin = await db.users.find_one({"tenant_id": h["id"], "role": "admin"}, {"_id": 0, "email": 1, "name": 1})
        h["admin"] = admin
    return hs


@router.post("/hospitals")
async def add_hospital(body: HospitalIn, ctx: Ctx = Depends(founder_only)):
    if body.package not in PACKAGES:
        raise HTTPException(400, "Unknown package")
    code = await unique_code(body.name)
    pw = gen_password()
    data = body.model_dump()
    data["code"] = code
    h, _ = await create_hospital(data, body.admin_name, body.admin_email, pw)
    await founder_audit(ctx, "create_hospital", h["id"], body.name)
    return {"hospital": clean(h), "credentials": {"hospital_code": code, "email": body.admin_email.lower(), "password": pw}}


@router.patch("/hospitals/{hid}")
async def edit_hospital(hid: str, body: HospitalPatch, ctx: Ctx = Depends(founder_only)):
    upd = {k: v for k, v in body.model_dump().items() if v is not None}
    if "status" in upd and upd["status"] not in ("active", "inactive"):
        raise HTTPException(400, "Invalid status")
    if upd.get("package") and upd["package"] not in PACKAGES:
        raise HTTPException(400, "Unknown package")
    h = await db.hospitals.find_one_and_update({"id": hid}, {"$set": upd}, projection={"_id": 0, "logo_b64": 0}, return_document=True)
    if not h:
        raise HTTPException(404, "Hospital not found")
    await founder_audit(ctx, "update_hospital", hid, ", ".join(f"{k}={v}" for k, v in upd.items()))
    return h


@router.post("/hospitals/{hid}/reset-admin")
async def reset_admin(hid: str, ctx: Ctx = Depends(founder_only)):
    h = await db.hospitals.find_one({"id": hid}, {"_id": 0})
    admin = await db.users.find_one({"tenant_id": hid, "role": "admin"}, {"_id": 0})
    if not h or not admin:
        raise HTTPException(404, "Hospital admin not found")
    pw = gen_password()
    await db.users.update_one({"id": admin["id"]}, {"$set": {"password_hash": hash_pw(pw)}, "$inc": {"session_version": 1}})
    await founder_audit(ctx, "reset_admin_password", hid)
    return {"hospital_code": h["code"], "email": admin["email"], "password": pw}


@router.get("/audit")
async def founder_logs(ctx: Ctx = Depends(founder_only)):
    return await db.audit_logs.find({"role": "founder"}, {"_id": 0}).sort("created_at", -1).limit(200).to_list(200)
