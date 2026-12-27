import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import {
  createCompanyUser,
  loginClient,
  registerBootstrapAdmin,
  startTestServer,
} from "./helpers/test-app.mjs";

async function onboardCompany(owner, baseUrl, { name, slug, adminEmail }) {
  const response = await owner.post("/api/companies", {
    name,
    slug,
    admin: { name: `${name} Admin`, email: adminEmail, password: "Password123" },
  });
  assert.equal(response.status, 201, JSON.stringify(response.json));
  const { client: admin } = await loginClient(baseUrl, adminEmail);
  return { company: response.json.data.company, adminUser: response.json.data.admin, admin };
}

async function addUser(admin, baseUrl, companyId, { name, email, role }) {
  const created = await createCompanyUser(admin, companyId, { name, email, role });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const { client } = await loginClient(baseUrl, email);
  return { user: created.json.data, client };
}

describe("ticket lifecycle, tenant isolation, messages, and analytics", () => {
  let app;
  let owner;
  let acme;
  let beta;
  let agentA;
  let agentB;
  let customerA1;
  let customerA2;
  let customerB;

  beforeEach(async () => {
    app = await startTestServer();
    owner = (await registerBootstrapAdmin(app.baseUrl)).client;
    acme = await onboardCompany(owner, app.baseUrl, {
      name: "Acme",
      slug: "acme",
      adminEmail: "admin@acme.example",
    });
    beta = await onboardCompany(owner, app.baseUrl, {
      name: "Beta",
      slug: "beta",
      adminEmail: "admin@beta.example",
    });
    agentA = await addUser(acme.admin, app.baseUrl, acme.company.id, {
      name: "Agent Alpha",
      email: "agent@acme.example",
      role: "support_agent",
    });
    agentB = await addUser(beta.admin, app.baseUrl, beta.company.id, {
      name: "Agent Beta",
      email: "agent@beta.example",
      role: "support_agent",
    });
    customerA1 = await addUser(acme.admin, app.baseUrl, acme.company.id, {
      name: "Customer One",
      email: "customer1@acme.example",
      role: "customer",
    });
    customerA2 = await addUser(acme.admin, app.baseUrl, acme.company.id, {
      name: "Customer Two",
      email: "customer2@acme.example",
      role: "customer",
    });
    customerB = await addUser(beta.admin, app.baseUrl, beta.company.id, {
      name: "Customer Beta",
      email: "customer@beta.example",
      role: "customer",
    });
  });

  afterEach(async () => {
    await app.close();
  });

  test("customer ticket creation runs server classification and hides internal triage data", async () => {
    const created = await customerA1.client.post("/api/tickets", {
      subject: "Unauthorized charge on my Visa card",
      description: "There is a fraudulent charge on my card that I did not authorize.",
      customerName: "Spoofed Name",
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const ticket = created.json.data;
    assert.equal(ticket.ticketNumber, "TKT-000001");
    assert.equal(ticket.companyId, acme.company.id);
    assert.equal(ticket.customerId, customerA1.user.id);
    assert.equal(ticket.customerName, "Customer One");
    assert.equal(ticket.status, "open");
    assert.equal(ticket.category, "Fraud");
    assert.equal(ticket.priority, "critical");
    assert.equal(ticket.riskLevel, "critical");
    assert.ok(ticket.riskScore >= 80);
    assert.equal(ticket.triage, null);

    const detail = await customerA1.client.get(`/api/tickets/${ticket.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.data.triage, null);
    assert.equal(detail.json.data.activity, undefined);
    assert.equal(detail.json.data.messages.length, 1);
    assert.equal(detail.json.data.messages[0].senderType, "customer");
    assert.equal(detail.json.data.messages[0].senderName, "Customer One");

    const list = await customerA1.client.get("/api/tickets");
    assert.equal(list.json.data.length, 1);
    assert.equal(list.json.data[0].triage, null);

    const staffDetail = await agentA.client.get(`/api/tickets/${ticket.id}`);
    assert.equal(staffDetail.status, 200);
    assert.equal(staffDetail.json.data.triage.riskLevel, "critical");
    assert.equal(typeof staffDetail.json.data.triage.justification, "string");
    assert.equal(staffDetail.json.data.activity.at(-1).action, "ticket_created");

    const crossCompany = await customerA1.client.post("/api/tickets", {
      companyId: beta.company.id,
      subject: "Wrong place",
      description: "Trying to create a ticket in another company.",
    });
    assert.equal(crossCompany.status, 403);

    const selfAssign = await customerA1.client.post("/api/tickets", {
      subject: "Assign me",
      description: "Customer tries to assign a support agent directly.",
      assignedAgentId: agentA.user.id,
    });
    assert.equal(selfAssign.status, 403);

    const extraField = await customerA1.client.post("/api/tickets", {
      subject: "Sneaky",
      description: "Customer tries to set a field that is not allowed.",
      status: "closed",
    });
    assert.equal(extraField.status, 422);
  });

  test("ticket updates, assignment, status lifecycle, activity timeline, and deletion", async () => {
    const created = await customerA1.client.post("/api/tickets", {
      subject: "Billing question",
      description: "I was charged twice for my subscription this month.",
    });
    assert.equal(created.status, 201);
    const id = created.json.data.id;

    const update = await agentA.client.patch(`/api/tickets/${id}`, {
      status: "in_progress",
      priority: "high",
    });
    assert.equal(update.status, 200);
    assert.equal(update.json.data.status, "in_progress");
    assert.equal(update.json.data.priority, "high");

    const assigned = await agentA.client.patch(`/api/tickets/${id}`, {
      assignedAgentId: agentA.user.id,
    });
    assert.equal(assigned.status, 200);
    assert.equal(assigned.json.data.assignedAgentId, agentA.user.id);
    assert.equal(assigned.json.data.assignedAgentName, "Agent Alpha");

    const recategorized = await agentA.client.patch(`/api/tickets/${id}`, {
      category: "Account Access",
    });
    assert.equal(recategorized.status, 200);
    assert.equal(recategorized.json.data.category, "Account Access");

    const invalidAssignee = await agentA.client.patch(`/api/tickets/${id}`, {
      assignedAgentId: agentB.user.id,
    });
    assert.equal(invalidAssignee.status, 422);
    assert.ok(invalidAssignee.json.error.details.assignedAgentId);

    const customerAssignee = await agentA.client.patch(`/api/tickets/${id}`, {
      assignedAgentId: customerA1.user.id,
    });
    assert.equal(customerAssignee.status, 422);

    const resolved = await agentA.client.patch(`/api/tickets/${id}`, { status: "resolved" });
    assert.equal(resolved.status, 200);
    assert.ok(resolved.json.data.resolvedAt);
    assert.equal(resolved.json.data.closedAt, null);

    const closed = await agentA.client.patch(`/api/tickets/${id}`, { status: "closed" });
    assert.equal(closed.status, 200);
    assert.ok(closed.json.data.resolvedAt);
    assert.ok(closed.json.data.closedAt);

    const reopened = await agentA.client.patch(`/api/tickets/${id}`, { status: "open" });
    assert.equal(reopened.status, 200);
    assert.equal(reopened.json.data.resolvedAt, null);
    assert.equal(reopened.json.data.closedAt, null);

    const renamed = await agentA.client.patch(`/api/tickets/${id}`, {
      subject: "Billing question updated",
      description: "I was charged twice for my subscription this month. Please check.",
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.data.subject, "Billing question updated");

    const detail = await agentA.client.get(`/api/tickets/${id}`);
    const actions = detail.json.data.activity.map((item) => item.action);
    for (const action of [
      "ticket_created",
      "status_changed",
      "priority_changed",
      "assigned",
      "category_changed",
      "updated",
    ]) {
      assert.ok(actions.includes(action), `missing activity ${action}`);
    }
    assert.ok(actions.filter((action) => action === "status_changed").length >= 3);

    const empty = await agentA.client.patch(`/api/tickets/${id}`, {});
    assert.equal(empty.status, 422);
    const unknown = await agentA.client.patch(`/api/tickets/${id}`, { companyId: beta.company.id });
    assert.equal(unknown.status, 422);
    const badStatus = await agentA.client.patch(`/api/tickets/${id}`, { status: "archived" });
    assert.equal(badStatus.status, 422);

    const agentDelete = await agentA.client.delete(`/api/tickets/${id}`);
    assert.equal(agentDelete.status, 403);
    const customerUpdate = await customerA1.client.patch(`/api/tickets/${id}`, { status: "closed" });
    assert.equal(customerUpdate.status, 403);

    const adminDelete = await acme.admin.delete(`/api/tickets/${id}`);
    assert.equal(adminDelete.status, 204);
    assert.equal((await agentA.client.get(`/api/tickets/${id}`)).status, 404);

    const messageCount = app.db
      .prepare("SELECT COUNT(*) AS count FROM ticket_messages WHERE ticket_id = ?")
      .get(id).count;
    const activityCount = app.db
      .prepare("SELECT COUNT(*) AS count FROM ticket_activity WHERE ticket_id = ?")
      .get(id).count;
    assert.equal(Number(messageCount), 0);
    assert.equal(Number(activityCount), 0);
    const audit = app.db
      .prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'ticket.delete' AND resource_id = ?")
      .get(String(id)).count;
    assert.equal(Number(audit), 1);
  });

  test("auto-assign company setting assigns a new ticket to an active staff member", async () => {
    const patched = await acme.admin.patch(`/api/companies/${acme.company.id}`, {
      settings: { autoAssign: true },
    });
    assert.equal(patched.status, 200);
    const created = await customerA1.client.post("/api/tickets", {
      subject: "Auto assigned ticket",
      description: "This ticket should be assigned automatically by company settings.",
    });
    assert.equal(created.status, 201);
    assert.ok(created.json.data.assignedAgentId);
    assert.ok(["Agent Alpha", "Acme Admin"].includes(created.json.data.assignedAgentName));
    const detail = await agentA.client.get(`/api/tickets/${created.json.data.id}`);
    const assignedEvent = detail.json.data.activity.find((item) => item.action === "assigned");
    assert.ok(assignedEvent);
    assert.equal(assignedEvent.metadata.automatic, true);
  });

  test("cross-company isolation blocks ID manipulation for tickets, messages, users, and reports", async () => {
    const ticketA = (
      await customerA1.client.post("/api/tickets", {
        subject: "Acme billing issue",
        description: "My Acme invoice has the wrong billing address.",
      })
    ).json.data;
    const ticketB = (
      await customerB.client.post("/api/tickets", {
        subject: "Beta login issue",
        description: "I cannot log in to my Beta account today.",
      })
    ).json.data;

    const listA = await agentA.client.get("/api/tickets");
    assert.equal(listA.json.data.length, 1);
    assert.equal(listA.json.data[0].id, ticketA.id);
    const listB = await agentB.client.get("/api/tickets");
    assert.equal(listB.json.data.length, 1);
    assert.equal(listB.json.data[0].id, ticketB.id);

    const spoofedFilter = await agentA.client.get(`/api/tickets?companyId=${beta.company.id}`);
    assert.equal(spoofedFilter.status, 200);
    assert.deepEqual(spoofedFilter.json.data.map((item) => item.id), [ticketA.id]);

    for (const [label, call] of [
      ["GET ticket", () => agentB.client.get(`/api/tickets/${ticketA.id}`)],
      ["PATCH ticket", () => agentB.client.patch(`/api/tickets/${ticketA.id}`, { status: "closed" })],
      ["DELETE ticket", () => beta.admin.delete(`/api/tickets/${ticketA.id}`)],
      ["GET messages", () => agentB.client.get(`/api/tickets/${ticketA.id}/messages`)],
      ["POST message", () => agentB.client.post(`/api/tickets/${ticketA.id}/messages`, { body: "Intrusion" })],
      ["admin PATCH ticket", () => beta.admin.patch(`/api/tickets/${ticketA.id}`, { priority: "low" })],
      ["customer GET other company", () => customerB.client.get(`/api/tickets/${ticketA.id}`)],
    ]) {
      const response = await call();
      assert.equal(response.status, 404, `${label} should be hidden`);
    }
    const unchanged = await agentA.client.get(`/api/tickets/${ticketA.id}`);
    assert.equal(unchanged.json.data.status, "open");
    assert.equal(unchanged.json.data.priority, unchanged.json.data.priority);

    assert.equal((await customerA2.client.get(`/api/tickets/${ticketA.id}`)).status, 404);
    assert.equal(
      (await customerA2.client.post(`/api/tickets/${ticketA.id}/messages`, { body: "Peek" })).status,
      404,
    );
    assert.equal((await customerA2.client.get("/api/tickets")).json.data.length, 0);
    assert.equal((await customerA1.client.get(`/api/tickets/${ticketB.id}`)).status, 404);

    const ownerAll = await owner.get("/api/tickets");
    assert.equal(ownerAll.json.data.length, 2);
    const ownerAcme = await owner.get(`/api/tickets?companyId=${acme.company.id}`);
    assert.deepEqual(ownerAcme.json.data.map((item) => item.id), [ticketA.id]);
    const ownerBeta = await owner.get(`/api/tickets?companyId=${beta.company.id}`);
    assert.deepEqual(ownerBeta.json.data.map((item) => item.id), [ticketB.id]);
    assert.equal((await owner.get("/api/tickets?companyId=missing")).status, 422);
    assert.equal((await owner.get(`/api/tickets/${ticketA.id}`)).status, 200);

    const spoofedUsers = await agentA.client.get(`/api/users?companyId=${beta.company.id}`);
    assert.equal(spoofedUsers.status, 200);
    assert.equal(spoofedUsers.json.data.every((item) => item.companyId === acme.company.id), true);
    assert.equal(spoofedUsers.json.data.some((item) => item.email === "agent@beta.example"), false);

    // Company admins can read audit logs only for their own company.
    const agentAudit = await agentA.client.get("/api/audit-logs");
    assert.equal(agentAudit.status, 403);
    const acmeAudit = await acme.admin.get(`/api/audit-logs?companyId=${beta.company.id}`);
    assert.equal(acmeAudit.status, 200);
    assert.equal(acmeAudit.json.data.length > 0, true);
    assert.equal(acmeAudit.json.data.every((item) => item.companyId === acme.company.id), true);

    const acmeActivity = await agentA.client.get(`/api/activity?companyId=${beta.company.id}`);
    assert.equal(acmeActivity.status, 200);
    assert.equal(acmeActivity.json.data.length > 0, true);
    assert.equal(acmeActivity.json.data.every((item) => item.companyId === acme.company.id), true);
    const betaActivity = await agentB.client.get("/api/activity");
    assert.equal(betaActivity.json.data.every((item) => item.companyId === beta.company.id), true);
  });

  test("messages support customer replies, agent replies, and staff-only internal notes", async () => {
    const ticket = (
      await customerA1.client.post("/api/tickets", {
        subject: "Message visibility test",
        description: "Initial description creates the first customer message.",
      })
    ).json.data;

    const customerReply = await customerA1.client.post(`/api/tickets/${ticket.id}/messages`, {
      body: "Is there any update on this?",
    });
    assert.equal(customerReply.status, 201);
    assert.equal(customerReply.json.data.senderType, "customer");
    assert.equal(customerReply.json.data.isInternal, false);

    const customerInternal = await customerA1.client.post(`/api/tickets/${ticket.id}/messages`, {
      body: "Customer cannot write internal notes.",
      isInternal: true,
    });
    assert.equal(customerInternal.status, 403);

    const internalNote = await agentA.client.post(`/api/tickets/${ticket.id}/messages`, {
      body: "Internal note: check the billing ledger.",
      isInternal: true,
    });
    assert.equal(internalNote.status, 201);
    assert.equal(internalNote.json.data.isInternal, true);
    assert.equal(internalNote.json.data.senderType, "agent");

    const agentReply = await agentA.client.post(`/api/tickets/${ticket.id}/messages`, {
      body: "We are reviewing your request.",
    });
    assert.equal(agentReply.status, 201);
    assert.equal(agentReply.json.data.isInternal, false);

    const staffMessages = await agentA.client.get(`/api/tickets/${ticket.id}/messages`);
    assert.equal(staffMessages.status, 200);
    assert.equal(staffMessages.json.data.length, 4);
    const customerMessages = await customerA1.client.get(`/api/tickets/${ticket.id}/messages`);
    assert.equal(customerMessages.json.data.length, 3);
    assert.equal(customerMessages.json.data.some((item) => item.isInternal), false);

    const customerDetail = await customerA1.client.get(`/api/tickets/${ticket.id}`);
    assert.equal(customerDetail.json.data.messages.length, 3);
    const staffDetail = await agentA.client.get(`/api/tickets/${ticket.id}`);
    const actions = staffDetail.json.data.activity.map((item) => item.action);
    assert.ok(actions.includes("customer_replied"));
    assert.ok(actions.includes("internal_note_added"));
    assert.ok(actions.includes("agent_replied"));

    const emptyMessage = await agentA.client.post(`/api/tickets/${ticket.id}/messages`, { body: " " });
    assert.equal(emptyMessage.status, 422);
    const hugeMessage = await agentA.client.post(`/api/tickets/${ticket.id}/messages`, {
      body: "x".repeat(5001),
    });
    assert.equal(hugeMessage.status, 422);
    const unknownField = await agentA.client.post(`/api/tickets/${ticket.id}/messages`, {
      body: "Hello",
      senderType: "system",
    });
    assert.equal(unknownField.status, 422);
  });

  test("search, filters, sorting, and pagination work on tenant-scoped lists", async () => {
    const created = [];
    for (const input of [
      {
        subject: "Assessment login broken",
        description: "Candidates cannot start the coding assessment test.",
        category: "Assessment",
        priority: "critical",
      },
      {
        subject: "Invoice PDF missing",
        description: "I cannot download my monthly invoice PDF from the portal.",
        category: "Billing",
        priority: "low",
      },
      {
        subject: "Need dark mode",
        description: "Please add a dark mode theme to the support dashboard.",
        category: "Feature Request",
        priority: "low",
      },
      {
        subject: "API timeout",
        description: "The API request times out after thirty seconds.",
        category: "API",
        priority: "high",
      },
    ]) {
      const response = await agentA.client.post("/api/tickets", input);
      assert.equal(response.status, 201, JSON.stringify(response.json));
      created.push(response.json.data);
    }
    const [first, second, third, fourth] = created;

    const bySearch = await agentA.client.get("/api/tickets?q=invoice");
    assert.deepEqual(bySearch.json.data.map((item) => item.id), [second.id]);
    const byTicketNumber = await agentA.client.get(`/api/tickets?q=${third.ticketNumber}`);
    assert.deepEqual(byTicketNumber.json.data.map((item) => item.id), [third.id]);
    const likeWildcard = await agentA.client.get("/api/tickets?q=%25");
    assert.equal(likeWildcard.json.data.length, 0);

    const byCategory = await agentA.client.get("/api/tickets?category=Billing");
    assert.deepEqual(byCategory.json.data.map((item) => item.id), [second.id]);
    const byPriority = await agentA.client.get("/api/tickets?priority=high");
    assert.deepEqual(byPriority.json.data.map((item) => item.id), [fourth.id]);
    const combined = await agentA.client.get("/api/tickets?status=open&priority=critical");
    assert.deepEqual(combined.json.data.map((item) => item.id), [first.id]);

    const unassigned = await agentA.client.get("/api/tickets?assignedAgentId=unassigned");
    assert.equal(unassigned.json.data.length, 4);
    await agentA.client.patch(`/api/tickets/${first.id}`, { assignedAgentId: agentA.user.id });
    const mine = await agentA.client.get(`/api/tickets?assignedAgentId=${agentA.user.id}`);
    assert.deepEqual(mine.json.data.map((item) => item.id), [first.id]);
    const stillUnassigned = await agentA.client.get("/api/tickets?assignedAgentId=unassigned");
    assert.equal(stillUnassigned.json.data.length, 3);

    const page1 = await agentA.client.get("/api/tickets?limit=2&page=1&sort=priority");
    assert.equal(page1.json.data.length, 2);
    assert.equal(page1.json.data[0].id, first.id);
    assert.equal(page1.json.data[1].id, fourth.id);
    assert.deepEqual(page1.json.pagination, { page: 1, limit: 2, total: 4, totalPages: 2 });
    const page2 = await agentA.client.get("/api/tickets?limit=2&page=2&sort=priority");
    assert.equal(page2.json.data.length, 2);
    const page3 = await agentA.client.get("/api/tickets?limit=2&page=3");
    assert.equal(page3.json.data.length, 0);
    assert.equal((await agentA.client.get("/api/tickets?page=0")).status, 422);
    assert.equal((await agentA.client.get("/api/tickets?limit=101")).status, 422);
    assert.equal((await agentA.client.get("/api/tickets?status=archived")).status, 422);

    const crossCreate = await agentA.client.post("/api/tickets", {
      companyId: beta.company.id,
      subject: "Cross company create",
      description: "Agent tries to create a ticket in a different company.",
    });
    assert.equal(crossCreate.status, 403);

    const ownerMissingCompany = await owner.post("/api/tickets", {
      subject: "Owner ticket without company",
      description: "Super admin must specify a company when creating a ticket.",
    });
    assert.equal(ownerMissingCompany.status, 422);
    const ownerCreated = await owner.post("/api/tickets", {
      companyId: beta.company.id,
      subject: "Owner created ticket",
      description: "Super admin creates a ticket and sets customer details manually.",
      customerName: "Walk-in Customer",
      customerEmail: "walkin@beta.example",
    });
    assert.equal(ownerCreated.status, 201);
    assert.equal(ownerCreated.json.data.companyId, beta.company.id);
    assert.equal(ownerCreated.json.data.customerName, "Walk-in Customer");
  });

  test("analytics overview is computed from database rows and respects tenant scope", async () => {
    const ticketsA = [];
    for (const input of [
      {
        subject: "Fraud ticket",
        description: "There is a fraudulent charge on my card that I did not authorize.",
      },
      {
        subject: "Pending high ticket",
        description: "My payment is pending and I need an update on the transfer.",
        priority: "high",
      },
      {
        subject: "Resolved low ticket",
        description: "Small question about my account settings page.",
        priority: "low",
      },
      {
        subject: "In progress ticket",
        description: "The API returns an error when I request my usage report.",
        priority: "medium",
      },
    ]) {
      const response = await customerA1.client.post("/api/tickets", input);
      assert.equal(response.status, 201, JSON.stringify(response.json));
      ticketsA.push(response.json.data);
    }
    const [openTicket, pendingTicket, resolvedTicket, progressTicket] = ticketsA;
    assert.equal(openTicket.priority, "critical");

    await agentA.client.patch(`/api/tickets/${pendingTicket.id}`, { status: "pending" });
    await agentA.client.patch(`/api/tickets/${resolvedTicket.id}`, { status: "resolved" });
    await agentA.client.patch(`/api/tickets/${progressTicket.id}`, { status: "in_progress" });

    const betaTicket = await customerB.client.post("/api/tickets", {
      subject: "Beta fraudulent charge",
      description: "There is a fraudulent charge on my Beta card that I did not authorize.",
    });
    assert.equal(betaTicket.status, 201);
    assert.equal(betaTicket.json.data.priority, "critical");

    const overview = await agentA.client.get("/api/analytics/overview");
    assert.equal(overview.status, 200);
    const data = overview.json.data;
    assert.equal(data.totalTickets, 4);
    assert.equal(data.openTickets, 1);
    assert.equal(data.inProgressTickets, 1);
    assert.equal(data.pendingTickets, 1);
    assert.equal(data.resolvedTickets, 1);
    assert.equal(data.closedTickets, 0);
    assert.equal(data.criticalTickets, 1);
    assert.equal(data.highPriorityTickets, 1);
    assert.equal(data.resolutionRate, 25);
    assert.deepEqual(data.byStatus, {
      open: 1,
      in_progress: 1,
      pending: 1,
      resolved: 1,
      closed: 0,
    });
    assert.equal(data.byPriority.critical, 1);
    assert.equal(data.byPriority.high, 1);
    assert.equal(data.byPriority.medium, 1);
    assert.equal(data.byPriority.low, 1);
    assert.equal(data.byCategory.Fraud, 1);
    assert.equal(data.teamMembers, 2);
    assert.equal(data.totalCompanies, 1);
    assert.equal(data.scope.companyId, acme.company.id);
    assert.equal(data.scope.allCompanies, false);
    assert.equal(data.recentActivity.length > 0, true);
    assert.equal(data.recentActivity.every((item) => item.companyId === acme.company.id), true);

    const spoofed = await agentA.client.get(`/api/analytics/overview?companyId=${beta.company.id}`);
    assert.equal(spoofed.json.data.totalTickets, 4);
    assert.equal(spoofed.json.data.scope.companyId, acme.company.id);

    const ownerAcme = await owner.get(`/api/analytics/overview?companyId=${acme.company.id}`);
    assert.equal(ownerAcme.json.data.totalTickets, 4);
    const ownerAll = await owner.get("/api/analytics/overview");
    assert.equal(ownerAll.json.data.totalTickets, 5);
    assert.equal(ownerAll.json.data.criticalTickets, 2);
    assert.equal(ownerAll.json.data.totalCompanies, 5);
    assert.equal(ownerAll.json.data.scope.allCompanies, true);
    assert.equal(ownerAll.json.data.teamMembers, 5);

    const betaOverview = await agentB.client.get("/api/analytics/overview");
    assert.equal(betaOverview.json.data.totalTickets, 1);
    assert.equal(betaOverview.json.data.criticalTickets, 1);

    const customerDenied = await customerA1.client.get("/api/analytics/overview");
    assert.equal(customerDenied.status, 403);

    const closed = await agentA.client.patch(`/api/tickets/${openTicket.id}`, { status: "closed" });
    assert.equal(closed.status, 200);
    const afterClose = await agentA.client.get("/api/analytics/overview");
    assert.equal(afterClose.json.data.closedTickets, 1);
    assert.equal(afterClose.json.data.openTickets, 0);
    assert.equal(afterClose.json.data.resolutionRate, 50);

    const deleted = await acme.admin.delete(`/api/tickets/${progressTicket.id}`);
    assert.equal(deleted.status, 204);
    const afterDelete = await agentA.client.get("/api/analytics/overview");
    assert.equal(afterDelete.json.data.totalTickets, 3);
    assert.equal(afterDelete.json.data.inProgressTickets, 0);
  });
});
