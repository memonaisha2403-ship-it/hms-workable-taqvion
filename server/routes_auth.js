const crypto = require("crypto");
const express = require("express");
const {
  db, ACCESS_MIN, REFRESH_HOURS, HttpError, asyncHandler,
  makeToken, decodeToken, verifyPw, hashPw, hospitalProblem,
  requireCurrent, effectivePerms, iso, newId, clean,
} = require("./core");
const { sendEmail, otpHtml } = require("./emailer");

const router = express.Router();

function cookieOpts(req, maxAgeMs) {
  const origin = req.get("origin") || "";
  const proto = (req.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();
  const forwardedHost = (req.get("x-forwarded-host") || "").split(",")[0].trim();
  const host = (forwardedHost || req.get("host") || "").split(",")[0].trim();
  const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  const isHttps = !origin.startsWith("http://") && (
    req.secure
    || proto === "https"
    || origin.startsWith("https://")
    || (Boolean(forwardedHost) && !isLocalHost)
    || (Boolean(req.get("sec-fetch-site")) && !isLocalHost)
  );
  const envSameSite = (process.env.COOKIE_SAMESITE || "").trim().toLowerCase();
  const sameSite = ["lax", "strict", "none"].includes(envSameSite)
    ? envSameSite
    : (isHttps ? "none" : "lax");
  const effectiveSameSite = sameSite === "none" && !isHttps ? "lax" : sameSite;
  return {
    httpOnly: true,
    secure: isHttps,
    sameSite: effectiveSameSite,
    path: "/",
    ...(effectiveSameSite === "none" && isHttps ? { partitioned: true } : {}),
    ...(maxAgeMs !== undefined ? { maxAge: maxAgeMs } : {}),
  };
}

function setSession(req, res, user) {
  const sv = { sv: user.session_version || 0 };
  res.cookie("access_token", makeToken(user.id, "access", ACCESS_MIN * 60, sv), cookieOpts(req, ACCESS_MIN * 60 * 1000));
  res.cookie("refresh_token", makeToken(user.id, "refresh", REFRESH_HOURS * 3600, sv), cookieOpts(req, REFRESH_HOURS * 3600 * 1000));
}

async function checkLock(ident) {
  const rec = await db.login_attempts.findOne({ identifier: ident });
  if (rec && (rec.count || 0) >= 5 && (rec.locked_until || "") > iso()) {
    throw new HttpError(429, "Too many failed attempts. Try again in 15 minutes.");
  }
}

async function fail(ident) {
  const rec = await db.login_attempts.findOneAndUpdate(
    { identifier: ident },
    { $inc: { count: 1 } },
    { upsert: true, returnAfter: true },
  );
  if (rec && (rec.count || 0) >= 5) {
    await db.login_attempts.updateOne(
      { identifier: ident },
      { $set: { locked_until: iso(new Date(Date.now() + 15 * 60 * 1000)) } },
    );
  }
  throw new HttpError(401, "Invalid credentials");
}

async function finishLogin(req, res, user) {
  if (user.mfa_enabled && user.role !== "patient") {
    const code = String(crypto.randomInt(100000, 1000000));
    await db.otps.insertOne({
      user_id: user.id,
      code_hash: hashPw(code),
      expires_at: iso(new Date(Date.now() + 10 * 60 * 1000)),
      used: false,
      attempts: 0,
    });
    await sendEmail({
      to: user.email,
      subject: "Your TAQVION HMS sign-in code",
      html: otpHtml(user.name || "", code),
    });
    const at = user.email.indexOf("@");
    return {
      otp_required: true,
      otp_token: makeToken(user.id, "otp", 10 * 60),
      email_hint: user.email.slice(0, 2) + "***" + (at >= 0 ? user.email.slice(at) : ""),
    };
  }
  setSession(req, res, user);
  await db.audit_logs.insertOne({
    id: newId(),
    tenant_id: user.tenant_id || null,
    user_id: user.id,
    user_name: user.name,
    role: user.role,
    action: "login",
    entity: "session",
    entity_id: "",
    details: req.ip || "",
    created_at: iso(),
  });
  return { user: clean(user) };
}

function hasEnvFounder() {
  return Boolean((process.env.FOUNDER_EMAIL || "").trim() && (process.env.FOUNDER_PASSWORD || "").trim());
}

router.get("/founder-status", asyncHandler(async (_req, res) => {
  if (hasEnvFounder()) return res.json({ needs_setup: false });
  const count = await db.users.countDocuments({ role: "founder" });
  return res.json({ needs_setup: count === 0 });
}));

router.post("/founder-setup", asyncHandler(async (req, res) => {
  if (hasEnvFounder()) {
    throw new HttpError(403, "Founder account is managed by environment variables");
  }
  const existingCount = await db.users.countDocuments({ role: "founder" });
  if (existingCount > 0) {
    throw new HttpError(403, "Founder account has already been configured");
  }
  const email = String(req.body?.email || "").trim().toLowerCase();
  const name = String(req.body?.name || "TAQVION Founder").trim().slice(0, 100) || "TAQVION Founder";
  const password = String(req.body?.password || "");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "Enter a valid founder email address");
  }
  if (password.length < 8) {
    throw new HttpError(400, "Password must be at least 8 characters");
  }
  if (globalThis.__tqFounderClaiming) {
    throw new HttpError(409, "Founder setup is already in progress");
  }
  globalThis.__tqFounderClaiming = true;
  try {
    const doubleCheck = await db.users.countDocuments({ role: "founder" });
    if (doubleCheck > 0) {
      throw new HttpError(403, "Founder account has already been configured");
    }
    const user = {
      id: newId(),
      tenant_id: null,
      email,
      name,
      role: "founder",
      password_hash: hashPw(password),
      active: true,
      mfa_enabled: false,
      session_version: 0,
      created_at: iso(),
    };
    await db.users.insertOne(user);
    return res.json(await finishLogin(req, res, user));
  } finally {
    globalThis.__tqFounderClaiming = false;
  }
}));

