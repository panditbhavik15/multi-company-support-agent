import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import {
  TestClient,
  loginClient,
  registerBootstrapAdmin,
  registerUser,
  startTestServer,
} from "./helpers/test-app.mjs";
import { redactValue } from "../src/observability/logger.js";
import { hashIp } from "../src/server/http.js";

describe("API validation, safe errors, headers, and access control", () => {
  let app;
  beforeEach(async () => {
    app = await startTestServer();
  });
  afterEach(async () => {
    await app.close();
  });

  test("protected API routes reject unauthenticated requests", async () => {
    const anon = new TestClient(app.baseUrl);
    const checks = [
      ["GET", "/api/auth/me"],
      ["GET", "/api/companies"],
      ["POST", "/api/companies"],
      ["GET", "/api/tickets"],
      ["POST", "/api/tickets"],
      ["GET", "/api/tickets/1"],
      ["PATCH", "/api/tickets/1"],
      ["DELETE", "/api/tickets/1"],
      ["GET", "/api/tickets/1/messages"],
      ["POST", "/api/tickets/1/messages"],
      ["GET", "/api/users"],
      ["POST", "/api/users"],
      ["GET", "/api/analytics/overview"],
      ["GET", "/api/activity"],
      ["GET", "/api/audit-logs"],
    ];
    for (const [method, path] of checks) {
      const response = await anon.request(method, path, {
        body: method === "GET" || method === "DELETE" ? undefined : {},
      });
      assert.equal(response.status, 401, `${method} ${path}`);
      assert.equal(response.json.error.code, "UNAUTHENTICATED");
      assert.equal(response.text.includes("stack"), false);
    }
    assert.equal((await anon.get("/api/auth/registration-options")).status, 200);
    assert.equal((await anon.get("/health")).status, 200);
    assert.equal((await anon.get("/health")).json.status, "ok");
    const ready = await anon.get("/ready");
    assert.equal(ready.status, 200);
    assert.equal(ready.json.database, "ok");
    assert.equal((await anon.post("/api/auth/logout", {})).status, 200);
  });

  test("invalid input returns safe JSON errors with field details", async () => {
    const client = new TestClient(app.baseUrl);

    const malformed = await client.post("/api/auth/login", "{not json", {
      headers: { "content-type": "application/json" },
    });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.json.error.code, "INVALID_JSON");
    const wrongType = await client.post("/api/auth/login", "email=x", {
      headers: { "content-type": "text/plain" },
    });
    assert.equal(wrongType.status, 415);
    const arrayBody = await client.post("/api/auth/login", "[1,2,3]", {
      headers: { "content-type": "application/json" },
    });
    assert.equal(arrayBody.status, 400);
    assert.equal(arrayBody.json.error.code, "INVALID_JSON");
    const tooLarge = await client.post("/api/auth/login", "x".repeat(1024 * 1024 + 50), {
      headers: { "content-type": "application/json" },
    });
    assert.equal(tooLarge.status, 413);
    assert.equal(tooLarge.json.error.code, "PAYLOAD_TOO_LARGE");

    const emptyLogin = await client.post("/api/auth/login", {});
    assert.equal(emptyLogin.status, 422);
    assert.ok(emptyLogin.json.error.details.email);
    assert.ok(emptyLogin.json.error.details.password);

    const badRegister = await client.post("/api/auth/register", {
      name: "A",
      email: "not-an-email",
      password: "onlyletters",
    });
    assert.equal(badRegister.status, 422);
    assert.ok(badRegister.json.error.details.name);
    assert.ok(badRegister.json.error.details.email);
    assert.ok(badRegister.json.error.details.password);
    assert.equal(badRegister.text.includes("onlyletters"), false);

    assert.equal((await client.get("/api/tickets/not-a-number")).status, 404);
    assert.equal((await client.get("/api/unknown-route")).status, 404);
    assert.equal((await client.get("/api/unknown-route")).json.error.code, "NOT_FOUND");

    const methodNotAllowed = await client.request("PUT", "/api/auth/login", {
      body: {},
    });
    assert.equal(methodNotAllowed.status, 405);
    assert.equal(methodNotAllowed.json.error.code, "METHOD_NOT_ALLOWED");

    const { client: owner } = await registerBootstrapAdmin(app.baseUrl);
    const missing = await owner.post("/api/tickets", {
      subject: "Missing company",
      description: "Super admin forgot the company on ticket creation.",
    });
    assert.equal(missing.status, 422);
    assert.ok(missing.json.error.details.companyId);

    const unknownField = await owner.post("/api/companies", {
      name: "Unknown Field Co",
      somethingElse: true,
    });
    assert.equal(unknownField.status, 422);
    assert.equal(unknownField.json.error.code, "VALIDATION_ERROR");
    assert.ok(unknownField.json.error.details.somethingElse);

    const badId = await owner.patch("/api/users/missing-user-id", { name: "Nobody" });
    assert.equal(badId.status, 404);
    assert.equal(badId.json.error.code, "USER_NOT_FOUND");
    const noBody = await owner.patch("/api/users/missing-user-id", undefined);
    assert.equal(noBody.status, 404);
  });

  test("security headers, cookie flags, and logout cookie clearing are set", async () => {
    const anon = new TestClient(app.baseUrl);
    for (const response of [
      await anon.get("/"),
      await anon.get("/health"),
      await anon.get("/api/auth/registration-options"),
      await anon.get("/api/not-found"),
    ]) {
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(response.headers.get("x-frame-options"), "DENY");
      assert.equal(response.headers.get("referrer-policy"), "no-referrer");
      assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
      assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
      assert.equal(response.headers.get("access-control-allow-origin"), null);
    }

    const { client, response } = await registerBootstrapAdmin(app.baseUrl);
    const setCookies = response.headers.getSetCookie();
    assert.equal(setCookies.length, 1);
    assert.match(setCookies[0], /^triageiq_session=/);
    assert.match(setCookies[0], /HttpOnly/);
    assert.match(setCookies[0], /SameSite=Lax/);
    assert.match(setCookies[0], /Path=\//);
    assert.equal(response.json.data.user.passwordHash, undefined);
    assert.equal(response.text.includes("scrypt$"), false);

    const logout = await client.post("/api/auth/logout", {});
    assert.equal(logout.status, 200);
    const cleared = logout.headers.getSetCookie().join(";");
    assert.match(cleared, /Max-Age=0/);
    assert.equal(client.cookie, null);
    assert.equal((await client.get("/api/auth/me")).status, 401);
  });

  test("failed login audit entries hide passwords, emails, and raw IP addresses", async () => {
    await registerBootstrapAdmin(app.baseUrl);
    const attempt = await new TestClient(app.baseUrl).post("/api/auth/login", {
      email: "owner@example.com",
      password: "SuperSecret999",
    });
    assert.equal(attempt.status, 401);
    assert.equal(attempt.json.error.message, "Invalid email or password.");
    const row = app.db
      .prepare("SELECT metadata, ip_hash FROM audit_logs WHERE action = 'auth.login_failed' ORDER BY id DESC LIMIT 1")
      .get();
    assert.ok(row);
    assert.equal(row.metadata.includes("SuperSecret999"), false);
    assert.equal(row.metadata.includes("owner@example.com"), false);
    assert.equal(row.ip_hash.includes("127.0.0.1"), false);
    assert.equal(row.ip_hash.length, 32);
    assert.equal(row.ip_hash, hashIp("127.0.0.1", app.config.authSecret));

    const redacted = redactValue({
      password: "secret",
      token: "abc",
      email: "person@example.com",
      nested: { passwordHash: "scrypt$x", safe: "visible" },
    });
    assert.equal(JSON.stringify(redacted).includes("secret"), false);
    assert.equal(JSON.stringify(redacted).includes("abc"), false);
    assert.equal(JSON.stringify(redacted).includes("person@example.com"), false);
    assert.equal(JSON.stringify(redacted).includes("scrypt$x"), false);
    assert.equal(redacted.nested.safe, "visible");
  });

  test("role permissions are enforced on the backend for every role", async () => {
    const { client: owner } = await registerBootstrapAdmin(app.baseUrl);
    const created = await owner.post("/api/companies", {
      name: "Role Test Co",
      slug: "role-test",
      admin: { name: "Role Admin", email: "roleadmin@example.com", password: "Password123" },
    });
    const companyId = created.json.data.company.id;
    const adminCreated = await owner.post("/api/users", {
      name: "Role Agent",
      email: "roleagent@example.com",
      password: "Password123",
      role: "support_agent",
      companyId,
    });
    assert.equal(adminCreated.status, 201);
    const customer = await registerUser(app.baseUrl, {
      name: "Role Customer",
      email: "rolecustomer@example.com",
      companyId,
    });
    assert.equal(customer.response.status, 201);
    const { client: admin } = await loginClient(app.baseUrl, "roleadmin@example.com");
    const { client: agent } = await loginClient(app.baseUrl, "roleagent@example.com");
    const customerClient = customer.client;

    const ticket = await customerClient.post("/api/tickets", {
      subject: "Customer owned ticket",
      description: "This ticket belongs to the customer who created it.",
    });
    assert.equal(ticket.status, 201);
    const ticketId = ticket.json.data.id;

    for (const [label, call, expected] of [
      ["customer update ticket", () => customerClient.patch(`/api/tickets/${ticketId}`, { status: "closed" }), 403],
      ["customer delete ticket", () => customerClient.delete(`/api/tickets/${ticketId}`), 403],
      ["customer create company", () => customerClient.post("/api/companies", { name: "Nope Co" }), 403],
      ["customer update company", () => customerClient.patch(`/api/companies/${companyId}`, { name: "Nope" }), 403],
      ["customer list users", () => customerClient.get("/api/users"), 403],
      ["customer create user", () => customerClient.post("/api/users", {}), 403],
      ["customer analytics", () => customerClient.get("/api/analytics/overview"), 403],
      ["customer activity", () => customerClient.get("/api/activity"), 403],
      ["agent create company", () => agent.post("/api/companies", { name: "Nope Co" }), 403],
      ["agent update company", () => agent.patch(`/api/companies/${companyId}`, { name: "Nope" }), 403],
      ["agent delete ticket", () => agent.delete(`/api/tickets/${ticketId}`), 403],
      ["agent manage users", () => agent.post("/api/users", {}), 403],
      ["agent read audit logs", () => agent.get("/api/audit-logs"), 403],
      ["company admin create company", () => admin.post("/api/companies", { name: "Nope Co" }), 403],
      ["company admin toggle company active", () => admin.patch(`/api/companies/${companyId}`, { isActive: false }), 403],
    ]) {
      const response = await call();
      assert.equal(response.status, expected, label);
      if (expected === 403) assert.equal(response.json.error.code, "FORBIDDEN", label);
    }

    // Negative permission checks must not change data.
    const stillOpen = await agent.get(`/api/tickets/${ticketId}`);
    assert.equal(stillOpen.status, 200);
    assert.equal(stillOpen.json.data.status, "open");

    // Admin can manage tickets and users in the own company.
    assert.equal((await admin.patch(`/api/tickets/${ticketId}`, { status: "resolved" })).status, 200);
    assert.equal((await admin.get(`/api/activity`)).status, 200);
    assert.equal((await admin.get(`/api/audit-logs`)).status, 200);
    assert.equal((await admin.get(`/api/users`)).status, 200);
  });
});

