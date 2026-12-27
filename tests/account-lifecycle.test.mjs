import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import {
  createCompanyUser,
  loginClient,
  registerBootstrapAdmin,
  startTestServer,
} from "./helpers/test-app.mjs";

describe("account role/company transitions and optional company fields", () => {
  let app;
  let owner;
  beforeEach(async () => {
    app = await startTestServer();
    owner = (await registerBootstrapAdmin(app.baseUrl)).client;
  });
  afterEach(async () => {
    await app.close();
  });

  test("Super Admin can move users between scoped roles and companies safely", async () => {
    const acmeId = (await owner.post("/api/companies", { name: "Acme", slug: "acme" })).json.data.company.id;
    const betaId = (await owner.post("/api/companies", { name: "Beta", slug: "beta" })).json.data.company.id;
    const created = await createCompanyUser(owner, acmeId, {
      name: "Moving Agent",
      email: "moving@example.com",
      role: "support_agent",
    });
    assert.equal(created.status, 201);
    const userId = created.json.data.id;

    const toSuper = await owner.patch(`/api/users/${userId}`, { role: "super_admin" });
    assert.equal(toSuper.status, 200);
    assert.equal(toSuper.json.data.role, "super_admin");
    assert.equal(toSuper.json.data.companyId, null);

    const backWithoutCompany = await owner.patch(`/api/users/${userId}`, { role: "support_agent" });
    assert.equal(backWithoutCompany.status, 422);
    assert.ok(backWithoutCompany.json.error.details.companyId);

    const backWithCompany = await owner.patch(`/api/users/${userId}`, {
      role: "support_agent",
      companyId: betaId,
    });
    assert.equal(backWithCompany.status, 200);
    assert.equal(backWithCompany.json.data.companyId, betaId);
    assert.equal(backWithCompany.json.data.company.slug, "beta");

    const moveCompany = await owner.patch(`/api/users/${userId}`, { companyId: acmeId });
    assert.equal(moveCompany.status, 200);
    assert.equal(moveCompany.json.data.companyId, acmeId);

    const conflict = await owner.patch(`/api/users/${userId}`, {
      role: "super_admin",
      companyId: acmeId,
    });
    assert.equal(conflict.status, 422);
    assert.ok(conflict.json.error.details.companyId);

    const missingCompany = await owner.patch(`/api/users/${userId}`, { companyId: "missing-company" });
    assert.equal(missingCompany.status, 422);
    assert.ok(missingCompany.json.error.details.companyId);

    const adminCreated = await createCompanyUser(owner, acmeId, {
      name: "Acme Admin",
      email: "admin@acme.example",
      role: "company_admin",
    });
    const { client: admin } = await loginClient(app.baseUrl, "admin@acme.example");
    const adminMove = await admin.patch(`/api/users/${userId}`, { companyId: betaId });
    assert.equal(adminMove.status, 403);

    const demote = await owner.patch(`/api/users/${userId}`, {
      role: "customer",
      companyId: acmeId,
    });
    assert.equal(demote.status, 200);
    assert.equal(demote.json.data.role, "customer");
    assert.equal(demote.json.data.companyId, acmeId);
    assert.equal(adminCreated.status, 201);
  });

  test("support email and logo URL stay in sync and can be cleared", async () => {
    const good = await owner.post("/api/companies", {
      name: "Settings Only Co",
      slug: "settingsonly",
      logoUrl: "https://example.com/logo.png",
      settings: { supportEmail: "help@settings.example", slaHours: 6 },
    });
    assert.equal(good.status, 201, JSON.stringify(good.json));
    const company = good.json.data.company;
    assert.equal(company.supportEmail, "help@settings.example");
    assert.equal(company.settings.supportEmail, "help@settings.example");
    assert.equal(company.logoUrl, "https://example.com/logo.png");

    const cleared = await owner.patch(`/api/companies/${company.id}`, {
      logoUrl: "",
      settings: { supportEmail: "" },
    });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.json));
    assert.equal(cleared.json.data.logoUrl, "");
    assert.equal(cleared.json.data.supportEmail, "");
    assert.equal(cleared.json.data.settings.supportEmail, "");

    const rowAfterClear = app.db
      .prepare("SELECT support_email, logo_url, settings FROM companies WHERE id = ?")
      .get(company.id);
    assert.equal(rowAfterClear.support_email, null);
    assert.equal(rowAfterClear.logo_url, null);
    assert.equal(JSON.parse(rowAfterClear.settings).supportEmail, "");

    const topLevelOnly = await owner.patch(`/api/companies/${company.id}`, {
      supportEmail: "top@settings.example",
    });
    assert.equal(topLevelOnly.status, 200);
    assert.equal(topLevelOnly.json.data.supportEmail, "top@settings.example");
    assert.equal(topLevelOnly.json.data.settings.supportEmail, "top@settings.example");

    const settingsOnly = await owner.patch(`/api/companies/${company.id}`, {
      settings: { supportEmail: "nested@settings.example" },
    });
    assert.equal(settingsOnly.status, 200);
    assert.equal(settingsOnly.json.data.supportEmail, "nested@settings.example");
    assert.equal(settingsOnly.json.data.settings.supportEmail, "nested@settings.example");

    const invalid = await owner.patch(`/api/companies/${company.id}`, { settings: { slaHours: 0 } });
    assert.equal(invalid.status, 422);
    assert.ok(invalid.json.error.details.slaHours);
  });
});
