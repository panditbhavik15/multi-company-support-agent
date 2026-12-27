import {
  RISK_LEVELS,
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_SORT_OPTIONS,
  TICKET_STATUSES,
} from "../../domain/constants.js";
import { classifyTicket } from "../../ai/triage-classifier.js";
import { findCompanyById } from "../../db/repositories/companies.js";
import { findUserById, listUsers } from "../../db/repositories/users.js";
import {
  createTicketRecord,
  deleteTicketRecord,
  findTicketById,
  listTickets,
  updateTicketRecord,
} from "../../db/repositories/tickets.js";
import {
  addTicketActivity,
  listTicketActivity,
} from "../../db/repositories/activity.js";
import {
  createMessageRecord,
  listMessages,
} from "../../db/repositories/messages.js";
import { writeAuditLog } from "../../db/repositories/audit.js";
import { withTransaction } from "../../db/client.js";
import { can } from "../../security/rbac.js";
import { HttpError, readJsonBody } from "../http.js";
import {
  Validator,
  assertKnownFields,
  queryEnum,
  queryInteger,
} from "../validation.js";
import {
  authScope,
  clientIpHash,
  isStaffUser,
  requirePermission,
} from "../auth.js";

function parseTicketId(raw) {
  if (!/^\d+$/.test(String(raw ?? ""))) {
    throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");
  }
  return id;
}

function presentTicket(ticket, user, { includeInternal = false } = {}) {
  if (!ticket) return null;
  if (isStaffUser(user) || includeInternal) return ticket;
  return { ...ticket, triage: null };
}

function resolveSuperCompanyFilter(ctx, user, query) {
  if (user.role !== "super_admin") return null;
  const raw = query.get("companyId");
  if (!raw) return null;
  const company = findCompanyById(ctx.db, raw);
  if (!company) {
    throw new HttpError(422, "VALIDATION_ERROR", "Company not found.", {
      details: { companyId: "Company not found." },
    });
  }
  return company.id;
}

function validateAssignee(ctx, { agentId, companyId }) {
  if (agentId === null) return null;
  const target = findUserById(ctx.db, agentId);
  if (
    !target ||
    !target.isActive ||
    target.companyId !== companyId ||
    !["support_agent", "company_admin"].includes(target.role)
  ) {
    throw new HttpError(422, "VALIDATION_ERROR", "Select a valid support agent in this company.", {
      details: { assignedAgentId: "Select an active support agent or company admin in this company." },
    });
  }
  return target;
}

function autoAssignAgent(ctx, company) {
  if (!company?.settings?.autoAssign) return null;
  const candidates = listUsers(ctx.db, {
    companyId: company.id,
    assignableOnly: true,
    limit: 25,
  }).users.filter((user) => user.isActive);
  return candidates[0] ?? null;
}

export function list(ctx, { req, query }) {
  const { user } = requirePermission(ctx, req, "tickets:read");
  const page = queryInteger(query.get("page"), 1, { min: 1, max: 100000, field: "page" });
  const limit = queryInteger(query.get("limit"), 20, { min: 1, max: 100, field: "limit" });
  const status = queryEnum(query.get("status"), TICKET_STATUSES, "status");
  const priority = queryEnum(query.get("priority"), TICKET_PRIORITIES, "priority");
  const category = queryEnum(query.get("category"), TICKET_CATEGORIES, "category");
  const riskLevel = queryEnum(query.get("riskLevel"), RISK_LEVELS, "riskLevel");
  const sort = queryEnum(query.get("sort"), TICKET_SORT_OPTIONS, "sort");
  const q = (query.get("q") || "").trim().slice(0, 120) || undefined;
  const assignedAgentId = (query.get("assignedAgentId") || "").trim().slice(0, 100) || undefined;
  const companyId = resolveSuperCompanyFilter(ctx, user, query);

  const scope = authScope(user, { companyId });
  const result = listTickets(ctx.db, scope, {
    page,
    limit,
    status,
    priority,
    category,
    riskLevel,
    assignedAgentId,
    sort,
    q,
  });
  return {
    status: 200,
    body: {
      data: result.items.map((ticket) => presentTicket(ticket, user)),
      pagination: result.pagination,
    },
  };
}

