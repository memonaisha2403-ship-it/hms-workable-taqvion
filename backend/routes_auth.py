import secrets
from datetime import timedelta
from fastapi import APIRouter, Request, Response, HTTPException, Depends
from pydantic import BaseModel, Field
from core import (db, make_token, decode_token, verify_pw, hash_pw, hospital_problem, current, effective_perms,
                  now, iso, new_id, ACCESS_MIN, REFRESH_HOURS, COOKIE_SAMESITE, clean, Ctx)
from emailer import send_email, otp_html

router = APIRouter(prefix="/api/auth")


class LoginIn(BaseModel):
    hospital_code: str = ""
    email: str
    password: str
    role: str = ""


class PatientLoginIn(BaseModel):
    hospital_code: str
    uhid: str
    password: str


class OtpIn(BaseModel):
    otp_token: str
    code: str


class PwIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)


def set_session(resp: Response, user):
    sv = {"sv": user.get("session_version", 0)}
    resp.set_cookie("access_token", make_token(user["id"], "access", timedelta(minutes=ACCESS_MIN), sv), httponly=True,
                    secure=True, samesite=COOKIE_SAMESITE, max_age=ACCESS_MIN * 60, path="/")
    resp.set_cookie("refresh_token", make_token(user["id"], "refresh", timedelta(hours=REFRESH_HOURS), sv), httponly=True,
                    secure=True, samesite=COOKIE_SAMESITE, max_age=REFRESH_HOURS * 3600, path="/")


async def check_lock(ident):
    rec = await db.login_attempts.find_one({"identifier": ident})
    if rec and rec.get("count", 0) >= 5 and rec.get("locked_until", "") > iso():
        raise HTTPException(429, "Too many failed attempts. Try again in 15 minutes.")


async def fail(ident):
    rec = await db.login_attempts.find_one_and_update({"identifier": ident}, {"$inc": {"count": 1}}, upsert=True, return_document=True)
    if rec and rec.get("count", 0) >= 5:
        await db.login_attempts.update_one({"identifier": ident}, {"$set": {"locked_until": (now() + timedelta(minutes=15)).isoformat()}})
    raise HTTPException(401, "Invalid credentials")


async def finish_login(resp: Response, user, request: Request):
    if user.get("mfa_enabled") and user.get("role") != "patient":
        code = f"{secrets.randbelow(900000) + 100000}"
        await db.otps.insert_one({"user_id": user["id"], "code_hash": hash_pw(code), "expires_at": (now() + timedelta(minutes=10)).isoformat(), "used": False, "attempts": 0})
        await send_email(to=user["email"], subject="Your TAQVION HMS sign-in code", html=otp_html(user.get("name", ""), code))
        return {"otp_required": True, "otp_token": make_token(user["id"], "otp", timedelta(minutes=10)),
                "email_hint": user["email"][:2] + "***" + user["email"][user["email"].find("@"):]}
    set_session(resp, user)
    await db.audit_logs.insert_one({"id": new_id(), "tenant_id": user.get("tenant_id"), "user_id": user["id"], "user_name": user.get("name"),
                                    "role": user["role"], "action": "login", "entity": "session", "entity_id": "",
                                    "details": request.client.host if request.client else "", "created_at": iso()})
    return {"user": clean(dict(user))}


@router.post("/login")
async def login(body: LoginIn, request: Request, response: Response):
    email = body.email.strip().lower()
    code = body.hospital_code.strip().upper()
    ident = f"{request.client.host if request.client else ''}:{code}:{email}"
    await check_lock(ident)
    if not code:
        user = await db.users.find_one({"email": email, "role": "founder"}, {"_id": 0})
    else:
        h = await db.hospitals.find_one({"code": code}, {"_id": 0})
        if not h:
            await fail(ident)
        prob = hospital_problem(h)
        if prob:
            raise HTTPException(403, prob)
        user = await db.users.find_one({"tenant_id": h["id"], "email": email, "role": {"$ne": "patient"}}, {"_id": 0})
    if not user or not verify_pw(body.password, user["password_hash"]):
        await fail(ident)
    if not user.get("active", True):
        raise HTTPException(403, "Account is deactivated")
    if body.role and body.role != user["role"]:
        raise HTTPException(403, f"This account is not registered for the selected role. Choose '{user['role'].title()}'.")
    await db.login_attempts.delete_one({"identifier": ident})
    return await finish_login(response, user, request)


@router.post("/patient-login")
async def patient_login(body: PatientLoginIn, request: Request, response: Response):
    code = body.hospital_code.strip().upper()
    ident = f"{request.client.host if request.client else ''}:{code}:p:{body.uhid.upper()}"
    await check_lock(ident)
    h = await db.hospitals.find_one({"code": code}, {"_id": 0})
    if not h:
        await fail(ident)
    prob = hospital_problem(h)
    if prob:
        raise HTTPException(403, prob)
    user = await db.users.find_one({"tenant_id": h["id"], "uhid": body.uhid.strip().upper(), "role": "patient"}, {"_id": 0})
    if not user or not user.get("active", True) or not verify_pw(body.password, user["password_hash"]):
        await fail(ident)
    await db.login_attempts.delete_one({"identifier": ident})
    return await finish_login(response, user, request)


