// Environment configuration with validation at startup.

import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");

// Load an optional local .env file (Node 22+ built-in). Real environment
// variables take precedence, and no dependency is required.
const envFile = join(rootDir, ".env");
if (existsSync(envFile) && typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(envFile);
  } catch {
    // Ignore malformed optional .env files; explicit environment variables still work.
  }
}

function positiveNumber(value, fallback, name) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive number.`);
  }
  return parsed;
}

function booleanValue(value, fallback = false) {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

export function resolveDatabasePath(value) {
  const raw = value || "./data/triageiq.db";
  if (raw === ":memory:") return raw;
  return isAbsolute(raw) ? raw : resolve(rootDir, raw);
}

export function loadConfig(env = process.env, overrides = {}) {
  const nodeEnv = env.NODE_ENV || "development";
  const rawPort = env.PORT === undefined || env.PORT === "" ? 3000 : Number(env.PORT);
  if (!Number.isInteger(rawPort) || rawPort < 0 || rawPort > 65535) {
    throw new Error("PORT must be an integer between 0 and 65535.");
  }
  const port = rawPort;

  const authSecret = env.AUTH_SECRET || "";
  if (nodeEnv === "production" && authSecret.length < 32) {
    throw new Error("AUTH_SECRET must be at least 32 characters in production.");
  }

  return {
    rootDir,
    nodeEnv,
    isProduction: nodeEnv === "production",
    host: env.HOST || "127.0.0.1",
    port,
    databasePath: resolveDatabasePath(env.DATABASE_PATH),
    authSecret,
    sessionTtlHours: positiveNumber(env.SESSION_TTL_HOURS, 168, "SESSION_TTL_HOURS"),
    cookieSecure: booleanValue(env.COOKIE_SECURE, nodeEnv === "production"),
    authRateLimitMax: positiveNumber(env.AUTH_RATE_LIMIT_MAX, 20, "AUTH_RATE_LIMIT_MAX"),
    authRateLimitWindowMs: positiveNumber(
      env.AUTH_RATE_LIMIT_WINDOW_MS,
      10 * 60 * 1000,
      "AUTH_RATE_LIMIT_WINDOW_MS",
    ),
    logLevel: env.LOG_LEVEL || "info",
    maxBodyBytes: 1024 * 1024,
    ...overrides,
  };
}

export { rootDir };