export async function create(ctx, { req }) {
  const { user } = requirePermission(ctx, req, "tickets:create");
  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  assertKnownFields(body, [
    "companyId",
    "subject",
    "description",
    "category",
    "priority",
    "customerName",
    "customerEmail",
    "assignedAgentId",
  ]);
  const v = new Validator(body);
  const subject = v.string("subject", { required: true, min: 3, max: 200, label: "Subject" });
  const description = v.string("description", {
    required: true,
    min: 10,
    max: 10000,
    label: "Description",
  });
  const companyIdInput = v.string("companyId", { max: 100, label: "Company" });
  const categoryInput = v.enum("category", TICKET_CATEGORIES, { label: "Category" });
  const priorityInput = v.enum("priority", TICKET_PRIORITIES, { label: "Priority" });
  const customerNameInput = v.string("customerName", { max: 120, label: "Customer name" });
  const customerEmailInput = v.email("customerEmail", { label: "Customer email" });
  let assignedAgentIdInput;
  let assignmentProvided = false;
  if (Object.prototype.hasOwnProperty.call(body, "assignedAgentId")) {
    assignmentProvided = true;
    if (body.assignedAgentId === null || body.assignedAgentId === "") {
      assignedAgentIdInput = null;
    } else if (typeof body.assignedAgentId !== "string") {
      v.fail("assignedAgentId", "Assigned agent must be an ID.");
    } else {
      assignedAgentIdInput = body.assignedAgentId.trim();
    }
  }
  v.assert();

  let company;
  if (user.role === "super_admin") {
    if (!companyIdInput) {
      throw new HttpError(422, "VALIDATION_ERROR", "Select a valid company.", {
        details: { companyId: "Company is required." },
      });
    }
    company = findCompanyById(ctx.db, companyIdInput);
    if (!company || !company.isActive) {
      throw new HttpError(422, "VALIDATION_ERROR", "Select a valid company.", {
        details: { companyId: "Select a valid active company." },
      });
    }
  } else {
    if (companyIdInput && companyIdInput !== user.companyId) {
      throw new HttpError(403, "FORBIDDEN", "You can only create tickets for your own company.");
    }
    company = user.companyId ? findCompanyById(ctx.db, user.companyId) : null;
    if (!company || !company.isActive) {
      throw new HttpError(403, "FORBIDDEN", "Your company workspace is not active.");
    }
  }

  if (assignmentProvided && assignedAgentIdInput !== null) {
    if (!can(user, "tickets:assign")) {
      throw new HttpError(403, "FORBIDDEN", "You do not have permission to assign tickets.");
    }
  }

  let assignedAgent = null;
  if (assignmentProvided && assignedAgentIdInput) {
    assignedAgent = validateAssignee(ctx, {
      agentId: assignedAgentIdInput,
      companyId: company.id,
    });
  } else if (!assignmentProvided) {
    assignedAgent = autoAssignAgent(ctx, company);
  }

  const classification = classifyTicket({ subject, description });
  const category = categoryInput || classification.category;
  const priority = priorityInput || classification.prioritySuggestion;
  const isCustomer = user.role === "customer";
  const customerName = isCustomer ? user.name : customerNameInput || null;
  const customerEmail = isCustomer ? user.email : customerEmailInput || null;
  const triage = {
    schemaVersion: "2.0",
    productArea: classification.productArea,
    requestType: classification.requestType,
    riskLevel: classification.riskLevel,
    riskScore: classification.riskScore,
    riskRules: classification.riskRules,
    companySuggestion: classification.companySuggestion,
    invalid: classification.invalid,
    justification: classification.justification,
  };
  const now = ctx.now();

  const result = withTransaction(ctx.db, () => {
    const ticket = createTicketRecord(
      ctx.db,
      {
        companyId: company.id,
        subject,
        description,
        category,
        priority,
        status: "open",
        customerId: isCustomer ? user.id : null,
        customerName,
        customerEmail,
        assignedAgentId: assignedAgent?.id ?? null,
        riskLevel: classification.riskLevel,
        riskScore: classification.riskScore,
        requestType: classification.requestType,
        triageJson: triage,
        createdBy: user.id,
      },
      now,
    );
    createMessageRecord(
      ctx.db,
      {
        ticketId: ticket.id,
        companyId: company.id,
        senderId: user.id,
        senderType: isCustomer ? "customer" : "agent",
        body: description,
        isInternal: false,
      },
      now,
    );
    addTicketActivity(
      ctx.db,
      {
        ticketId: ticket.id,
        companyId: company.id,
        actorId: user.id,
        actorName: user.name,
        action: "ticket_created",
        metadata: { status: "open", priority, category },
      },
      now,
    );
    if (assignedAgent) {
      addTicketActivity(
        ctx.db,
        {
          ticketId: ticket.id,
          companyId: company.id,
          actorId: user.id,
          actorName: user.name,
          action: "assigned",
          metadata: { to: assignedAgent.id, toName: assignedAgent.name, automatic: !assignmentProvided },
        },
        now,
      );
    }
    writeAuditLog(
      ctx.db,
      {
        companyId: company.id,
        actorId: user.id,
        actorRole: user.role,
        action: "ticket.create",
        resourceType: "ticket",
        resourceId: ticket.id,
        metadata: { ticketNumber: ticket.ticketNumber, priority, category },
        ipHash: clientIpHash(ctx, req),
      },
      now,
    );
    return ticket;
  });

  return {
    status: 201,
    data: presentTicket(result, user),
  };
}

