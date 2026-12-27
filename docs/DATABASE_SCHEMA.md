# TriageIQ — Database Schema (Stage 3)

**Engine:** SQLite via built-in `node:sqlite`
**Default file:** `./data/triageiq.db` (resolved from the repository root)
**Migration:** `src/db/migrations/001_initial_schema.sql`
**Migration runner:** `src/db/migrate.js` (`npm run db:migrate`)

---

## 1. Rules

- All timestamps are ISO-8601 UTC strings.
- IDs for companies, users, roles, and sessions are UUID text. Ticket, message, activity, and audit IDs use `INTEGER PRIMARY KEY AUTOINCREMENT`.
- Tenant-owned rows carry `company_id`. Repository queries add `company_id = ?` from the request scope.
- SQLite foreign keys must be enabled per connection. `src/db/client.js` sets `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, and `PRAGMA busy_timeout`.
- Each migration runs once in a transaction and is recorded in `schema_migrations(name, applied_at)`. Re-running is safe.
- JSON values are stored as text (`settings`, `triage_json`, `metadata`, `permissions`) and mapped to objects in repositories.

---

## 2. Tables

### 2.1 `roles`

Seeded by the migration with four fixed rows: `super_admin`, `company_admin`, `support_agent`, `customer`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT PK | `role_super_admin`, `role_company_admin`, `role_support_agent`, `role_customer` |
| `name` | TEXT NOT NULL UNIQUE | Role key used in code |
| `description` | TEXT NOT NULL DEFAULT `''` | Human-readable summary |
| `permissions` | TEXT NOT NULL DEFAULT `'[]'` | JSON array. `["*"]` for `super_admin`. |
| `created_at` | TEXT NOT NULL | ISO timestamp |

Runtime permission checks use `ROLE_PERMISSIONS` in `src/domain/constants.js`. The table row is the database reference for `users.role_id`.

### 2.2 `companies`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT PK | UUID |
| `name` | TEXT NOT NULL | Display name |
| `slug` | TEXT NOT NULL UNIQUE | Lowercase letters, numbers, hyphens; 2 to 60 characters |
| `domain` | TEXT NULL | Optional company domain |
| `logo_url` | TEXT NULL | Optional https URL; `NULL` when cleared |
| `support_email` | TEXT NULL | Kept in sync with `settings.supportEmail` |
| `settings` | TEXT NOT NULL DEFAULT `'{}'` | JSON: `supportEmail`, `timezone`, `slaHours`, `defaultPriority`, `autoAssign`, `welcomeMessage` |
| `is_active` | INTEGER NOT NULL DEFAULT 1 | `0` or `1` |
| `created_at` | TEXT NOT NULL | |
| `updated_at` | TEXT NOT NULL | |

**Seed data:** HackerRank (`hackerrank`), Claude (`claude`), Visa (`visa`). `npm run db:seed` inserts missing rows and reports existing rows. It creates no users and no secrets.

### 2.3 `users`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT PK | UUID |
| `company_id` | TEXT NULL FK → `companies(id)` ON DELETE SET NULL | `NULL` only for `super_admin` |
| `role_id` | TEXT NOT NULL FK → `roles(id)` | |
| `name` | TEXT NOT NULL | |
| `email` | TEXT NOT NULL UNIQUE COLLATE NOCASE | Stored lowercase |
| `password_hash` | TEXT NOT NULL | `scrypt$N$r$p$salt$hash`. Never returned by the API. |
| `is_active` | INTEGER NOT NULL DEFAULT 1 | Deactivation revokes sessions |
| `last_login_at` | TEXT NULL | |
| `created_at`, `updated_at` | TEXT NOT NULL | |

Indexes: `idx_users_company_id`, `idx_users_role_id`.

### 2.4 `sessions`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | TEXT PK | UUID |
| `user_id` | TEXT NOT NULL FK → `users(id)` ON DELETE CASCADE | |
| `token_hash` | TEXT NOT NULL UNIQUE | SHA-256 hex of the cookie token. The raw token is never stored. |
| `expires_at` | TEXT NOT NULL | Default now + 168 hours |
| `revoked_at` | TEXT NULL | Set on logout or user deactivation |
| `created_at` | TEXT NOT NULL | |

Indexes: `idx_sessions_user_id`, `idx_sessions_expires_at`.

### 2.5 `support_tickets`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | INTEGER PK AUTOINCREMENT | |
| `ticket_number` | TEXT UNIQUE | Set by trigger to `TKT-000001` style |
| `company_id` | TEXT NOT NULL FK → `companies(id)` ON DELETE CASCADE | Tenant key |
| `subject` | TEXT NOT NULL | 3 to 200 characters |
| `description` | TEXT NOT NULL | 10 to 10000 characters |
| `category` | TEXT NOT NULL | See category list below |
| `priority` | TEXT NOT NULL CHECK | `low`, `medium`, `high`, `critical` |
| `status` | TEXT NOT NULL DEFAULT `'open'` CHECK | `open`, `in_progress`, `pending`, `resolved`, `closed` |
| `customer_id` | TEXT NULL FK → `users(id)` ON DELETE SET NULL | Set when a customer creates the ticket |
| `customer_name`, `customer_email` | TEXT NULL | Snapshot at creation |
| `assigned_agent_id` | TEXT NULL FK → `users(id)` ON DELETE SET NULL | Active `support_agent` or `company_admin` in the same company |
| `risk_level` | TEXT NOT NULL DEFAULT `'low'` CHECK | `low`, `medium`, `high`, `critical` |
| `risk_score` | INTEGER NOT NULL DEFAULT 0 | From the classifier |
| `request_type` | TEXT NULL | `product_issue`, `bug`, `feature_request`, `invalid` |
| `triage_json` | TEXT NULL | Stored classification result. Hidden from customers. |
| `created_by` | TEXT NULL FK → `users(id)` ON DELETE SET NULL | |
| `resolved_at` | TEXT NULL | Set when the ticket first moves to `resolved` or `closed` |
| `closed_at` | TEXT NULL | Set when the ticket is `closed` |
| `created_at`, `updated_at` | TEXT NOT NULL | |

Indexes: `idx_tickets_company_status`, `idx_tickets_company_updated`, `idx_tickets_company_priority`, `idx_tickets_assigned_agent`, `idx_tickets_customer`.

Trigger: `trg_support_tickets_number` runs after insert when `ticket_number IS NULL` and sets `TKT-` plus the zero-padded ID.

Categories: `Billing`, `Account Access`, `Assessment`, `API`, `Card Services`, `Fraud`, `Technical Issue`, `Feature Request`, `Data & Privacy`, `General`.

Status timestamps: moving to `resolved` sets `resolved_at` and clears `closed_at`. Moving to `closed` sets both `resolved_at` and `closed_at` if they are empty. Moving back to `open`, `in_progress`, or `pending` clears both.

### 2.6 `ticket_messages`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | INTEGER PK AUTOINCREMENT | |
| `ticket_id` | INTEGER NOT NULL FK → `support_tickets(id)` ON DELETE CASCADE | |
| `company_id` | TEXT NOT NULL FK → `companies(id)` ON DELETE CASCADE | Tenant key |
| `sender_id` | TEXT NULL FK → `users(id)` ON DELETE SET NULL | |
| `sender_type` | TEXT NOT NULL CHECK | `customer`, `agent`, `system` |
| `body` | TEXT NOT NULL | 1 to 5000 characters |
| `is_internal` | INTEGER NOT NULL DEFAULT 0 CHECK | `1` only for staff notes. Customers never see or create these. |
| `created_at` | TEXT NOT NULL | |

Indexes: `idx_messages_ticket_created`, `idx_messages_company`.

The ticket description is copied into the first message when the ticket is created.

### 2.7 `ticket_activity`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | INTEGER PK AUTOINCREMENT | |
| `ticket_id` | INTEGER NOT NULL FK → `support_tickets(id)` ON DELETE CASCADE | |
| `company_id` | TEXT NOT NULL FK → `companies(id)` ON DELETE CASCADE | Tenant key |
| `actor_id` | TEXT NULL FK → `users(id)` ON DELETE SET NULL | |
| `actor_name` | TEXT NULL | Snapshot |
| `action` | TEXT NOT NULL | See action list below |
| `metadata` | TEXT NOT NULL DEFAULT `'{}'` | JSON |
| `created_at` | TEXT NOT NULL | |

Indexes: `idx_activity_ticket_created`, `idx_activity_company_created`.

Actions: `ticket_created`, `updated`, `status_changed`, `priority_changed`, `category_changed`, `assigned`, `unassigned`, `agent_replied`, `customer_replied`, `internal_note_added`.

### 2.8 `audit_logs`

Append-only record of security-relevant actions. It is separate from the ticket timeline.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | INTEGER PK AUTOINCREMENT | |
| `company_id` | TEXT NULL | `NULL` for platform events such as the first registration |
| `actor_id` | TEXT NULL | User ID, or `NULL` for failed login |
| `actor_role` | TEXT NULL | Role key at the time of the action |
| `action` | TEXT NOT NULL | See action list below |
| `resource_type` | TEXT NOT NULL | `user`, `company`, `ticket`, `message`, `session` |
| `resource_id` | TEXT NULL | |
| `metadata` | TEXT NOT NULL DEFAULT `'{}'` | JSON after redaction. No passwords, tokens, emails, or raw IPs. |
| `ip_hash` | TEXT NULL | First 32 hex characters of SHA-256 of `ip:secret` |
| `created_at` | TEXT NOT NULL | |

Indexes: `idx_audit_company_created`, `idx_audit_action`.

Actions: `auth.register`, `auth.login`, `auth.login_failed`, `auth.logout`, `company.create`, `company.update`, `user.create`, `user.update`, `ticket.create`, `ticket.update`, `ticket.delete`, `message.create`.

---

## 3. Relationships

```mermaid
erDiagram
    roles ||--o{ users : assigns
    companies ||--o{ users : employs
    companies ||--o{ support_tickets : owns
    companies ||--o{ ticket_messages : owns
    companies ||--o{ ticket_activity : records
    companies ||--o{ audit_logs : records
    users ||--o{ sessions : has
    users ||--o{ support_tickets : creates
    users ||--o{ support_tickets : handles
    support_tickets ||--o{ ticket_messages : contains
    support_tickets ||--o{ ticket_activity : logs
```

---

## 4. Tenant Isolation Pattern

`src/db/sql.js` builds the tenant clause used by all tenant-scoped queries:

```js
tenantClause(scope, column)
```

- Super Admin with no company filter: no company clause. All tenants are visible.
- Super Admin with `companyId`: `column = ?` for that company.
- Company user: `column = ?` for `user.companyId` only. A request cannot widen this.
- User with no company: `column = '__none__'`, so the query returns no rows.
- Customer scope also adds `customer_id = ?` on ticket queries.

Example:

```sql
SELECT ... FROM support_tickets t
WHERE t.id = ? AND t.company_id = ?
```

A cross-company ID finds no row, and the handler returns `404 TICKET_NOT_FOUND`.

---

## 5. Transactions

Ticket creation, ticket update, ticket deletion, message creation, company onboarding, and user changes write multiple rows in one `withTransaction(db, fn)` block. The block uses `BEGIN IMMEDIATE` and `ROLLBACK` on error. A ticket creation writes the ticket, the first message, activity rows, and an audit row in one transaction.

---

## 6. Schema Limits and Next Steps

- No soft delete for tickets. `DELETE` removes the ticket, and its messages and activity cascade.
- No `ticket_attachments`, `knowledge_*`, `company_policies`, `ai_processing_results`, or `escalation_records` tables yet. Those belong to later roadmap stages.
- No full-text search index. Search uses `LIKE` with escaped wildcards on indexed tenant columns.
- No refresh-token rotation table. Each login creates one session row with a fixed expiry.
- To reset a local database, stop the server and delete `data/triageiq.db`, `data/triageiq.db-wal`, and `data/triageiq.db-shm`. Then run `npm run db:migrate` and `npm run db:seed`.
