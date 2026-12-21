from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

import logging  # noqa: E402
import os  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from starlette.middleware.cors import CORSMiddleware  # noqa: E402
from pymongo import ASCENDING, DESCENDING, IndexModel  # noqa: E402
from core import db, client  # noqa: E402
import routes_auth  # noqa: E402
import routes_founder  # noqa: E402
import routes_admin  # noqa: E402
import routes_clinical  # noqa: E402
import routes_ops  # noqa: E402
from seed import seed  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


def T(*fields, unique=False, name=None):
    keys = [("tenant_id", ASCENDING)] + [(f.lstrip("-"), DESCENDING if f.startswith("-") else ASCENDING) for f in fields]
    return IndexModel(keys, unique=unique, name=name or "t_" + "_".join(f.lstrip("-") for f in fields))


INDEXES = {
    "hospitals": [IndexModel([("code", ASCENDING)], unique=True, name="code"), IndexModel([("id", ASCENDING)], unique=True, name="id")],
    "users": [IndexModel([("id", ASCENDING)], unique=True, name="id"), T("email"), T("role"), T("uhid"), T("patient_id")],
    "patients": [T("id", unique=True), T("uhid"), T("mobile"), T("name"), T("-created_at")],
    "appointments": [T("id", unique=True), T("date", "doctor_id"), T("patient_id"), T("status")],
    "consultations": [T("id", unique=True), T("patient_id"), T("doctor_id", "status"), T("appointment_id")],
    "lab_orders": [T("id", unique=True), T("status"), T("patient_id")],
    "lab_tests": [T("id", unique=True)],
    "medicines": [T("id", unique=True), T("name")],
    "dispense": [T("id", unique=True), T("status")],
    "invoices": [T("id", unique=True), T("patient_id"), T("status"), T("-created_at")],
    "payments": [T("date"), T("invoice_id")],
    "followups": [T("id", unique=True), T("doctor_id", "status", "date"), T("patient_id")],
    "audit_logs": [T("-created_at")],
    "attendance": [T("date"), T("user_id", "date")],
    "shifts": [T("date")],
    "messages": [T("patient_id"), T("from", "read")],
    "communications": [T("patient_id"), T("-created_at")],
    "files": [T("id", unique=True), T("patient_id")],
    "share_links": [IndexModel([("token", ASCENDING)], unique=True, name="token")],
    "video_rooms": [IndexModel([("id", ASCENDING)], unique=True, name="id"), T("appointment_id")],
    "video_signals": [IndexModel([("room_id", ASCENDING), ("seq", ASCENDING)], name="room_seq")],
    "login_attempts": [IndexModel([("identifier", ASCENDING)], name="identifier")],
    "otps": [IndexModel([("user_id", ASCENDING)], name="user_id")],
    "appointment_requests": [T("status"), T("patient_id")],
}


async def ensure_indexes():
    for coll, models in INDEXES.items():
        for m in models:
            await db[coll].create_indexes([m])


app = FastAPI(title="TAQVION HMS API")
for r in (routes_auth, routes_founder, routes_admin, routes_clinical, routes_ops):
    app.include_router(r.router)


@app.get("/api/")
async def health():
    return {"service": "TAQVION HMS", "status": "ok"}


origins = [o.strip().rstrip("/") for o in os.environ.get(
    "CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
).split(",") if o.strip()]
if not origins or "*" in origins:
    raise RuntimeError("CORS_ORIGINS must contain explicit trusted origins; wildcard origins are not allowed")

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=origins,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.middleware("http")
async def enforce_api_origin(request, call_next):
    if request.url.path.startswith("/api/") and request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        origin = request.headers.get("origin")
        if origin and origin.rstrip("/") not in origins:
            return JSONResponse(status_code=403, content={"detail": "Origin not allowed"})
    return await call_next(request)


@app.middleware("http")
async def prevent_api_caching(request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Pragma"] = "no-cache"
        response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.on_event("startup")
async def startup():
    await ensure_indexes()
    await seed()


@app.on_event("shutdown")
async def shutdown():
    client.close()
