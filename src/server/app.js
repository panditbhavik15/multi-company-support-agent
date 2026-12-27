import { createServer } from "node:http";
import { loadConfig } from "../config.js";
import { createLogger } from "../observability/logger.js";
import { RateLimiter, createAuthRateLimiter } from "../security/rate-limit.js";
import { HttpError, getClientIp, sendJson, sendText } from "./http.js";
import { loadRequestAuth } from "./auth.js";
import * as authHandlers from "./handlers/auth.js";
import * as companyHandlers from "./handlers/companies.js";
import * as ticketHandlers from "./handlers/tickets.js";
import * as userHandlers from "./handlers/users.js";
import * as analyticsHandlers from "./handlers/analytics.js";
import * as pageHandlers from "./handlers/pages.js";

const API_ROUTES = [
  {
    method: "GET",
    pattern: /^\/api\/auth\/registration-options$/,
    handler: (ctx) => ({ status: 200, data: authHandlers.registrationOptions(ctx) }),
  },
  { method: "POST", pattern: /^\/api\/auth\/register$/, handler: authHandlers.register },
  { method: "POST", pattern: /^\/api\/auth\/login$/, handler: authHandlers.login },
  { method: "POST", pattern: /^\/api\/auth\/logout$/, handler: authHandlers.logout },
  { method: "GET", pattern: /^\/api\/auth\/me$/, handler: authHandlers.me },

  { method: "GET", pattern: /^\/api\/companies$/, handler: companyHandlers.list },
  { method: "POST", pattern: /^\/api\/companies$/, handler: companyHandlers.create },
  { method: "GET", pattern: /^\/api\/companies\/(?<id>[^/]+)$/, handler: companyHandlers.get },
  { method: "PATCH", pattern: /^\/api\/companies\/(?<id>[^/]+)$/, handler: companyHandlers.update },

  { method: "GET", pattern: /^\/api\/tickets$/, handler: ticketHandlers.list },
  { method: "POST", pattern: /^\/api\/tickets$/, handler: ticketHandlers.create },
  {
    method: "GET",
    pattern: /^\/api\/tickets\/(?<id>\d+)\/messages$/,
    handler: ticketHandlers.listTicketMessages,
  },
  {
    method: "POST",
    pattern: /^\/api\/tickets\/(?<id>\d+)\/messages$/,
    handler: ticketHandlers.addTicketMessage,
  },
  { method: "GET", pattern: /^\/api\/tickets\/(?<id>\d+)$/, handler: ticketHandlers.get },
  { method: "PATCH", pattern: /^\/api\/tickets\/(?<id>\d+)$/, handler: ticketHandlers.update },
  { method: "DELETE", pattern: /^\/api\/tickets\/(?<id>\d+)$/, handler: ticketHandlers.remove },

  { method: "GET", pattern: /^\/api\/users$/, handler: userHandlers.list },
  { method: "POST", pattern: /^\/api\/users$/, handler: userHandlers.create },
  { method: "PATCH", pattern: /^\/api\/users\/(?<id>[^/]+)$/, handler: userHandlers.update },

  { method: "GET", pattern: /^\/api\/analytics\/overview$/, handler: analyticsHandlers.overview },
  { method: "GET", pattern: /^\/api\/activity$/, handler: analyticsHandlers.activity },
  { method: "GET", pattern: /^\/api\/audit-logs$/, handler: analyticsHandlers.auditLogs },
];

const STATIC_ROUTE_PATHS = new Set([
  "/",
  "/index.html",
  "/index.css",
  "/app.js",
  "/triage-engine.js",
  "/triage_results.csv",
  "/dashboard.js",
  "/dashboard.css",
  "/login.js",
]);

export function createApp({ db, config = loadConfig(), logger, now = () => new Date() } = {}) {
  if (!db) throw new Error("createApp requires a database connection.");
  const ctx = {
    db,
    config,
    logger: logger ?? createLogger({ level: config.logLevel }),
    now,
    authLimiter: createAuthRateLimiter(config),
    apiLimiter: new RateLimiter({ max: 600, windowMs: 60 * 1000 }),
  };

  async function handle(req, res) {
    const startedAt = Date.now();
    const method = (req.method || "GET").toUpperCase();
    let pathname = "/";
    try {
      const url = new URL(req.url || "/", "http://localhost");
      pathname = url.pathname;
      if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
      req.auth = loadRequestAuth(ctx, req);
      if (req.auth) ctx.apiLimiter.check(`user:${req.auth.user.id}`);
      else ctx.apiLimiter.check(`ip:${getClientIp(req)}`);

      if (method === "GET") {
        if (pathname === "/health") {
          pageHandlers.health(ctx, { res });
          return;
        }
        if (pathname === "/ready") {
          pageHandlers.ready(ctx, { res });
          return;
        }
        if (pathname === "/dashboard") {
          pageHandlers.dashboardPage(ctx, { req, res });
          return;
        }
        if (pathname === "/login") {
          pageHandlers.loginPage(ctx, { req, res });
          return;
        }
        if (STATIC_ROUTE_PATHS.has(pathname)) {
          pageHandlers.serveStatic(ctx, { res, route: pathname });
          return;
        }
      }

      if (pathname.startsWith("/api/")) {
        let pathMatched = false;
        for (const route of API_ROUTES) {
          const match = route.pattern.exec(pathname);
          if (!match) continue;
          pathMatched = true;
          if (route.method !== method) continue;
          const result = await route.handler(ctx, {
            req,
            res,
            params: match.groups ?? {},
            query: url.searchParams,
          });
          if (res.writableEnded) return;
          if (!result) {
            sendJson(res, 204);
            return;
          }
          const status = result.status ?? 200;
          const headers = result.headers ?? {};
          if (status === 204 || result.body === undefined && result.data === undefined) {
            sendJson(res, status, undefined, headers);
          } else if (result.body !== undefined) {
            sendJson(res, status, result.body, headers);
          } else {
            sendJson(res, status, { data: result.data }, headers);
          }
          return;
        }
        if (pathMatched) {
          throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed for this route.");
        }
        throw new HttpError(404, "NOT_FOUND", "Route not found.");
      }

      sendText(res, 404, "Not found");
    } catch (error) {
      if (res.writableEnded) return;
      if (error instanceof HttpError) {
        sendJson(
          res,
          error.status,
          {
            error: {
              code: error.code,
              message: error.message,
              ...(error.details ? { details: error.details } : {}),
            },
          },
          error.headers ?? {},
        );
      } else {
        ctx.logger.error("request_failed", {
          method,
          path: pathname,
          message: error?.message || String(error),
        });
        if (!res.headersSent) {
          sendJson(res, 500, {
            error: { code: "INTERNAL_ERROR", message: "Something went wrong." },
          });
        } else {
          res.end();
        }
      }
    } finally {
      const status = res.statusCode;
      const log = pathname.startsWith("/api/") ? "info" : "debug";
      ctx.logger[log]("request", {
        method,
        path: pathname,
        status,
        durationMs: Date.now() - startedAt,
        userId: req.auth?.user?.id ?? null,
      });
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      ctx.logger.error("unhandled_request_error", { message: error?.message || String(error) });
      if (!res.headersSent) sendText(res, 500, "Something went wrong.");
      else res.end();
    });
  });
  server.appContext = ctx;
  return server;
}
