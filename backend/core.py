import os
import uuid
import secrets
import bcrypt
import jwt
from datetime import datetime, timezone, timedelta, date
from fastapi import Request, HTTPException
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ReturnDocument

MONGO_URL = os.environ.get("MONGO_URL")
DB_NAME = os.environ.get("DB_NAME")
JWT_SECRET = os.environ.get("JWT_SECRET")
if not MONGO_URL:
    raise RuntimeError("MONGO_URL must be configured")
if not DB_NAME:
    raise RuntimeError("DB_NAME must be configured")
if not JWT_SECRET or len(JWT_SECRET.encode("utf-8")) < 32:
    raise RuntimeError("JWT_SECRET must contain at least 32 bytes of random data")

COOKIE_SAMESITE = os.environ.get("COOKIE_SAMESITE", "lax").lower()
if COOKIE_SAMESITE not in {"lax", "strict", "none"}:
    raise RuntimeError("COOKIE_SAMESITE must be lax, strict, or none")

client = AsyncIOMotorClient(MONGO_URL)
db = client[DB_NAME]
ACCESS_MIN = 30
REFRESH_HOURS = 12

ALL_MODULES = ["dashboard", "patients", "appointments", "consultations", "lab", "pharmacy",
               "billing", "communications", "video", "staff", "reports", "settings"]
CORE_MODULES = {"dashboard", "staff", "reports", "settings"}
ROLES = ["admin", "doctor", "reception", "lab", "pharmacy", "billing", "nurse", "staff"]
ROLE_DEFAULTS = {
    "admin": ALL_MODULES,
    "doctor": ["patients", "appointments", "consultations", "video"],
    "reception": ["patients", "appointments", "communications", "billing"],
    "nurse": ["patients", "appointments"],
    "lab": ["lab"],
    "pharmacy": ["pharmacy"],
    "billing": ["billing"],
    "staff": [],
}
CLINICAL_ROLES = {"admin", "doctor", "nurse"}
PACKAGES = {
    "Basic": ["patients", "appointments", "consultations", "billing", "communications"],
    "Professional": ["patients", "appointments", "consultations", "billing", "communications", "lab", "pharmacy"],
    "Enterprise": [m for m in ALL_MODULES if m not in CORE_MODULES],
}


def now():
    return datetime.now(timezone.utc)


def iso():
    return now().isoformat()


def today():
    return date.today().isoformat()


def new_id():
    return uuid.uuid4().hex


def gen_password():
    return "Tq@" + secrets.token_urlsafe(8)


def hash_pw(p: str) -> str:
    return bcrypt.hashpw(p.encode(), bcrypt.gensalt()).decode()


def verify_pw(p: str, h: str) -> bool:
    try:
        return bcrypt.checkpw(p.encode(), h.encode())
    except ValueError:
        return False


def make_token(sub: str, kind: str, delta: timedelta, extra=None) -> str:
    payload = {"sub": sub, "type": kind, "exp": now() + delta, **(extra or {})}
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def decode_token(token: str, kind: str) -> dict:
    try:
        p = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "Session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(401, "Invalid session")
    if p.get("type") != kind:
        raise HTTPException(401, "Invalid session")
    return p


def clean(doc):
    if doc is None:
        return None
    doc.pop("_id", None)
    doc.pop("password_hash", None)
    return doc


