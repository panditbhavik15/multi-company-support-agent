// Central role-based permission checks. Permissions are enforced on the
// server for every protected route and all tenant scoping happens after this
// check.

import { PERMISSIONS, ROLE_PERMISSIONS } from "../domain/constants.js";

export function permissionsForRole(role) {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function can(user, permission) {
  if (!user || !user.isActive) return false;
  if (!Object.values(PERMISSIONS).includes(permission)) return false;
  return permissionsForRole(user.role).includes(permission);
}

export function isSuperAdmin(user) {
  return Boolean(user) && user.role === "super_admin";
}

export function isStaff(user) {
  return Boolean(user) && ["super_admin", "company_admin", "support_agent"].includes(user.role);
}

export function canManageRole(actor, targetRole) {
  if (!actor) return false;
  if (actor.role === "super_admin") return true;
  if (actor.role === "company_admin") {
    return targetRole === "support_agent" || targetRole === "customer";
  }
  return false;
}

/**
 * Builds the tenant scope passed into repositories. Non-super users are
 * always bound to their own company, even if another companyId is supplied.
 * Customers are further restricted to their own tickets.
 */
export function buildTenantScope(user, { companyId = null, ownTicketsOnly = true } = {}) {
  if (!user) throw new Error("Tenant scope requires an authenticated user.");
  if (user.role === "super_admin") {
    return {
      isSuperAdmin: true,
      companyId: companyId || null,
      customerId: null,
    };
  }
  if (!user.companyId) {
    return { isSuperAdmin: false, companyId: "__none__", customerId: null };
  }
  return {
    isSuperAdmin: false,
    companyId: user.companyId,
    customerId: user.role === "customer" && ownTicketsOnly ? user.id : null,
  };
}
