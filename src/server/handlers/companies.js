import { randomUUID } from "node:crypto";
import {
  DEFAULT_COMPANY_SETTINGS,
  ROLE_NAMES,
} from "../../domain/constants.js";
import {
  createCompanyRecord,
  findCompanyById,
  findCompanyBySlug,
  listCompanies,
  slugify,
  updateCompanyRecord,
} from "../../db/repositories/companies.js";
import { createUserRecord, findUserByEmail } from "../../db/repositories/users.js";
import { writeAuditLog } from "../../db/repositories/audit.js";
import { withTransaction } from "../../db/client.js";
import { hashPassword } from "../../security/passwords.js";
import { can } from "../../security/rbac.js";
import { HttpError, readJsonBody } from "../http.js";
import {
  Validator,
  assertKnownFields,
  assertNoErrors,
  queryBoolean,
  validateCompanySettings,
} from "../validation.js";
import {
  authScope,
  canAccessCompany,
  clientIpHash,
  requirePermission,
} from "../auth.js";

export function list(ctx, { req, query }) {
  const { user } = requirePermission(ctx, req, "companies:read");
  const q = (query.get("q") || "").trim().slice(0, 100);
  if (user.role === "super_admin") {
    const includeInactive = queryBoolean(query.get("includeInactive"));
    const companies = listCompanies(ctx.db, { includeInactive, q });
    return { status: 200, body: { data: companies, meta: { total: companies.length } } };
  }
  const own = user.companyId ? findCompanyById(ctx.db, user.companyId) : null;
  const companies = own && (!q || own.name.toLowerCase().includes(q.toLowerCase()) || own.slug.includes(q.toLowerCase()))
    ? [own]
    : [];
  return { status: 200, body: { data: companies, meta: { total: companies.length } } };
}

export async function create(ctx, { req, res }) {
  const { user } = requirePermission(ctx, req, "companies:create");
  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  assertKnownFields(body, [
    "name",
    "slug",
    "domain",
    "logoUrl",
    "supportEmail",
    "settings",
    "admin",
  ]);
  const v = new Validator(body);
  const name = v.string("name", { required: true, min: 2, max: 120, label: "Company name" });
  const providedSlug = v.slug("slug", { label: "Slug" });
  const domain = v.string("domain", { max: 120, label: "Domain" });
  const logoUrl = v.url("logoUrl", { max: 500, label: "Logo URL" });
  const supportEmail = v.email("supportEmail", { label: "Support email" });
  const rawSettings = v.object("settings", { label: "Settings" });
  const settingsResult = validateCompanySettings(rawSettings, DEFAULT_COMPANY_SETTINGS);
  if (rawSettings !== undefined) {
    for (const [field, message] of Object.entries(settingsResult.errors)) {
      v.fail(field, message);
    }
  }
  const rawAdmin = body.admin;
  let adminInput = null;
  if (rawAdmin !== undefined && rawAdmin !== null) {
    if (typeof rawAdmin !== "object" || Array.isArray(rawAdmin)) {
      v.fail("admin", "Admin details must be an object.");
    } else if (
      rawAdmin.name ||
      rawAdmin.email ||
      rawAdmin.password
    ) {
      const av = new Validator(rawAdmin);
      const adminName = av.string("name", { required: true, min: 2, max: 100, label: "Admin name" });
      const adminEmail = av.email("email", { required: true, label: "Admin email" });
      const adminPassword = av.password("password", { required: true, label: "Admin password" });
      for (const [field, message] of Object.entries(av.errors)) {
        v.fail(`admin.${field}`, message);
      }
      adminInput = { name: adminName, email: adminEmail, password: adminPassword };
    }
  }
  v.assert();

  const slug = (providedSlug || slugify(name)).toLowerCase();
  if (!slug || !/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug)) {
    throw new HttpError(422, "VALIDATION_ERROR", "Please fix the highlighted fields.", {
      details: { slug: "Enter a valid slug (lowercase letters, numbers, hyphens)." },
    });
  }
  if (findCompanyBySlug(ctx.db, slug)) {
    throw new HttpError(409, "SLUG_IN_USE", "A company with this slug already exists.", {
      details: { slug: "This slug is already in use." },
    });
  }
  const settings = settingsResult.settings;
  if (supportEmail && !rawSettings?.supportEmail) settings.supportEmail = supportEmail;
  const effectiveSupportEmail = settings.supportEmail || supportEmail || "";
  if (adminInput && findUserByEmail(ctx.db, adminInput.email)) {
    throw new HttpError(409, "EMAIL_IN_USE", "An account with this email already exists.", {
      details: { "admin.email": "This email is already registered." },
    });
  }

  const adminPasswordHash = adminInput ? hashPassword(adminInput.password) : null;
  const now = ctx.now();
  const result = withTransaction(ctx.db, () => {
    const company = createCompanyRecord(
      ctx.db,
      {
        id: randomUUID(),
        name,
        slug,
        domain: domain || "",
        logoUrl: logoUrl || "",
        supportEmail: effectiveSupportEmail,
        settings,
      },
      now,
    );
    let adminUser = null;
    if (adminInput) {
      adminUser = createUserRecord(
        ctx.db,
        {
          id: randomUUID(),
          name: adminInput.name,
          email: adminInput.email,
          passwordHash: adminPasswordHash,
          role: "company_admin",
          companyId: company.id,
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
        action: "company.create",
        resourceType: "company",
        resourceId: company.id,
        metadata: { name: company.name, slug: company.slug, adminCreated: Boolean(adminUser) },
        ipHash: clientIpHash(ctx, req),
      },
      now,
    );
    if (adminUser) {
      writeAuditLog(
        ctx.db,
        {
          companyId: company.id,
          actorId: user.id,
          actorRole: user.role,
          action: "user.create",
          resourceType: "user",
          resourceId: adminUser.id,
          metadata: { role: adminUser.role, onboarding: true },
          ipHash: clientIpHash(ctx, req),
        },
        now,
      );
    }
    return { company, admin: adminUser };
  });

  ctx.logger.info("company_created", { companyId: result.company.id, actorId: user.id });
  return {
    status: 201,
    data: {
      company: result.company,
      admin: result.admin,
    },
  };
}

