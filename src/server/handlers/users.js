import { randomUUID } from "node:crypto";
import { ROLE_NAMES } from "../../domain/constants.js";
import { findCompanyById } from "../../db/repositories/companies.js";
import {
  createUserRecord,
  findUserByEmail,
  findUserById,
  listUsers,
  updateUserRecord,
} from "../../db/repositories/users.js";
import { revokeUserSessions } from "../../db/repositories/sessions.js";
import { writeAuditLog } from "../../db/repositories/audit.js";
import { hashPassword } from "../../security/passwords.js";
import { canManageRole, isSuperAdmin } from "../../security/rbac.js";
import { HttpError, readJsonBody } from "../http.js";
import {
  Validator,
  assertKnownFields,
  queryEnum,
  queryInteger,
  queryBoolean,
} from "../validation.js";
import {
  clientIpHash,
  presentUser,
  requirePermission,
} from "../auth.js";
import { paginationMeta } from "../../db/sql.js";

function resolveCompanyForList(ctx, user, query) {
  if (!isSuperAdmin(user)) return user.companyId;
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

export function list(ctx, { req, query }) {
  const { user } = requirePermission(ctx, req, "users:read");
  const page = queryInteger(query.get("page"), 1, { min: 1, max: 100000, field: "page" });
  const limit = queryInteger(query.get("limit"), 50, { min: 1, max: 100, field: "limit" });
  const role = queryEnum(query.get("role"), ROLE_NAMES, "role");
  const assignableOnly = queryBoolean(query.get("assignable"));
  const q = (query.get("q") || "").trim().slice(0, 120);
  const companyId = resolveCompanyForList(ctx, user, query);
  const { users, total } = listUsers(ctx.db, {
    companyId,
    role,
    q,
    assignableOnly,
    limit,
    offset: (page - 1) * limit,
  });
  return {
    status: 200,
    body: {
      data: users.map(presentUser),
      pagination: paginationMeta(page, limit, total),
    },
  };
}

export async function create(ctx, { req }) {
  const { user } = requirePermission(ctx, req, "users:manage");
  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  assertKnownFields(body, ["name", "email", "password", "role", "companyId"]);
  const v = new Validator(body);
  const name = v.string("name", { required: true, min: 2, max: 100, label: "Name" });
  const email = v.email("email", { required: true, label: "Email" });
  const password = v.password("password", { required: true, label: "Password" });
  const role = v.enum("role", ROLE_NAMES, { required: true, label: "Role" });
  const companyIdInput = v.string("companyId", { max: 100, label: "Company" });
  v.assert();

  if (!canManageRole(user, role)) {
    throw new HttpError(403, "FORBIDDEN", "You cannot create a user with this role.");
  }

  let companyId = null;
  if (isSuperAdmin(user)) {
    if (role === "super_admin") {
      companyId = null;
    } else {
      if (!companyIdInput) {
        throw new HttpError(422, "VALIDATION_ERROR", "Select a company for this user.", {
          details: { companyId: "Company is required for this role." },
        });
      }
      const company = findCompanyById(ctx.db, companyIdInput);
      if (!company) {
        throw new HttpError(422, "VALIDATION_ERROR", "Company not found.", {
          details: { companyId: "Select a valid company." },
        });
      }
      companyId = company.id;
    }
  } else {
    if (companyIdInput && companyIdInput !== user.companyId) {
      throw new HttpError(403, "FORBIDDEN", "You can only add users to your own company.");
    }
    companyId = user.companyId;
    if (!companyId) {
      throw new HttpError(403, "FORBIDDEN", "Your account is not assigned to a company.");
    }
  }

  if (findUserByEmail(ctx.db, email)) {
    throw new HttpError(409, "EMAIL_IN_USE", "An account with this email already exists.", {
      details: { email: "This email is already registered." },
    });
  }

  const now = ctx.now();
  const created = createUserRecord(
    ctx.db,
    {
      id: randomUUID(),
      name,
      email,
      passwordHash: hashPassword(password),
      role,
      companyId,
    },
    now,
  );
  writeAuditLog(
    ctx.db,
    {
      companyId: created.companyId,
      actorId: user.id,
      actorRole: user.role,
      action: "user.create",
      resourceType: "user",
      resourceId: created.id,
      metadata: { role: created.role },
      ipHash: clientIpHash(ctx, req),
    },
    now,
  );
  return { status: 201, data: presentUser(created) };
}

export async function update(ctx, { req, params }) {
  const { user, session } = requirePermission(ctx, req, "users:manage");
  const target = findUserById(ctx.db, params.id);
  if (!target) throw new HttpError(404, "USER_NOT_FOUND", "User not found.");

  if (!isSuperAdmin(user)) {
    if (target.companyId !== user.companyId) {
      throw new HttpError(404, "USER_NOT_FOUND", "User not found.");
    }
    if (!["support_agent", "customer"].includes(target.role)) {
      throw new HttpError(403, "FORBIDDEN", "You cannot modify this user.");
    }
  }

  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  assertKnownFields(body, ["name", "role", "isActive", "password", "companyId"]);
  if (Object.keys(body).length === 0) {
    throw new HttpError(422, "VALIDATION_ERROR", "Provide at least one field to update.");
  }
  const v = new Validator(body);
  const name = v.has("name")
    ? v.string("name", { required: true, min: 2, max: 100, label: "Name" })
    : undefined;
  const role = v.has("role") ? v.enum("role", ROLE_NAMES, { required: true, label: "Role" }) : undefined;
  const isActive = v.has("isActive") ? v.boolean("isActive", { label: "Active" }) : undefined;
  const password = v.has("password") ? v.password("password", { required: true, label: "Password" }) : undefined;
  const companyProvided = Object.prototype.hasOwnProperty.call(body, "companyId");
  const companyIdInput = companyProvided
    ? v.string("companyId", { max: 100, label: "Company" })
    : undefined;
  v.assert();

  if (target.id === user.id) {
    if (isActive === false) {
      throw new HttpError(422, "VALIDATION_ERROR", "You cannot deactivate your own account.");
    }
    if (role !== undefined && role !== target.role) {
      throw new HttpError(422, "VALIDATION_ERROR", "You cannot change your own role.");
    }
  }
  if (role !== undefined && role !== target.role) {
    if (!canManageRole(user, role)) {
      throw new HttpError(403, "FORBIDDEN", "You cannot assign this role.");
    }
  }
  if (target.role === "super_admin" && !isSuperAdmin(user)) {
    throw new HttpError(403, "FORBIDDEN", "Only a Super Admin can modify a Super Admin.");
  }
  if (companyProvided && !isSuperAdmin(user)) {
    throw new HttpError(403, "FORBIDDEN", "Only a Super Admin can change a user's company.");
  }

  const fields = {};
  if (name !== undefined) fields.name = name;
  if (role !== undefined) fields.role = role;
  if (isActive !== undefined) fields.isActive = isActive;
  if (password !== undefined) fields.passwordHash = hashPassword(password);

  const effectiveRole = role ?? target.role;
  if (isSuperAdmin(user)) {
    if (effectiveRole === "super_admin") {
      if (companyProvided && companyIdInput) {
        throw new HttpError(422, "VALIDATION_ERROR", "Super Admins do not belong to a company.", {
          details: { companyId: "Super Admins do not belong to a company." },
        });
      }
      fields.companyId = null;
    } else {
      const desiredCompanyId = companyProvided ? companyIdInput : target.companyId;
      if (!desiredCompanyId) {
        throw new HttpError(422, "VALIDATION_ERROR", "Select a company for this role.", {
          details: { companyId: "Company is required for this role." },
        });
      }
      const desiredCompany = findCompanyById(ctx.db, desiredCompanyId);
      if (!desiredCompany) {
        throw new HttpError(422, "VALIDATION_ERROR", "Company not found.", {
          details: { companyId: "Select a valid company." },
        });
      }
      if (desiredCompany.id !== target.companyId) fields.companyId = desiredCompany.id;
    }
  }

  const now = ctx.now();
  const updated = updateUserRecord(ctx.db, target.id, fields, now);
  if (isActive === false) {
    revokeUserSessions(ctx.db, target.id, { exceptSessionId: session.id, now });
  }
  writeAuditLog(
    ctx.db,
    {
      companyId: target.companyId,
      actorId: user.id,
      actorRole: user.role,
      action: "user.update",
      resourceType: "user",
      resourceId: target.id,
      metadata: {
        fields: Object.keys(fields).filter((key) => key !== "passwordHash"),
        passwordChanged: password !== undefined,
      },
      ipHash: clientIpHash(ctx, req),
    },
    now,
  );
  return { status: 200, data: presentUser(updated) };
}
