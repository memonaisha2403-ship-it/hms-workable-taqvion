const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { db } = require("./db");

const JWT_SECRET =
  process.env.JWT_SECRET && Buffer.byteLength(process.env.JWT_SECRET, "utf8") >= 32
    ? process.env.JWT_SECRET
    : (globalThis.__tqEphemeralJwtSecret || (globalThis.__tqEphemeralJwtSecret = crypto.randomBytes(32).toString("hex")));

if (!process.env.JWT_SECRET && !globalThis.__tqJwtWarned) {
  globalThis.__tqJwtWarned = true;
  console.warn("[TAQVION HMS] JWT_SECRET not set (min 32 bytes) — using ephemeral secret. Set JWT_SECRET in Vercel/production so sessions persist across serverless instances.");
}

const ACCESS_MIN = 30;
const REFRESH_HOURS = 12;

const ALL_MODULES = [
  "dashboard", "patients", "appointments", "consultations", "lab", "pharmacy",
  "billing", "communications", "video", "staff", "reports", "settings",
];
const CORE_MODULES = new Set(["dashboard", "staff", "reports", "settings"]);
const ROLES = ["admin", "doctor", "reception", "lab", "pharmacy", "billing", "nurse", "staff"];
const ROLE_DEFAULTS = {
  admin: ALL_MODULES,
  doctor: ["patients", "appointments", "consultations", "video"],
  reception: ["patients", "appointments", "communications", "billing"],
  nurse: ["patients", "appointments"],
  lab: ["lab"],
  pharmacy: ["pharmacy"],
  billing: ["billing"],
  staff: [],
};
const CLINICAL_ROLES = new Set(["admin", "doctor", "nurse"]);
const PACKAGES = {
  Basic: ["patients", "appointments", "consultations", "billing", "communications"],
  Professional: ["patients", "appointments", "consultations", "billing", "communications", "lab", "pharmacy"],
  Enterprise: ALL_MODULES.filter((m) => !CORE_MODULES.has(m)),
};

