import { nowIso } from "../client.js";
import { escapeLike, paginationMeta, paginationParams, parseJson, tenantClause } from "../sql.js";

const TICKET_SELECT = `
  SELECT t.*, c.name AS company_name, c.slug AS company_slug,
         cu.name AS customer_user_name, cu.email AS customer_user_email,
         aa.name AS assigned_agent_name, aa.email AS assigned_agent_email
  FROM support_tickets t
  JOIN companies c ON c.id = t.company_id
  LEFT JOIN users cu ON cu.id = t.customer_id
  LEFT JOIN users aa ON aa.id = t.assigned_agent_id
`;

export function mapTicket(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    ticketNumber: row.ticket_number,
    companyId: row.company_id,
    companyName: row.company_name ?? null,
    subject: row.subject,
    description: row.description,
    category: row.category,
    priority: row.priority,
    status: row.status,
    customerId: row.customer_id ?? null,
    customerName: row.customer_name || row.customer_user_name || null,
    customerEmail: row.customer_email || row.customer_user_email || null,
    assignedAgentId: row.assigned_agent_id ?? null,
    assignedAgentName: row.assigned_agent_name || null,
    assignedAgentEmail: row.assigned_agent_email || null,
    riskLevel: row.risk_level,
    riskScore: Number(row.risk_score),
    requestType: row.request_type ?? null,
    triage: parseJson(row.triage_json, null),
    createdBy: row.created_by ?? null,
    resolvedAt: row.resolved_at ?? null,
    closedAt: row.closed_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function buildTicketScopeWhere(scope, filters, alias = "t") {
  const clauses = [];
  const params = [];
  const tenant = tenantClause(scope, `${alias}.company_id`);
  clauses.push(tenant.sql);
  params.push(...tenant.params);
  if (scope.customerId) {
    clauses.push(`${alias}.customer_id = ?`);
    params.push(scope.customerId);
  }
  if (filters.status) {
    clauses.push(`${alias}.status = ?`);
    params.push(filters.status);
  }
  if (filters.priority) {
    clauses.push(`${alias}.priority = ?`);
    params.push(filters.priority);
  }
  if (filters.category) {
    clauses.push(`${alias}.category = ?`);
    params.push(filters.category);
  }
  if (filters.riskLevel) {
    clauses.push(`${alias}.risk_level = ?`);
    params.push(filters.riskLevel);
  }
  if (filters.assignedAgentId) {
    if (filters.assignedAgentId === "unassigned") {
      clauses.push(`${alias}.assigned_agent_id IS NULL`);
    } else {
      clauses.push(`${alias}.assigned_agent_id = ?`);
      params.push(filters.assignedAgentId);
    }
  }
  if (filters.q) {
    const term = `%${escapeLike(filters.q)}%`;
    clauses.push(`(${alias}.subject LIKE ? ESCAPE '\\' OR ${alias}.description LIKE ? ESCAPE '\\'
      OR ${alias}.ticket_number LIKE ? ESCAPE '\\' OR COALESCE(${alias}.customer_name, '') LIKE ? ESCAPE '\\'
      OR COALESCE(cu.name, '') LIKE ? ESCAPE '\\' OR COALESCE(cu.email, '') LIKE ? ESCAPE '\\')`);
    params.push(term, term, term, term, term, term);
  }
  return { sql: clauses.join(" AND "), params };
}

export function listTickets(db, scope, filters = {}) {
  const { page, limit, offset } = paginationParams(filters.page, filters.limit, 100);
  const where = buildTicketScopeWhere(scope, filters, "t");
  const total = Number(
    db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM support_tickets t
         LEFT JOIN users cu ON cu.id = t.customer_id
         WHERE ${where.sql}`,
      )
      .get(...where.params).count,
  );
  let orderBy = "t.updated_at DESC, t.id DESC";
  if (filters.sort === "created_desc") orderBy = "t.created_at DESC, t.id DESC";
  if (filters.sort === "priority") {
    orderBy = `CASE t.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, t.updated_at DESC`;
  }
  const rows = db
    .prepare(`${TICKET_SELECT} WHERE ${where.sql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
    .all(...where.params, limit, offset);
  return {
    items: rows.map(mapTicket),
    pagination: paginationMeta(page, limit, total),
  };
}

export function findTicketById(db, id, scope) {
  const tenant = tenantClause(scope, "t.company_id");
  const clauses = ["t.id = ?", tenant.sql];
  const params = [id, ...tenant.params];
  if (scope.customerId) {
    clauses.push("t.customer_id = ?");
    params.push(scope.customerId);
  }
  const row = db
    .prepare(`${TICKET_SELECT} WHERE ${clauses.join(" AND ")}`)
    .get(...params);
  return mapTicket(row);
}

export function createTicketRecord(db, data, now = new Date()) {
  const timestamp = nowIso(now);
  const result = db
    .prepare(
      `INSERT INTO support_tickets
        (ticket_number, company_id, subject, description, category, priority, status,
         customer_id, customer_name, customer_email, assigned_agent_id,
         risk_level, risk_score, request_type, triage_json, created_by,
         resolved_at, closed_at, created_at, updated_at)
       VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    )
    .run(
      data.companyId,
      data.subject,
      data.description,
      data.category,
      data.priority,
      data.status ?? "open",
      data.customerId ?? null,
      data.customerName ?? null,
      data.customerEmail ?? null,
      data.assignedAgentId ?? null,
      data.riskLevel ?? "low",
      data.riskScore ?? 0,
      data.requestType ?? null,
      data.triageJson ? JSON.stringify(data.triageJson) : null,
      data.createdBy ?? null,
      timestamp,
      timestamp,
    );
  return findTicketById(db, Number(result.lastInsertRowid), {
    isSuperAdmin: true,
    companyId: data.companyId,
    customerId: null,
  });
}

const TICKET_COLUMNS = {
  subject: "subject",
  description: "description",
  category: "category",
  priority: "priority",
  status: "status",
  customerId: "customer_id",
  customerName: "customer_name",
  customerEmail: "customer_email",
  assignedAgentId: "assigned_agent_id",
  riskLevel: "risk_level",
  riskScore: "risk_score",
  requestType: "request_type",
  resolvedAt: "resolved_at",
  closedAt: "closed_at",
};

export function updateTicketRecord(db, id, fields, scope, now = new Date()) {
  const sets = [];
  const params = [];
  for (const [key, column] of Object.entries(TICKET_COLUMNS)) {
    if (!(key in fields) || fields[key] === undefined) continue;
    sets.push(`${column} = ?`);
    params.push(fields[key] === "" ? null : fields[key]);
  }
  sets.push("updated_at = ?");
  params.push(nowIso(now));
  const tenant = tenantClause(scope, "company_id");
  const where = ["id = ?", tenant.sql];
  const whereParams = [id, ...tenant.params];
  if (scope.customerId) {
    where.push("customer_id = ?");
    whereParams.push(scope.customerId);
  }
  const result = db
    .prepare(`UPDATE support_tickets SET ${sets.join(", ")} WHERE ${where.join(" AND ")}`)
    .run(...params, ...whereParams);
  if (Number(result.changes) === 0) return null;
  return findTicketById(db, id, scope);
}

export function deleteTicketRecord(db, id, scope) {
  const tenant = tenantClause(scope, "company_id");
  const result = db
    .prepare(`DELETE FROM support_tickets WHERE id = ? AND ${tenant.sql}`)
    .run(id, ...tenant.params);
  return Number(result.changes) > 0;
}

export function ticketExistsInCompany(db, ticketId, companyId) {
  const row = db
    .prepare("SELECT id FROM support_tickets WHERE id = ? AND company_id = ?")
    .get(ticketId, companyId);
  return Boolean(row);
}