router.post("/login", asyncHandler(async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const code = String(req.body?.hospital_code || "").trim().toUpperCase();
  const password = String(req.body?.password || "");
  const role = String(req.body?.role || "");
  if (!email || !password) throw new HttpError(400, "Email and password are required");

  const ident = `${req.ip || ""}:${code}:${email}`;
  await checkLock(ident);

  let user;
  if (!code) {
    user = await db.users.findOne({ email, role: "founder" }, { _id: 0 });
  } else {
    const h = await db.hospitals.findOne({ code }, { _id: 0 });
    if (!h) await fail(ident);
    const prob = hospitalProblem(h);
    if (prob) throw new HttpError(403, prob);
    user = await db.users.findOne({ tenant_id: h.id, email, role: { $ne: "patient" } }, { _id: 0 });
  }

  if (!user || !verifyPw(password, user.password_hash)) await fail(ident);
  if (user.active === false) throw new HttpError(403, "Account is deactivated");
  if (role && role !== user.role) {
    const title = user.role[0].toUpperCase() + user.role.slice(1);
    throw new HttpError(403, `This account is not registered for the selected role. Choose '${title}'.`);
  }
  await db.login_attempts.deleteOne({ identifier: ident });
  res.json(await finishLogin(req, res, user));
}));

router.post("/patient-login", asyncHandler(async (req, res) => {
  const code = String(req.body?.hospital_code || "").trim().toUpperCase();
  const uhid = String(req.body?.uhid || "").trim().toUpperCase();
  const password = String(req.body?.password || "");
  const ident = `${req.ip || ""}:${code}:p:${uhid}`;
  await checkLock(ident);

  const h = await db.hospitals.findOne({ code }, { _id: 0 });
  if (!h) await fail(ident);
  const prob = hospitalProblem(h);
  if (prob) throw new HttpError(403, prob);

  const user = await db.users.findOne({ tenant_id: h.id, uhid, role: "patient" }, { _id: 0 });
  if (!user || user.active === false || !verifyPw(password, user.password_hash)) await fail(ident);
  await db.login_attempts.deleteOne({ identifier: ident });
  res.json(await finishLogin(req, res, user));
}));

