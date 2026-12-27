import { nowIso } from "../client.js";
import { redactValue } from "../../observability/logger.js";
import { tenantClause } from "../sql.js";
import { parseJson } from "../sql.js";

export function writeAuditLog(
  db,
  {
    companyId = null,
    actorId = null,
    actorRole = null,
    action,
    resourceType,
    resourceId = null,
    metadata = {},
    ipHash = null,
  },
  now = new Date(),
) {
  db.prepare(
    `INSERT INTO audit_logs
      (company_id, actor_id, actor_role, action, resource_type, resource_id, metadata, ip_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    companyId || null,
    actorId || null,
    actorRole || null,
    action,
    resourceType,
    resourceId === null || resourceId === undefined ? null : String(resourceId),
    JSON.stringify(redactValue(metadata ?? {})),
    ipHash || null,
    nowIso(now),
  );
}

export function listAuditLogs(db, scope, { limit = 50 } = {}) {
  const tenant = tenantClause(scope, "company_id");
  return db
    .prepare(
      `SELECT id, company_id, actor_id, actor_role, action, resource_type, resource_id,
              metadata, created_at
       FROM audit_logs
       WHERE ${tenant.sql}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
    )
    .all(...tenant.params, limit)
    .map((row) => ({
      id: Number(row.id),
      companyId: row.company_id ?? null,
      actorId: row.actor_id ?? null,
      actorRole: row.actor_role ?? null,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id ?? null,
      metadata: parseJson(row.metadata, {}),
      createdAt: row.created_at,
    }));
}
