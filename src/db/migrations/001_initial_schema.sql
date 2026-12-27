-- TriageIQ Stage 3 core support system schema.
-- All timestamps are stored as ISO-8601 UTC strings.
-- Tenant-owned rows carry company_id so every repository query can scope by tenant.

CREATE TABLE roles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    permissions TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);

INSERT INTO roles (id, name, description, permissions, created_at) VALUES
    ('role_super_admin', 'super_admin', 'Platform administrator with access to every company.', '["*"]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    ('role_company_admin', 'company_admin', 'Manages one company workspace, its team, and its tickets.', '["companies:read","companies:update","tickets:read","tickets:create","tickets:update","tickets:delete","tickets:assign","messages:read","messages:create","users:read","users:manage","analytics:read","activity:read","audit:read"]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    ('role_support_agent', 'support_agent', 'Handles and assigns tickets inside one company workspace.', '["companies:read","tickets:read","tickets:create","tickets:update","tickets:assign","messages:read","messages:create","users:read","analytics:read","activity:read"]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    ('role_customer', 'customer', 'Creates and views only their own tickets in one company workspace.', '["companies:read","tickets:read","tickets:create","messages:read","messages:create"]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TABLE companies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    domain TEXT,
    logo_url TEXT,
    support_email TEXT,
    settings TEXT NOT NULL DEFAULT '{}',
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE users (
    id TEXT PRIMARY KEY,
    company_id TEXT REFERENCES companies(id) ON DELETE SET NULL,
    role_id TEXT NOT NULL REFERENCES roles(id),
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    last_login_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX idx_users_company_id ON users(company_id);
CREATE INDEX idx_users_role_id ON users(role_id);

CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX idx_sessions_user_id ON sessions(user_id);
CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE support_tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_number TEXT UNIQUE,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'critical')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'pending', 'resolved', 'closed')),
    customer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    customer_name TEXT,
    customer_email TEXT,
    assigned_agent_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    risk_level TEXT NOT NULL DEFAULT 'low' CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
    risk_score INTEGER NOT NULL DEFAULT 0,
    request_type TEXT,
    triage_json TEXT,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    resolved_at TEXT,
    closed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX idx_tickets_company_status ON support_tickets(company_id, status);
CREATE INDEX idx_tickets_company_updated ON support_tickets(company_id, updated_at);
CREATE INDEX idx_tickets_company_priority ON support_tickets(company_id, priority);
CREATE INDEX idx_tickets_assigned_agent ON support_tickets(assigned_agent_id);
CREATE INDEX idx_tickets_customer ON support_tickets(customer_id);

CREATE TRIGGER trg_support_tickets_number
AFTER INSERT ON support_tickets
WHEN NEW.ticket_number IS NULL
BEGIN
    UPDATE support_tickets
    SET ticket_number = 'TKT-' || printf('%06d', NEW.id)
    WHERE id = NEW.id;
END;

CREATE TABLE ticket_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    sender_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'system')),
    body TEXT NOT NULL,
    is_internal INTEGER NOT NULL DEFAULT 0 CHECK (is_internal IN (0, 1)),
    created_at TEXT NOT NULL
);

CREATE INDEX idx_messages_ticket_created ON ticket_messages(ticket_id, created_at);
CREATE INDEX idx_messages_company ON ticket_messages(company_id);

CREATE TABLE ticket_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    actor_name TEXT,
    action TEXT NOT NULL,
    metadata TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

CREATE INDEX idx_activity_ticket_created ON ticket_activity(ticket_id, created_at);
CREATE INDEX idx_activity_company_created ON ticket_activity(company_id, created_at);

CREATE TABLE audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id TEXT,
    actor_id TEXT,
    actor_role TEXT,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    metadata TEXT NOT NULL DEFAULT '{}',
    ip_hash TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX idx_audit_company_created ON audit_logs(company_id, created_at);
CREATE INDEX idx_audit_action ON audit_logs(action);
