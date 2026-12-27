// Shared domain values for TriageIQ. Keep these in sync with the SQL CHECK
// constraints and the roles seeded in the initial migration.

export const ROLE_NAMES = [
  "super_admin",
  "company_admin",
  "support_agent",
  "customer",
];

export const ROLE_LABELS = {
  super_admin: "Super Admin",
  company_admin: "Company Admin",
  support_agent: "Support Agent",
  customer: "Customer",
};

export const ROLE_IDS = {
  super_admin: "role_super_admin",
  company_admin: "role_company_admin",
  support_agent: "role_support_agent",
  customer: "role_customer",
};

export const TICKET_STATUSES = [
  "open",
  "in_progress",
  "pending",
  "resolved",
  "closed",
];

export const TICKET_STATUS_LABELS = {
  open: "Open",
  in_progress: "In Progress",
  pending: "Pending",
  resolved: "Resolved",
  closed: "Closed",
};

export const TICKET_PRIORITIES = ["low", "medium", "high", "critical"];

export const TICKET_PRIORITY_LABELS = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

export const TICKET_CATEGORIES = [
  "Billing",
  "Account Access",
  "Assessment",
  "API",
  "Card Services",
  "Fraud",
  "Technical Issue",
  "Feature Request",
  "Data & Privacy",
  "General",
];

export const RISK_LEVELS = ["low", "medium", "high", "critical"];

export const REQUEST_TYPES = [
  "product_issue",
  "bug",
  "feature_request",
  "invalid",
];

export const MESSAGE_SENDER_TYPES = ["customer", "agent", "system"];

export const PERMISSIONS = {
  COMPANIES_READ: "companies:read",
  COMPANIES_CREATE: "companies:create",
  COMPANIES_UPDATE: "companies:update",
  TICKETS_READ: "tickets:read",
  TICKETS_CREATE: "tickets:create",
  TICKETS_UPDATE: "tickets:update",
  TICKETS_DELETE: "tickets:delete",
  TICKETS_ASSIGN: "tickets:assign",
  MESSAGES_READ: "messages:read",
  MESSAGES_CREATE: "messages:create",
  USERS_READ: "users:read",
  USERS_MANAGE: "users:manage",
  ANALYTICS_READ: "analytics:read",
  ACTIVITY_READ: "activity:read",
  AUDIT_READ: "audit:read",
};

const ALL_PERMISSIONS = Object.values(PERMISSIONS);

export const ROLE_PERMISSIONS = {
  super_admin: ALL_PERMISSIONS,
  company_admin: [
    PERMISSIONS.COMPANIES_READ,
    PERMISSIONS.COMPANIES_UPDATE,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_CREATE,
    PERMISSIONS.TICKETS_UPDATE,
    PERMISSIONS.TICKETS_DELETE,
    PERMISSIONS.TICKETS_ASSIGN,
    PERMISSIONS.MESSAGES_READ,
    PERMISSIONS.MESSAGES_CREATE,
    PERMISSIONS.USERS_READ,
    PERMISSIONS.USERS_MANAGE,
    PERMISSIONS.ANALYTICS_READ,
    PERMISSIONS.ACTIVITY_READ,
    PERMISSIONS.AUDIT_READ,
  ],
  support_agent: [
    PERMISSIONS.COMPANIES_READ,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_CREATE,
    PERMISSIONS.TICKETS_UPDATE,
    PERMISSIONS.TICKETS_ASSIGN,
    PERMISSIONS.MESSAGES_READ,
    PERMISSIONS.MESSAGES_CREATE,
    PERMISSIONS.USERS_READ,
    PERMISSIONS.ANALYTICS_READ,
    PERMISSIONS.ACTIVITY_READ,
  ],
  customer: [
    PERMISSIONS.COMPANIES_READ,
    PERMISSIONS.TICKETS_READ,
    PERMISSIONS.TICKETS_CREATE,
    PERMISSIONS.MESSAGES_READ,
    PERMISSIONS.MESSAGES_CREATE,
  ],
};

export const DEFAULT_COMPANY_SETTINGS = {
  supportEmail: "",
  timezone: "UTC",
  slaHours: 24,
  defaultPriority: "medium",
  autoAssign: false,
  welcomeMessage: "",
};

export const TICKET_SORT_OPTIONS = ["updated_desc", "created_desc", "priority"];
