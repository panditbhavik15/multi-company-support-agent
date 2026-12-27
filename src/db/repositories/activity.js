import { nowIso } from "../client.js";
import { parseJson, tenantClause } from "../sql.js";

export function addTicketActivity(
  db,
  { ticketId, companyId, actorId = null, actorName = null, action, metadata = {} },
  now = new Date(),
) {
  const result = db
    .prepare(
      `INSERT INTO ticket_activity
        (ticket_id, company_id, actor_id, actor_name, action, metadata, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ticketId,
      companyId,
      actorId || null,
      actorName || null,
      action,
      JSON.stringify(metadata ?? {}),
      nowIso(now),
    );
  return Number(result.lastInsertRowid);
}

export function listTicketActivity(db, ticketId, companyId, { limit = 100 } = {}) {
  return db
    .prepare(
      `SELECT a.id, a.ticket_id, a.actor_id, COALESCE(a.actor_name, u.name) AS actor_name,
              u.email AS actor_email, a.action, a.metadata, a.created_at
       FROM ticket_activity a
       LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.ticket_id = ? AND a.company_id = ?
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ?`,
    )
    .all(ticketId, companyId, limit)
    .map((row) => ({
      id: Number(row.id),
      ticketId: Number(row.ticket_id),
      actorId: row.actor_id ?? null,
      actorName: row.actor_name ?? "System",
      actorEmail: row.actor_email ?? null,
      action: row.action,
      metadata: parseJson(row.metadata, {}),
      createdAt: row.created_at,
    }));
}

export function listRecentActivity(db, scope, { limit = 20 } = {}) {
  const tenant = tenantClause(scope, "a.company_id");
  const rows = db
    .prepare(
      `SELECT a.id, a.ticket_id, a.company_id, COALESCE(a.actor_name, u.name) AS actor_name,
              a.actor_id, a.action, a.metadata, a.created_at,
              t.ticket_number, t.subject AS ticket_subject, t.company_id AS ticket_company_id,
              c.name AS company_name
       FROM ticket_activity a
       JOIN support_tickets t ON t.id = a.ticket_id AND t.company_id = a.company_id
       JOIN companies c ON c.id = a.company_id
       LEFT JOIN users u ON u.id = a.actor_id
       WHERE ${tenant.sql}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT ?`,
    )
    .all(...tenant.params, limit);
  return rows.map((row) => ({
    id: Number(row.id),
    ticketId: Number(row.ticket_id),
    ticketNumber: row.ticket_number,
    ticketSubject: row.ticket_subject,
    companyId: row.company_id,
    companyName: row.company_name,
    actorId: row.actor_id ?? null,
    actorName: row.actor_name ?? "System",
    action: row.action,
    metadata: parseJson(row.metadata, {}),
    createdAt: row.created_at,
  }));
}