export function get(ctx, { req, params }) {
  const { user } = requirePermission(ctx, req, "tickets:read");
  const id = parseTicketId(params.id);
  const scope = authScope(user);
  const ticket = findTicketById(ctx.db, id, scope);
  if (!ticket) throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");
  const staff = isStaffUser(user);
  const messages = listMessages(ctx.db, ticket.id, ticket.companyId, {
    includeInternal: staff,
  });
  const activity = staff
    ? listTicketActivity(ctx.db, ticket.id, ticket.companyId)
    : undefined;
  return {
    status: 200,
    data: {
      ...presentTicket(ticket, user),
      messages,
      ...(activity ? { activity } : {}),
    },
  };
}

export async function update(ctx, { req, params }) {
  const { user } = requirePermission(ctx, req, "tickets:update");
  const id = parseTicketId(params.id);
  const scope = authScope(user);
  const existing = findTicketById(ctx.db, id, scope);
  if (!existing) throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");

  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  assertKnownFields(body, [
    "subject",
    "description",
    "category",
    "priority",
    "status",
    "assignedAgentId",
    "customerName",
    "customerEmail",
  ]);
  if (Object.keys(body).length === 0) {
    throw new HttpError(422, "VALIDATION_ERROR", "Provide at least one field to update.");
  }

  const v = new Validator(body);
  const subject = v.has("subject")
    ? v.string("subject", { required: true, min: 3, max: 200, label: "Subject" })
    : undefined;
  const description = v.has("description")
    ? v.string("description", { required: true, min: 10, max: 10000, label: "Description" })
    : undefined;
  const category = v.has("category")
    ? v.enum("category", TICKET_CATEGORIES, { required: true, label: "Category" })
    : undefined;
  const priority = v.has("priority")
    ? v.enum("priority", TICKET_PRIORITIES, { required: true, label: "Priority" })
    : undefined;
  const status = v.has("status")
    ? v.enum("status", TICKET_STATUSES, { required: true, label: "Status" })
    : undefined;
  const customerName = v.has("customerName")
    ? v.string("customerName", { max: 120, label: "Customer name" })
    : undefined;
  const customerEmail = v.has("customerEmail")
    ? v.email("customerEmail", { label: "Customer email" })
    : undefined;

  let assignmentProvided = Object.prototype.hasOwnProperty.call(body, "assignedAgentId");
  let assignedAgentId;
  if (assignmentProvided) {
    if (body.assignedAgentId === null || body.assignedAgentId === "") {
      assignedAgentId = null;
    } else if (typeof body.assignedAgentId !== "string") {
      v.fail("assignedAgentId", "Assigned agent must be an ID.");
    } else {
      assignedAgentId = body.assignedAgentId.trim();
    }
  }
  v.assert();

  if (assignmentProvided) {
    if (!can(user, "tickets:assign")) {
      throw new HttpError(403, "FORBIDDEN", "You do not have permission to assign tickets.");
    }
  }

  const fields = {};
  const changedFields = [];
  const changes = {};

  if (subject !== undefined && subject !== existing.subject) {
    fields.subject = subject;
    changedFields.push("subject");
  }
  if (description !== undefined && description !== existing.description) {
    fields.description = description;
    changedFields.push("description");
  }
  if (customerName !== undefined && customerName !== (existing.customerName ?? "")) {
    fields.customerName = customerName || null;
    changedFields.push("customerName");
  }
  if (customerEmail !== undefined && customerEmail !== (existing.customerEmail ?? "")) {
    fields.customerEmail = customerEmail || null;
    changedFields.push("customerEmail");
  }

  let activityEvents = [];
  if (category !== undefined && category !== existing.category) {
    fields.category = category;
    changes.category = { from: existing.category, to: category };
    activityEvents.push({
      action: "category_changed",
      metadata: { from: existing.category, to: category },
    });
  }
  if (priority !== undefined && priority !== existing.priority) {
    fields.priority = priority;
    changes.priority = { from: existing.priority, to: priority };
    activityEvents.push({
      action: "priority_changed",
      metadata: { from: existing.priority, to: priority },
    });
  }

  const now = ctx.now();
  const timestamp = now.toISOString();
  if (status !== undefined && status !== existing.status) {
    fields.status = status;
    changes.status = { from: existing.status, to: status };
    if (status === "resolved") {
      fields.resolvedAt = existing.resolvedAt ?? timestamp;
      fields.closedAt = null;
    } else if (status === "closed") {
      fields.resolvedAt = existing.resolvedAt ?? timestamp;
      fields.closedAt = existing.closedAt ?? timestamp;
    } else {
      fields.resolvedAt = null;
      fields.closedAt = null;
    }
    activityEvents.push({
      action: "status_changed",
      metadata: { from: existing.status, to: status },
    });
  }

  let newAssignee = null;
  if (assignmentProvided) {
    if (assignedAgentId) {
      newAssignee = validateAssignee(ctx, {
        agentId: assignedAgentId,
        companyId: existing.companyId,
      });
    }
    if (assignedAgentId !== (existing.assignedAgentId ?? null)) {
      fields.assignedAgentId = assignedAgentId;
      changes.assignedAgentId = {
        from: existing.assignedAgentId ?? null,
        to: assignedAgentId,
      };
      activityEvents.push(
        assignedAgentId
          ? {
              action: "assigned",
              metadata: { from: existing.assignedAgentId ?? null, to: assignedAgentId, toName: newAssignee?.name ?? null },
            }
          : {
              action: "unassigned",
              metadata: { from: existing.assignedAgentId ?? null },
            },
      );
    }
  }

  if (changedFields.length > 0) {
    activityEvents.push({ action: "updated", metadata: { fields: changedFields } });
  }

  const result = withTransaction(ctx.db, () => {
    const updated = updateTicketRecord(ctx.db, existing.id, fields, scope, now);
    if (!updated) throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");
    for (const event of activityEvents) {
      addTicketActivity(
        ctx.db,
        {
          ticketId: existing.id,
          companyId: existing.companyId,
          actorId: user.id,
          actorName: user.name,
          action: event.action,
          metadata: event.metadata,
        },
        now,
      );
    }
    writeAuditLog(
      ctx.db,
      {
        companyId: existing.companyId,
        actorId: user.id,
        actorRole: user.role,
        action: "ticket.update",
        resourceType: "ticket",
        resourceId: existing.id,
        metadata: {
          ticketNumber: existing.ticketNumber,
          changed: Object.keys(changes).concat(changedFields),
        },
        ipHash: clientIpHash(ctx, req),
      },
      now,
    );
    return updated;
  });

  return {
    status: 200,
    data: presentTicket(result, user),
  };
}

