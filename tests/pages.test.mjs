import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { TestClient, registerBootstrapAdmin, startTestServer } from "./helpers/test-app.mjs";

describe("pages, static assets, and auth redirects", () => {
  let app;
  beforeEach(async () => {
    app = await startTestServer();
  });
  afterEach(async () => {
    await app.close();
  });

  test("classic console and new frontend assets are served with safe content types", async () => {
    const client = new TestClient(app.baseUrl);
    const consolePage = await client.get("/");
    assert.equal(consolePage.status, 200);
    assert.match(consolePage.headers.get("content-type"), /text\/html/);
    assert.match(consolePage.text, /TriageIQ/);
    assert.match(consolePage.text, /Open Dashboard/);
    assert.equal(consolePage.text.includes("fonts.googleapis.com"), false);
    assert.match(consolePage.headers.get("content-security-policy"), /script-src 'self'/);

    for (const [path, typePattern] of [
      ["/index.html", /text\/html/],
      ["/index.css", /text\/css/],
      ["/app.js", /javascript/],
      ["/triage-engine.js", /javascript/],
      ["/dashboard.css", /text\/css/],
      ["/dashboard.js", /javascript/],
      ["/login.js", /javascript/],
    ]) {
      const response = await client.get(path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get("content-type"), typePattern, path);
    }

    const legacyTest = await client.get("/tests/triage-engine.test.mjs");
    assert.equal(legacyTest.status, 404);
    const unknown = await client.get("/tickets");
    assert.equal(unknown.status, 404);
  });

  test("login and dashboard pages enforce session redirects", async () => {
    const anon = new TestClient(app.baseUrl);
    const login = await anon.get("/login");
    assert.equal(login.status, 200);
    assert.match(login.text, /Sign in to TriageIQ/);
    assert.match(login.text, /Create account/);
    assert.match(login.text, /dashboard\.css/);
    assert.match(login.text, /login\.js/);

    const dashboardAnon = await anon.get("/dashboard");
    assert.equal(dashboardAnon.status, 302);
    assert.equal(dashboardAnon.headers.get("location"), "/login");

    const { client: owner } = await registerBootstrapAdmin(app.baseUrl);
    const dashboard = await owner.get("/dashboard");
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.text, /Support overview/);
    assert.match(dashboard.text, /dashboard\.js/);
    assert.match(dashboard.text, /Tickets/);
    assert.match(dashboard.text, /Companies/);
    assert.match(dashboard.text, /Team/);
    assert.match(dashboard.text, /Activity/);

    const loginAuthed = await owner.get("/login");
    assert.equal(loginAuthed.status, 302);
    assert.equal(loginAuthed.headers.get("location"), "/dashboard");

    const stale = new TestClient(app.baseUrl);
    stale.cookie = "triageiq_session=not-a-real-token";
    const staleDashboard = await stale.get("/dashboard");
    assert.equal(staleDashboard.status, 302);
    assert.equal(staleDashboard.headers.get("location"), "/login");
  });
});
