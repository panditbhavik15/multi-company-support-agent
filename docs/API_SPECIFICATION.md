# TriageIQ — API Specification (Stage 3)

**Base URL (local):** `http://127.0.0.1:3000`
**Content type:** `application/json; charset=utf-8` for all requests with a body.
**Auth:** Session cookie `triageiq_session` (`HttpOnly`, `SameSite=Lax`). Set by register or login, cleared by logout.

This document describes the Stage 3 API that the server implements now.

---

## 1. Conventions

### Success envelope

Single resource:

```json
{ "data": { "id": "...", "name": "..." } }
```

List with pagination:

```json
{
  "data": [],
  "pagination": { "page": 1, "limit": 20, "total": 0, "totalPages": 0, "hasNext": false, "hasPrevious": false }
}
```

Some lists use `"meta"` instead of `"pagination"` (for example `{ "data": [], "meta": { "total": 3 } }`).

Delete returns `204 No Content` with no body.

### Error envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Please fix the highlighted fields.",
    "details": { "email": "Email must be a valid email address." }
  }
}
```

`details` is optional. It maps field names to messages for form errors. Error messages never contain stack traces, SQL, or secrets.

### Common status codes

| Status | When |
| --- | --- |
| `200` | Read or update succeeded |
| `201` | Resource created |
| `204` | Resource deleted |
| `400` | Body is not valid JSON or not a JSON object (`INVALID_JSON`) |
| `401` | No valid session (`UNAUTHENTICATED`), or wrong email/password (`INVALID_CREDENTIALS`) |
| `403` | Missing permission or disabled account (`FORBIDDEN`, `ACCOUNT_DISABLED`) |
| `404` | Route or resource not found. Also used for resources outside the caller's company. |
| `405` | Path exists, method does not |
| `409` | Duplicate email or slug (`EMAIL_IN_USE`, `SLUG_IN_USE`) |
| `413` | Body over 1 MB (`PAYLOAD_TOO_LARGE`) |
| `415` | Body is not `application/json` (`UNSUPPORTED_MEDIA_TYPE`) |
| `422` | Validation failed (`VALIDATION_ERROR`), with field `details` |
| `429` | Rate limit hit (`RATE_LIMITED`), with `Retry-After` header |
| `500` | Unexpected server error (`INTERNAL_ERROR`, generic message) |

### Request rules

- Unknown JSON fields are rejected with `422` (`assertKnownFields`).
- Empty `PATCH` bodies return `422` ("Provide at least one field to update.").
- Protected routes need a valid session cookie. An expired, revoked, or unknown cookie returns `401`.
- Non-super users always act inside their own company. A `companyId` in a body or query cannot widen scope.
- `companyId` in a query is accepted only from a Super Admin on list, analytics, activity, and audit endpoints.
- Rate limits: `login` and `register` allow 20 requests per 10 minutes per IP, in separate buckets. API routes allow 600 requests per minute per user or IP.

### Roles

`super_admin`, `company_admin`, `support_agent`, `customer`.

### Field value sets

- Ticket status: `open`, `in_progress`, `pending`, `resolved`, `closed`
- Ticket priority and risk level: `low`, `medium`, `high`, `critical`
- Ticket category: `Billing`, `Account Access`, `Assessment`, `API`, `Card Services`, `Fraud`, `Technical Issue`, `Feature Request`, `Data & Privacy`, `General`
- Ticket request type: `product_issue`, `bug`, `feature_request`, `invalid`
- Ticket sort: `updated_desc` (default), `created_desc`, `priority`
- User roles: `super_admin`, `company_admin`, `support_agent`, `customer`

---

## 2. Auth

### `GET /api/auth/registration-options` (public)

Returns what the register page should show.

```json
{ "data": { "bootstrap": true, "companies": [ { "id": "...", "name": "HackerRank", "slug": "hackerrank" } ] } }
```

`bootstrap` is `true` when no user exists. In that case, register creates a Super Admin and no company is needed.

### `POST /api/auth/register` (public, rate limited)

Request:

```json
{ "name": "Platform Owner", "email": "owner@example.com", "password": "Password123", "companyId": "uuid-or-companySlug" }
```

| Field | Rules |
| --- | --- |
| `name` | 2 to 100 characters, required |
| `email` | Valid email, required, unique (case-insensitive) |
| `password` | 8 to 128 characters, at least one letter and one number |
| `companyId` or `companySlug` | Required when not in bootstrap mode. Must match an active company. |

Behavior:

- First account: role `super_admin`, `companyId: null`.
- Later accounts: role `customer`, linked to the chosen active company. Public registration never returns an admin role.

Response `201` (and sets the session cookie):

```json
{
  "data": {
    "user": { "id": "...", "name": "...", "email": "...", "role": "super_admin", "companyId": null, "isActive": true },
    "permissions": ["*"],
    "session": { "expiresAt": "2027-01-03T00:00:00.000Z" }
  }
}
```

Errors: `409 EMAIL_IN_USE`, `422 VALIDATION_ERROR` with `details.companyId`, `429 RATE_LIMITED`.

### `POST /api/auth/login` (public, rate limited)

Request: `{ "email": "...", "password": "..." }`

Response `200`: same shape as register (`user`, `permissions`, `session`). Sets the session cookie.

Errors: `401 INVALID_CREDENTIALS` (same message for unknown email and wrong password), `403 ACCOUNT_DISABLED`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED`.

