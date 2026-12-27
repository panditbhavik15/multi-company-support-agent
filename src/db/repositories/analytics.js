import { TICKET_CATEGORIES, TICKET_PRIORITIES, TICKET_STATUSES } from "../../domain/constants.js";
import { tenantClause } from "../sql.js";
import { listRecentActivity } from "./activity.js";
import { countActiveTeamMembers } from "./users.js";

function emptyBreakdown(keys) {
  return Object.fromEntries(keys.map((key) => [key, 0]));
}

function readCount(db, sql, params) {
  const row = db.prepare(sql).get(...params);
  return Number(row?.count ?? 0);
}

export function getAnalyticsOverview(db, scope, { now = new Date() } = {}) {
  const ticketTenant = tenantClause(scope, "company_id");
  const ticketWhere = ticketTenant.sql;
  const params = ticketTenant.params;

  const counts = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open,
         SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
         SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) AS closed,
         SUM(CASE WHEN priority = 'critical' THEN 1 ELSE 0 END) AS critical,
         SUM(CASE WHEN priority = 'high' THEN 1 ELSE 0 END) AS high,
         SUM(CASE WHEN priority = 'medium' THEN 1 ELSE 0 END) AS medium,
         SUM(CASE WHEN priority = 'low' THEN 1 ELSE 0 END) AS low,
         SUM(CASE WHEN assigned_agent_id IS NULL THEN 1 ELSE 0 END) AS unassigned,
         SUM(CASE WHEN risk_level IN ('high', 'critical') THEN 1 ELSE 0 END) AS high_risk
       FROM support_tickets
       WHERE ${ticketWhere}`,
    )
    .get(...params);

  const byStatus = emptyBreakdown(TICKET_STATUSES);
  const byPriority = emptyBreakdown(TICKET_PRIORITIES);
  const byCategory = emptyBreakdown(TICKET_CATEGORIES);

  for (const row of db
    .prepare(`SELECT status, COUNT(*) AS count FROM support_tickets WHERE ${ticketWhere} GROUP BY status`)
    .all(...params)) {
    if (row.status in byStatus) byStatus[row.status] = Number(row.count);
  }
  for (const row of db
    .prepare(`SELECT priority, COUNT(*) AS count FROM support_tickets WHERE ${ticketWhere} GROUP BY priority`)
    .all(...params)) {
    if (row.priority in byPriority) byPriority[row.priority] = Number(row.count);
  }
  for (const row of db
    .prepare(`SELECT category, COUNT(*) AS count FROM support_tickets WHERE ${ticketWhere} GROUP BY category`)
    .all(...params)) {
    if (row.category in byCategory) byCategory[row.category] = Number(row.count);
  }

  const companyId = scope.isSuperAdmin ? scope.companyId || null : scope.companyId;
  const teamMembers = countActiveTeamMembers(db, companyId);
  let totalCompanies;
  if (scope.isSuperAdmin && !companyId) {
    totalCompanies = readCount(db, "SELECT COUNT(*) AS count FROM companies", []);
  } else if (companyId) {
    totalCompanies = readCount(db, "SELECT COUNT(*) AS count FROM companies WHERE id = ?", [companyId]);
  } else {
    totalCompanies = 0;
  }

  const totalTickets = Number(counts?.total ?? 0);
  const resolvedTickets = Number(counts?.resolved ?? 0);
  const closedTickets = Number(counts?.closed ?? 0);
  const completedTickets = resolvedTickets + closedTickets;

  return {
    generatedAt: now.toISOString(),
    scope: {
      companyId,
      allCompanies: Boolean(scope.isSuperAdmin && !companyId),
    },
    totalTickets,
    openTickets: Number(counts?.open ?? 0),
    inProgressTickets: Number(counts?.in_progress ?? 0),
    pendingTickets: Number(counts?.pending ?? 0),
    resolvedTickets,
    closedTickets,
    criticalTickets: Number(counts?.critical ?? 0),
    highPriorityTickets: Number(counts?.high ?? 0),
    unassignedTickets: Number(counts?.unassigned ?? 0),
    highRiskTickets: Number(counts?.high_risk ?? 0),
    resolutionRate: totalTickets > 0 ? Math.round((completedTickets / totalTickets) * 100) : 0,
    byStatus,
    byPriority,
    byCategory,
    teamMembers,
    totalCompanies,
    recentActivity: listRecentActivity(db, scope, { limit: 10 }),
  };
}
