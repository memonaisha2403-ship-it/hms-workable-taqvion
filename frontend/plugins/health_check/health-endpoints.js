module.exports = function setupHealthEndpoints(devServer, healthPlugin) {
  devServer.app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  devServer.app.get("/health/ready", (_request, response) => {
    const healthy = healthPlugin.status === "ready";
    response.status(healthy ? 200 : 503).json({
      status: healthPlugin.status,
      errors: healthPlugin.errors,
    });
  });
};