A failed login writes an `auth.login_failed` audit row with no email and no raw IP.

### `POST /api/auth/logout`

Revokes the current session and clears the cookie. Works with or without a valid session.

Response `200`: `{ "data": { "ok": true } }`

### `GET /api/auth/me` (authenticated)

Response `200`:

```json
{
  "data": {
    "user": { "id": "...", "name": "...", "email": "...", "role": "company_admin", "companyId": "...", "company": { "id": "...", "name": "Acme", "slug": "acme" }, "isActive": true, "lastLoginAt": null, "createdAt": "...", "updatedAt": "..." },
    "permissions": ["companies:read", "..."],
    "session": { "expiresAt": "..." },
    "can": { "manageCompanies": false, "manageUsers": true, "deleteTickets": true, "analytics": true, "activity": true }
  }
}
```

`can.manageCompanies` reflects `companies:create`, so it is `true` for Super Admin only. `can.activity` is `true` when the user has `activity:read`. Audit access is checked by `permissions` (`audit:read`).

---

## 3. Companies

Company object:

```json
{
  "id": "uuid",
  "name": "HackerRank",
  "slug": "hackerrank",
  "domain": "hackerrank.com",
  "logoUrl": "",
  "supportEmail": "support@hackerrank.com",
  "settings": {
    "supportEmail": "support@hackerrank.com",
    "timezone": "UTC",
    "slaHours": 24,
    "defaultPriority": "medium",
    "autoAssign": false,
    "welcomeMessage": "Welcome to HackerRank support."
  },
  "isActive": true,
  "createdAt": "...",
  "updatedAt": "..."
}
```

### `GET /api/companies`

Permission: `companies:read`.

Query: `q` (name or slug search, max 100), `includeInactive=true` (Super Admin only).

- Super Admin: all companies (active only unless `includeInactive=true`).
- Other roles: only their own company. The `q` filter applies to that one company.

Response `200`: `{ "data": [Company], "meta": { "total": n } }`

### `POST /api/companies`

Permission: `companies:create` (Super Admin only).

Request:

```json
{
  "name": "Acme Support",
  "slug": "acme",
  "domain": "acme.example",
  "logoUrl": "https://acme.example/logo.png",
  "supportEmail": "support@acme.example",
  "settings": { "slaHours": 24, "autoAssign": false },
  "admin": { "name": "Acme Admin", "email": "admin@acme.example", "password": "Password123" }
}
```

| Field | Rules |
| --- | --- |
| `name` | 2 to 120 characters, required |
| `slug` | Optional. Lowercase letters, numbers, hyphens, 2 to 60 characters. Generated from `name` when missing. Unique. |
| `domain` | Optional, max 120 characters |
| `logoUrl` | Optional, must start with `http://` or `https://`, max 500 characters |
| `supportEmail` | Optional valid email. Synced to `settings.supportEmail`. |
| `settings` | Optional object. Keys: `supportEmail`, `timezone`, `slaHours` (1 to 720), `defaultPriority`, `autoAssign`, `welcomeMessage` (max 500). Unknown keys fail with `422`. |
| `admin` | Optional. When present with any field, `name`, `email`, and `password` are all required. Creates a `company_admin` in one transaction. |