class TenantCollection:
    """Every read/write is forced into one hospital's tenant_id (application-level row security)."""

    def __init__(self, coll, tid):
        if not tid:
            raise HTTPException(403, "No hospital context")
        self.coll, self.tid = coll, tid

    def _q(self, f=None):
        return {**(f or {}), "tenant_id": self.tid}

    async def find(self, f=None, sort=None, limit=0, skip=0, projection=None):
        proj = {"_id": 0, **(projection or {})}
        cur = self.coll.find(self._q(f), proj)
        if sort:
            cur = cur.sort(sort)
        if skip:
            cur = cur.skip(skip)
        if limit:
            cur = cur.limit(limit)
        return await cur.to_list(limit or 5000)

    async def find_one(self, f, projection=None):
        return await self.coll.find_one(self._q(f), {"_id": 0, **(projection or {})})

    async def get(self, id_, label="Record"):
        doc = await self.find_one({"id": id_})
        if not doc:
            raise HTTPException(404, f"{label} not found")
        return doc

    async def insert(self, doc):
        doc = {"id": new_id(), "created_at": iso(), **doc, "tenant_id": self.tid}
        await self.coll.insert_one(dict(doc))
        doc.pop("_id", None)
        return doc

    async def update(self, f, set_=None, raw=None):
        upd = dict(raw or {})
        if set_:
            set_ = {k: v for k, v in set_.items() if k not in ("tenant_id", "id", "_id")}
            upd["$set"] = {**set_, "updated_at": iso()}
        return await self.coll.find_one_and_update(self._q(f), upd, projection={"_id": 0},
                                                   return_document=ReturnDocument.AFTER)

    async def count(self, f=None):
        return await self.coll.count_documents(self._q(f))

    async def delete(self, f):
        return (await self.coll.delete_one(self._q(f))).deleted_count

    async def aggregate(self, pipeline):
        return await self.coll.aggregate([{"$match": {"tenant_id": self.tid}}, *pipeline]).to_list(5000)


class Ctx:
    def __init__(self, user, hospital):
        self.user, self.hospital = user, hospital
        self.tid = user.get("tenant_id")
        self.role = user["role"]

    def c(self, name):
        return TenantCollection(db[name], self.tid)

    def perms(self):
        return effective_perms(self.user, self.hospital)


def effective_perms(user, hospital):
    if not hospital:
        return []
    base = user.get("permissions") if user.get("permissions") is not None else ROLE_DEFAULTS.get(user["role"], [])
    enabled = set(hospital.get("modules", [])) | CORE_MODULES
    return [m for m in base if m in enabled]


def hospital_problem(h):
    if not h:
        return "Hospital not found"
    if h.get("status") != "active":
        return "Hospital account is deactivated. Contact TAQVION support."
    if h.get("expiry_date") and h["expiry_date"] < today():
        return "Hospital subscription has expired. Contact TAQVION support."
    return None


async def current(request: Request) -> Ctx:
    token = request.cookies.get("access_token")
    auth = request.headers.get("Authorization", "")
    if not token and auth.startswith("Bearer "):
        token = auth[7:]
    if not token:
        raise HTTPException(401, "Not authenticated")
    p = decode_token(token, "access")
    user = await db.users.find_one({"id": p["sub"]}, {"_id": 0})
    if not user or not user.get("active", True):
        raise HTTPException(401, "Account not active")
    if user.get("session_version", 0) != p.get("sv", 0):
        raise HTTPException(401, "Session revoked")
    hospital = None
    if user["role"] != "founder":
        hospital = await db.hospitals.find_one({"id": user["tenant_id"]}, {"_id": 0, "logo_b64": 0})
        prob = hospital_problem(hospital)
        if prob:
            raise HTTPException(403, prob)
    user.pop("password_hash", None)
    return Ctx(user, hospital)


def need(*modules):
    async def dep(request: Request) -> Ctx:
        ctx = await current(request)
        if ctx.role in ("founder", "patient"):
            raise HTTPException(403, "Not permitted")
        if modules and not any(m in ctx.perms() for m in modules):
            raise HTTPException(403, "You do not have permission for this module")
        return ctx
    return dep


async def any_staff(request: Request) -> Ctx:
    return await need()(request)


async def founder_only(request: Request) -> Ctx:
    ctx = await current(request)
    if ctx.role != "founder":
        raise HTTPException(403, "Founder access only")
    return ctx


async def patient_only(request: Request) -> Ctx:
    ctx = await current(request)
    if ctx.role != "patient":
        raise HTTPException(403, "Patient portal only")
    return ctx


async def next_seq(tid: str, key: str) -> int:
    doc = await db.counters.find_one_and_update({"_id": f"{tid}:{key}"}, {"$inc": {"v": 1}},
                                                upsert=True, return_document=ReturnDocument.AFTER)
    return doc["v"]


async def audit(ctx: Ctx, action: str, entity: str, entity_id: str = "", details: str = ""):
    await db.audit_logs.insert_one({
        "id": new_id(), "tenant_id": ctx.tid, "user_id": ctx.user["id"], "user_name": ctx.user.get("name"),
        "role": ctx.role, "action": action, "entity": entity, "entity_id": entity_id,
        "details": details, "created_at": iso()})
