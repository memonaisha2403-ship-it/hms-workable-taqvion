require("dotenv").config();
const express = require("express");
const cookieParser = require("cookie-parser");
const multer = require("multer");

const { initDb, isMongoConfigured } = require("./db");
const { HttpError } = require("./core");
const { seed } = require("./seed");
const authRouter = require("./routes_auth");
const founderRouter = require("./routes_founder");
const adminRouter = require("./routes_admin");
const clinicalRouter = require("./routes_clinical");
const { router: opsRouter } = require("./routes_ops");

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

const configuredOrigins = (process.env.CORS_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter((o) => o && o !== "*");

const envHosts = [
  process.env.VERCEL_URL,
  process.env.VERCEL_BRANCH_URL,
  process.env.VERCEL_PROJECT_PRODUCTION_URL,
]
  .map((h) => (h || "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, ""))
  .filter(Boolean);

function isAllowedOrigin(req, origin) {
  if (!origin) return true;
  const clean = origin.replace(/\/+$/, "");
  if (configuredOrigins.includes(clean)) return true;

  const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (
    appUrl
    && (
      clean === appUrl
      || clean === appUrl.replace("://ais-dev-", "://ais-pre-")
      || clean === appUrl.replace("://ais-pre-", "://ais-dev-")
    )
  ) {
    return true;
  }

  for (const h of envHosts) {
    if (clean === `https://${h}` || clean === `http://${h}`) return true;
  }

  const hosts = [req.get("host"), ...(req.get("x-forwarded-host") || "").split(",")]
    .map((h) => (h || "").trim())
    .filter(Boolean);
  for (const host of hosts) {
    if (clean === `https://${host}` || clean === `http://${host}`) return true;
  }
  return false;
}

function ensureReady() {
  if (globalThis.__tqReady === true) return Promise.resolve();
  if (!globalThis.__tqReadyPromise) {
    globalThis.__tqReadyPromise = (async () => {
      await initDb();
      await seed();
      globalThis.__tqReady = true;
    })().catch((err) => {
      globalThis.__tqReadyPromise = null;
      throw err;
    });
  }
  return globalThis.__tqReadyPromise;
}

app.use("/api", (req, res, next) => {
  const origin = req.get("origin");
  if (origin && isAllowedOrigin(req, origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization,Content-Type,X-Requested-With");
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && origin && !isAllowedOrigin(req, origin)) {
    return res.status(403).json({ detail: "Origin not allowed" });
  }
  return next();
});

app.use("/api", (_req, _res, next) => {
  ensureReady().then(() => next()).catch(next);
});

const healthHandler = (_req, res) => {
  res.json({
    service: "TAQVION HMS",
    status: "ok",
    storage: isMongoConfigured() ? "mongodb" : "memory",
  });
};
app.get("/api", healthHandler);
app.get("/api/", healthHandler);

app.use("/api/auth", authRouter);
app.use("/api/founder", founderRouter);
app.use("/api", adminRouter);
app.use("/api", clinicalRouter);
app.use("/api", opsRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ detail: "Not found" });
});

app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ detail: err.detail });
  }
  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    return res.status(400).json({ detail: "File must be under 5MB" });
  }
  if (err?.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400)) {
    return res.status(400).json({ detail: "Invalid JSON body" });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ detail: "A duplicate record already exists" });
  }
  console.error("[TAQVION HMS] Unhandled error:", err);
  return res.status(500).json({ detail: "Internal server error" });
});

module.exports = { app, ensureReady };