Response `201`: `{ "data": { "company": Company, "admin": User | null } }`

Errors: `403 FORBIDDEN`, `409 SLUG_IN_USE`, `409 EMAIL_IN_USE` with `details["admin.email"]`, `422 VALIDATION_ERROR` with `details["admin.name"]`, `details["admin.email"]`, `details["admin.password"]`, or a settings key.

### `GET /api/companies/:id`

Permission: `companies:read`. Access: Super Admin, or a user of that company. Otherwise `404 COMPANY_NOT_FOUND`.

Response `200`: `{ "data": Company & { "canManage": boolean } }`

### `PATCH /api/companies/:id`

Permission: `companies:update`. Access: Super Admin, or a Company Admin of that company. Others get `404` or `403`.

Allowed fields: `name`, `slug`, `domain`, `logoUrl` (`""` clears it), `supportEmail` (`""` clears it), `settings`, `isActive` (Super Admin only; other roles get `403`).

Rules:

- `supportEmail` and `settings.supportEmail` stay in sync in both directions.
- `settings` merges over the existing settings. Unknown keys fail.
- At least one field is required.

Response `200`: `{ "data": Company }`

Errors: `403 FORBIDDEN`, `404 COMPANY_NOT_FOUND`, `409 SLUG_IN_USE`, `422 VALIDATION_ERROR`.

---

## 4. Tickets

Ticket object (staff view):

