import { randomUUID } from "node:crypto";
import { nowIso } from "../client.js";
import { parseJson } from "../sql.js";

export function mapCompany(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    domain: row.domain ?? "",
    logoUrl: row.logo_url ?? "",
    supportEmail: row.support_email ?? "",
    settings: parseJson(row.settings, {}),
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function slugify(value) {
  return String(value ?? "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function listCompanies(db, { includeInactive = false, q = "" } = {}) {
  const params = [];
  let sql = "SELECT * FROM companies";
  const where = [];
  if (!includeInactive) where.push("is_active = 1");
  if (q) {
    where.push("(name LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\')");
    const term = `%${String(q).replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    params.push(term, term);
  }
  if (where.length) sql += ` WHERE ${where.join(" AND ")}`;
  sql += " ORDER BY name COLLATE NOCASE ASC";
  return db.prepare(sql).all(...params).map(mapCompany);
}

export function findCompanyById(db, id) {
  return mapCompany(db.prepare("SELECT * FROM companies WHERE id = ?").get(id));
}

export function findCompanyBySlug(db, slug) {
  return mapCompany(
    db.prepare("SELECT * FROM companies WHERE slug = ? COLLATE NOCASE").get(slug),
  );
}

export function createCompanyRecord(
  db,
  { name, slug, domain = "", logoUrl = "", supportEmail = "", settings = {}, isActive = true, id = randomUUID() },
  now = new Date(),
) {
  const timestamp = nowIso(now);
  db.prepare(
    `INSERT INTO companies
      (id, name, slug, domain, logo_url, support_email, settings, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    name,
    slug,
    domain || null,
    logoUrl || null,
    supportEmail || null,
    JSON.stringify(settings ?? {}),
    isActive ? 1 : 0,
    timestamp,
    timestamp,
  );
  return findCompanyById(db, id);
}

const COMPANY_COLUMNS = {
  name: "name",
  slug: "slug",
  domain: "domain",
  logoUrl: "logo_url",
  supportEmail: "support_email",
  settings: "settings",
  isActive: "is_active",
};

export function updateCompanyRecord(db, id, fields, now = new Date()) {
  const sets = [];
  const params = [];
  for (const [key, column] of Object.entries(COMPANY_COLUMNS)) {
    if (!(key in fields) || fields[key] === undefined) continue;
    let value = fields[key];
    if (key === "settings") value = JSON.stringify(value ?? {});
    else if (key === "isActive") value = value ? 1 : 0;
    else if (value === "") value = null;
    sets.push(`${column} = ?`);
    params.push(value);
  }
  if (sets.length === 0) return findCompanyById(db, id);
  sets.push("updated_at = ?");
  params.push(nowIso(now), id);
  db.prepare(`UPDATE companies SET ${sets.join(", ")} WHERE id = ?`).run(...params);
  return findCompanyById(db, id);
}