@router.post("/verify-otp")
async def verify_otp(body: OtpIn, request: Request, response: Response):
    p = decode_token(body.otp_token, "otp")
    active_filter = {"user_id": p["sub"], "used": False, "expires_at": {"$gt": iso()}}
    recs = await db.otps.find({**active_filter, "attempts": {"$lt": 5}}, {"_id": 0}).to_list(10)
    if not recs:
        raise HTTPException(429, "This sign-in code has expired or reached its attempt limit")
    match = next((r for r in recs if verify_pw(body.code.strip(), r["code_hash"])), None)
    if not match:
        await db.otps.update_many(active_filter, {"$inc": {"attempts": 1}})
        await db.otps.update_many({**active_filter, "attempts": {"$gte": 5}}, {"$set": {"used": True}})
        raise HTTPException(401, "Invalid or expired code")
    await db.otps.update_many({"user_id": p["sub"]}, {"$set": {"used": True}})
    user = await db.users.find_one({"id": p["sub"]}, {"_id": 0})
    if not user or not user.get("active", True):
        raise HTTPException(401, "Account not active")
    user["mfa_enabled"] = False
    res = await finish_login(response, user, request)
    res["user"]["mfa_enabled"] = True
    return res


@router.post("/refresh")
async def refresh(request: Request, response: Response):
    tok = request.cookies.get("refresh_token")
    if not tok:
        raise HTTPException(401, "Not authenticated")
    p = decode_token(tok, "refresh")
    user = await db.users.find_one({"id": p["sub"]}, {"_id": 0})
    if not user or not user.get("active", True) or user.get("session_version", 0) != p.get("sv", 0):
        raise HTTPException(401, "Session revoked")
    set_session(response, user)
    return {"ok": True}


@router.post("/logout")
async def logout(request: Request, response: Response):
    tokens = (
        (request.cookies.get("refresh_token"), "refresh"),
        (request.cookies.get("access_token"), "access"),
    )
    for token, kind in tokens:
        if not token:
            continue
        try:
            payload = decode_token(token, kind)
        except HTTPException:
            continue
        user = await db.users.find_one_and_update(
            {"id": payload["sub"], "session_version": payload.get("sv", 0)},
            {"$inc": {"session_version": 1}},
            projection={"_id": 0, "id": 1, "tenant_id": 1, "name": 1, "role": 1},
        )
        if user:
            await db.audit_logs.insert_one({
                "id": new_id(), "tenant_id": user.get("tenant_id"), "user_id": user["id"],
                "user_name": user.get("name"), "role": user["role"], "action": "logout",
                "entity": "session", "entity_id": "", "details": "", "created_at": iso(),
            })
        break
    response.delete_cookie("access_token", path="/", secure=True, samesite=COOKIE_SAMESITE)
    response.delete_cookie("refresh_token", path="/", secure=True, samesite=COOKIE_SAMESITE)
    return {"ok": True}


@router.get("/me")
async def me(ctx: Ctx = Depends(current)):
    return {"user": ctx.user, "hospital": ctx.hospital, "perms": effective_perms(ctx.user, ctx.hospital) if ctx.hospital else []}


@router.post("/change-password")
async def change_password(body: PwIn, response: Response, ctx: Ctx = Depends(current)):
    u = await db.users.find_one({"id": ctx.user["id"]})
    if not verify_pw(body.current_password, u["password_hash"]):
        raise HTTPException(400, "Current password is incorrect")
    u = await db.users.find_one_and_update({"id": ctx.user["id"]}, {"$set": {"password_hash": hash_pw(body.new_password)}, "$inc": {"session_version": 1}},
                                           return_document=True, projection={"_id": 0})
    set_session(response, u)
    await db.audit_logs.insert_one({
        "id": new_id(), "tenant_id": ctx.tid, "user_id": ctx.user["id"], "user_name": ctx.user.get("name"),
        "role": ctx.role, "action": "change_password", "entity": "user", "entity_id": ctx.user["id"],
        "details": "", "created_at": iso(),
    })
    return {"ok": True}


@router.post("/mfa")
async def toggle_mfa(body: dict, ctx: Ctx = Depends(current)):
    enabled = bool(body.get("enabled"))
    await db.users.update_one({"id": ctx.user["id"]}, {"$set": {"mfa_enabled": enabled}})
    await db.audit_logs.insert_one({
        "id": new_id(), "tenant_id": ctx.tid, "user_id": ctx.user["id"], "user_name": ctx.user.get("name"),
        "role": ctx.role, "action": "update_mfa", "entity": "user", "entity_id": ctx.user["id"],
        "details": "enabled" if enabled else "disabled", "created_at": iso(),
    })
    return {"mfa_enabled": enabled}