test("sensitive auth endpoints are rate limited per IP and bucket", async () => {
  const limited = await startTestServer({
    env: { AUTH_RATE_LIMIT_MAX: "3", AUTH_RATE_LIMIT_WINDOW_MS: "600000" },
  });
  try {
    const client = new TestClient(limited.baseUrl);
    for (let i = 0; i < 3; i += 1) {
      const response = await client.post("/api/auth/login", {
        email: "nobody@example.com",
        password: "WrongPassword1",
      });
      assert.equal(response.status, 401);
    }
    const blockedLogin = await client.post("/api/auth/login", {
      email: "nobody@example.com",
      password: "WrongPassword1",
    });
    assert.equal(blockedLogin.status, 429);
    assert.equal(blockedLogin.json.error.code, "RATE_LIMITED");
    const retryAfter = Number(blockedLogin.headers.get("retry-after"));
    assert.ok(Number.isInteger(retryAfter) && retryAfter > 0);

    // Registration uses its own bucket and is still allowed.
    const registered = await registerUser(limited.baseUrl, {
      name: "Rate Admin",
      email: "rateadmin@example.com",
    });
    assert.equal(registered.response.status, 201);
    for (let i = 0; i < 2; i += 1) {
      const response = await client.post("/api/auth/register", {
        name: "Bad",
        email: "bad-email",
        password: "x",
      });
      assert.equal(response.status, 422);
    }
    const blockedRegister = await client.post("/api/auth/register", {
      name: "Bad",
      email: "bad-email",
      password: "x",
    });
    assert.equal(blockedRegister.status, 429);
  } finally {
    await limited.close();
  }
});
