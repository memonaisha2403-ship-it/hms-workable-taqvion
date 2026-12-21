require("dotenv").config();
const fs = require("fs");
const path = require("path");
const express = require("express");

const { app, ensureReady } = require("./server/app");

const buildDir = path.join(__dirname, "frontend", "build");
app.get("/service-worker.js", (_req, res) => {
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.send('self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(caches.keys().then((ks)=>Promise.all(ks.map((k)=>caches.delete(k)))).then(()=>self.clients.claim())));');
});
app.use(express.static(buildDir, {
  index: false,
  setHeaders(res, filePath) {
    if (filePath.endsWith("index.html")) {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    }
  },
}));
app.use("/static", (_req, res) => res.status(404).end());
app.get("*", (_req, res) => {
  const indexFile = path.join(buildDir, "index.html");
  if (fs.existsSync(indexFile)) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    return res.sendFile(indexFile);
  }
  return res.status(503).send("Frontend build not found. Run npm run build first.");
});

const PORT = parseInt(process.env.PORT, 10) || 3000;

ensureReady()
  .catch((err) => {
    console.error("[TAQVION HMS] Startup init warning:", err.message);
  })
  .finally(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`[TAQVION HMS] Server running on http://0.0.0.0:${PORT}`);
    });
  });
