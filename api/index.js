const { app, ensureReady } = require("../server/app");

module.exports = async (req, res) => {
  // Ensure the /api prefix is always present when Vercel rewrites /api/* -> /api/index.js
  if (req.url && !req.url.startsWith("/api")) {
    req.url = req.url.startsWith("/") ? `/api${req.url}` : `/api/${req.url}`;
  }
  try {
    await ensureReady();
  } catch (err) {
    console.error("[TAQVION HMS] Startup initialization error:", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ detail: "Database initialization failed. Verify MONGO_URL and DB_NAME environment variables." }));
    return;
  }
  return app(req, res);
};
