import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import {
  TestClient,
  createCompanyUser,
  loginClient,
  registerBootstrapAdmin,
  registerUser,
  startTestServer,
} from "./helpers/test-app.mjs";
import { hashToken } from "../src/db/repositories/sessions.js";

describe("authentication, roles, and company management", () => {
  let app;
  beforeEach(async () => {
    app = await startTestServer();
  });
  afterEach(async () => {
    await app.close();
  });

  test("first registration bootstraps a Super Admin and uses secure password/session storage", async () => {
    const options = await new TestClient(app.baseUrl).get("/api/auth/registration-options");
    assert.equal(options.status, 200);
    assert.equal(options.json.data.bootstrap, true);
    assert.equal(options.json.data.companies.length, 3);

    const { client, response, user } = await registerBootstrapAdmin(app.baseUrl);
    assert.equal(response.status, 201);
    assert.equal(user.role, "super_admin");
    assert.equal(user.companyId, null);
    assert.equal(response.json.data.permissions.includes("companies:create"), true);

    const setCookie = response.headers.getSetCookie().join(";");
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\//i);

    const storedUser = app.db
      .prepare("SELECT password_hash FROM users WHERE email = ?")
      .get("owner@example.com");
    assert.match(storedUser.password_hash, /^scrypt\$/);
    assert.equal(storedUser.password_hash.includes("Password123"), false);

    // Session tokens are stored only as SHA-256 hashes.
    const rawToken = client.cookie.split("=")[1];
    const storedSession = app.db
      .prepare("SELECT token_hash FROM sessions WHERE user_id = ?")
      .get(user.id);
    assert.equal(storedSession.token_hash, hashToken(decodeURIComponent(rawToken)));
    assert.notEqual(storedSession.token_hash, decodeURIComponent(rawToken));

    const me = await client.get("/api/auth/me");
    assert.equal(me.status, 200);
    assert.equal(me.json.data.user.email, "owner@example.com");
    assert.equal(me.json.data.can.manageCompanies, true);

    const logout = await client.post("/api/auth/logout", {});
    assert.equal(logout.status, 200);
    assert.equal((await client.get("/api/auth/me")).status, 401);

    const badLogin = await new TestClient(app.baseUrl).post("/api/auth/login", {
      email: "owner@example.com",
      password: "WrongPassword9",
    });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.json.error.message, "Invalid email or password.");

    const login = await loginClient(app.baseUrl, "owner@example.com");
    assert.equal(login.response.status, 200);
    assert.equal(login.user.role, "super_admin");
    assert.equal((await login.client.get("/api/auth/me")).status, 200);
  });

  test("public registration never grants admin roles and requires a company after bootstrap", async () => {
    await registerBootstrapAdmin(app.baseUrl);
    const options = await new TestClient(app.baseUrl).get("/api/auth/registration-options");
    assert.equal(options.json.data.bootstrap, false);

    const noCompany = await registerUser(app.baseUrl, {
      name: "No Company",
      email: "nocompany@example.com",
    });
    assert.equal(noCompany.response.status, 422);

    const companies = app.db.prepare("SELECT id, slug FROM companies ORDER BY slug").all();
    const claude = companies.find((company) => company.slug === "claude");
    const registered = await registerUser(app.baseUrl, {
      name: "Customer One",
      email: "customer@example.com",
      companyId: claude.id,
      role: "super_admin",
    });
    assert.equal(registered.response.status, 201);
    assert.equal(registered.user.role, "customer");
    assert.equal(registered.user.company.slug, "claude");

    const duplicate = await registerUser(app.baseUrl, {
      name: "Duplicate",
      email: "customer@example.com",
      companyId: claude.id,
    });
    assert.equal(duplicate.response.status, 409);

    const weak = await registerUser(app.baseUrl, {
      name: "Weak",
      email: "weak@example.com",
      password: "short",
      companyId: claude.id,
    });
    assert.equal(weak.response.status, 422);
    assert.ok(weak.response.json.error.details.password);
  });

  test("Super Admin onboarding creates a company and its first Company Admin", async () => {
    const { client: owner } = await registerBootstrapAdmin(app.baseUrl);
    const created = await owner.post("/api/companies", {
      name: "Acme Support",
      slug: "acme",
      domain: "acme.example",
      supportEmail: "support@acme.example",
      settings: { slaHours: 8, defaultPriority: "high", autoAssign: false },
      admin: { name: "Acme Admin", email: "admin@acme.example", password: "AdminPass123" },
    });
    assert.equal(created.status, 201);
    const company = created.json.data.company;
    assert.equal(company.slug, "acme");
    assert.equal(company.settings.slaHours, 8);
    assert.equal(created.json.data.admin.role, "company_admin");
    assert.equal(created.json.data.admin.companyId, company.id);

    const duplicate = await owner.post("/api/companies", { name: "Other", slug: "acme" });
    assert.equal(duplicate.status, 409);

    const invalid = await owner.post("/api/companies", {
      name: "Bad",
      slug: "Bad Slug!",
      logoUrl: "javascript:alert(1)",
      settings: { slaHours: 0 },
    });
    assert.equal(invalid.status, 422);
    assert.ok(invalid.json.error.details.slug);
    assert.ok(invalid.json.error.details.logoUrl);
    assert.ok(invalid.json.error.details.slaHours);

    const adminLogin = await loginClient(app.baseUrl, "admin@acme.example", "AdminPass123");
    assert.equal(adminLogin.response.status, 200);
    assert.equal(adminLogin.user.role, "company_admin");
    const admin = adminLogin.client;

    const list = await admin.get("/api/companies");
    assert.equal(list.status, 200);
    assert.deepEqual(list.json.data.map((item) => item.slug), ["acme"]);

    const patch = await admin.patch(`/api/companies/${company.id}`, {
      name: "Acme Support HQ",
      settings: { slaHours: 12, autoAssign: true, welcomeMessage: "Hello from Acme" },
    });
    assert.equal(patch.status, 200);
    assert.equal(patch.json.data.name, "Acme Support HQ");
    assert.equal(patch.json.data.settings.slaHours, 12);
    assert.equal(patch.json.data.settings.autoAssign, true);
    assert.equal(patch.json.data.settings.welcomeMessage, "Hello from Acme");

    const forbiddenActive = await admin.patch(`/api/companies/${company.id}`, { isActive: false });
    assert.equal(forbiddenActive.status, 403);

    const seeded = app.db.prepare("SELECT id FROM companies WHERE slug = 'visa'").get();
    const crossTenantGet = await admin.get(`/api/companies/${seeded.id}`);
    assert.equal(crossTenantGet.status, 404);
    const crossTenantPatch = await admin.patch(`/api/companies/${seeded.id}`, { name: "Owned" });
    assert.equal(crossTenantPatch.status, 404);

    const ownCreate = await admin.post("/api/companies", { name: "Admin Co" });
    assert.equal(ownCreate.status, 403);

    const all = await owner.get("/api/companies");
    assert.equal(all.status, 200);
    assert.equal(all.json.data.length, 4);
    const deactivate = await owner.patch(`/api/companies/${seeded.id}`, { isActive: false });
    assert.equal(deactivate.status, 200);
    assert.equal(deactivate.json.data.isActive, false);
  });

  test("company scoped team management enforces role hierarchies and deactivation", async () => {
    const { client: owner } = await registerBootstrapAdmin(app.baseUrl);
    const acmeRes = await owner.post("/api/companies", { name: "Acme", slug: "acme" });
    const visaRes = await owner.post("/api/companies", { name: "Visa Two", slug: "visa-two" });
    const acmeId = acmeRes.json.data.company.id;
    const visaId = visaRes.json.data.company.id;

    const adminCreated = await createCompanyUser(owner, acmeId, {
      name: "Acme Admin",
      email: "admin@acme.example",
      role: "company_admin",
    });
    assert.equal(adminCreated.status, 201);
    const { client: admin } = await loginClient(app.baseUrl, "admin@acme.example");

    const agentCreated = await createCompanyUser(admin, acmeId, {
      name: "Agent One",
      email: "agent@acme.example",
      role: "support_agent",
    });
    assert.equal(agentCreated.status, 201);
    const agentId = agentCreated.json.data.id;

    const elevated = await createCompanyUser(admin, acmeId, {
      name: "Bad Admin",
      email: "bad@acme.example",
      role: "company_admin",
    });
    assert.equal(elevated.status, 403);

    const otherCompany = await createCompanyUser(admin, visaId, {
      name: "Cross Agent",
      email: "cross@acme.example",
      role: "support_agent",
    });
    assert.equal(otherCompany.status, 403);

    const { client: agent } = await loginClient(app.baseUrl, "agent@acme.example");
    const agentCreateUser = await createCompanyUser(agent, acmeId, {
      name: "Nope",
      email: "nope@acme.example",
      role: "customer",
    });
    assert.equal(agentCreateUser.status, 403);
    const team = await agent.get("/api/users");
    assert.equal(team.status, 200);
    assert.equal(team.json.data.every((item) => item.companyId === acmeId), true);

    const customer = await registerUser(app.baseUrl, {
      name: "Acme Customer",
      email: "customer@acme.example",
      companyId: acmeId,
    });
    assert.equal(customer.response.status, 201);
    assert.equal((await customer.client.get("/api/users")).status, 403);
    const customerCompanies = await customer.client.get("/api/companies");
    assert.deepEqual(customerCompanies.json.data.map((item) => item.slug), ["acme"]);

    const promote = await admin.patch(`/api/users/${agentId}`, { role: "company_admin" });
    assert.equal(promote.status, 403);
    // Company admins cannot modify other admins or change their own role.
    const selfEdit = await admin.patch(`/api/users/${adminCreated.json.data.id}`, {
      name: "Self Change",
    });
    assert.equal(selfEdit.status, 403);
    const selfDemote = await admin.patch(`/api/users/${adminCreated.json.data.id}`, {
      role: "support_agent",
    });
    assert.equal(selfDemote.status, 403);

    const renameAgent = await admin.patch(`/api/users/${agentId}`, { name: "Agent Renamed" });
    assert.equal(renameAgent.status, 200);
    assert.equal(renameAgent.json.data.name, "Agent Renamed");

    const superUser = app.db
      .prepare("SELECT id FROM users WHERE role_id = 'role_super_admin'")
      .get();
    assert.equal((await admin.patch(`/api/users/${superUser.id}`, { name: "Hacked" })).status, 404);

    const deactivate = await admin.patch(`/api/users/${agentId}`, { isActive: false });
    assert.equal(deactivate.status, 200);
    assert.equal((await agent.get("/api/auth/me")).status, 401);
    const disabledLogin = await loginClient(app.baseUrl, "agent@acme.example");
    assert.equal(disabledLogin.response.status, 403);
  });
});
