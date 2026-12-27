// Small SQL helpers shared by repositories.

export function parseJson(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function paginationParams(page, limit, maxLimit = 100) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 20), maxLimit);
  const safePage = Math.max(1, Math.trunc(Number(page) || 1));
  return { page: safePage, limit: safeLimit, offset: (safePage - 1) * safeLimit };
}

export function paginationMeta(page, limit, total) {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

// Builds a tenant filter fragment. Non-super users must always have a
// concrete company filter; this is the final guard in the repository layer.
export function tenantClause(scope, column = "company_id") {
  if (!scope || typeof scope !== "object") {
    throw new Error("A tenant scope is required.");
  }
  if (scope.isSuperAdmin) {
    if (scope.companyId) {
      return { sql: `${column} = ?`, params: [scope.companyId] };
    }
    return { sql: "1 = 1", params: [] };
  }
  if (!scope.companyId) {
    throw new Error("A company scope is required for tenant queries.");
  }
  return { sql: `${column} = ?`, params: [scope.companyId] };
}