export function remove(ctx, { req, params }) {
  const { user } = requirePermission(ctx, req, "tickets:delete");
  const id = parseTicketId(params.id);
  const scope = authScope(user);
  const existing = findTicketById(ctx.db, id, scope);
  if (!existing) throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");

  withTransaction(ctx.db, () => {
    const deleted = deleteTicketRecord(ctx.db, id, scope);
    if (!deleted) throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");
    writeAuditLog(
      ctx.db,
      {
        companyId: existing.companyId,
        actorId: user.id,
        actorRole: user.role,
        action: "ticket.delete",
        resourceType: "ticket",
        resourceId: id,
        metadata: { ticketNumber: existing.ticketNumber, subject: existing.subject },
        ipHash: clientIpHash(ctx, req),
      },
      ctx.now(),
    );
  });

  return { status: 204 };
}

export function listTicketMessages(ctx, { req, params }) {
  const { user } = requirePermission(ctx, req, "messages:read");
  const id = parseTicketId(params.id);
  const scope = authScope(user);
  const ticket = findTicketById(ctx.db, id, scope);
  if (!ticket) throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");
  const messages = listMessages(ctx.db, ticket.id, ticket.companyId, {
    includeInternal: isStaffUser(user),
  });
  return { status: 200, body: { data: messages, meta: { ticketId: ticket.id } } };
}

