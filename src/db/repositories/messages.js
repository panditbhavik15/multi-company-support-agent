import { nowIso } from "../client.js";

const MESSAGE_SELECT = `
  SELECT m.*, u.name AS sender_name, u.email AS sender_email
  FROM ticket_messages m
  LEFT JOIN users u ON u.id = m.sender_id
`;

export function mapMessage(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    ticketId: Number(row.ticket_id),
    companyId: row.company_id,
    senderId: row.sender_id ?? null,
    senderType: row.sender_type,
    senderName: row.sender_name ?? null,
    senderEmail: row.sender_email ?? null,
    body: row.body,
    isInternal: Boolean(row.is_internal),
    createdAt: row.created_at,
  };
}

export function listMessages(db, ticketId, companyId, { includeInternal = true } = {}) {
  const params = [ticketId, companyId];
  let sql = `${MESSAGE_SELECT} WHERE m.ticket_id = ? AND m.company_id = ?`;
  if (!includeInternal) sql += " AND m.is_internal = 0";
  sql += " ORDER BY m.created_at ASC, m.id ASC";
  return db.prepare(sql).all(...params).map(mapMessage);
}

export function findMessageById(db, id, companyId) {
  return mapMessage(
    db.prepare(`${MESSAGE_SELECT} WHERE m.id = ? AND m.company_id = ?`).get(id, companyId),
  );
}

export function createMessageRecord(
  db,
  { ticketId, companyId, senderId = null, senderType, body, isInternal = false },
  now = new Date(),
) {
  const result = db
    .prepare(
      `INSERT INTO ticket_messages
        (ticket_id, company_id, sender_id, sender_type, body, is_internal, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ticketId,
      companyId,
      senderId || null,
      senderType,
      body,
      isInternal ? 1 : 0,
      nowIso(now),
    );
  return findMessageById(db, Number(result.lastInsertRowid), companyId);
}
