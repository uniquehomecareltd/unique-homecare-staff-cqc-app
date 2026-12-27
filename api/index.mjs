process.env.HOMECARE_SERVERLESS = "1";

function safeReason(error) {
  const reason = error instanceof Error ? error.message : "unknown error";
  return reason.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").slice(0, 240);
}

let app;
let startupError = null;
try {
  const server = await import("../artifacts/api-server/dist/index.mjs");
  await server.ensureStarted();
  app = server.default;
} catch (error) {
  startupError = error;
}

export default function handler(req, res) {
  if (startupError || !app) {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify({
      error: safeReason(startupError ?? new Error("Server failed to start")),
      stage: "startup",
    }));
    return;
  }
  return app(req, res);
}
