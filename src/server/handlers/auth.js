import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "../../security/passwords.js";
import { can } from "../../security/rbac.js";
import { permissionsForRole } from "../../security/rbac.js";
import { countAllUsers, createUserRecord, findUserByEmail, findUserCredentialsByEmail, updateUserRecord, findUserById } from "../../db/repositories/users.js";
import { findCompanyById, findCompanyBySlug, listCompanies } from "../../db/repositories/companies.js";
import { createSessionRecord, revokeSessionByToken } from "../../db/repositories/sessions.js";
import { writeAuditLog } from "../../db/repositories/audit.js";
import { HttpError, appendSetCookie, getClientIp, readJsonBody, serializeCookie } from "../http.js";
import { Validator } from "../validation.js";
import {
  SESSION_COOKIE,
  clientIpHash,
  presentUser,
  requireAuth,
} from "../auth.js";

function setSessionCookie(ctx, res, token) {
  appendSetCookie(
    res,
    serializeCookie(SESSION_COOKIE, token, {
      maxAge: Math.round(ctx.config.sessionTtlHours * 3600),
      httpOnly: true,
      sameSite: "Lax",
      secure: ctx.config.cookieSecure,
      path: "/",
    }),
  );
}

function clearSessionCookie(ctx, res) {
  appendSetCookie(
    res,
    serializeCookie(SESSION_COOKIE, "", {
      maxAge: 0,
      httpOnly: true,
      sameSite: "Lax",
      secure: ctx.config.cookieSecure,
      path: "/",
    }),
  );
}

function checkRateLimit(ctx, req, bucket) {
  const key = `${bucket}:${getClientIp(req)}`;
  const result = ctx.authLimiter.check(key);
  if (!result.allowed) {
    throw new HttpError(429, "RATE_LIMITED", "Too many attempts. Try again shortly.", {
      headers: { "Retry-After": String(result.retryAfterSeconds) },
      details: { retryAfterSeconds: result.retryAfterSeconds },
    });
  }
}

export function registrationOptions(ctx) {
  const bootstrap = countAllUsers(ctx.db) === 0;
  const companies = listCompanies(ctx.db).map((company) => ({
    id: company.id,
    name: company.name,
    slug: company.slug,
  }));
  return {
    bootstrap,
    companies,
  };
}

export async function register(ctx, { req, res }) {
  checkRateLimit(ctx, req, "register");
  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  const v = new Validator(body);
  const name = v.string("name", { required: true, min: 2, max: 100, label: "Name" });
  const email = v.email("email", { required: true, label: "Email" });
  const password = v.password("password", { required: true, label: "Password" });
  const companyIdInput = v.string("companyId", { max: 100 });
  const companySlugInput = v.slug("companySlug", {});
  v.assert();

  if (findUserByEmail(ctx.db, email)) {
    throw new HttpError(409, "EMAIL_IN_USE", "An account with this email already exists.", {
      details: { email: "An account with this email already exists." },
    });
  }

  const isBootstrap = countAllUsers(ctx.db) === 0;
  let role = "customer";
  let companyId = null;

  if (isBootstrap) {
    role = "super_admin";
  } else {
    let company = null;
    if (companyIdInput) company = findCompanyById(ctx.db, companyIdInput);
    else if (companySlugInput) company = findCompanyBySlug(ctx.db, companySlugInput);
    if (!company || !company.isActive) {
      throw new HttpError(422, "VALIDATION_ERROR", "Please select a valid company.", {
        details: { companyId: "Select a valid active company." },
      });
    }
    companyId = company.id;
  }

  const passwordHash = hashPassword(password);
  const user = createUserRecord(ctx.db, {
    id: randomUUID(),
    name,
    email,
    passwordHash,
    role,
    companyId,
  });
  const session = createSessionRecord(ctx.db, user.id, {
    ttlHours: ctx.config.sessionTtlHours,
    now: ctx.now(),
  });
  setSessionCookie(ctx, res, session.token);

  writeAuditLog(
    ctx.db,
    {
      companyId: user.companyId,
      actorId: user.id,
      actorRole: user.role,
      action: "auth.register",
      resourceType: "user",
      resourceId: user.id,
      metadata: { role: user.role, bootstrap: isBootstrap },
      ipHash: clientIpHash(ctx, req),
    },
    ctx.now(),
  );
  ctx.logger.info("auth_register", { userId: user.id, role: user.role });

  return {
    status: 201,
    data: {
      user: presentUser(user),
      permissions: permissionsForRole(user.role),
      session: { expiresAt: session.expiresAt },
    },
  };
}

export async function login(ctx, { req, res }) {
  checkRateLimit(ctx, req, "login");
  const body = await readJsonBody(req, { maxBytes: ctx.config.maxBodyBytes });
  const v = new Validator(body);
  const email = v.email("email", { required: true, label: "Email" });
  const password = v.string("password", { required: true, max: 128, label: "Password", trim: false });
  v.assert();

  const record = findUserCredentialsByEmail(ctx.db, email);
  const passwordOk = record ? verifyPassword(password, record.passwordHash) : false;
  if (!record || !passwordOk) {
    writeAuditLog(
      ctx.db,
      {
        action: "auth.login_failed",
        resourceType: "user",
        metadata: { reason: "invalid_credentials" },
        ipHash: clientIpHash(ctx, req),
      },
      ctx.now(),
    );
    throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }
  if (!record.isActive) {
    throw new HttpError(403, "ACCOUNT_DISABLED", "This account is disabled. Contact your company admin.");
  }

  const now = ctx.now();
  updateUserRecord(ctx.db, record.id, { lastLoginAt: now.toISOString() }, now);
  const session = createSessionRecord(ctx.db, record.id, {
    ttlHours: ctx.config.sessionTtlHours,
    now,
  });
  setSessionCookie(ctx, res, session.token);
  const user = findUserById(ctx.db, record.id);

  writeAuditLog(
    ctx.db,
    {
      companyId: user.companyId,
      actorId: user.id,
      actorRole: user.role,
      action: "auth.login",
      resourceType: "session",
      resourceId: session.id,
      metadata: {},
      ipHash: clientIpHash(ctx, req),
    },
    now,
  );
  ctx.logger.info("auth_login", { userId: user.id, role: user.role });

  return {
    status: 200,
    data: {
      user: presentUser(user),
      permissions: permissionsForRole(user.role),
      session: { expiresAt: session.expiresAt },
    },
  };
}

export function logout(ctx, { req, res }) {
  if (req.auth?.token) {
    revokeSessionByToken(ctx.db, req.auth.token, ctx.now());
    if (req.auth.user) {
      writeAuditLog(
        ctx.db,
        {
          companyId: req.auth.user.companyId,
          actorId: req.auth.user.id,
          actorRole: req.auth.user.role,
          action: "auth.logout",
          resourceType: "session",
          resourceId: req.auth.session.id,
          metadata: {},
          ipHash: clientIpHash(ctx, req),
        },
        ctx.now(),
      );
    }
  }
  clearSessionCookie(ctx, res);
  return { status: 200, data: { ok: true } };
}

export function me(ctx, { req }) {
  const auth = requireAuth(ctx, req);
  return {
    status: 200,
    data: {
      user: presentUser(auth.user),
      permissions: permissionsForRole(auth.user.role),
      session: { expiresAt: auth.session.expiresAt },
      can: {
        manageCompanies: can(auth.user, "companies:create"),
        manageUsers: can(auth.user, "users:manage"),
        deleteTickets: can(auth.user, "tickets:delete"),
        analytics: can(auth.user, "analytics:read"),
        activity: can(auth.user, "activity:read"),
      },
    },
  };
}
