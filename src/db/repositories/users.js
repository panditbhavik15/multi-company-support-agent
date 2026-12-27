import { randomUUID } from "node:crypto";
import { ROLE_IDS, ROLE_NAMES } from "../../domain/constants.js";
import { nowIso } from "../client.js";
import { escapeLike } from "../sql.js";

const USER_SELECT = `
  SELECT u.id, u.company_id, u.name, u.email, u.is_active, u.last_login_at,
         u.created_at, u.updated_at, r.name AS role,
         c.name AS company_name, c.slug AS company_slug
  FROM users u
  JOIN roles r ON r.id = u.role_id
  LEFT JOIN companies c ON c.id = u.company_id
`;

export function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    companyId: row.company_id ?? null,
    role: row.role,
    name: row.name,
    email: row.email,
    isActive: Boolean(row.is_active),
    lastLoginAt: row.last_login_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    company: row.company_id
      ? { id: row.company_id, name: row.company_name, slug: row.company_slug }
      : null,
  };
}

export function countAllUsers(db) {
  return Number(db.prepare("SELECT COUNT(*) AS count FROM users").get().count);
}

export function findUserById(db, id) {
  return mapUser(db.prepare(`${USER_SELECT} WHERE u.id = ?`).get(id));
}

export function findUserCredentialsByEmail(db, email) {
  const row = db
    .prepare(
      `SELECT u.id, u.company_id, u.name, u.email, u.password_hash, u.is_active,
              u.last_login_at, u.created_at, u.updated_at, r.name AS role,
              c.name AS company_name, c.slug AS company_slug
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN companies c ON c.id = u.company_id
       WHERE u.email = ? COLLATE NOCASE`,
    )
    .get(email);
  if (!row) return null;
  return { ...mapUser(row), passwordHash: row.password_hash };
}

export function findUserByEmail(db, email) {
  return mapUser(db.prepare(`${USER_SELECT} WHERE u.email = ? COLLATE NOCASE`).get(email));
}

export function createUserRecord(
  db,
  { name, email, passwordHash, role, companyId = null, isActive = true, id = randomUUID() },
  now = new Date(),
) {
  if (!ROLE_NAMES.includes(role)) throw new Error(`Unknown role: ${role}`);
  const timestamp = nowIso(now);
  db.prepare(
    `INSERT INTO users
      (id, company_id, role_id, name, email, password_hash, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    companyId || null,
    ROLE_IDS[role],
    name,
    email.toLowerCase(),
    passwordHash,
    isActive ? 1 : 0,
    timestamp,
    timestamp,
  );
  return findUserById(db, id);
}

export function updateUserRecord(db, id, fields, now = new Date()) {
  const sets = [];
  const params = [];
  const setValue = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };
  if ("name" in fields && fields.name !== undefined) setValue("name", fields.name);
  if ("email" in fields && fields.email !== undefined) {
    setValue("email", fields.email.toLowerCase());
  }
  if ("role" in fields && fields.role !== undefined) {
    if (!ROLE_NAMES.includes(fields.role)) throw new Error(`Unknown role: ${fields.role}`);
    setValue("role_id", ROLE_IDS[fields.role]);
  }
  if ("companyId" in fields && fields.companyId !== undefined) {
    setValue("company_id", fields.companyId || null);
  }
  if ("isActive" in fields && fields.isActive !== undefined) {
    setValue("is_active", fields.isActive ? 1 : 0);
  }
  if ("passwordHash" in fields && fields.passwordHash !== undefined) {
    setValue("password_hash", fields.passwordHash);
  }
  if ("lastLoginAt" in fields && fields.lastLoginAt !== undefined) {
    setValue("last_login_at", fields.lastLoginAt);
  }
  if (sets.length === 0) return findUserById(db, id);
  sets.push("updated_at = ?");
  params.push(nowIso(now), id);
  db.prepare(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  return findUserById(db, id);
}

export function listUsers(
  db,
  { companyId = null, role = null, q = "", assignableOnly = false, limit = 50, offset = 0 } = {},
) {
  const where = [];
  const params = [];
  if (companyId) {
    where.push("u.company_id = ?");
    params.push(companyId);
  }
  if (role) {
    if (!ROLE_NAMES.includes(role)) return { users: [], total: 0 };
    where.push("r.name = ?");
    params.push(role);
  }
  if (assignableOnly) {
    where.push("r.name IN ('company_admin', 'support_agent')");
  }
  if (q) {
    where.push("(u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')");
    const term = `%${escapeLike(q)}%`;
    params.push(term, term);
  }
  const whereSql = where.length ? ` WHERE ${where.join(" AND ")}` : "";
  const total = Number(
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM users u JOIN roles r ON r.id = u.role_id${whereSql}`,
      )
      .get(...params).count,
  );
  const rows = db
    .prepare(
      `${USER_SELECT}${whereSql} ORDER BY u.name COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset);
  return { users: rows.map(mapUser), total };
}

export function countActiveTeamMembers(db, companyId = null) {
  const staffFilter = "u.is_active = 1 AND r.name IN ('super_admin', 'company_admin', 'support_agent')";
  if (companyId) {
    return Number(
      db
        .prepare(
          `SELECT COUNT(*) AS count FROM users u JOIN roles r ON r.id = u.role_id
           WHERE ${staffFilter} AND u.company_id = ?`,
        )
        .get(companyId).count,
    );
  }
  return Number(
    db
      .prepare(`SELECT COUNT(*) AS count FROM users u JOIN roles r ON r.id = u.role_id WHERE ${staffFilter}`)
      .get().count,
  );
}
