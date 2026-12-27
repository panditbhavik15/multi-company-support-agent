import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { loadConfig } from "../../src/config.js";
import { closeDatabase, openDatabase } from "../../src/db/client.js";
import { runMigrations } from "../../src/db/migrate.js";
import { seedDatabase } from "../../src/db/seed.js";
import { silentLogger } from "../../src/observability/logger.js";
import { createApp } from "../../src/server/app.js";

const TEST_SECRET = "test-secret-that-is-long-enough-for-tests-123456";

export async function startTestServer({ env = {}, migrate = true, seed = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "triageiq-test-"));
  const databasePath = join(dir, "test.db");
  const db = openDatabase(databasePath);
  if (migrate) runMigrations(db);
  if (seed) seedDatabase(db);
  const config = loadConfig(
    {
      NODE_ENV: "test",
      DATABASE_PATH: databasePath,
      AUTH_SECRET: TEST_SECRET,
      AUTH_RATE_LIMIT_MAX: "1000",
      AUTH_RATE_LIMIT_WINDOW_MS: "600000",
      LOG_LEVEL: "silent",
      ...env,
    },
  );
  const server = createApp({ db, config, logger: silentLogger });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    db,
    config,
    server,
    baseUrl,
    databasePath,
    dir,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      closeDatabase(db);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export class TestClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookie = null;
  }

  async request(method, path, { body, headers = {}, redirect = "manual" } = {}) {
    const requestHeaders = { ...headers };
    let payload;
    if (body !== undefined) {
      if (typeof body === "string" || body instanceof Uint8Array) {
        payload = body;
      } else {
        payload = JSON.stringify(body);
        if (!requestHeaders["content-type"]) {
          requestHeaders["content-type"] = "application/json";
        }
      }
    }
    if (this.cookie) requestHeaders.cookie = this.cookie;
    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: requestHeaders,
      body: payload,
      redirect,
    });
    const setCookies =
      typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [response.headers.get("set-cookie")].filter(Boolean);
    for (const raw of setCookies) {
      const first = raw.split(";")[0];
      const index = first.indexOf("=");
      const name = first.slice(0, index).trim();
      const value = first.slice(index + 1).trim();
      if (name === "triageiq_session") {
        if (!value || /Max-Age=0/i.test(raw)) this.cookie = null;
        else this.cookie = `triageiq_session=${value}`;
      }
    }
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { status: response.status, headers: response.headers, json, text };
  }

  get(path, options) {
    return this.request("GET", path, options);
  }

  post(path, body, options = {}) {
    return this.request("POST", path, { ...options, body });
  }

  patch(path, body, options = {}) {
    return this.request("PATCH", path, { ...options, body });
  }

  delete(path, options) {
    return this.request("DELETE", path, options);
  }
}

export async function registerUser(
  baseUrl,
  { name, email, password = "Password123", companySlug, companyId },
) {
  const client = new TestClient(baseUrl);
  const body = { name, email, password };
  if (companyId) body.companyId = companyId;
  if (companySlug) body.companySlug = companySlug;
  const response = await client.post("/api/auth/register", body);
  return { client, response, user: response.json?.data?.user };
}

export async function registerBootstrapAdmin(baseUrl) {
  return registerUser(baseUrl, {
    name: "Platform Owner",
    email: "owner@example.com",
  });
}

export async function seedCompany(baseUrl, adminClient, overrides = {}) {
  const response = await adminClient.post("/api/companies", {
    name: "Acme Support",
    slug: "acme",
    domain: "acme.example",
    supportEmail: "support@acme.example",
    ...overrides,
  });
  return response;
}

export async function createCompanyUser(adminClient, companyId, { name, email, role, password = "Password123" }) {
  const response = await adminClient.post("/api/users", {
    name,
    email,
    password,
    role,
    companyId,
  });
  return response;
}

export async function loginClient(baseUrl, email, password = "Password123") {
  const client = new TestClient(baseUrl);
  const response = await client.post("/api/auth/login", { email, password });
  return { client, response, user: response.json?.data?.user };
}
