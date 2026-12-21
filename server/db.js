// Dual-mode MongoDB Atlas + in-memory async collection store.
// When MONGO_URL is set, connects to MongoDB with serverless connection caching and creates indexes.
// When MONGO_URL is unset (local preview/dev without a database), falls back to an in-memory store.

const { MongoClient, Binary } = require("mongodb");

const isMongoConfigured = () => Boolean((process.env.MONGO_URL || "").trim());
const getDbName = () => (process.env.DB_NAME || "taqvion_hms").trim() || "taqvion_hms";

const escapeRegex = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function toBuffer(data) {
  if (!data) return Buffer.alloc(0);
  if (Buffer.isBuffer(data)) return data;
  if (data._bsontype === "Binary" || data instanceof Binary) {
    return Buffer.from(data.buffer || data.value(true));
  }
  if (data instanceof Uint8Array || ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data.type === "Buffer" && Array.isArray(data.data)) {
    return Buffer.from(data.data);
  }
  if (Array.isArray(data)) return Buffer.from(data);
  return Buffer.from(String(data));
}

// ---------------- In-memory Mongo-compatible fallback ----------------
function cloneValue(v) {
  if (v === null || v === undefined || typeof v !== "object") return v;
  if (Buffer.isBuffer(v)) return Buffer.from(v);
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(cloneValue);
  const out = {};
  for (const k of Object.keys(v)) out[k] = cloneValue(v[k]);
  return out;
}

function getPath(obj, dotPath) {
  if (!dotPath.includes(".")) return obj?.[dotPath];
  const parts = dotPath.split(".");
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[p];
  }
  return cur;
}

function setPath(obj, dotPath, value) {
  if (!dotPath.includes(".")) {
    obj[dotPath] = value;
    return;
  }
  const parts = dotPath.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== "object") cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}

function matchCondition(val, cond) {
  if (cond === null || cond === undefined) return val === cond;
  if (typeof cond !== "object" || Array.isArray(cond) || cond instanceof RegExp) {
    if (cond instanceof RegExp) return typeof val === "string" && cond.test(val);
    return val === cond;
  }
  const keys = Object.keys(cond);
  const hasOp = keys.some((k) => k.startsWith("$"));
  if (!hasOp) return JSON.stringify(val) === JSON.stringify(cond);

  for (const op of keys) {
    const target = cond[op];
    if (op === "$eq" && val !== target) return false;
    else if (op === "$ne" && val === target) return false;
    else if (op === "$in" && !(Array.isArray(target) && target.includes(val))) return false;
    else if (op === "$nin" && Array.isArray(target) && target.includes(val)) return false;
    else if (op === "$gt" && !(val !== undefined && val !== null && val > target)) return false;
    else if (op === "$gte" && !(val !== undefined && val !== null && val >= target)) return false;
    else if (op === "$lt" && !(val !== undefined && val !== null && val < target)) return false;
    else if (op === "$lte" && !(val !== undefined && val !== null && val <= target)) return false;
    else if (op === "$regex") {
      const rx = target instanceof RegExp ? target : new RegExp(target, cond.$options || "");
      if (typeof val !== "string" || !rx.test(val)) return false;
    } else if (op === "$options") {
      // handled alongside $regex
    } else if (op === "$exists") {
      const exists = val !== undefined;
      if (Boolean(target) !== exists) return false;
    }
  }
  return true;
}

function matches(doc, filter) {
  if (!filter) return true;
  for (const key of Object.keys(filter)) {
    const cond = filter[key];
    if (key === "$or") {
      if (!Array.isArray(cond) || !cond.some((sub) => matches(doc, sub))) return false;
    } else if (key === "$and") {
      if (!Array.isArray(cond) || !cond.every((sub) => matches(doc, sub))) return false;
    } else {
      const val = getPath(doc, key);
      if (!matchCondition(val, cond)) return false;
    }
  }
  return true;
}

