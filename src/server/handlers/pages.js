import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applySecurityHeaders, sendJson, sendRedirect, sendText } from "../http.js";

const STATIC_FILES = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.css": { file: "index.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/triage-engine.js": { file: "triage-engine.js", type: "text/javascript; charset=utf-8" },
  "/triage_results.csv": { file: "triage_results.csv", type: "text/csv; charset=utf-8" },
  "/dashboard.js": { file: "dashboard.js", type: "text/javascript; charset=utf-8" },
  "/dashboard.css": { file: "dashboard.css", type: "text/css; charset=utf-8" },
  "/login.js": { file: "login.js", type: "text/javascript; charset=utf-8" },
};

function sendFile(ctx, res, fileName, contentType) {
  try {
    const body = readFileSync(join(ctx.config.rootDir, fileName));
    applySecurityHeaders(res);
    res.statusCode = 200;
    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "no-cache");
    res.end(body);
  } catch (error) {
    ctx.logger.error("static_file_error", { file: fileName, message: error.message });
    sendText(res, 404, "Not found");
  }
}

export function serveStatic(ctx, { res, route }) {
  const entry = STATIC_FILES[route];
  if (!entry) return false;
  sendFile(ctx, res, entry.file, entry.type);
  return true;
}

export function dashboardPage(ctx, { req, res }) {
  if (!req.auth) {
    sendRedirect(res, "/login");
    return;
  }
  sendFile(ctx, res, "dashboard.html", "text/html; charset=utf-8");
}

export function loginPage(ctx, { req, res }) {
  if (req.auth) {
    sendRedirect(res, "/dashboard");
    return;
  }
  sendFile(ctx, res, "login.html", "text/html; charset=utf-8");
}

export function health(ctx, { res }) {
  sendJson(res, 200, { status: "ok", service: "triageiq", time: new Date().toISOString() });
}

export function ready(ctx, { res }) {
  try {
    ctx.db.prepare("SELECT 1 AS ok").get();
    sendJson(res, 200, { status: "ready", database: "ok" });
  } catch (error) {
    ctx.logger.error("readiness_failed", { message: error.message });
    sendJson(res, 503, { status: "not_ready", database: "error" });
  }
}