class HttpError extends Error {
  constructor(status, detail) {
    super(typeof detail === "string" ? detail : detail?.message || "Error");
    this.status = status;
    this.detail = detail;
  }
}

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const iso = (d = new Date()) => d.toISOString();
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (baseDateStr, days) => {
  const d = new Date(`${baseDateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const newId = () => crypto.randomBytes(16).toString("hex");
const genPassword = () => "Tq@" + crypto.randomBytes(8).toString("base64url");
const hashPw = (p) => bcrypt.hashSync(String(p), 10);
const verifyPw = (p, h) => {
  try {
    return bcrypt.compareSync(String(p || ""), String(h || ""));
  } catch {
    return false;
  }
};
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n, len) => String(n).padStart(len, "0");

function makeToken(sub, kind, expiresInSec, extra = {}) {
  return jwt.sign({ sub, type: kind, ...extra }, JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: expiresInSec,
  });
}

function decodeToken(token, kind) {
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
  } catch (err) {
    if (err.name === "TokenExpiredError") throw new HttpError(401, "Session expired");
    throw new HttpError(401, "Invalid session");
  }
  if (payload.type !== kind) throw new HttpError(401, "Invalid session");
  return payload;
}

function clean(doc) {
  if (!doc) return null;
  const copy = { ...doc };
  delete copy._id;
  delete copy.password_hash;
  return copy;
}

class TenantCollection {
  constructor(coll, tid) {
    if (!tid) throw new HttpError(403, "No hospital context");
    this.coll = coll;
    this.tid = tid;
  }

  _q(f = {}) {
    return { ...f, tenant_id: this.tid };
  }

  async find(f = {}, opts = {}) {
    const proj = { _id: 0, ...(opts.projection || {}) };
    return this.coll.find(this._q(f), { ...opts, projection: proj });
  }

  async findOne(f = {}, projection = null) {
    return this.coll.findOne(this._q(f), { _id: 0, ...(projection || {}) });
  }

  async get(id, label = "Record") {
    const doc = await this.findOne({ id });
    if (!doc) throw new HttpError(404, `${label} not found`);
    return doc;
  }

  async insert(doc) {
    const record = { id: newId(), created_at: iso(), ...doc, tenant_id: this.tid };
    await this.coll.insertOne(record);
    delete record._id;
    return record;
  }

  async update(f, setObj = null, raw = null) {
    const upd = { ...(raw || {}) };
    if (setObj) {
      const cleaned = {};
      for (const [k, v] of Object.entries(setObj)) {
        if (k !== "tenant_id" && k !== "id" && k !== "_id") cleaned[k] = v;
      }
      upd.$set = { ...(upd.$set || {}), ...cleaned, updated_at: iso() };
    }
    return this.coll.findOneAndUpdate(this._q(f), upd, {
      projection: { _id: 0 },
      returnAfter: true,
    });
  }

  async count(f = {}) {
    return this.coll.countDocuments(this._q(f));
  }

  async delete(f) {
    const r = await this.coll.deleteOne(this._q(f));
    return r.deletedCount;
  }
}

function effectivePerms(user, hospital) {
  if (!hospital) return [];
  const base = user.permissions != null ? user.permissions : (ROLE_DEFAULTS[user.role] || []);
  const enabled = new Set([...(hospital.modules || []), ...CORE_MODULES]);
  return base.filter((m) => enabled.has(m));
}

function hospitalProblem(h) {
  if (!h) return "Hospital not found";
  if (h.status !== "active") return "Hospital account is deactivated. Contact TAQVION support.";
  if (h.expiry_date && h.expiry_date < today()) {
    return "Hospital subscription has expired. Contact TAQVION support.";
  }
  return null;
}

class Ctx {
  constructor(user, hospital) {
    this.user = user;
    this.hospital = hospital;
    this.tid = user.tenant_id || null;
    this.role = user.role;
  }

  c(name) {
    return new TenantCollection(db[name], this.tid);
  }

  perms() {
    return effectivePerms(this.user, this.hospital);
  }
}

async function getCurrentCtx(req) {
  let token = req.cookies?.access_token;
  const auth = req.get("authorization") || "";
  if (!token && auth.startsWith("Bearer ")) token = auth.slice(7);
  if (!token) throw new HttpError(401, "Not authenticated");
  const p = decodeToken(token, "access");
  const user = await db.users.findOne({ id: p.sub }, { _id: 0 });
  if (!user || user.active === false) throw new HttpError(401, "Account not active");
  if ((user.session_version || 0) !== (p.sv || 0)) throw new HttpError(401, "Session revoked");
  let hospital = null;
  if (user.role !== "founder") {
    hospital = await db.hospitals.findOne({ id: user.tenant_id }, { _id: 0, logo_b64: 0 });
    const prob = hospitalProblem(hospital);
    if (prob) throw new HttpError(403, prob);
  }
  delete user.password_hash;
  return new Ctx(user, hospital);
}

const requireCurrent = asyncHandler(async (req, _res, next) => {
  req.ctx = await getCurrentCtx(req);
  next();
});

const need = (...modules) => asyncHandler(async (req, _res, next) => {
  const ctx = await getCurrentCtx(req);
  if (ctx.role === "founder" || ctx.role === "patient") {
    throw new HttpError(403, "Not permitted");
  }
  if (modules.length > 0 && !modules.some((m) => ctx.perms().includes(m))) {
    throw new HttpError(403, "You do not have permission for this module");
  }
  req.ctx = ctx;
  next();
});

const anyStaff = need();

const founderOnly = asyncHandler(async (req, _res, next) => {
  const ctx = await getCurrentCtx(req);
  if (ctx.role !== "founder") throw new HttpError(403, "Founder access only");
  req.ctx = ctx;
  next();
});

const patientOnly = asyncHandler(async (req, _res, next) => {
  const ctx = await getCurrentCtx(req);
  if (ctx.role !== "patient") throw new HttpError(403, "Patient portal only");
  req.ctx = ctx;
  next();
});

async function nextSeq(tid, key) {
  const doc = await db.counters.findOneAndUpdate(
    { _id: `${tid}:${key}` },
    { $inc: { v: 1 } },
    { upsert: true, returnAfter: true },
  );
  return doc.v;
}

async function audit(ctx, action, entity, entityId = "", details = "") {
  await db.audit_logs.insertOne({
    id: newId(),
    tenant_id: ctx.tid,
    user_id: ctx.user.id,
    user_name: ctx.user.name,
    role: ctx.role,
    action,
    entity,
    entity_id: entityId,
    details,
    created_at: iso(),
  });
}

module.exports = {
  db,
  ACCESS_MIN,
  REFRESH_HOURS,
  ALL_MODULES,
  CORE_MODULES,
  ROLES,
  ROLE_DEFAULTS,
  CLINICAL_ROLES,
  PACKAGES,
  HttpError,
  asyncHandler,
  iso,
  today,
  addDays,
  newId,
  genPassword,
  hashPw,
  verifyPw,
  round2,
  pad,
  makeToken,
  decodeToken,
  clean,
  TenantCollection,
  Ctx,
  effectivePerms,
  hospitalProblem,
  getCurrentCtx,
  requireCurrent,
  need,
  anyStaff,
  founderOnly,
  patientOnly,
  nextSeq,
  audit,
};