function applyProjection(doc, projection) {
  if (!doc) return null;
  const copy = cloneValue(doc);
  if (!projection || Object.keys(projection).length === 0) return copy;
  const entries = Object.entries(projection);
  const inclusions = entries.filter(([k, v]) => k !== "_id" && v);
  if (inclusions.length > 0) {
    const out = {};
    if (projection._id !== 0 && copy._id !== undefined) out._id = copy._id;
    for (const [k] of inclusions) {
      if (Object.prototype.hasOwnProperty.call(copy, k)) out[k] = copy[k];
    }
    return out;
  }
  for (const [k, v] of entries) {
    if (!v) delete copy[k];
  }
  return copy;
}

function applyUpdate(doc, update, isInsert = false) {
  if (!update) return;
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      setPath(doc, k, cloneValue(v));
    }
  }
  if (isInsert && update.$setOnInsert) {
    for (const [k, v] of Object.entries(update.$setOnInsert)) {
      setPath(doc, k, cloneValue(v));
    }
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc)) {
      const prev = Number(getPath(doc, k) || 0);
      setPath(doc, k, prev + Number(v));
    }
  }
  if (update.$push) {
    for (const [k, v] of Object.entries(update.$push)) {
      const arr = getPath(doc, k);
      if (Array.isArray(arr)) arr.push(cloneValue(v));
      else setPath(doc, k, [cloneValue(v)]);
    }
  }
}

function sortDocs(docs, sortSpec) {
  if (!sortSpec || sortSpec.length === 0) return docs;
  const specs = Array.isArray(sortSpec) ? sortSpec : Object.entries(sortSpec);
  return [...docs].sort((a, b) => {
    for (const [field, dir] of specs) {
      const av = getPath(a, field);
      const bv = getPath(b, field);
      if (av === bv) continue;
      if (av === undefined || av === null) return dir >= 0 ? -1 : 1;
      if (bv === undefined || bv === null) return dir >= 0 ? 1 : -1;
      if (av < bv) return dir >= 0 ? -1 : 1;
      if (av > bv) return dir >= 0 ? 1 : -1;
    }
    return 0;
  });
}

class MemoryCollection {
  constructor() {
    this.docs = [];
  }

  async find(filter = {}, { sort = null, skip = 0, limit = 0, projection = null } = {}) {
    let rows = this.docs.filter((d) => matches(d, filter));
    if (sort) rows = sortDocs(rows, sort);
    if (skip) rows = rows.slice(skip);
    if (limit) rows = rows.slice(0, limit);
    return rows.map((d) => applyProjection(d, projection));
  }

  async findOne(filter = {}, projection = null) {
    const doc = this.docs.find((d) => matches(d, filter));
    return doc ? applyProjection(doc, projection) : null;
  }

  async insertOne(doc) {
    const copy = cloneValue(doc);
    this.docs.push(copy);
    return applyProjection(copy);
  }

  async updateOne(filter, update, { upsert = false } = {}) {
    const idx = this.docs.findIndex((d) => matches(d, filter));
    if (idx >= 0) {
      applyUpdate(this.docs[idx], update, false);
      return { matchedCount: 1, modifiedCount: 1 };
    }
    if (upsert) {
      const base = {};
      for (const [k, v] of Object.entries(filter || {})) {
        if (!k.startsWith("$") && (v === null || typeof v !== "object")) base[k] = v;
      }
      applyUpdate(base, update, true);
      this.docs.push(base);
      return { matchedCount: 0, modifiedCount: 1, upsertedCount: 1 };
    }
    return { matchedCount: 0, modifiedCount: 0 };
  }

  async updateMany(filter, update) {
    let count = 0;
    for (const d of this.docs) {
      if (matches(d, filter)) {
        applyUpdate(d, update, false);
        count += 1;
      }
    }
    return { matchedCount: count, modifiedCount: count };
  }