export async function addTicketMessage(ctx, { req, params }) {
  const { user } = requirePermission(ctx, req, "messages:create");
  const id = parseTicketId(params.id);
  const scope = authScope(user);
  const ticket = findTicketById(ctx.db, id, scope);
  if (!ticket) throw new HttpError(404, "TICKET_NOT_FOUND", "Ticket not found.");

  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  assertKnownFields(body, ["body", "isInternal"]);
  const v = new Validator(body);
  const messageBody = v.string("body", { required: true, min: 1, max: 5000, label: "Message" });
  const isInternalInput = v.boolean("isInternal", { label: "Internal note" });
  v.assert();

  const isCustomer = user.role === "customer";
  if (isCustomer && isInternalInput === true) {
    throw new HttpError(403, "FORBIDDEN", "Customers cannot create internal notes.");
  }
  const isInternal = isCustomer ? false : Boolean(isInternalInput);
  const senderType = isCustomer ? "customer" : "agent";
  const now = ctx.now();

  const message = withTransaction(ctx.db, () => {
    const created = createMessageRecord(
      ctx.db,
      {
        ticketId: ticket.id,
        companyId: ticket.companyId,
        senderId: user.id,
        senderType,
        body: messageBody,
        isInternal,
      },
      now,
    );
    updateTicketRecord(ctx.db, ticket.id, {}, scope, now);
    addTicketActivity(
      ctx.db,
      {
        ticketId: ticket.id,
        companyId: ticket.companyId,
        actorId: user.id,
        actorName: user.name,
        action: isCustomer
          ? "customer_replied"
          : isInternal
            ? "internal_note_added"
            : "agent_replied",
        metadata: { messageId: created.id, isInternal },
      },
      now,
    );
    writeAuditLog(
      ctx.db,
      {
        companyId: ticket.companyId,
        actorId: user.id,
        actorRole: user.role,
        action: "message.create",
        resourceType: "message",
        resourceId: created.id,
        metadata: { ticketId: ticket.id, isInternal },
        ipHash: clientIpHash(ctx, req),
      },
      now,
    );
    return created;
  });

  return { status: 201, data: message };
}
