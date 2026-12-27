// Request authentication and authorization helpers shared by handlers.

import { buildTenantScope, can, isStaff, isSuperAdmin } from "../security/rbac.js";
import { findSessionUser } from "../db/repositories/sessions.js";
import { HttpError, getClientIp, getCookie, hashIp } from "./http.js";

export const SESSION_COOKIE = "triageiq_session";

export function loadRequestAuth(ctx, req) {
  const token = getCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const found = findSessionUser(ctx.db, token, ctx.now());
  if (!found) return null;
  return { token, session: found.session, user: found.user };
}

export function requireAuth(ctx, req) {
  if (!req.auth) {
    throw new HttpError(401, "UNAUTHENTICATED", "Please sign in to continue.");
  }
  return req.auth;
}

export function requirePermission(ctx, req, permission) {
  const auth = requireAuth(ctx, req);
  if (!can(auth.user, permission)) {
    throw new HttpError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
  return auth;
}

export function requireSuperAdmin(ctx, req) {
  const auth = requireAuth(ctx, req);
  if (!isSuperAdmin(auth.user)) {
    throw new HttpError(403, "FORBIDDEN", "Only a Super Admin can do that.");
  }
  return auth;
}

export function authScope(user, { companyId = null, ownTicketsOnly = true } = {}) {
  return buildTenantScope(user, { companyId, ownTicketsOnly });
}

export function canAccessCompany(user, companyId) {
  if (isSuperAdmin(user)) return true;
  return Boolean(user.companyId) && user.companyId === companyId;
}

export function isStaffUser(user) {
  return isStaff(user);
}

export function clientIpHash(ctx, req) {
  return hashIp(getClientIp(req), ctx.config.authSecret);
}

export function presentUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    companyId: user.companyId ?? null,
    company: user.company ?? null,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt ?? null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