  async findOneAndUpdate(filter, update, { upsert = false, returnAfter = true, projection = null } = {}) {
    const idx = this.docs.findIndex((d) => matches(d, filter));
    if (idx >= 0) {
      const before = applyProjection(this.docs[idx], projection);
      applyUpdate(this.docs[idx], update, false);
      return returnAfter ? applyProjection(this.docs[idx], projection) : before;
    }
    if (upsert) {
      const base = {};
      for (const [k, v] of Object.entries(filter || {})) {
        if (!k.startsWith("$") && (v === null || typeof v !== "object")) base[k] = v;
      }
      applyUpdate(base, update, true);
      this.docs.push(base);
      return returnAfter ? applyProjection(base, projection) : null;
    }
    return null;
  }

  async countDocuments(filter = {}) {
    let n = 0;
    for (const d of this.docs) if (matches(d, filter)) n += 1;
    return n;
  }

  async deleteOne(filter) {
    const idx = this.docs.findIndex((d) => matches(d, filter));
    if (idx >= 0) {
      this.docs.splice(idx, 1);
      return { deletedCount: 1 };
    }
    return { deletedCount: 0 };
  }
}

// ---------------- MongoDB Atlas connection & adapter ----------------
const T = (...fieldsAndOpts) => {
  let opts = {};
  let fields = fieldsAndOpts;
  if (fields.length && typeof fields[fields.length - 1] === "object" && !Array.isArray(fields[fields.length - 1])) {
    opts = fields[fields.length - 1];
    fields = fields.slice(0, -1);
  }
  const key = { tenant_id: 1 };
  const nameParts = [];
  for (const f of fields) {
    const cleanField = f.replace(/^-/, "");
    key[cleanField] = f.startsWith("-") ? -1 : 1;
    nameParts.push(cleanField);
  }
  return { key, name: opts.name || `t_${nameParts.join("_")}`, ...(opts.unique ? { unique: true } : {}) };
};

const INDEXES = {
  hospitals: [{ key: { code: 1 }, name: "code", unique: true }, { key: { id: 1 }, name: "id", unique: true }],
  users: [{ key: { id: 1 }, name: "id", unique: true }, T("email"), T("role"), T("uhid"), T("patient_id")],
  patients: [T("id", { unique: true }), T("uhid"), T("mobile"), T("name"), T("-created_at")],
  appointments: [T("id", { unique: true }), T("date", "doctor_id"), T("patient_id"), T("status")],
  consultations: [T("id", { unique: true }), T("patient_id"), T("doctor_id", "status"), T("appointment_id")],
  lab_orders: [T("id", { unique: true }), T("status"), T("patient_id")],
  lab_tests: [T("id", { unique: true })],
  medicines: [T("id", { unique: true }), T("name")],
  dispense: [T("id", { unique: true }), T("status")],
  invoices: [T("id", { unique: true }), T("patient_id"), T("status"), T("-created_at")],
  payments: [T("date"), T("invoice_id")],
  followups: [T("id", { unique: true }), T("doctor_id", "status", "date"), T("patient_id")],
  audit_logs: [T("-created_at")],
  attendance: [T("date"), T("user_id", "date")],
  shifts: [T("date")],
  messages: [T("patient_id"), T("from", "read")],
  communications: [T("patient_id"), T("-created_at")],
  files: [T("id", { unique: true }), T("patient_id")],
  share_links: [{ key: { token: 1 }, name: "token", unique: true }],
  video_rooms: [{ key: { id: 1 }, name: "id", unique: true }, T("appointment_id")],
  video_signals: [{ key: { room_id: 1, seq: 1 }, name: "room_seq" }],
  login_attempts: [{ key: { identifier: 1 }, name: "identifier" }],
  otps: [{ key: { user_id: 1 }, name: "user_id" }],
  appointment_requests: [T("status"), T("patient_id")],
};

function normalizeSort(sortSpec) {
  if (!sortSpec) return undefined;
  if (Array.isArray(sortSpec)) {
    const obj = {};
    for (const [k, dir] of sortSpec) obj[k] = dir;
    return obj;
  }
  return sortSpec;
}

class MongoCollectionAdapter {
  constructor(name) {
    this.name = name;
  }