router.post("/verify-otp", asyncHandler(async (req, res) => {
  const otpToken = String(req.body?.otp_token || "");
  const code = String(req.body?.code || "").trim();
  const p = decodeToken(otpToken, "otp");
  const activeFilter = { user_id: p.sub, used: false, expires_at: { $gt: iso() } };
  const recs = await db.otps.find({ ...activeFilter, attempts: { $lt: 5 } }, { limit: 10, projection: { _id: 0 } });
  if (!recs.length) throw new HttpError(429, "This sign-in code has expired or reached its attempt limit");

  const match = recs.find((r) => verifyPw(code, r.code_hash));
  if (!match) {
    await db.otps.updateMany(activeFilter, { $inc: { attempts: 1 } });
    await db.otps.updateMany({ ...activeFilter, attempts: { $gte: 5 } }, { $set: { used: true } });
    throw new HttpError(401, "Invalid or expired code");
  }
  await db.otps.updateMany({ user_id: p.sub }, { $set: { used: true } });
  const user = await db.users.findOne({ id: p.sub }, { _id: 0 });
  if (!user || user.active === false) throw new HttpError(401, "Account not active");
  const copy = { ...user, mfa_enabled: false };
  const out = await finishLogin(req, res, copy);
  out.user.mfa_enabled = true;
  res.json(out);
}));

router.post("/refresh", asyncHandler(async (req, res) => {
  const tok = req.cookies?.refresh_token;
  if (!tok) throw new HttpError(401, "Not authenticated");
  const p = decodeToken(tok, "refresh");
  const user = await db.users.findOne({ id: p.sub }, { _id: 0 });
  if (!user || user.active === false || (user.session_version || 0) !== (p.sv || 0)) {
    throw new HttpError(401, "Session revoked");
  }
  setSession(req, res, user);
  res.json({ ok: true });
}));

router.post("/logout", asyncHandler(async (req, res) => {
  const tokens = [
    [req.cookies?.refresh_token, "refresh"],
    [req.cookies?.access_token, "access"],
  ];
  for (const [token, kind] of tokens) {
    if (!token) continue;
    let payload;
    try {
      payload = decodeToken(token, kind);
    } catch {
      continue;
    }
    const user = await db.users.findOneAndUpdate(
      { id: payload.sub, session_version: payload.sv || 0 },
      { $inc: { session_version: 1 } },
      { projection: { _id: 0, id: 1, tenant_id: 1, name: 1, role: 1 }, returnAfter: true },
    );
    if (user) {
      await db.audit_logs.insertOne({
        id: newId(),
        tenant_id: user.tenant_id || null,
        user_id: user.id,
        user_name: user.name,
        role: user.role,
        action: "logout",
        entity: "session",
        entity_id: "",
        details: "",
        created_at: iso(),
      });
    }
    break;
  }
  res.clearCookie("access_token", cookieOpts(req));
  res.clearCookie("refresh_token", cookieOpts(req));
  res.json({ ok: true });
}));

router.get("/me", requireCurrent, (req, res) => {
  const ctx = req.ctx;
  res.json({
    user: ctx.user,
    hospital: ctx.hospital,
    perms: ctx.hospital ? effectivePerms(ctx.user, ctx.hospital) : [],
  });
});

router.post("/change-password", requireCurrent, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const cur = String(req.body?.current_password || "");
  const next = String(req.body?.new_password || "");
  if (next.length < 8) throw new HttpError(400, "New password must be at least 8 characters");
  const u = await db.users.findOne({ id: ctx.user.id });
  if (!u || !verifyPw(cur, u.password_hash)) throw new HttpError(400, "Current password is incorrect");
  const updated = await db.users.findOneAndUpdate(
    { id: ctx.user.id },
    { $set: { password_hash: hashPw(next) }, $inc: { session_version: 1 } },
    { returnAfter: true, projection: { _id: 0 } },
  );
  setSession(req, res, updated);
  await db.audit_logs.insertOne({
    id: newId(),
    tenant_id: ctx.tid,
    user_id: ctx.user.id,
    user_name: ctx.user.name,
    role: ctx.role,
    action: "change_password",
    entity: "user",
    entity_id: ctx.user.id,
    details: "",
    created_at: iso(),
  });
  res.json({ ok: true });
}));

router.post("/mfa", requireCurrent, asyncHandler(async (req, res) => {
  const ctx = req.ctx;
  const enabled = Boolean(req.body?.enabled);
  await db.users.updateOne({ id: ctx.user.id }, { $set: { mfa_enabled: enabled } });
  await db.audit_logs.insertOne({
    id: newId(),
    tenant_id: ctx.tid,
    user_id: ctx.user.id,
    user_name: ctx.user.name,
    role: ctx.role,
    action: "update_mfa",
    entity: "user",
    entity_id: ctx.user.id,
    details: enabled ? "enabled" : "disabled",
    created_at: iso(),
  });
  res.json({ mfa_enabled: enabled });
}));

module.exports = router;