export function get(ctx, { req, params }) {
  const { user } = requirePermission(ctx, req, "companies:read");
  const company = findCompanyById(ctx.db, params.id);
  if (!company || !canAccessCompany(user, company.id)) {
    throw new HttpError(404, "COMPANY_NOT_FOUND", "Company not found.");
  }
  return {
    status: 200,
    data: {
      ...company,
      canManage: can(user, "companies:update") && (user.role === "super_admin" || user.companyId === company.id),
    },
  };
}

export async function update(ctx, { req, params }) {
  const { user } = requirePermission(ctx, req, "companies:update");
  const existing = findCompanyById(ctx.db, params.id);
  if (!existing || !canAccessCompany(user, existing.id)) {
    throw new HttpError(404, "COMPANY_NOT_FOUND", "Company not found.");
  }
  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  assertKnownFields(body, ["name", "slug", "domain", "logoUrl", "supportEmail", "settings", "isActive"]);
  if (Object.keys(body).length === 0) {
    throw new HttpError(422, "VALIDATION_ERROR", "Provide at least one field to update.");
  }
  if ("isActive" in body && user.role !== "super_admin") {
    throw new HttpError(403, "FORBIDDEN", "Only a Super Admin can change company status.");
  }

  const v = new Validator(body);
  const name = v.has("name")
    ? v.string("name", { required: true, min: 2, max: 120, label: "Company name" })
    : undefined;
  const slug = v.has("slug") ? v.slug("slug", { required: true, label: "Slug" }) : undefined;
  const domain = v.has("domain") ? v.string("domain", { max: 120, label: "Domain" }) : undefined;
  let logoUrl;
  if (v.has("logoUrl")) {
    if (body.logoUrl === "") logoUrl = "";
    else logoUrl = v.url("logoUrl", { max: 500, label: "Logo URL" });
  }
  const supportEmail = v.has("supportEmail")
    ? v.email("supportEmail", { label: "Support email" })
    : undefined;
  const rawSettings = v.has("settings") ? v.object("settings", { label: "Settings" }) : undefined;
  const isActive = v.has("isActive") ? v.boolean("isActive", { label: "Active" }) : undefined;
  v.assert();

  const fields = {};
  if (name !== undefined) fields.name = name;
  if (slug !== undefined) {
    if (slug !== existing.slug && findCompanyBySlug(ctx.db, slug)) {
      throw new HttpError(409, "SLUG_IN_USE", "A company with this slug already exists.", {
        details: { slug: "This slug is already in use." },
      });
    }
    fields.slug = slug;
  }
  if (domain !== undefined) fields.domain = domain;
  if (logoUrl !== undefined) fields.logoUrl = logoUrl;
  if (supportEmail !== undefined) fields.supportEmail = supportEmail;
  if (isActive !== undefined) fields.isActive = isActive;
  if (rawSettings !== undefined) {
    const { settings, errors } = validateCompanySettings(rawSettings, existing.settings);
    assertNoErrors(errors);
    if ("supportEmail" in rawSettings) {
      fields.supportEmail = settings.supportEmail || "";
    } else if (supportEmail !== undefined) {
      settings.supportEmail = supportEmail;
    }
    fields.settings = settings;
  } else if (supportEmail !== undefined) {
    fields.settings = { ...existing.settings, supportEmail };
    fields.supportEmail = supportEmail;
  }

  const updated = updateCompanyRecord(ctx.db, existing.id, fields, ctx.now());
  writeAuditLog(
    ctx.db,
    {
      companyId: existing.id,
      actorId: user.id,
      actorRole: user.role,
      action: "company.update",
      resourceType: "company",
      resourceId: existing.id,
      metadata: { fields: Object.keys(fields) },
      ipHash: clientIpHash(ctx, req),
    },
    ctx.now(),
  );
  return { status: 200, data: updated };
}