  async _col() {
    const mongoDb = await initDb();
    return mongoDb.collection(this.name);
  }

  async find(filter = {}, { sort = null, skip = 0, limit = 0, projection = null } = {}) {
    const col = await this._col();
    let cur = col.find(filter || {}, projection ? { projection } : undefined);
    const s = normalizeSort(sort);
    if (s) cur = cur.sort(s);
    if (skip) cur = cur.skip(skip);
    if (limit) cur = cur.limit(limit);
    return cur.toArray();
  }

  async findOne(filter = {}, projection = null) {
    const col = await this._col();
    return col.findOne(filter || {}, projection ? { projection } : undefined);
  }

  async insertOne(doc) {
    const col = await this._col();
    const copy = cloneValue(doc);
    await col.insertOne(copy);
    return copy;
  }

  async updateOne(filter, update, { upsert = false } = {}) {
    const col = await this._col();
    return col.updateOne(filter || {}, update || {}, { upsert: Boolean(upsert) });
  }

  async updateMany(filter, update) {
    const col = await this._col();
    return col.updateMany(filter || {}, update || {});
  }

  async findOneAndUpdate(filter, update, { upsert = false, returnAfter = true, projection = null } = {}) {
    const col = await this._col();
    const opts = {
      upsert: Boolean(upsert),
      returnDocument: returnAfter === false ? "before" : "after",
    };
    if (projection) opts.projection = projection;
    const res = await col.findOneAndUpdate(filter || {}, update || {}, opts);
    if (res && typeof res === "object" && "value" in res && Object.keys(res).length <= 2) {
      return res.value || null;
    }
    return res || null;
  }

  async countDocuments(filter = {}) {
    const col = await this._col();
    return col.countDocuments(filter || {});
  }

  async deleteOne(filter) {
    const col = await this._col();
    return col.deleteOne(filter || {});
  }
}

async function ensureIndexes(mongoDb) {
  const entries = Object.entries(INDEXES);
  await Promise.all(
    entries.map(([collName, specs]) =>
      mongoDb.collection(collName).createIndexes(specs).catch((err) => {
        console.warn(`[TAQVION HMS] Index warning on ${collName}:`, err.message);
      }),
    ),
  );
}

async function initDb() {
  if (!isMongoConfigured()) return null;
  if (globalThis.__tqMongoDb) return globalThis.__tqMongoDb;
  if (!globalThis.__tqMongoPromise) {
    globalThis.__tqMongoPromise = (async () => {
      const client = new MongoClient(process.env.MONGO_URL.trim(), {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 10000,
      });
      await client.connect();
      const mongoDb = client.db(getDbName());
      await ensureIndexes(mongoDb);
      globalThis.__tqMongoClient = client;
      globalThis.__tqMongoDb = mongoDb;
      console.log(`[TAQVION HMS] Connected to MongoDB database: ${getDbName()}`);
      return mongoDb;
    })().catch((err) => {
      globalThis.__tqMongoPromise = null;
      throw err;
    });
  }
  return globalThis.__tqMongoPromise;
}

if (!isMongoConfigured() && !globalThis.__tqMemWarned) {
  globalThis.__tqMemWarned = true;
  console.warn("[TAQVION HMS] MONGO_URL not set — using in-memory store. Set MONGO_URL and DB_NAME in Vercel/production for persistent MongoDB storage.");
}

const memCollections = globalThis.__tqMemCollections || (globalThis.__tqMemCollections = new Map());
const mongoAdapters = new Map();

const db = new Proxy(
  {},
  {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined;
      if (isMongoConfigured()) {
        if (!mongoAdapters.has(prop)) mongoAdapters.set(prop, new MongoCollectionAdapter(prop));
        return mongoAdapters.get(prop);
      }
      if (!memCollections.has(prop)) memCollections.set(prop, new MemoryCollection());
      return memCollections.get(prop);
    },
  },
);

module.exports = { db, initDb, ensureIndexes, isMongoConfigured, escapeRegex, toBuffer };
