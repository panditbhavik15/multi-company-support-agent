import { findCompanyById } from "../../db/repositories/companies.js";
import { getAnalyticsOverview } from "../../db/repositories/analytics.js";
import { listRecentActivity } from "../../db/repositories/activity.js";
import { listAuditLogs } from "../../db/repositories/audit.js";
import { HttpError } from "../http.js";
import { queryInteger } from "../validation.js";
import { authScope, requirePermission } from "../auth.js";

function superCompanyFilter(ctx, user, query) {
  if (user.role !== "super_admin") return null;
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

export function overview(ctx, { req, query }) {
  const { user } = requirePermission(ctx, req, "analytics:read");
  const companyId = superCompanyFilter(ctx, user, query);
  const scope = authScope(user, { companyId });
  const data = getAnalyticsOverview(ctx.db, scope, { now: ctx.now() });
  return { status: 200, data };
}

export function activity(ctx, { req, query }) {
  const { user } = requirePermission(ctx, req, "activity:read");
  const companyId = superCompanyFilter(ctx, user, query);
  const limit = queryInteger(query.get("limit"), 25, { min: 1, max: 100, field: "limit" });
  const scope = authScope(user, { companyId });
  const items = listRecentActivity(ctx.db, scope, { limit });
  return { status: 200, body: { data: items, meta: { limit } } };
}

export function auditLogs(ctx, { req, query }) {
  const { user } = requirePermission(ctx, req, "audit:read");
  const companyId = superCompanyFilter(ctx, user, query);
  const limit = queryInteger(query.get("limit"), 50, { min: 1, max: 200, field: "limit" });
  const scope = authScope(user, { companyId });
  const items = listAuditLogs(ctx.db, scope, { limit });
  return { status: 200, body: { data: items, meta: { limit } } };
}
