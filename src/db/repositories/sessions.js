import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mapUser } from "./users.js";

export function hashToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

export function createSessionRecord(db, userId, { ttlHours = 168, now = new Date() } = {}) {
  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(new Date(now).getTime() + ttlHours * 60 * 60 * 1000).toISOString();
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(id, userId, hashToken(token), expiresAt, createdAt);
  return { id, token, expiresAt };
}

export function findSessionUser(db, token, now = new Date()) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at AS session_expires_at,
              u.id, u.company_id, u.name, u.email, u.is_active, u.last_login_at,
              u.created_at, u.updated_at, r.name AS role,
              c.name AS company_name, c.slug AS company_slug
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN companies c ON c.id = u.company_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND u.is_active = 1`,
    )
    .get(hashToken(token), new Date(now).toISOString());
  if (!row) return null;
  return {
    session: { id: row.session_id, expiresAt: row.session_expires_at },
    user: mapUser(row),
  };
}

export function revokeSessionByToken(db, token, now = new Date()) {
  if (!token) return false;
  const result = db
    .prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL")
    .run(new Date(now).toISOString(), hashToken(token));
  return Number(result.changes) > 0;
}

export function revokeUserSessions(db, userId, { exceptSessionId = null, now = new Date() } = {}) {
  if (exceptSessionId) {
    db.prepare(
      "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL",
    ).run(new Date(now).toISOString(), userId, exceptSessionId);
  } else {
    db.prepare(
      "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
    ).run(new Date(now).toISOString(), userId);
  }
}