```json
{
  "id": 12,
  "ticketNumber": "TKT-000012",
  "companyId": "uuid",
  "companyName": "HackerRank",
  "subject": "Assessment link expired",
  "description": "My test link expired before I could start...",
  "category": "Assessment",
  "priority": "medium",
  "status": "open",
  "customerId": null,
  "customerName": "Jane Doe",
  "customerEmail": "jane@example.com",
  "assignedAgentId": null,
  "assignedAgentName": null,
  "assignedAgentEmail": null,
  "riskLevel": "low",
  "riskScore": 0,
  "requestType": "product_issue",
  "triage": {
    "schemaVersion": "2.0",
    "productArea": "Assessment",
    "requestType": "product_issue",
    "riskLevel": "low",
    "riskScore": 0,
    "riskRules": [],
    "companySuggestion": "HackerRank",
    "invalid": false,
    "justification": "..."
  },
  "createdBy": "user-uuid",
  "resolvedAt": null,
  "closedAt": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

For a `customer`, `triage` is always `null`. Customers see only tickets where `customer_id` is their own ID.

Classification: on create, the server runs `classifyTicket({ subject, description })` from `src/ai/triage-classifier.js`. It stores risk level, risk score, request type, and triage JSON. If `category` is omitted, the classifier category is used. If `priority` is omitted, the classifier suggestion is used.

### `GET /api/tickets`

Permission: `tickets:read`.

Query parameters:

| Name | Values | Default |
| --- | --- | --- |
| `page` | 1 to 100000 | 1 |
| `limit` | 1 to 100 | 20 |
| `status` | ticket status | all |
| `priority` | `low`, `medium`, `high`, `critical` | all |
| `category` | ticket category | all |
| `riskLevel` | risk level | all |
| `assignedAgentId` | user ID or `unassigned` | all |
| `sort` | `updated_desc`, `created_desc`, `priority` | `updated_desc` |
| `q` | Search on subject, description, ticket number, customer name, customer email (max 120 characters) | none |
| `companyId` | Super Admin only company filter | all companies |

Response `200`: `{ "data": [Ticket], "pagination": { "page", "limit", "total", "totalPages", "hasNext", "hasPrevious" } }`

Errors: `422 VALIDATION_ERROR` for bad query values.

### `POST /api/tickets`

Permission: `tickets:create`.

Request:

```json
{
  "companyId": "uuid (Super Admin only; required for Super Admin)",
  "subject": "Assessment link expired",
  "description": "My test link expired before I could start...",
  "category": "Assessment",
  "priority": "high",
  "customerName": "Jane Doe",
  "customerEmail": "jane@example.com",
  "assignedAgentId": "user-uuid-or-null"
}
```

| Field | Rules |
| --- | --- |
| `subject` | 3 to 200 characters, required |
| `description` | 10 to 10000 characters, required. Copied to the first message. |
| `category` | Optional ticket category. Default: classifier result. |
| `priority` | Optional ticket priority. Default: classifier suggestion. |
| `customerName` | Optional, max 120 characters. Ignored for a customer caller (the account name is used). |
| `customerEmail` | Optional email. Ignored for a customer caller. |
| `assignedAgentId` | Optional. `null` or `""` clears assignment. Needs `tickets:assign`. Must be an active `support_agent` or `company_admin` in the ticket company. |

Team rules:

- Non-super callers create tickets in their own active company. A different `companyId` returns `403`.
- If `assignedAgentId` is omitted and company setting `autoAssign` is `true`, the ticket is assigned to the first active assignable staff member. The activity row marks `automatic: true`.
- Customers cannot set an assignee (`403`).
- On create, the server writes the ticket, first message, `ticket_created` activity, optional `assigned` activity, and a `ticket.create` audit row in one transaction.

Response `201`: `{ "data": Ticket }`

Errors: `403 FORBIDDEN`, `422 VALIDATION_ERROR`.

### `GET /api/tickets/:id`

Permission: `tickets:read`. Scope: own company. Customers: own tickets only. Other cases return `404 TICKET_NOT_FOUND`.

Response `200`:

```json
{
  "data": {
    "...Ticket fields...",
    "messages": [Message],
    "activity": [Activity]
  }
}
```

`activity` is included for staff only. Messages hide `isInternal: true` rows from customers.

### `PATCH /api/tickets/:id`

Permission: `tickets:update`. Assignment changes also need `tickets:assign`. Scope: same as get.

Allowed fields: `subject`, `description`, `category`, `priority`, `status`, `assignedAgentId` (`null` unassigns), `customerName`, `customerEmail`.

Rules:

- Only changed values produce activity rows: `status_changed`, `priority_changed`, `category_changed`, `assigned`, `unassigned`, `updated`.
- Status side effects: `resolved` sets `resolvedAt`. `closed` sets `resolvedAt` and `closedAt`. Other statuses clear both.
- Assignment target must be an active `support_agent` or `company_admin` in the same company.
- Each update writes a `ticket.update` audit row. The update and its activity rows share one transaction.

Response `200`: `{ "data": Ticket }`

Errors: `403 FORBIDDEN`, `404 TICKET_NOT_FOUND`, `422 VALIDATION_ERROR`.

### `DELETE /api/tickets/:id`

Permission: `tickets:delete` (Super Admin and Company Admin). Scope: own company.

Deletes the ticket, its messages, and its activity (cascade) and writes a `ticket.delete` audit row.

Response `204` (no body). Errors: `403 FORBIDDEN`, `404 TICKET_NOT_FOUND`.

### Messages

Message object:

```json
{
  "id": 5,
  "ticketId": 12,
  "companyId": "uuid",
  "senderId": "user-uuid",
  "senderType": "agent",
  "body": "We reset the link for you.",
  "isInternal": false,
  "createdAt": "..."
}
```

#### `GET /api/tickets/:id/messages`

Permission: `messages:read`. Scope: same as ticket get. Customers do not see internal notes.

Response `200`: `{ "data": [Message], "meta": { "ticketId": 12 } }`

#### `POST /api/tickets/:id/messages`

Permission: `messages:create`. Scope: same as ticket get.

Request: `{ "body": "Message text", "isInternal": false }`

| Field | Rules |
| --- | --- |
| `body` | 1 to 5000 characters, required |
| `isInternal` | Optional boolean, default `false`. A customer sending `true` gets `403`. Customer messages are always `isInternal: false`. |

Behavior: sender type is `customer` for a customer caller, otherwise `agent`. Writes the message, touches ticket `updated_at`, adds activity (`customer_replied`, `agent_replied`, or `internal_note_added`), and writes a `message.create` audit row in one transaction.

Response `201`: `{ "data": Message }`

Errors: `403 FORBIDDEN`, `404 TICKET_NOT_FOUND`, `422 VALIDATION_ERROR`.

---

## 5. Users (Team)

User object:

```json
{
  "id": "uuid",
  "name": "Acme Admin",
  "email": "admin@acme.example",
  "role": "company_admin",
  "companyId": "uuid",
  "company": { "id": "uuid", "name": "Acme Support", "slug": "acme" },
  "isActive": true,
  "lastLoginAt": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

`password_hash` is never returned.

### `GET /api/users`

Permission: `users:read`.

Query: `page` (default 1), `limit` (1 to 100, default 50), `role`, `assignable=true` (only `company_admin` and `support_agent`), `q` (name or email), `companyId` (Super Admin only).

- Super Admin without `companyId`: all users.
- Other roles: users of their own company only.

Response `200`: `{ "data": [User], "pagination": {...} }`

### `POST /api/users`

Permission: `users:manage` (Super Admin, Company Admin).

Request: `{ "name": "...", "email": "...", "password": "...", "role": "support_agent", "companyId": "uuid" }`

Rules:

- `company_admin` can create only `support_agent` or `customer`, in their own company. Another `companyId` returns `403`.
- Super Admin can create any role. A non-super role needs `companyId`. `super_admin` is created with `companyId: null`.
- Email must be unique.

Response `201`: `{ "data": User }`

Errors: `403 FORBIDDEN`, `409 EMAIL_IN_USE`, `422 VALIDATION_ERROR`.

### `PATCH /api/users/:id`

Permission: `users:manage`.

Allowed fields: `name`, `role`, `isActive`, `password`, `companyId` (Super Admin only).

Rules:

- Scope: Company Admin can view and update only `support_agent` and `customer` users in their own company. Other targets return `404` or `403`.
- A user cannot deactivate their own account or change their own role (`422`).
- Only Super Admin can modify a `super_admin` (`403`).
- Company Admin can assign only `support_agent` or `customer` (`403`).
- Super Admin role changes keep company data valid:
  - Role to `super_admin`: sets `companyId` to `null`. A non-empty `companyId` in the same request returns `422` with `details.companyId`.
  - Scoped role without a company (target had none and none supplied): `422` with `details.companyId`.
  - `companyId` must reference an existing company.
- Setting `isActive: false` revokes the user's other sessions.
- Password change updates the hash. The audit metadata records `passwordChanged: true` without the value.

Response `200`: `{ "data": User }`

Errors: `403 FORBIDDEN`, `404 USER_NOT_FOUND`, `422 VALIDATION_ERROR`.

---

## 6. Analytics, Activity, and Audit

### `GET /api/analytics/overview`

Permission: `analytics:read`. Query: `companyId` (Super Admin only).

All values are computed from database rows. Zero tickets gives zero counts and `resolutionRate: 0`.

Response `200`:

```json
{
  "data": {
    "generatedAt": "2026-12-27T11:00:00.000Z",
    "scope": { "companyId": null, "allCompanies": true },
    "totalTickets": 0,
    "openTickets": 0,
    "inProgressTickets": 0,
    "pendingTickets": 0,
    "resolvedTickets": 0,
    "closedTickets": 0,
    "criticalTickets": 0,
    "highPriorityTickets": 0,
    "unassignedTickets": 0,
    "highRiskTickets": 0,
    "resolutionRate": 0,
    "byStatus": { "open": 0, "in_progress": 0, "pending": 0, "resolved": 0, "closed": 0 },
    "byPriority": { "low": 0, "medium": 0, "high": 0, "critical": 0 },
    "byCategory": { "Billing": 0, "Account Access": 0, "Assessment": 0, "API": 0, "Card Services": 0, "Fraud": 0, "Technical Issue": 0, "Feature Request": 0, "Data & Privacy": 0, "General": 0 },
    "teamMembers": 1,
    "totalCompanies": 3,
    "recentActivity": [Activity]
  }
}
```

- `resolutionRate` is `Math.round(((resolved + closed) / total) * 100)`.
- `teamMembers` counts active staff (`super_admin`, `company_admin`, `support_agent`). Customers are not team members.
- `highRiskTickets` counts `risk_level` `high` or `critical`.
- `recentActivity` holds the latest 10 activity rows in scope.

Errors: `403 FORBIDDEN`, `422 VALIDATION_ERROR` for an unknown `companyId`.

### `GET /api/activity`

Permission: `activity:read`. Query: `companyId` (Super Admin only), `limit` (1 to 100, default 25).

Activity object:

```json
{
  "id": 8,
  "ticketId": 12,
  "companyId": "uuid",
  "actorId": "user-uuid",
  "actorName": "Acme Admin",
  "action": "status_changed",
  "metadata": { "from": "open", "to": "resolved" },
  "createdAt": "...",
  "ticketNumber": "TKT-000012",
  "ticketSubject": "Assessment link expired"
}
```

Response `200`: `{ "data": [Activity], "meta": { "limit": 25 } }`

### `GET /api/audit-logs`

Permission: `audit:read` (Super Admin, Company Admin). Query: `companyId` (Super Admin only), `limit` (1 to 200, default 50).

Audit object:

```json
{
  "id": 3,
  "companyId": "uuid",
  "actorId": "user-uuid",
  "actorRole": "company_admin",
  "action": "ticket.create",
  "resourceType": "ticket",
  "resourceId": "12",
  "metadata": { "ticketNumber": "TKT-000012", "priority": "medium", "category": "Assessment" },
  "ipHash": "8f14e45fceea167a5a36dedd4bea2543",
  "createdAt": "..."
}
```

Response `200`: `{ "data": [AuditLog], "meta": { "limit": 50 } }`

Errors: `403 FORBIDDEN`, `422 VALIDATION_ERROR` for a bad `limit`.

---

## 7. Pages and Health

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | Classic triage console (`index.html`). Public. |
| `GET` | `/login` | Login and register page. Redirects to `/dashboard` (302) when a valid session exists. |
| `GET` | `/dashboard` | Dashboard page. Redirects to `/login` (302) when no valid session exists. |
| `GET` | `/health` | `200 { "status": "ok", "service": "triageiq", "time": "..." }` |
| `GET` | `/ready` | `200 { "status": "ready", "database": "ok" }`, or `503 { "status": "not_ready", "database": "error" }` |
| `GET` | `/index.css`, `/app.js`, `/triage-engine.js`, `/triage_results.csv` | Classic console assets |
| `GET` | `/dashboard.css`, `/dashboard.js`, `/login.js` | Dashboard and login assets |

Static files come from a fixed whitelist. Any other path returns `404`.

---

## 8. Permission Matrix

| Permission | super_admin | company_admin | support_agent | customer |
| --- | --- | --- | --- | --- |
| `companies:read` | yes | yes (own) | yes (own) | yes (own) |
| `companies:create` | yes | no | no | no |
| `companies:update` | yes | yes (own) | no | no |
| `tickets:read` | yes | yes (own company) | yes (own company) | yes (own tickets) |
| `tickets:create` | yes | yes | yes | yes |
| `tickets:update` | yes | yes | yes | no |
| `tickets:delete` | yes | yes | no | no |
| `tickets:assign` | yes | yes | yes | no |
| `messages:read` | yes | yes | yes | yes (not internal) |
| `messages:create` | yes | yes | yes | yes (not internal) |
| `users:read` | yes | yes | yes | no |
| `users:manage` | yes | yes (staff and customers) | no | no |
| `analytics:read` | yes | yes | yes | no |
| `activity:read` | yes | yes | yes | no |
| `audit:read` | yes | yes | no | no |

"Own company" means the server restricts the query to the caller's `company_id`. A caller cannot change this through request data.

---

## 9. Example Flow

```bash
# 1. Check if the platform needs its first Super Admin
curl -s http://127.0.0.1:3000/api/auth/registration-options

# 2. Register the Super Admin and keep the cookie
curl -s -c cookies.txt -H "Content-Type: application/json" \
  -d '{"name":"Platform Owner","email":"owner@example.com","password":"Password123"}' \
  http://127.0.0.1:3000/api/auth/register

# 3. Create a company with its first Company Admin
curl -s -b cookies.txt -H "Content-Type: application/json" \
  -d '{"name":"Acme Support","slug":"acme","admin":{"name":"Acme Admin","email":"admin@acme.example","password":"Password123"}}' \
  http://127.0.0.1:3000/api/companies

# 4. Sign in as the Company Admin and create a ticket
curl -s -c admin-cookies.txt -H "Content-Type: application/json" \
  -d '{"email":"admin@acme.example","password":"Password123"}' \
  http://127.0.0.1:3000/api/auth/login

curl -s -b admin-cookies.txt -H "Content-Type: application/json" \
  -d '{"subject":"Assessment link expired","description":"My test link expired before I could start the test."}' \
  http://127.0.0.1:3000/api/tickets

# 5. Read the real analytics for that company
curl -s -b admin-cookies.txt http://127.0.0.1:3000/api/analytics/overview
```
